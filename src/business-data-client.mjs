function required(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function endpoint(baseUrl, source, options = {}) {
  const url = new URL('/functions/v1/zos-business-data', `${baseUrl.replace(/\/$/, '')}/`);
  if (source) url.searchParams.set('source', source);
  if (source === 'wanjia' && options.history === true) {
    url.searchParams.set('history', '1');
    if (options.from) url.searchParams.set('from', options.from);
    if (options.to) url.searchParams.set('to', options.to);
  }
  return url.toString();
}

function diagnosticEndpoint(baseUrl, diagnostic, tableName = '') {
  const url = new URL('/functions/v1/zos-business-data', `${baseUrl.replace(/\/$/, '')}/`);
  url.searchParams.set('diagnostic', diagnostic);
  if (tableName) url.searchParams.set('table_name', tableName);
  return url.toString();
}

// An unbounded source read also holds up the next automatic refresh. The
// deadline covers both response headers and consumption of the body.
async function readPayload(url, { anonKey, accessToken, fetchImpl, signal = AbortSignal.timeout(45_000) }) {
  try {
    const response = await fetchImpl(url, {
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
      cache: 'no-store', redirect: 'error', credentials: 'omit', signal,
    });
    const body = await response.text();
    if (!response.ok) throw businessDataError(response.status, body);
    return body ? JSON.parse(body) : {};
  } catch (error) {
    if (error?.name === 'TimeoutError' || signal.reason?.name === 'TimeoutError') {
      throw Object.assign(new Error('Business data request timeout'), { safeCode: 'source_timeout' });
    }
    throw error;
  }
}

async function fetchDiagnostic({ url, anonKey, accessToken, diagnostic, tableName, fetchImpl }) {
  return readPayload(diagnosticEndpoint(url, diagnostic, tableName), { anonKey, accessToken, fetchImpl });
}

export async function fetchWanjiaSchema({ url, anonKey, accessToken, fetchImpl = fetch }) {
  required(url, 'url');
  required(anonKey, 'anonKey');
  required(accessToken, 'accessToken');
  const tablePayload = await fetchDiagnostic({ url, anonKey, accessToken, diagnostic: 'wanjia_tables', fetchImpl });
  const names = Array.isArray(tablePayload.names) ? tablePayload.names.filter((name) => typeof name === 'string') : [];
  const targetPrefixes = ['01.00', '01.03', '01.04.03', '01.04.04', '01.04.05', '04.03', '04.08', '04.09'];
  const targets = names.filter((name) => targetPrefixes.some((prefix) => name.includes(prefix)));
  const tables = await Promise.all(targets.map(async (name) => {
    const fieldPayload = await fetchDiagnostic({ url, anonKey, accessToken, diagnostic: 'wanjia_fields', tableName: name, fetchImpl });
    return { name, fields: Array.isArray(fieldPayload.names) ? fieldPayload.names.filter((field) => typeof field === 'string') : [] };
  }));
  return { source: 'wanjia', mode: 'schema_only', names, tables };
}

function businessDataError(status, body) {
  let payload = {};
  try { payload = body ? JSON.parse(body) : {}; } catch { /* Keep the generic status message. */ }
  const reasons = {
    feishu_configuration_missing: 'Feishu source configuration is missing',
    feishu_auth_failed: 'Feishu application authentication failed',
    feishu_permission_denied: 'Feishu app has no permission for the configured Bitable',
    feishu_resource_not_found: 'Feishu Base or table configuration was not found',
    feishu_field_mismatch: 'Feishu table field configuration does not match',
    feishu_read_failed: 'Feishu data read failed',
    feishu_request_failed: 'Feishu request failed',
  };
  const code = typeof payload?.reason === 'string' && Object.hasOwn(reasons, payload.reason) ? payload.reason : null;
  const reason = code && reasons[code];
  const missingFields = Array.isArray(payload?.missing_fields) && payload.missing_fields.length
    ? `: ${payload.missing_fields.join(', ')}`
    : '';
  const error = new Error(reason ? `Business data request failed (${status}): ${reason}${missingFields}` : `Business data request failed (${status})`);
  if (code) error.safeCode = code;
  return error;
}

export function businessRecordRows(payload = {}) {
  const records = payload?.records;
  if (Array.isArray(records)) return records;
  if (Array.isArray(records?.records)) return records.records;
  return Array.isArray(payload?.projects) ? payload.projects : [];
}

// A successful transport response is not evidence that a particular source
// was returned. Preserve legitimately empty lists while rejecting omissions.
export function requireBusinessSource(data, source) {
  const selected = data?.[source];
  const records = selected?.records;
  const rows = Array.isArray(records) ? records : records?.records;
  const matches = (value) => (!value?.mode || value.mode === 'read_only')
    && (!value?.source || value.source === source);
  if (!selected || typeof selected !== 'object' || Array.isArray(selected)
      || !matches(selected) || !matches(records)
      || (records != null && !Array.isArray(rows))
      || (!Array.isArray(rows) && !(source === 'projects' && Array.isArray(selected.projects))
        && !(selected.summary && typeof selected.summary === 'object'
          && !Array.isArray(selected.summary) && Object.keys(selected.summary).length))) {
    throw new Error('业务数据响应不完整，请重新读取');
  }
  return selected;
}

export async function fetchBusinessData({ url, anonKey, accessToken, source, history = false, from, to, fetchImpl = fetch, signal }) {
  required(url, 'url');
  required(anonKey, 'anonKey');
  required(accessToken, 'accessToken');

  const data = await readPayload(endpoint(url, source, { history, from, to }), { anonKey, accessToken, fetchImpl, signal });
  if (data?.meta?.mode !== 'read_only') throw new Error('Business data response is not read-only');
  if (source && source !== 'all') {
    const selected = requireBusinessSource(data, source);
    const normalized = {
      source,
      mode: data.meta.mode,
      summary: selected.summary || {},
      records: businessRecordRows(selected),
      health: selected.health || null,
      contractVersion: selected.contractVersion || data.meta.contractVersion || null,
      fetchedAt: data.meta.fetchedAt || null,
    };
    if (selected.latestSnapshot) normalized.latestSnapshot = selected.latestSnapshot;
    if (selected.dataStatus) normalized.dataStatus = selected.dataStatus;
    if (source === 'wanjia' && selected.paymentWindow?.version === 1 && Array.isArray(selected.paymentWindow.rows)) {
      const { version, day, rows } = selected.paymentWindow;
      normalized.paymentWindow = { version, day, rows };
    }
    const history = selected.history || selected.historical || null;
    // Keep the existing read-only contract byte-for-byte stable for every
    // source that does not expose a historical adapter yet.
    if (history) normalized.history = history;
    return normalized;
  }
  return data;
}
