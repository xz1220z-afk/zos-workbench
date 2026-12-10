const PULL_PAGE_SIZE = 500;

function required(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function endpoint(baseUrl, path) {
  return new URL(path, `${baseUrl.replace(/\/$/, '')}/`).toString();
}

async function parseResponse(response) {
  if (!response.ok) throw new Error(`Supabase request failed (${response.status})`);
  const body = await response.text();
  return body ? JSON.parse(body) : [];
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
      while (true) {
        if (cursor) requestUrl.searchParams.set('id', `gt.${cursor}`);
        const response = await fetchImpl(requestUrl.toString(), { headers: await authHeaders(), signal: options.signal });
        const page = await parseResponse(response);
        if (!Array.isArray(page)) throw new Error('Supabase returned an invalid sync page');
        rows.push(...page);
        const range = response.headers.get('content-range')?.match(/^(\d+)-(\d+)\/(\d+)$/);
        const more = page.length && (page.length >= PULL_PAGE_SIZE || response.status === 206
          || (range && Number(range[2]) + 1 < Number(range[3])));
        if (!more) return rows;
        const next = page.at(-1)?.id;
        if (typeof next !== 'string' || !next || (cursor && next <= cursor)) {
          throw new Error('Supabase returned an invalid sync cursor');
        }
        cursor = next;
      }
    },

    async upsert(rows, options = {}) {
      if (!Array.isArray(rows) || rows.length === 0) return [];
      const requestUrl = new URL(endpoint(url, '/rest/v1/zos_records'));
      requestUrl.searchParams.set('on_conflict', 'user_id,entity_type,record_id');
      const response = await fetchImpl(requestUrl.toString(), {
        method: 'POST',
        headers: { ...(await authHeaders()), 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(rows),
        signal: options.signal,
      });
      return parseResponse(response);
    },
  };
}
