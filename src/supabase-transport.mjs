const PULL_PAGE_SIZE = 100;

function required(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function endpoint(baseUrl, path) {
  return new URL(path, `${baseUrl.replace(/\/$/, '')}/`).toString();
}

async function parseResponse(response, signal) {
  if (!response.ok) throw new Error(`Supabase request failed (${response.status})`);
  const body = await response.text();
  checkAbort(signal);
  let receipt;
  try { receipt = JSON.parse(body); } catch { throw new Error('Supabase sync receipt invalid'); }
  if (!Array.isArray(receipt)) throw new Error('Supabase sync receipt invalid');
  return receipt;
}

function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('Sync cancelled', 'AbortError');
}

function invalidPage() {
  return new Error('Supabase returned an invalid sync page');
}

async function readSyncPage(response, signal) {
  if (!response.ok) throw new Error(`Supabase request failed (${response.status})`);
  const body = await response.text();
  checkAbort(signal);
  // An absent body or broken JSON is not an authoritative empty collection.
  // Do not propagate parser errors containing fragments of private records.
  let page;
  try { page = JSON.parse(body); } catch { throw invalidPage(); }
  if (!Array.isArray(page) || page.length > PULL_PAGE_SIZE) throw invalidPage();
  return page;
}

// Each id=gt query starts its own range at zero. A numeric total therefore
// counts *remaining* rows, not all the rows already read for this owner.
function snapshotSize(range, received, length) {
  if (range == null) return null;
  const parts = range.match(/^(?:([0-9]+)-([0-9]+)|\*)\/(\*|[0-9]+)$/);
  if (!parts) throw invalidPage();
  const [, first, last, total] = parts;
  if (length === 0 ? first != null : Number(first) !== 0 || Number(last) + 1 !== length) throw invalidPage();
  if (total === '*') return null;
  const expected = received + Number(total);
  if (!Number.isSafeInteger(expected) || Number(total) < length) throw invalidPage();
  return expected;
}

export function createSupabaseTransport({ url, anonKey, getAccessToken = async () => anonKey, fetchImpl = fetch }) {
  required(url, 'url');
  required(anonKey, 'anonKey');
  required(fetchImpl, 'fetchImpl');
  async function authHeaders() {
    const accessToken = await getAccessToken();
    required(accessToken, 'accessToken');
    return { apikey: anonKey, Authorization: `Bearer ${accessToken}` };
  }

  return {
    async pull(userId, options = {}) {
      required(userId, 'userId');
      const requestUrl = new URL(endpoint(url, '/rest/v1/zos_records'));
      requestUrl.searchParams.set('user_id', `eq.${userId}`);
      requestUrl.searchParams.set('select', '*');
      requestUrl.searchParams.set('order', 'id.asc');
      requestUrl.searchParams.set('limit', String(PULL_PAGE_SIZE));
      const rows = [];
      let cursor;
      let expected = null;
      let promisedMore = false;
      while (true) {
        checkAbort(options.signal);
        if (cursor) requestUrl.searchParams.set('id', `gt.${cursor}`);
        const headers = await authHeaders();
        checkAbort(options.signal);
        const response = await fetchImpl(requestUrl.toString(), {
          headers: { ...headers, Prefer: 'count=exact' }, signal: options.signal,
          cache: 'no-store', redirect: 'error',
        });
        checkAbort(options.signal);
        const page = await readSyncPage(response, options.signal);
        checkAbort(options.signal);
        const range = response.headers.get('content-range');
        const total = snapshotSize(range, rows.length, page.length);
        if (expected != null && total != null && total !== expected) throw invalidPage();
        expected ??= total;
        if (!page.length && (promisedMore || response.status === 206)) throw invalidPage();
        for (const row of page) {
          if (!row || row.user_id !== userId) throw new Error('Supabase sync owner mismatch');
          if (typeof row.id !== 'string' || !row.id || row.id !== row.id.trim() || (cursor && row.id <= cursor)) {
            throw new Error('Supabase returned an invalid sync cursor');
          }
          cursor = row.id;
        }
        rows.push(...page);
        if (expected != null) {
          if (rows.length > expected || (!page.length && rows.length < expected)) throw invalidPage();
          if (rows.length === expected) {
            if (response.status === 206) throw invalidPage();
            return rows;
          }
        }
        promisedMore = response.status === 206 || expected != null;
        // A wildcard total can hide a smaller server-side page cap. Continue
        // until an empty page. Legacy endpoints without ranges use short pages.
        if (!promisedMore && (!page.length || (range == null && page.length < PULL_PAGE_SIZE))) return rows;
      }
    },

    async upsert(rows, options = {}) {
      if (!Array.isArray(rows) || rows.length === 0) return [];
      const requestUrl = new URL(endpoint(url, '/rest/v1/zos_records'));
      requestUrl.searchParams.set('on_conflict', 'user_id,entity_type,record_id');
      checkAbort(options.signal);
      const headers = await authHeaders();
      checkAbort(options.signal);
      const response = await fetchImpl(requestUrl.toString(), {
        method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(rows),
        signal: options.signal,
      });
      checkAbort(options.signal);
      return parseResponse(response, options.signal);
    },
  };
}
