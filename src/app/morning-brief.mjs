// Read-only industry brief. Do not use discovery, capture or edit time as publication evidence.
const DAY = 86400000;
const BEIJING = 8 * 3600000;
const THRESHOLD = 75;
const GROUPS = [
  ['ceo', 'CEO'], ['wanjia', '万嘉'], ['huahuo', '花火'], ['lingli', '玲丽'],
];
const TRUST = { high: 3, medium: 2, low: 1 };

export function instant(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{10}(?:\d{3})?$/.test(value))) {
    const n = Number(value);
    if (!Number.isSafeInteger(n)) return NaN;
    return new Date(n < 1e10 ? n * 1000 : n).getTime();
  }
  if (typeof value !== 'string') return NaN;
  const parts = value.trim().match(/^(\d{4}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?)(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!parts) return NaN;
  const [, day, time, offset] = parts;
  // Date.parse alone normalizes impossible calendar dates into the following month.
  const midnight = Date.parse(day);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(day + 'T' + time + (offset || '+08:00'));
}

export function plain(value) {
  if (typeof value !== 'string') return '';
  return value.slice(0, 4096)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s]+/gi, ' ').replace(/[\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/gu, ' ').trim();
}

function excerpt(value, limit) {
  const chars = Array.from(value);
  return chars.length <= limit ? value : chars.slice(0, limit - 1).join('').trimEnd() + '…';
}

function cleanLink(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim()) || value.length > 2048) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/token|password|secret|signature|api[_-]?key|^auth$|^sig$/i.test(key)) return '';
      if (/^(?:utm_.*|fbclid|gclid|spm|trk|ref_src)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.href.length <= 768 ? url.href : '';
  } catch { return ''; }
}

function companyIds(raw) {
  const labels = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,，、|/]+/u) : [];
  const keys = new Set(labels.filter(value => typeof value === 'string').map(value => value.trim().toLowerCase()));
  const ids = GROUPS.filter(([id, label]) => keys.has(id) || keys.has(label)).map(([id]) => id);
  return ids.length ? ids : ['ceo'];
}

export function candidate(input, end, exclusiveStart, windowMs = DAY) {
  if (!input || input.status === 'ignored' || input.deletedAt || input.deleted_at || input.privacy === 'private') return null;
  const at = instant(input.publishedAt ?? input.published_at);
  if (!(at > 0 && (exclusiveStart ? at > end - windowMs : at >= end - windowMs) && at <= end)) return null;
  const id = input.externalId ?? input.external_id ?? input.id;
  if (typeof id !== 'string' || !id.trim() || id.length > 180 || /[<>\s]|:\/\//.test(id)) return null;
  const title = plain(input.title);
  if (!title) return null;
  const sourceUrl = cleanLink(input.sourceUrl ?? input.source_url);
  const titleKey = title.normalize('NFKC').toLowerCase().replace(/\s+/gu, '').replace(/[。.!！?？]+$/u, '');
  const keys = ['id:' + id];
  if (titleKey) keys.push('title:' + titleKey);
  if (sourceUrl) keys.push('url:' + sourceUrl.replace(/^https?:\/\//, '').replace(/\/(?=\?|$)/, ''));
  const score = typeof input.score === 'string' && /^\d+(?:\.\d+)?$/.test(input.score.trim()) ? Number(input.score) : input.score;
  return {
    keys, at, input, id, title, sourceUrl,
    score: Number.isFinite(score) && score >= 0 && score <= 100 ? score : null,
    credibility: typeof input.credibility === 'string' && Object.hasOwn(TRUST, input.credibility) ? input.credibility : 'medium',
    companies: companyIds(input.relevantCompanies ?? input.relevant_companies),
  };
}

// A repost may link two otherwise separate clusters, e.g. matching the title
// of one item and URL of another. The best-ranked source represents the story.
export function deduplicate(rows) {
  rows.sort((a,b) => (b.score ?? -1) - (a.score ?? -1) || TRUST[b.credibility] - TRUST[a.credibility]
    || b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const leader = rows.map((_, i) => i);
  function root(i) {
    while (leader[i] !== i) {
      leader[i] = leader[leader[i]];
      i = leader[i];
    }
    return i;
  }
  const seen = new Map();
  rows.forEach(({keys}, i) => {
    for (const key of keys) {
      if (!seen.has(key)) seen.set(key, i);
      else {
        const a = root(i), b = root(seen.get(key));
        leader[Math.max(a,b)] = Math.min(a,b);
      }
    }
  });
  const stories = new Map();
  rows.forEach((row, i) => {
    const key = root(i);
    if (!stories.has(key)) stories.set(key, {...rows[key], groups:new Set()});
    for (const company of row.companies) stories.get(key).groups.add(company);
  });
  return [...stories.values()];
}

export function card({input, id, title, sourceUrl, at, score, groups, credibility}) {
  const fact = plain(input.factSummary ?? input.fact_summary);
  const action = plain(input.suggestedAction ?? input.suggested_action);
  return {
    externalId: id, title: excerpt(title, 56),
    sourceName: excerpt(plain(input.sourceName ?? input.source_name) || '来源待核验', 24),
    sourceUrl, publishedAt: new Date(at).toISOString(), score, credibility,
    relevantCompanies: GROUPS.map(([id])=>id).filter(id=>groups.has(id)),
    factSummary: excerpt(fact, 72), suggestedAction: action === fact ? '' : excerpt(action, 48),
  };
}

// The issue date follows Shanghai time even on servers running UTC.
export function morningWindow(now) {
  const at = instant(now);
  if (!(at > DAY && at <= 8640000000000000 - BEIJING)) return null;
  const day = new Date(at + BEIJING).toISOString().slice(0,10);
  const cutoff = Date.parse(day + 'T07:30:00+08:00');
  return {day, cutoff, start: new Date(cutoff - DAY).toISOString(),
    end: new Date(cutoff).toISOString(), due: at >= cutoff};
}

export function buildMorningBrief(items, { now, exclusiveStart = false } = {}) {
  const end = instant(now);
  const clock = end > DAY && end <= 8640000000000000 - BEIJING;
  const verified = clock && Array.isArray(items);
  const stories = verified ? deduplicate(items.map(item => candidate(item, end, exclusiveStart)).filter(Boolean)) : [];
  const high = stories.filter(row => row.score >= THRESHOLD);
  const total = high.length;
  const groups = GROUPS.map(([id,label]) => {
    const group = high.filter(row => row.groups.has(id));
    return {id, label, count: group.length, items: group.slice(0, 3).map(card)};
  });
  const summary = !clock ? '当前时间待核验，暂时无法生成晨报。'
    : !verified ? '情报来源待核验，暂时无法生成晨报。'
    : !stories.length ? '近 24 小时暂无发布时间可核验的情报。'
    : !total ? '近 24 小时暂无达到 75 分的情报。'
    : '近 24 小时共 ' + stories.length + ' 条情报，其中 ' + total + ' 条达到 75 分。';
  return {
    state: !verified ? 'unverified' : total ? 'ready' : 'empty',
    date: clock ? new Date(end + BEIJING).toISOString().slice(0, 10) : null,
    windowStart: clock ? new Date(end - DAY).toISOString() : null,
    windowEnd: clock ? new Date(end).toISOString() : null,
    threshold: THRESHOLD, recentCount: stories.length, total, items: high.slice(0, 6).map(card), more: high.slice(6).map(card), groups, summary,
  };
}
