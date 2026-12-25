import { liveSummary } from './live-monitor.mjs?v=2.15.2';
import { operatingRisks, activityWatch, deliveryWatch } from './executive-facts.mjs?v=2.15.2';
import { formatBeijingReadTime } from './value-utils.mjs?v=2.15.2';
import { homeAppearsOffline } from './homepage-presence.mjs?v=2.15.2';
import { escapeHtml } from './views/view-utils.mjs?v=2.15.2';
import { overdueDeadline } from './views/task-view.mjs?v=2.15.2';
import { buildRunBoard } from './studio-runs.mjs?v=2.15.2';

const CATEGORIES = { all: '全部', business:'经营', data: '来源', tasks: '逾期', automation: '自动化', sync: '同步' };
const SEVERITY = { critical: '优先处理', warning: '需关注', waiting: '待核验' };
const PRIORITY = { critical: 0, warning: 1, waiting: 2 };
const SOURCES = {
  wanjia: '万嘉 ERP', huahuo: '花火 ERP', lingli: '玲丽 ERP', projects: '企业项目',
  calendar: '外部日历', intelligence: '行业情报', brain: '企业大脑', feishu_write: '飞书写入',
  all: '来源刷新', sync: '跨端同步',
};
const SOURCE_ISSUES = {
  feishu_auth_failed: ['critical', '飞书应用认证失败', '请核对数据源使用的飞书应用配置。'],
  feishu_field_mismatch: ['critical', '字段不匹配', '检查字段映射后再读取。'],
  feishu_permission_denied: ['critical', '读取权限不足', '请核对当前账号的飞书读取权限。'],
  feishu_resource_not_found: ['critical', '未找到目标表', '请核对数据表及当前账号可见范围。'],
  source_validation_failed: ['critical', '校验未通过', '先核对来源批次和字段，再使用汇总数据。'],
  source_timeout: ['warning', '连接超时', '本轮未能确认最新数据。'],
  source_stale: ['warning', '数据已过期', '请刷新后再核对当前数值。'],
  feishu_configuration_missing: ['waiting', '配置待核验', '当前未取得该来源的有效配置。'],
  source_partial: ['warning', '仅更新部分数据', '请核对缺少的来源。'],
  source_cached: ['waiting', '使用缓存', '当前显示上次读取的内容，最新情况待核验。'],
  preview_excluded: ['waiting', '快照未载入', '本机只读快照未包含这项数据。'],
  source_offline: ['warning', '连接中断', '本轮未读取到最新数据。'],
  owner_unverified: ['waiting', '身份待确认', '本人日历尚未核实，无法判断空闲时间。'],
  busy_only: ['waiting', '仅可查看忙闲', '读取完整日程需要日历权限。'],
  source_pending_sync: ['waiting', '等待同步', '尚无可核验的新批次。'],
  confirm: ['waiting', '等待确认', '请核对来源中的待确认操作。'],
  conflict: ['warning', '有冲突', '来源状态不一致，请核对后再继续。'],
  failed: ['critical', '读取失败', '请检查来源连接并重新读取。'],
  refresh_failed: ['critical', '未能完成', '请检查连接后重新读取。'],
  unverified: ['waiting', '待核验', '尚未确认最新数据。'],
};
const ALIASES = {
  validation_failed: 'source_validation_failed', pending_sync: 'source_pending_sync',
  stale: 'source_stale', cached: 'source_cached', partial: 'source_partial',
  pending_configuration: 'feishu_configuration_missing', source_refresh_failed: 'failed',
};
const SYNC = { page: 'health', section: 'studio-sync', action: '查看同步' };
const DATA = { page: 'health', section: 'studio-sources', action: '查看来源' };
const AGENT = { page: 'agent-workbench', action: '查看执行' };
const REMINDER = { page: 'health', section: 'studio-reminders', action: '查看排程' };
const rows = value => Array.isArray(value) ? value.filter(Boolean) : [];
const instant = value => typeof value === 'number' && Number.isFinite(value) ? value : Date.parse(value) || 0;
const validDay = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
  && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;

// Health may still reflect an earlier round. Only a check with a newer timestamp
// can clear a failed automatic read, for instance after a manual refresh.
function collectSources(model, add) {
  const auto = model.autoRefresh || {};
  const now = instant(model.runNow);
  const lastRead = instant(auto.phase === 'partial' ? auto.lastAttemptAt : auto.lastSuccessAt);
  const age = now && lastRead ? now - lastRead : null;
  // A read can succeed before its snapshot or sync step fails. Only a
  // later manual check can clear that round's failure.
  const attempt = Math.max(instant(auto.lastAttemptAt), instant(auto.lastCompletedAt));
  const succeeded = new Set(rows(auto.succeeded));
  const evidence = new Map();
  const problem = (key, code) => {
    if (!Object.hasOwn(SOURCES, key)) key = 'all';
    if (!evidence.has(key)) evidence.set(key, code || 'unverified');
  };
  const offline = homeAppearsOffline(model);
  const checking = auto.phase === 'refreshing';
  const failures = checking || offline ? [] : rows(auto.failed);
  for (const item of failures) problem(item.source, item.safeCode);
  const health = new Map();
  for (const item of rows(model.health)) {
    if (!Object.hasOwn(SOURCES, item.source)) continue;
    if (instant(health.get(item.source)?.checkedAt) <= instant(item.checkedAt)) health.set(item.source, item);
  }
  for (const [key, item] of health) {
    const newer = attempt && instant(item.checkedAt) > attempt;
    if (item.state === 'synced' && newer && instant(item.lastSuccessAt) > attempt) evidence.delete(key);
    if (succeeded.has(key) && !newer) continue;
    if (['failed', 'stale', 'conflict', 'confirm'].includes(item.state)) problem(key, item.safeCode || item.state);
  }
  for (const key of ['wanjia', 'huahuo', 'lingli', 'projects']) {
    const data = model.sources?.[key];
    const state = data?.dataStatus?.state;
    if (['validation_failed', 'pending_sync'].includes(state)) problem(key, state);
    else if (data?.dataStatus?.validation === 'failed') problem(key, 'source_validation_failed');
    else if (!succeeded.has(key) && data?.safeCode) problem(key, data.safeCode);
    else if (!succeeded.has(key) && ['failed', 'stale'].includes(data?.health?.state)) problem(key, data.health.safeCode || data.health.state);
  }
  for (const [key, state, readAt] of [
    ['calendar', model.externalCalendarState, model.externalCalendarFetchedAt],
    ['intelligence', model.intelligenceState, model.intelligenceFetchedAt],
  ]) {
    const newer = attempt && instant(readAt) > attempt;
    if (newer && state === 'synced') evidence.delete(key);
    if (succeeded.has(key) && !newer) continue;
    if (state === 'pending_configuration' && !(attempt || readAt)) continue;
    if (Object.hasOwn(SOURCE_ISSUES, state) || Object.hasOwn(ALIASES, state) || state === 'authentication_required') {
      problem(key, state);
    }
  }

  const denied = auto.phase === 'authentication_required' || [...evidence.values()].includes('authentication_required');
  if (denied) add({
    id: 'session', category: 'sync', severity: 'critical', title: '登录状态待恢复',
    detail: '请核对账号并重新登录，再继续同步。', page: 'settings', action: '查看账号',
  });
  if (offline) add({
    ...SYNC, id: 'offline', category: 'sync', severity: 'warning', title: '工作台当前离线',
    detail: '可继续查看本机记录，网络恢复后再核验更新。',
  });
  if (!offline && !denied && !checking) {
    if (age < 0) problem('all', 'unverified');
    else if (auto.phase === 'stale' || age >= 30 * 60_000) problem('all', 'source_stale');
  }
  if (auto.phase === 'partial' && !failures.length && !evidence.size && !offline && !denied) problem('all', 'source_partial');
  for (const [source, raw] of evidence) {
    if (source === 'sync' || raw === 'authentication_required' || checking || offline) continue;
    if (denied && (source === 'all' || !failures.some(item => item.source === source))) continue;
    const code = Object.hasOwn(ALIASES, raw) ? ALIASES[raw] : raw;
    const [severity, message, detail] = Object.hasOwn(SOURCE_ISSUES, code)
      ? SOURCE_ISSUES[code] : SOURCE_ISSUES.unverified;
    const target = source === 'calendar' ? { page: 'calendar', action: '查看日历' }
      : source === 'intelligence' ? { page: 'intelligence', action: '查看情报' } : DATA;
    const providers=source==='intelligence' ? model.intelligenceSources || {} : {};
    const affected=Object.entries({intelligence_aihot:'AI HOT',intelligence_public:'行业公开来源',intelligence_feishu:'飞书候选池',intelligence_cache:'私有缓存'})
      .filter(([key])=>['failed','partial'].includes(providers[key]?.state)).map(([,label])=>label);
    const reason=affected.length ? affected.join('、')+'未完整更新。其他可用来源继续供稿。' : detail;
    add({ ...target, id: 'source-' + source, source, category: 'data', severity,
      title: SOURCES[source] + ' · ' + message, detail:reason });
  }

  const history=rows(model.intelligenceSources?.intelligence_public?.providerHistory);
  if (!offline && !denied && !checking && now && history.length && !evidence.has('intelligence')) {
    const stale=history.every(r=>!(instant(r?.observed_at)>now-1800000 && instant(r?.observed_at)<=now));
    const failed=history.filter(r=>Number.isSafeInteger(r?.failure_count) && r.failure_count>=2 &&
      instant(r.observed_at)>now-1800000 && instant(r.observed_at)<=now).length;
    if (stale || failed) add({id:'source-intelligence',source:'intelligence',category:'data',severity:'warning',
      title: stale?'行业情报 · 巡检待核验':'行业情报 · '+failed+' 个渠道连续读取异常',
      detail:stale?'最近半小时没有新巡检记录。':'展开公开渠道巡检，核对受影响的来源与最近成功时间。',
      page:'intelligence',action:'查看情报'});
  }
  // A fresh cache receipt does not prove that the business date advanced.
  if (!checking && !offline && !denied && validDay(model.today)) {
    for (const key of ['wanjia', 'lingli']) {
      if (evidence.has(key)) continue;
      const day = model.sources?.[key]?.dataStatus?.dataDate;
      if (!validDay(day)) continue;
      const lag = (Date.parse(model.today) - Date.parse(day)) / 86400000;
      const daily = key === 'wanjia';
      // Allow the 08:45 D-1 export and two scheduled cache refreshes.
      if (daily ? lag < 2 || (lag === 2 && now < Date.parse(model.today + 'T09:15:00+08:00'))
                : day.slice(0,7) >= model.today.slice(0,7)) continue;
      add({ ...DATA, id:'source-' + key, source:key, category:'data', severity:'warning',
        title: SOURCES[key] + (daily ? ' · 昨日批次待核验' : ' · 本月实收待核验'),
        detail: daily ? '最新业务日为 ' + day + '。请依次核对林客导出、截图、下载、飞书回读和工作台刷新。'
          : '最近入账日期为 ' + day + '。请核对本月财务来源，实收暂不能按零计算。' });
    }
  }

  const reliability = model.reliability || {};
  const conflicts = Array.isArray(model.syncConflicts)
    ? rows(model.syncConflicts).filter(item => !item.resolvedAt && item.status !== 'resolved').length
    : Number.isInteger(reliability.conflicts) && reliability.conflicts > 0 ? reliability.conflicts : 0;
  const syncIssue = evidence.get('sync');
  const unresolved = conflicts > 0 || reliability.phase === 'needs-attention'
    || (syncIssue === 'sync_conflict' && reliability.phase !== 'conflict-resolved');
  if (unresolved) {
    add({ ...SYNC, id: 'conflict', category: 'sync', severity: 'critical', title: '跨端修改有冲突',
      detail: (conflicts ? conflicts + ' 条记录' : '记录') + '需要核对本机和云端版本。', action: '核对版本' });
  }
  const verified = auto.phase === 'idle' && lastRead > 0 && !evidence.size && !offline && !denied;
  if (offline || denied || checking || unresolved || syncIssue === 'sync_conflict') return verified;
  if (reliability.phase === 'retry-wait') {
    add({ ...SYNC, id: 'sync-retry', category: 'sync', severity: 'waiting', title: '跨端同步等待重试',
      detail: '上次未完成，已安排自动重试。' });
  } else if (reliability.phase === 'failed' || syncIssue && !(attempt && instant(reliability.lastSuccessAt) > attempt)) {
    add({ ...SYNC, id: 'sync-error', category: 'sync', severity: 'warning', title: '跨端同步未完成',
      detail: '请核对连接和最近一次成功同步的时间。' });
  } else if (reliability.phase === 'offline' || reliability.pendingUploads > 0 && reliability.phase !== 'started') {
    add({ ...SYNC, id: 'sync-pending', category: 'sync', severity: 'waiting', title: '跨端同步待完成',
      detail: reliability.pendingUploads > 0 ? reliability.pendingUploads + ' 项本机变更等待上传。' : '当前尚未连上跨端服务。' });
  }
  return verified;
}

function collectTasks(model, add) {
  if (!validDay(model.today)) return;
  const tasks = new Map();
  const localOnly = new Set(rows(model.localAgentTasks).map(task => task.id));
  for (const task of [...rows(model.tasks), ...rows(model.localAgentTasks)]) {
    if (!task.id) continue;
    if (instant(tasks.get(task.id)?.updatedAt) <= instant(task.updatedAt)) tasks.set(task.id, task);
  }
  for (const task of tasks.values()) {
    const deadline = overdueDeadline(task, model.today, model.runNow);
    if (!deadline) continue;
    const day = deadline.slice(0, 10);
    const days = (Date.parse(model.today) - Date.parse(day)) / 86400000;
    const privateTask = localOnly.has(task.id) || task.privacy === 'private' || task.private || task.localOnly || task.agentContext?.localOnly
      || task.agentContext?.agentId === 'REL-001' || task.company === 'life';
    add({ category: 'tasks', severity: 'warning', id: 'task-' + task.id, taskId: task.id, days,
      title: privateTask ? '私密任务' : String(task.title || '未命名任务'),
      detail: days ? '逾期 ' + days + ' 天 · 截止 ' + day : '已逾期 · 今天 ' + deadline.slice(11) + ' 截止', page: 'tasks', action: '查看任务' });
  }
}

function collectAutomation(model, board, add) {
  const state = model.reminderScheduleState;
  if (['schedule_failed', 'error', 'failed'].includes(state)) {
    add({ ...REMINDER, id: 'schedule', category: 'automation', severity: 'critical',
      title: '提醒排程失败', detail: '请检查设备订阅和云端排程。' });
  } else if (state === 'pending' || state === 'permission_required') {
    add({ ...REMINDER, id: 'schedule', category: 'automation', severity: 'waiting',
      title: '提醒排程待完成', detail: state === 'pending' ? '正在等待排程同步。' : '请核对设备的通知授权。' });
  }
  for (const run of board.items) {
    if (!['failed', 'waiting'].includes(run.status)) continue;
    const failed = run.status === 'failed';
    const status = run.statusLabel || (failed ? '执行失败' : '等待确认');
    add({ ...AGENT, id: 'agent-' + run.id, runId: run.id, runStatus: run.status,
      category: 'automation', severity: failed ? 'critical' : 'waiting',
      title: run.title || 'Agent 任务',
      detail: [status, run.agentName, run.timeLabel].filter(Boolean).join(' · '),
    });
  }
}

export function buildAlerts(model = {}) {
  const items = [];
  const add = item => items.push(item);
  const board = buildRunBoard(model);
  const complete = collectSources(model, add);
  collectTasks(model, add);
  for (const issue of operatingRisks(model)) add(issue);
  collectAutomation(model, board, add);
  const live = model.liveStatus ? liveSummary(model.liveStatus) : null;
  if (live) items.push(...live.issues);
  if (live?.reported) add({
    category:'automation', id:'codex-coverage', severity:'waiting', liveProvider:'codex',
    title:`Codex · ${live.reported} 项缺少执行回报`,
    detail:(live.related ? `其中 ${live.related} 项有同期会话完成记录。` : '')+'调度时间无法证明任务成功。',
    page:'agent-workbench', action:'查看任务', liveItem:'', liveFilter:'unreported',
  });
  items.sort((a, b) => PRIORITY[a.severity] - PRIORITY[b.severity] || (b.days || 0) - (a.days || 0));
  const counts = { all: items.length, data: 0, tasks: 0, automation: 0, sync: 0 };
  const severity = { critical: 0, warning: 0, waiting: 0 };
  for (const item of items) {
    counts[item.category]=(counts[item.category] || 0)+1;
    severity[item.severity]++;
  }
  const verified = {
    data: complete,
    tasks: Array.isArray(model.tasks) && validDay(model.today),
    sync: complete || model.reliability?.phase === 'complete',
    automation: live ? live.complete && !board.unknown : board.known && !board.unknown,
  };
  verified.all = Object.values(verified).every(Boolean);
  if (model.sources?.wanjia || model.sources?.huahuo || Array.isArray(model.projects)) {
    const watch=activityWatch(model);
    verified.business=complete && deliveryWatch(model).complete && Boolean(watch.covered && watch.covered===model.sources?.wanjia?.latestSnapshot?.records?.length);
    if (!verified.business) verified.all=false;
  }
  return { items, total: items.length, ...severity, counts, verified, live, known: Boolean(items.length) || verified.all };
}

function actionButton(item) {
  if (item.category==='business') {
    const link=item.source==='projects'?`data-exec-project="${escapeHtml(item.recordId)}"`
      : item.source==='huahuo'?`data-exec-record="huahuo" data-exec-id="${escapeHtml(item.recordId)}"`:item.id==='merchant-flags'?'data-exec-watch="flags"':'data-exec-watch';
    return `<button type="button" class="studio-alert-action" ${link}>${escapeHtml(item.action)}<span aria-hidden="true">›</span></button>`;
  }
  const target = item.liveProvider ? `data-page="agent-workbench" data-studio-jump="live-panel" data-studio-filter="${escapeHtml(item.liveFilter)}" data-live-source="${escapeHtml(item.liveProvider)}" data-live-target="${escapeHtml(item.liveItem)}"`
    : item.section ? `data-alert-section="${item.section}"`
    : item.taskId ? `data-alert-task="${escapeHtml(item.taskId)}"`
      : item.runStatus ? `data-page="agent-workbench" data-studio-jump="studio-runs" data-studio-filter="${item.runStatus}" data-alert-run="${escapeHtml(item.runId)}"`
        : `data-page="${item.page}"`;
  return `<button type="button" class="studio-alert-action" ${target} aria-label="${escapeHtml(item.action + '，' + item.title)}">${escapeHtml(item.action)}<span aria-hidden="true">›</span></button>`;
}

function alertRow(item) {
  return `<li class="studio-alert-row" data-alert-severity="${item.severity}">
    <span class="studio-alert-type">${SEVERITY[item.severity]}</span>
    <div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.detail)}</p></div>
    ${actionButton(item)}
  </li>`;
}

const incidentLabel = item => {
  const name=item.provider==='codex'?'Codex':'Hermes';
  return escapeHtml(item.label.startsWith(name+' · ')?item.label:name+' · '+item.label);
};
const shortTime = at => at ? formatBeijingReadTime(new Date(at).toISOString()).replace('（北京时间）','') : '时间待核验';
function liveNotes(model, result, active) {
  if (!result.live || !['all','automation'].includes(active)) return '';
  const {history,scheduled,paused,active: running,complete} = result.live;
  const time = model.liveStatus.fetchedAt;
  const tag = model.liveStatus.state==='loading' ? '状态读取中' : complete ? (model.liveRemote?'已读取 Mac 状态':'已读取本机状态') : '部分状态待核验';
  const read = time ? shortTime(time) : '';
  const details = [running && `${running} 项定时任务执行中`,scheduled!=null && `${scheduled} 项已排期`,
    paused!=null && `${paused} 项暂停`].filter(Boolean).join(' · ');
  const {receipts,notify,silent,hermesPaused,recurring,expired}=result.live;
  const route=(source,filter,label)=>`<button type="button" data-page="agent-workbench" data-studio-jump="live-panel"
    data-live-source="${source}" data-studio-filter="${filter}">${label} ›</button>`;
  const receiptLine = receipts ? `<div class="live-proof"><p>Codex 收到 ${receipts} 条心跳回报，${notify} 条请求通知，${silent} 条静默。</p>
    ${route('codex','receipts','查看回报')}</div>` : '';
  const pausedLine = hermesPaused ? `<div class="live-proof"><p>Hermes 暂停 ${hermesPaused} 项${recurring ? `，含 ${recurring} 项周期任务` : ''}${expired ? `，${expired} 项一次性预约已过期` : ''}。</p>
    ${route('hermes','paused','查看暂停依据')}</div>` : '';
  const historyList = history.length ? `<details class="live-incidents">
    <summary>历史异常 · ${history.length} 项<span>不计入当前故障</span></summary>
    <ul>${history.map(item=>`<li><div><strong>${incidentLabel(item)}</strong>
      <p>${item.lastResult==='delivery_failed'?'上次投递失败':'上次执行失败'} · ${shortTime(item.lastAt)}${item.status==='paused'?' · 现已暂停':''}</p></div>
      <button type="button" class="studio-alert-action" data-page="agent-workbench" data-studio-jump="live-panel"
        data-live-source="${item.provider}" data-studio-filter="history" data-live-target="${escapeHtml(item.key)}"
        aria-label="查看记录，${escapeHtml(item.label)}">查看记录<span aria-hidden="true">›</span></button></li>`).join('')}</ul>
    </details>` : '';
  return `<div class="live-coverage" aria-live="off">
      <div><strong>Codex · Hermes</strong><button type="button" data-page="agent-workbench" data-studio-jump="live-panel" data-studio-filter="all">查看运行状态 ›</button></div>
      <p>${tag}${read?' · '+read:''}</p>${details?`<p>${details}</p>`:''}
      ${receiptLine}${pausedLine}${historyList}
    </div>`;
}

// Local receipt history contains only end time and outcome, never the business payload.
export function refreshReceipts(storage, owner, now, status) {
  const key = 'zos_refresh_receipts_v1:' + owner;
  const t = instant(now);
  if (!owner || !t) return [];
  let log;
  try { log = JSON.parse(storage?.getItem?.(key) || '[]'); } catch { log = []; }
  const valid = at => Number.isSafeInteger(at) && at <= t && at > t - 604800000;
  const entries = new Map();
  if (Array.isArray(log)) for (const row of log) {
    if (Array.isArray(row) && valid(row[0]) && typeof row[1] === 'boolean') entries.set(row[0],row[1]);
  }
  const end = instant(status?.lastCompletedAt), start = instant(status?.lastAttemptAt);
  if (valid(end) && start > 0 && end >= start && ['idle','partial','offline'].includes(status?.phase)
      && (rows(status.failed).length || rows(status.succeeded).length)) {
    entries.set(end, status.phase === 'idle' && !rows(status.failed).length);
  }
  const saved = [...entries].sort((a,b)=>a[0]-b[0]).slice(-2500);
  if (status && end) try { storage?.setItem?.(key,JSON.stringify(saved)); } catch { /* storage unavailable */ }
  return saved;
}

function syncHealth(auto,now,history=[]) {
  const periods = [1,7].map(days=>{
    const sample = history.filter(([at])=>at<=now && at>now-days*86400000);
    const complete = sample.filter(([,ok])=>ok).length;
    return `<article class="z15-period"><strong>${days===1?'近 24 小时':'近 7 天'}</strong><p>${sample.length ? '完整读取 '+complete+' / '+sample.length+' 轮' : '暂无本机记录'}</p></article>`;
  }).join('');
  const started = instant(auto.lastAttemptAt);
  const finished = instant(auto.lastCompletedAt);
  const actual = started > 0 && finished >= started && finished <= now && finished <= 8640000000000000
    && ['partial','idle','stale'].includes(auto.phase);
  const sourceKeys = names => new Set(names.filter(key => Object.hasOwn(SOURCES,key) && key !== 'all'));
  const failed = sourceKeys(rows(auto.failed).map(entry => entry.source));
  const done = sourceKeys(rows(auto.succeeded));
  failed.forEach(key => done.delete(key));
  const total = done.size+failed.size;
  const stats = actual && total && !rows(auto.failed).some(entry => entry.source==='all')
    ? '本轮读取 '+done.size+' / '+total+' 成功' : auto.phase==='refreshing'?'正在刷新':'本轮结果待核验';
  const elapsed = actual ? '本轮耗时 '+((finished-started)/1000).toFixed(1)+' 秒' : '本轮耗时待核验';
  const next = instant(auto.nextRefreshAt);
  return `<div class="z15-sync-health"><strong>同步健康 · ${stats}</strong>
    <p>${actual ? '结束 '+shortTime(finished)+' · ' : ''}${elapsed}</p>
    <small>${now && next>now && next<=8640000000000000 ? '下次刷新 '+shortTime(next) : '下次时间待核验'}</small>
    <details class="z15-evidence"><summary>本机刷新历史</summary><div class="z15-periods">${periods}</div><small>仅统计本浏览器已记录的自动刷新，最多保留最近 7 天的 2,500 轮。完整读取不代表业务数据已更新。</small></details></div>`;
}

function syncProgress(model, active, result) {
  if (!['all','data','sync'].includes(active)) return '';
  const now = instant(model.runNow);
  const auto = model.autoRefresh || {};
  const step = (label, state, detail, tone = 'wait') =>
    `<div class="sync-step" data-tone="${tone}"><strong>${label}</strong><span class="sync-stage">${state}</span><small>${detail}</small></div>`;
  function read(key) {
    const source = model.sources?.[key] || {};
    const health = rows(model.health).filter(item => item.source === key)
      .sort((a,b) => instant(b.checkedAt) - instant(a.checkedAt))[0] || source.health;
    const at = instant(source.fetchedAt) || instant(health?.lastSuccessAt);
    const day = source.dataStatus?.dataDate;
    const count = key === 'wanjia' ? source.dataStatus?.latestRecordCount : health?.recordCount;
    const known = Number.isSafeInteger(count) && count >= 0;
    const issue = result.items.some(item => item.id === 'session' || item.source === key || item.source === 'all');
    const state = homeAppearsOffline(model) ? '离线' : auto.phase === 'refreshing' ? '读取中'
      : issue ? '需核查' : !at || !now || at > now || at > 8640000000000000 ? '待核验'
      : now-at >= 1800000 ? '读取已过期'
      : health?.state === 'synced' || rows(auto.succeeded).includes(key) ? '已读取' : '待核验';
    const detail = [validDay(day) ? '业务日 '+day : '业务日待核验',
      known ? count+' 条' : '数量待核验',
      at > 0 && at <= now && at <= 8640000000000000 ? '读取 '+shortTime(at) : '时间待核验'].join(' · ');
    return {day, count, known, state, detail, source};
  }
  const wj = read('wanjia');
  const proof = wj.source.syncProof || {};
  const same = validDay(wj.day) && validDay(model.today) && wj.day <= model.today && proof.day === wj.day && proof.matchingBatch === true;
  const evidence = (label, verified, owner, detail = '已核验') =>
    step(label, same && verified ? detail : '待核验', owner, same && verified ? 'ok' : 'wait');
  const checked = wj.known && wj.count > 0 && proof.verifiedTotal === wj.count;
  const sourceStep = (label, item) => step(label, item.state, item.detail,
    item.state === '已读取' ? 'ok' : item.state === '需核查' ? 'warn' : 'wait');
  const complete = same && checked && proof.scopeVerified === true && proof.screenIndex === true &&
    proof.fileVerified === true && wj.state === '已读取';
  return `<details class="sync-chain"${active === 'all' ? '' : ' open'}>
    <summary>业务同步 · 万嘉 ${complete ? '同批次已核验' : '同批次待核验'}</summary>
    ${syncHealth(auto,now,model.refreshHistory)}
    <div class="sync-grid">
      ${evidence('林客导出',proof.scopeVerified === true,'万嘉 · 核对主体和日期')}
      ${evidence('截图留证',proof.screenIndex === true,'采集端 · 核对截图')}
      ${evidence('文件下载',proof.fileVerified === true,'采集端 · 核对文件')}
      ${evidence('飞书回读',checked,'万嘉 · 逐条比对'+(same && Number.isSafeInteger(proof.excluded) && proof.excluded >= 0 ? ' · 隔离 '+proof.excluded+' 条' : ''),checked ? wj.count+' 条一致' : '')}
      ${sourceStep('万嘉 · ZOS 刷新',wj)}
      ${['huahuo','lingli','projects'].map(key => sourceStep(SOURCES[key], read(key))).join('')}
    </div><p>读取时间为北京时间。上游凭据缺失时，仅确认工作台读取状态。</p></details>`;
}

export function renderAlerts(model = {}, filter = 'all') {
  const result = buildAlerts(model);
  const active = Object.hasOwn(CATEGORIES, filter) ? filter : 'all';
  const deadlines=active==='business'?deliveryWatch(model):null;
  const dueNote=deadlines?.total==null?'花火交付期限待核验。':
    `花火 ${deadlines.total} 个未关闭项目中，${deadlines.covered} 个有明确的交付期限。`
    +(deadlines.unresolved==null?'交付表关联覆盖待核验。':deadlines.unresolved?`另有 ${deadlines.unresolved} 条交付记录待核验。`:'');
  const items = active === 'all' ? result.items : result.items.filter(item => item.category === active);
  const filters = Object.entries(CATEGORIES).map(([key, label]) => {
    const count = result.counts[key] || (result.verified[key] ? 0 : '—');
    const hint = count === '—' ? label + '，待核验' : label + '，' + count + ' 项';
    return `<button type="button" data-alert-filter="${key}" aria-pressed="${key === active}" aria-label="${hint}">${label}<span>${count}</span></button>`;
  }).join('');
  const waiting = items.filter(item=>item.severity==='waiting').length;
  const needsAction = items.length-waiting;
  const summary = [needsAction && `${needsAction} 项需处理`, waiting && `${waiting} 项待核验`]
    .filter(Boolean).join(' · ') || (result.verified[active] ? '未发现异常' : '待核验');
  const empty = active==='automation' && result.live && result.verified[active]
    ? '已读取的执行回报中，未发现当前故障。' : result.verified[active] ? '已读取的记录中，暂未发现这类异常。'
    : active === 'automation' ? 'Agent 执行状态尚未核实，请查看运行记录。'
      : model.autoRefresh?.phase === 'refreshing' ? '正在更新来源，完成后会重新检查。'
        : '已有记录中未发现这类异常，仍有状态待核验。';
  const content = items.length ? `<ul>${items.slice(0, 8).map(alertRow).join('')}</ul>
    ${items.length > 8 ? `<details><summary>查看其余 ${items.length - 8} 项</summary><ul>${items.slice(8).map(alertRow).join('')}</ul></details>` : ''}`
    : `<p class="studio-alert-empty">${empty}</p>`;
  return `<section class="studio-alerts" id="studio-alerts" tabindex="-1" aria-labelledby="studio-alert-title">
    <div class="studio-alert-head"><h3 id="studio-alert-title">待跟进</h3><span>${summary}</span></div>
    <div class="studio-alert-filters" role="group" aria-label="异常分类">${filters}</div>
    ${active==='business'?'<p class="studio-alert-scope">'+escapeHtml(dueNote)+'<button type="button" data-exec-company="huahuo">查看项目</button><br>万嘉需有连续四天的日数据，首日有支付、随后三天为零才提示回访。<button type="button" data-exec-watch>查看覆盖情况</button></p>':''}
    ${active === 'automation' && !result.live ? '<p class="studio-alert-scope">检查已载入的 Agent 运行记录和提醒排程。独立定时任务需另查执行日志。</p>' : ''}
    ${content}
    ${syncProgress(model,active,result)}
    ${liveNotes(model,result,active)}
  </section>`;
}
