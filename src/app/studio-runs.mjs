import { resultPeriods } from './live-monitor.mjs?v=2.15.2';
import { homeAppearsOffline } from './homepage-presence.mjs?v=2.15.2';
import { AGENT_CATALOG } from './agent-workbench.mjs?v=2.15.2';
import { formatBeijingReadTime } from './value-utils.mjs?v=2.15.2';
import { escapeHtml } from './views/view-utils.mjs?v=2.15.2';

// Use the same freshness window as the workbench's foreground refresh controller.
// Only a dated run report describes execution. Agent identities and task archives do not.
const REPORT_TTL = 30 * 60_000;
const LABELS = {
  all: '全部', waiting: '待我确认', active: '执行中', failed: '失败',
  completed: '已完成', draft: '未执行', unknown: '待核验',
};
const GROUPS = {
  waiting: ['awaiting_approval', 'preview_required', 'pending_confirmation', 'awaiting_confirmation'],
  active: ['running', 'executing', 'answering', 'routing', 'analyzing'],
  failed: ['failed', 'error'],
  completed: ['completed', 'result_ready', 'answered'],
  draft: ['draft', 'planned', 'queued'],
};
const FAILURE = {
  source_timeout: '读取来源超时。请检查连接后再处理。',
  authentication_required: '登录已过期。请重新登录。',
  feishu_permission_denied: '飞书读取权限待检查。',
  feishu_auth_failed: '飞书应用认证失败，请核对应用配置。',
  feishu_configuration_missing: '飞书来源配置待检查。',
  feishu_resource_not_found: '未找到目标表，请核对可见范围。',
  feishu_field_mismatch: '飞书字段映射待检查。',
  source_validation_failed: '来源数据未通过校验。',
};
const PAGE_SIZE = 30;
const INITIAL = 6;
const rows = input => Array.isArray(input) ? input : [];

function token(value) {
  return typeof value === 'string' && /^[a-z0-9_.:@-]{1,128}$/i.test(value) ? value : '';
}

function privateRecord(item = {}) {
  return item?.private === true || item?.localOnly === true || String(item?.agentId).trim().toUpperCase() === 'REL-001'
    || [item?.privacy, item?.confidentiality].some(v => String(v).trim().toLowerCase() === 'private');
}

// Only display short, plain summaries. Never draw from the raw log, input or error payload.
export function runText(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text || /[\\/]|\b(?:bearer|authorization|api[_-]?key|secret|password|(?:access[_-]?|refresh[_-]?)?token)\b|%2f|%5c/i.test(text)) return fallback;
  return text.length > 120 ? text.slice(0, 119) + '…' : text;
}

function registry(model) {
  const directory = new Map();
  for (const agent of [...AGENT_CATALOG, ...rows(model.agentOsAgents),
    ...Object.values(model.agentOsOverview?.categories || {}).flat(), ...rows(model.agentOsIndex?.agents)]) {
    const id = token(agent?.agentId || agent?.id).toUpperCase();
    if (id && !privateRecord(directory.get(id))) directory.set(id, agent);
  }
  return directory;
}

function reportTime(run) {
  const stamp = run.updatedAt || run.completedAt || run.startedAt || run.submittedAt || run.createdAt;
  // Calendar dates and timestamps without a zone cannot prove current execution.
  return typeof stamp === 'string' && /T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(stamp) ? Date.parse(stamp) : NaN;
}

function latestReports(runs) {
  const result = new Map();
  for (const [index, run] of runs.entries()) {
    if (!run || typeof run !== 'object' || Array.isArray(run) || !Object.keys(run).length) continue;
    const id = token(run.id);
    const key = id || index;
    const time = reportTime(run);
    const previous = result.get(key);
    if (previous && (previous.time || 0) > (time || 0)) continue;
    result.set(key, { id, run, time, index });
  }
  return [...result.values()];
}

function describe({run, id, time, index}, directory, now, offline) {
  const agentId = token(run.agentId);
  const identity = directory.get(agentId.toUpperCase());
  const hidden = privateRecord(run) || privateRecord(identity);
  const phase = token(run.status || run.phase).toLowerCase();
  let status = Object.keys(GROUPS).find(key => GROUPS[key].includes(phase)) || 'unknown';
  const validTime = Number.isFinite(time) && time <= now;
  const archived = Boolean(run.archivedAt || run.archived || run.deletedAt || run.source === 'archive');
  const stale = !validTime || now - time >= REPORT_TTL;
  if (status === 'active' && (offline || stale || !id || !agentId || run.completedAt || !run.updatedAt && !run.startedAt)) status = 'unknown';
  if ((archived && status !== 'completed') || (Number.isFinite(time) && time > now)) status = 'unknown';
  const updatedAt = validTime ? new Date(time).toISOString() : null;
  const approved = status === 'completed' && run.approval?.scope === 'draft_only';
  const progress = !hidden && status === 'active' && Number.isFinite(run.progress)
    && run.progress >= 0 && run.progress <= 100 ? run.progress : null;
  const start = reportTime({startedAt:run.startedAt});
  const end = reportTime({updatedAt:run.completedAt || run.failedAt || run.updatedAt});
  const outcome = id && !hidden && !approved && !archived && ['completed','failed'].includes(status)
    && end > 0 && end <= now;
  const details = {
    waiting: phase === 'awaiting_approval' ? '请审核草稿。确认后不会对外发送。' : '等待人工确认，请查看原任务。',
    active: runText(run.progressLabel, progress == null ? '已报告执行，具体进度待更新。' : '当前进度'),
    failed: Object.hasOwn(FAILURE, run.safeCode) ? FAILURE[run.safeCode] : '执行失败，请核对任务记录。',
    completed: approved ? '草稿审核通过，未执行外部操作。' : runText(run.outputSummary, '暂无结果摘要。'),
    draft: phase === 'queued' ? '已排队，等待执行。' : phase === 'planned' ? '已计划，尚未执行。' : '草稿尚未提交审核。',
    unknown: archived ? '历史记录，当前状态待核验。'
      : !validTime ? '上报时间待核验。'
      : offline ? '当前仅有缓存，等待重新核验。'
      : GROUPS.active.includes(phase) && stale ? '超过 30 分钟未上报，当前进度待核验。' : '缺少可核验的运行状态。',
  };
  return {
    outcomeAt: outcome ? end : null,
    durationMs: outcome && Number.isSafeInteger(run.durationMs) && run.durationMs >= 0 ? run.durationMs
      : outcome && start > 0 && start <= end && (run.completedAt || run.failedAt) ? end-start : null,
    id: id || 'unverified-' + index, agentId, status, progress,
    agentName: hidden ? '私密 Agent' : runText(identity?.name, runText(run.agentName, agentId || '执行人待核验')),
    title: hidden ? '私密任务' : runText(run.objective || run.title, '任务摘要待补充'),
    statusLabel: approved ? '已审核' : LABELS[status],
    detail: hidden ? '私密任务仅显示状态。' : details[status],
    updatedAt,
    timeLabel: validTime ? formatBeijingReadTime(updatedAt).replace('（北京时间）', '') : '时间待核验',
    canSubmit: !!id && !hidden && phase === 'draft' && status === 'draft',
    canApprove: !!id && !hidden && phase === 'awaiting_approval' && status === 'waiting',
    canDelete: !!id && !hidden && !archived,
  };
}

export function buildRunBoard(model = {}) {
  const reports = latestReports(rows(model.agentRuns));
  const now = new Date(model.runNow ?? Date.now()).getTime();
  const phase = model.autoRefresh?.phase;
  const offline = homeAppearsOffline(model) || ['authentication_required', 'stale'].includes(phase) ||
    rows(model.autoRefresh?.failed).some(entry => entry?.source === 'sync' || entry?.source === 'all');
  const directory = registry(model);
  const items = reports.map(entry => describe(entry, directory, now, offline));
  const counts = { waiting: 0, active: 0, failed: 0, completed: 0, draft: 0, unknown: 0 };
  const order = Object.keys(counts);
  items.sort((left, right) => order.indexOf(left.status) - order.indexOf(right.status)
    || (right.updatedAt || '').localeCompare(left.updatedAt || ''));
  for (const item of items) counts[item.status] += 1;
  return { items, known: items.length > 0, total: items.length, ...counts };
}

function runRow(item) {
  const id = escapeHtml(item.id);
  const label = escapeHtml(item.statusLabel);
  const action = item.canSubmit ? `<button type="button" data-agent-submit="${id}">提交审核</button>`
    : item.canApprove ? `<button type="button" data-agent-approve="${id}">确认已审核</button>` : '';
  const progress = item.progress == null ? '' : `<span class="run-meter"><progress aria-label="执行进度" max="100" value="${item.progress}"></progress>${item.progress}%</span>`;
  return `<article class="run-line" data-run-item="${id}" data-run-state="${item.status}" tabindex="-1">
    <div class="run-owner"><span>${label}</span><strong>${escapeHtml(item.agentName)}</strong></div>
    <div class="run-context"><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.detail)}${progress}</p></div>
    <div class="run-actions">${item.updatedAt ? `<time datetime="${item.updatedAt}">${item.timeLabel}</time>` : '<span>时间待核验</span>'}
      ${action}${item.canDelete ? `<details><summary aria-label="更多记录操作">•••</summary><button type="button" data-agent-run-delete="${id}">删除记录</button></details>` : ''}</div>
  </article>`;
}

function runEvidence(board, now) {
  const periods = resultPeriods(board.items.filter(item => item.outcomeAt).map(item =>
    ({at:item.outcomeAt,result:item.status,durationMs:item.durationMs})),now);
  return `<details class="z15-evidence"><summary>成果与耗时 · 按执行记录</summary>
    <div class="z15-periods">${periods.map(p => {
      const duration = p.meanMs == null ? '耗时待核验' : '平均耗时 '+(p.meanMs<1000 ? p.meanMs+' 毫秒' : (p.meanMs/1000).toFixed(1)+' 秒')+'（'+p.durationCount+' 条）';
      const rate = p.total ? '记录成功率 '+(100*p.completed/p.total).toFixed(1)+'%' : '成功率待核验';
      return `<article class="z15-period"><strong>${p.label}</strong>
        <p>${p.total ? '完成 '+p.completed+' · 失败 '+p.failed : '暂无可核对的结果'}</p>
        <small>${rate} · ${duration}</small></article>`;
    }).join('')}</div><p class="z15-note">按已记录的完成与失败计算，同一任务只计最新结果。草稿审核和私密记录不计入。</p></details>`;
}

export function renderRunBoard(model = {}, filter = 'all', board = buildRunBoard(model)) {
  const current = Object.hasOwn(LABELS, filter) ? filter : 'all';
  const matching = board.items.filter(item => current === 'all' || item.status === current);
  const selected = matching.findIndex(item => item.id === model.runTarget);
  const lastPage = Math.max(0, Math.ceil(matching.length / PAGE_SIZE) - 1);
  const page = selected >= 0 ? Math.floor(selected / PAGE_SIZE)
    : Math.max(0, Math.min(lastPage, Math.floor(Number(model.runPage)) || 0));
  const visible = matching.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const more = matching.length - (page + 1) * PAGE_SIZE;
  const filters = Object.entries(LABELS).map(([value, title]) => {
    const count = value === 'all' ? board.total : board[value];
    return count || current === value ? `<button type="button" data-run-filter="${value}" aria-pressed="${current === value}">${title}<b>${count}</b></button>` : '';
  }).join('');
  return `<section id="studio-runs" class="studio-runs" aria-labelledby="run-board-title" tabindex="-1">
    <header><h3 id="run-board-title">Agent 工作状态</h3><small>执行记录与审批链</small></header>
    ${board.known ? `<div class="agent-outcomes"><div class="agent-outcome" data-tone="wait"><span>待我确认</span><b>${board.waiting}</b><small>查看原任务</small></div><div class="agent-outcome" data-tone="warn"><span>执行失败</span><b>${board.failed}</b><small>经办 Agent 复核</small></div><div class="agent-outcome" data-tone="ok"><span>已完成</span><b>${board.completed}</b><small>查看结果摘要</small></div></div>` : ''}
    ${board.known ? runEvidence(board,new Date(model.runNow ?? Date.now()).getTime()) : ''}
    ${board.known ? `<div class="run-filters" role="group" aria-label="筛选运行状态">${filters}</div>
      <div class="run-body">${visible.slice(0, INITIAL).map(runRow).join('')}
      ${!visible.length ? '<p class="run-empty">此分类暂无记录。</p>' : ''}
      ${visible.length > INITIAL ? `<details class="run-rest"${selected >= 0 && selected % PAGE_SIZE >= INITIAL ? ' open' : ''}><summary>本页其余 ${visible.length - INITIAL} 条记录</summary>${visible.slice(INITIAL).map(runRow).join('')}</details>` : ''}</div>
      ${lastPage ? `<div class="run-pages">${page ? `<button type="button" data-run-page="${page-1}">上一页</button>` : ''}<span>第 ${page + 1} / ${lastPage+1} 页</span>${more > 0 ? `<button type="button" data-run-page="${page+1}">下一页 · 还有 ${more} 条</button>` : ''}</div>` : ''}
      <footer>按工作台记录显示 · 北京时间 · 执行中超过 30 分钟未更新将标为待核验</footer>`
      : '<p class="run-empty">暂无运行记录。收到执行状态或审核请求后会显示在这里。</p>'}
  </section>`;
}
