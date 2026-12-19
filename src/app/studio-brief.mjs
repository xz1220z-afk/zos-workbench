import { partitionDecisions } from './decision-center.mjs?v=2.12.10';
import { DECISION_SOURCES, homeSourcesUnverified } from './homepage-presence.mjs?v=2.12.10';
import { overdueDeadline } from './views/task-view.mjs?v=2.12.10';
import { humanText } from './value-utils.mjs?v=2.12.10';

const DAY = 86400000;
const REFRESH_TTL = 30 * 60000;
const BEIJING_OFFSET = 8 * 3600000;
const DESTINATIONS = {
  decision: ['decisions', '查看决策'], task: ['tasks', '查看任务'], risk: ['risk', '查看风险'],
  calendar_conflict: ['calendar', '查看今日日程'], intelligence: ['intelligence', '阅读情报'], action: ['today', '查看行动'],
};
const CLOSED = new Set(['done', 'completed', 'cancelled', 'canceled', 'resolved', 'closed', 'archived', 'deleted', 'dismissed', 'ignored']);
const INVALID = new Set(['stale', 'cached', 'failed', 'error', 'pending_sync', 'historical_snapshot', 'validation_failed', 'conflict', 'offline', 'authentication_required']);
const rows = value => Array.isArray(value) ? value.filter(Boolean) : [];
const active = item => !CLOSED.has(item.status) && !item.completed && !item.completedAt && !item.deletedAt
  && !item.localOnly && !item.agentContext?.localOnly && item.agentContext?.agentId !== 'REL-001'
  && item.privacy !== 'private' && item.company !== 'life' && item.source !== 'private_busy' && !item.verificationReason;

function timestamp(value) {
  if (typeof value === 'number') return new Date(value).getTime();
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(value)) return NaN;
  const day = value.slice(0, 10);
  const start = Date.parse(day);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== day) return NaN;
  if (value === day) return start - BEIJING_OFFSET + DAY - 1;
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : value + '+08:00');
}

function localStamp(ms) {
  return Number.isFinite(ms) ? new Date(ms + BEIJING_OFFSET).toISOString() : '';
}

function latestRows(list) {
  const unique = new Map();
  for (const row of rows(list)) {
    if (!row.id) continue;
    const old = unique.get(row.id);
    if (!old || !Number.isFinite(timestamp(old.updatedAt)) || timestamp(row.updatedAt) >= timestamp(old.updatedAt)) {
      unique.set(row.id, row);
    }
  }
  return [...unique.values()];
}

function deadline(item, date) {
  const raw = humanText(item.dueAt || item.dueDate);
  const ms = timestamp(raw);
  const local = localStamp(ms);
  const day = local.slice(0, 10);
  const untimed = item.allDay || raw?.length === 10 || (item.dueDate && local.slice(11) === '23:59:59.999Z');
  const time = untimed ? '' : local.slice(11, 16);
  const label = day && day < date ? '已逾期' : day && day === date
    ? (time ? '今天 ' + time + ' 截止' : '今天截止') : '';
  return { day, at: day ? raw : null, ms: day ? ms : Infinity, label };
}

function unavailableSources(model, now) {
  const sources = [...DECISION_SOURCES, 'calendar', 'intelligence'];
  const status = model.autoRefresh;
  // In a partial round the previous complete success can be much older.
  const lastRead = timestamp(status?.phase === 'partial' ? status.lastAttemptAt : status?.lastSuccessAt);
  if (now - lastRead >= REFRESH_TTL || lastRead > now) return new Set(sources);
  return new Set(sources.filter(source => {
    const data = model.sources?.[source];
    return homeSourcesUnverified(model, source) || data?.safeCode
      || [data?.state, data?.health?.state, data?.dataStatus?.state, data?.dataStatus?.validation].some(value => INVALID.has(value))
      || rows(model.health).some(h => h.source === source && INVALID.has(h.state))
      || (source === 'intelligence' && model.intelligenceState && !['ready', 'synced', 'empty'].includes(model.intelligenceState));
  }));
}

function summarize(items) {
  const labels = { decision: '项决策', task: '项任务', risk: '项风险', calendar_conflict: '处日程冲突', intelligence: '条情报', action: '项行动' };
  const counts = new Map();
  for (const { sourceType } of items) counts.set(sourceType, (counts.get(sourceType) || 0) + 1);
  return [...counts].map(([key, n]) => n + ' ' + labels[key]).join(' · ');
}

// Recompute from the visible collections. A saved Top 3 can outlive a decision,
// a deleted task, or the Beijing day on which it was generated.
export function buildMorningBrief(model = {}) {
  const now = timestamp(model.runNow);
  const date = (localStamp(timestamp(model.today)) || localStamp(now)).slice(0, 10);
  const unavailable = unavailableSources(model, now);
  const candidates = [];
  const decisions = latestRows(model.decisions ?? model.decisionQueues?.ceo);
  const businessReady = row => {
    const source = [row.source, row.company].find(key => DECISION_SOURCES.includes(key));
    return source ? !unavailable.has(source) : !DECISION_SOURCES.some(key => unavailable.has(key));
  };

  function add(row, sourceType, rank, reason, extra = {}, due = deadline(row, date)) {
    const id = humanText(row.id);
    const title = humanText(row.factSummary) || humanText(row.title);
    if (!id || !title || !active(row)) return;
    const [page, action] = DESTINATIONS[sourceType];
    const label = [reason, due.label].filter(Boolean).join(' · ');
    const item = {
      sourceType, sourceId: id, title, reason: label, page, action, company: row.company || row.source || '',
      recommendedAction: humanText(row.recommendedAction), dueAt: due.at, ...extra,
    };
    candidates.push({ item, rank, time: due.ms, priority: row.severity === 'high' ? 4 : Number(row.priority) || 0 });
  }

  if (!unavailable.has('sync')) {
    for (const row of partitionDecisions(decisions).ceo) {
      if (businessReady(row)) add(row, 'decision', 0, row.severity === 'high' ? '优先决策' : '待你决定', { decisionId: row.id });
    }
    for (const row of latestRows(model.tasks)) {
      const due = deadline(row, date);
      if (due.day && date && due.day > date) continue;
      if (!due.day && row.startAt && localStamp(timestamp(row.startAt)).slice(0, 10) > date) continue;
      const missedTime = due.day === date && overdueDeadline(row, date, model.runNow);
      const reason = missedTime ? '已逾期' : due.label ? '' : '待推进';
      add(row, 'task', due.label ? 1 : 5, reason, { taskId: row.id }, due);
    }
    for (const row of latestRows(model.businessExceptions)) {
      if (businessReady(row) && row.decisionScope !== 'owner' && row.requiresCeoDecision !== false) {
        add(row, 'risk', row.severity === 'high' ? 2 : 4, row.severity === 'high' ? '高风险' : '经营风险');
      }
    }
    if (!unavailable.has('calendar')) {
      // The conflict engine emits pairs of IDs, not safe public event titles.
      const ends = new Map(rows(model.calendar).map(event => [event.id, timestamp(event.endAt)]));
      for (const conflict of rows(model.calendarConflicts)) {
        const start = timestamp(conflict.startAt);
        const stamp = localStamp(start);
        if (!date || stamp.slice(0, 10) !== date) continue;
        const limits = [timestamp(conflict.endAt), ...rows(conflict.ids).map(id => ends.get(id))].filter(Number.isFinite);
        if (Math.min(...limits) <= now || (!limits.length && start < now)) continue;
        add({ id: 'conflict-' + start, title: '调整 ' + stamp.slice(11, 16) + ' 的重叠日程' },
          'calendar_conflict', 1, '时间冲突', { date }, { ms: start, at: conflict.startAt });
      }
    }
    // Pre-hydration and legacy snapshots may contain titles but no backing
    // collection. An explicitly empty task collection is authoritative.
    if (!Array.isArray(model.tasks)) {
      for (const row of rows(model.todayTop3)) {
        if (row.sourceType && row.sourceType !== 'task') continue;
        const id = row.sourceId || row.id;
        const isTask = row.sourceType === 'task';
        add({ ...row, id }, isTask ? 'task' : 'action', 5, humanText(row.reason, '待推进'), isTask ? { taskId: id } : {});
      }
    }
  }
  if (!unavailable.has('intelligence')) {
    const cutoff = Number.isFinite(now) ? now : timestamp(date);
    for (const row of rows(model.mustRead)) {
      const published = timestamp(row.publishedAt || row.capturedAt);
      if (row.status && row.status !== 'candidate') continue;
      if (!(Number(row.score) >= 80 && published <= cutoff && published >= cutoff - 3 * DAY)) continue;
      add({ ...row, id: row.externalId || row.id, factSummary: null }, 'intelligence', 6, '高相关情报');
    }
  }

  // Keep the most pressing decision first. Let scheduled work and high risks
  // surface before additional decisions fill all three positions.
  const compare = (a, b) => a.rank - b.rank || a.time - b.time || b.priority - a.priority;
  candidates.sort(compare);
  for (const candidate of candidates.slice(1)) if (candidate.rank === 0) candidate.rank = 3;
  const seen = new Set();
  const items = [];
  for (const { item } of candidates.sort(compare)) {
    const key = item.sourceType + ':' + item.sourceId;
    const title = item.title.replace(/\s+/g, '').toLowerCase();
    if (seen.has(key) || seen.has(title)) continue;
    seen.add(key);
    seen.add(title);
    items.push(item);
    if (items.length === 3) break;
  }
  const hasCollections = [model.decisions, model.tasks, model.businessExceptions, model.calendarConflicts, model.mustRead].some(Array.isArray);
  const pending = unavailable.size > 0 || (!items.length && (!date || !hasCollections));
  const state = items.length ? (pending ? 'partial' : 'ready') : (pending ? 'unverified' : 'empty');
  const summary = items.length ? summarize(items) + (pending ? ' · 部分来源待核验' : '')
    : pending ? '今日数据待核验' : '暂无需要优先处理的事项';
  return { date, summary, items, state };
}
