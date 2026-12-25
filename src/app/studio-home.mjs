import { liveSummary } from './live-monitor.mjs?v=2.15.2';
import { normalizeLayout, studioIcon } from './studio-layout.mjs?v=2.15.2';
import { buildRunBoard } from './studio-runs.mjs?v=2.15.2';
import { buildAlerts } from './studio-alerts.mjs?v=2.15.2';
import { escapeHtml } from './views/view-utils.mjs?v=2.15.2';

export function layoutButton() {
  return `<button type="button" data-layout-action="open" class="studio-edit" aria-haspopup="dialog" aria-label="自定义首页" title="自定义首页">${studioIcon('edit')}<span>自定义首页</span></button>`;
}

function statusLink(id, heading, metric, detail, tone, live=false) {
  const isRun = id === 'runs';
  return `<button type="button" class="studio-status" data-module="${id}" data-tone="${tone}"
    data-page="${isRun ? 'agent-workbench' : 'health'}" data-studio-jump="${live ? 'live-panel' : 'studio-'+id}" data-studio-filter="all">
      <span class="studio-link-title">${studioIcon(id)}${heading}<i aria-hidden="true" class="desk-chevron desk-glyph"></i></span>
      <strong>${escapeHtml(metric)}</strong>
      <small>${escapeHtml(detail)}</small>
    </button>`;
}

// These nudges exist only inside the signed-in workbench. Never request notification permission.
export function reminderStrip(model, board = buildAlerts(model)) {
  const labels = {business:'经营', data:'数据', automation:'自动化', tasks:'逾期', sync:'同步'};
  const items = board.items.filter(row => row.severity === 'critical' || row.severity === 'warning');
  const groups = new Map();
  for (const row of items) {
    if (!Object.hasOwn(labels,row.category)) continue;
    if (!groups.has(row.category)) groups.set(row.category,[]);
    groups.get(row.category).push(row);
  }
  const rows = [...groups].map(([key,list]) =>
    `<button type="button" data-page="health" data-studio-jump="studio-alerts" data-studio-filter="${key}"><b>${labels[key]} · ${list.length}</b><span>${escapeHtml(list[0].title)}</span><i aria-hidden="true">›</i></button>`).join('');
  const at = new Date(model.runNow).getTime();
  const local = Number.isFinite(at) ? new Date(at+8*3600000).toISOString() : '';
  const clock = local.slice(11,16);
  const selected = clock >= '21:30' ? model.eveningDigest : clock >= '07:30' ? model.morningDigest : null;
  const digest = selected?.body && selected.date === model.today && local.slice(0,10) === model.today
    ? `<div class="z15-digest"><b>${clock >= '21:30' ? '晚间简报' : '晨间简报'}</b><p>${escapeHtml(selected.body)}</p></div>` : '';
  return `<div class="z15-reminders">${rows || digest ? `<details data-focus-key="notice-strip"><summary><span>站内提醒</span><small role="status">${board.critical ? board.critical+' 项优先处理' : rows ? groups.size+' 类需关注' : '简报已就绪'}</small></summary>${rows}${digest}</details>` : ''}</div>`;
}

function alertsLink(model, board = buildAlerts(model)) {
  const {items, known, critical, warning} = board;
  const count = critical + warning;
  const caption = count ? `${count} 项需处理` : items.length ? '待核验' : known ? '未发现异常' : '待核验';
  const lead = items[0];
  const prefix = lead?.runStatus === 'failed' ? '执行失败 · ' : lead?.category === 'tasks' ? '任务逾期 · ' : '';
  const detail = lead ? prefix + lead.title : known ? '查看来源与同步记录' : '查看已核验范围';
  return statusLink('alerts', '异常中心', caption, detail, critical ? 'urgent' : items.length ? 'notice' : 'neutral');
}

function runsLink(model) {
  if(model.liveStatus) {
    const summary = liveSummary(model.liveStatus);
    if (model.liveStatus.state === 'loading') {
      return statusLink('runs', 'Agent 状态', '读取中', '正在读取状态', 'notice', true);
    }
    if (model.liveStatus.state !== 'ready') {
      return statusLink('runs', 'Agent 状态', '待核验', summary.issues[0]?.title || '查看来源状态', 'notice', true);
    }
    const {turns, agents, reported, hermesPaused, issues, complete} = summary;
    const missing = reported ? `Codex ${reported} 项缺回报` : '';
    const connected = model.liveRemote || model.liveStatus.remote ? 'Mac 已连接' : '本机已连接';
    const caption = issues.length ? `${issues.length} 项待查看` : !complete ? '待核验' : missing || connected;
    const notes = [
      turns != null && `Codex 活跃 ${turns}`,
      agents != null && `Hermes 活动 ${agents}`,
      caption !== missing && missing,
      hermesPaused && `Hermes 暂停 ${hermesPaused}`,
    ].filter(Boolean);
    const tone = !complete || issues.length || reported ? 'notice' : 'live';
    return statusLink('runs', 'Agent 状态', caption, notes.join(' · ') || '查看来源状态', tone, true);
  }
  const board = buildRunBoard(model);
  const lead = board.items.find(r => r.status === 'waiting') || board.items.find(r => r.status === 'active')
    || board.items.find(r => r.status === 'failed') || board.items[0];
  const counts = [board.active && `${board.active} 执行中`,board.waiting && `${board.waiting} 待确认`].filter(Boolean);
  const caption = counts.join(' · ') || (board.failed ? `${board.failed} 项失败` : lead?.statusLabel || '暂无运行记录');
  const detail = lead ? [lead.agentName, lead.status === 'active' && lead.progress != null ? lead.progress + '%' : lead.title].join(' · ') : '查看工作记录';
  return statusLink('runs', 'Agent 状态', caption, detail, board.waiting ? 'notice' : board.active ? 'live' : board.failed ? 'urgent' : 'neutral');
}

// The DOM order follows the saved order, including keyboard focus. Adjacent related
// modules share a row on a wide screen but work as full-width sections on their own.
export function liveHomeLinks(model) {
  const board = buildAlerts(model);
  return {alerts:alertsLink(model,board), runs:runsLink(model), reminders:reminderStrip(model,board)};
}
export function composeHome(model, slots) {
  const {order, hidden} = normalizeLayout(model.homeLayout);
  const visible = order.filter(id => !hidden.includes(id));
  const board = visible.includes('alerts') ? buildAlerts(model) : null;
  const parts = {...slots, alerts: () => alertsLink(model,board), runs: () => runsLink(model)};
  const content = id => typeof parts[id] === 'function' ? parts[id]() : parts[id];
  const pair = { brief: 'agenda', agenda: 'brief', alerts: 'runs', runs: 'alerts' };
  const blocks = [];
  for (let i=0; i<visible.length; i++) {
    const id = visible[i];
    const paired = pair[id] && visible[i+1] === pair[id];
    let html = content(id);
    if (paired) html += content(visible[++i]);
    const group = ['agenda','brief'].includes(id) ? 'desk-highlights'
      : ['alerts','runs'].includes(id) ? 'studio-status-row' : 'studio-block';
    blocks.push(`<div class="${group}${paired ? ' studio-pair' : ' studio-solo'}" data-first="${id}">${html}</div>`);
  }
  if (board) {
    const at = visible.indexOf('alerts');
    const target = blocks.findIndex(block => block.includes('data-module="alerts"'));
    if (at >= 0) blocks.splice(target + 1, 0, reminderStrip(model,board));
  }
  return blocks.join('');
}
