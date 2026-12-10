const SOURCES = ['wanjia', 'huahuo', 'lingli', 'projects'];

export function buildCachedBusinessPayload(rows, requestedSource = 'all', nowMs = Date.now()) {
  const required = requestedSource === 'all' ? SOURCES : [requestedSource];
  const bySource = new Map((Array.isArray(rows) ? rows : []).map((row) => [row?.source, row]));
  const selected = required.map((source) => bySource.get(source));
  if (selected.some((row) => {
    if (!row || row.payload?.mode !== 'read_only') return true;
    const fetched = Date.parse(row.fetched_at);
    const expires = Date.parse(row.expires_at);
    return !Number.isFinite(fetched) || !Number.isFinite(expires) || fetched >= expires || expires <= nowMs;
  })) return null;
  const payload = {};
  for (const row of selected) payload[row.source] = structuredClone(row.payload);
  const fetchedAt = selected.map((row) => row.fetched_at).filter(Boolean).sort().at(0) || null;
  payload.meta = { mode: 'read_only', contractVersion: '1.6', fetchedAt, cache: 'cloud' };
  return payload;
}
