import { REMOTE_MESSAGES, safeLabel, liveEvidence } from './live-monitor.mjs?v=2.15.0';
import { escapeHtml } from './views/view-utils.mjs?v=2.15.0';

const PROVIDERS = { codex: 'Codex', hermes: 'Hermes' };
const STATES = {
  active: '活跃', failed: '失败', waiting: '待处理', scheduled: '已排期',
  paused: '已暂停', completed: '已完成', unknown: '待核验',
};
const FILTERS = { all: '全部', ...STATES, receipts: '心跳回报', recurring: '暂停周期任务', expired: '过期预约', unreported: '缺少回报', history: '历史异常' };
const ORDER = ['failed', 'waiting', 'active', 'unknown', 'scheduled', 'paused', 'completed'];
const REASONS = {
  no_result: '未收到执行结果', no_run: '暂无调度记录', overdue: '已过计划时间，结果待核验',
  delivery_failed: '投递失败', execution_failed: '执行失败', dispatch_failed: '调度失败',
  missed: '已错过计划时间', delayed: '调度推迟', stale: '回报已过期',
  unverified: '缺少有效回报', cancelled: '已取消', claimed: '已领取任务',
};
const PAUSE_LABELS = {
  manual:'手动暂停', batch:'批量暂停', policy:'调度策略暂停', approval:'等待审批',
  plan_hold:'按当时计划暂停执行预约，保留原排期',
  rollout_hold:'验证期间暂停，避免自动推送',
  stop_automation:'纳入自动检查与推送停用清单',
  routing_change:'原任务暂停，另设调度渠道',
  migration_hold:'迁移时暂缓启用，当时仍缺运行依赖',
  handover_archive:'已迁移投递渠道，旧任务保留供审计和回滚',
};
const FIRST_ROWS = 6;
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const validTime = value => Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime());
const count = value => Number.isSafeInteger(value) && value >= 0;
const historical = row => row.status !== 'failed' && ['failed', 'delivery_failed'].includes(row.lastResult);

function time(text, value, seconds = false) {
  if (!validTime(value)) return '';
  const stamp = clock.format(value);
  return `${text} <time datetime="${new Date(value).toISOString()}">${seconds ? stamp : stamp.slice(0, 16)}</time>`;
}

function providerRows(provider, data, checkedAt) {
  const items = [];
  const seen = new Set();
  for (const item of data.items) {
    if (!item || typeof item.key !== 'string' || !/^[a-z0-9_-]{1,72}$/i.test(item.key) || seen.has(item.key)) continue;
    seen.add(item.key);
    const turn = item.kind === 'turn';
    const at = validTime(item.at) && item.at <= checkedAt + 2000 ? item.at : null;
    const status = Object.hasOwn(STATES, item.status) && (item.status !== 'active' || at) ? item.status : 'unknown';
    items.push({
      provider, key: item.key, turn, status, label: safeLabel(item, turn), at,
      reason: typeof item.reason === 'string' ? item.reason : '',
      scheduleKind:item.scheduleKind, plannedAt:item.plannedAt, expired:item.expired, pauseCode:item.pauseCode,
      heartbeatAt:item.heartbeatAt, heartbeatDecision:item.heartbeatDecision,
      nextAt: item.nextAt, relatedTurnAt:item.relatedTurnAt, lastResult: item.lastResult, lastAt: item.lastAt,
    });
  }
  return items;
}

export function providerInfo(provider, snapshot) {
  const data = snapshot.sources?.[provider];
  const readable = snapshot.state === 'ready' && validTime(snapshot.fetchedAt)
    && ['connected', 'partial'].includes(data?.state) && Array.isArray(data?.items);
  if (!readable) {
    const state = snapshot.state === 'stale' ? '已过期' : snapshot.state === 'loading' ? '读取中' : '未接通';
    return { provider, items: [], state, lines: ['运行状态待核验'] };
  }
  const items = providerRows(provider, data, snapshot.fetchedAt);
  const complete = data.state === 'connected' && items.length === data.items.length;
  const lines = [];
  const scheduled = items.filter(row => !row.turn && row.status === 'scheduled').length;
  const paused = items.filter(row => !row.turn && row.status === 'paused').length;
  if (provider === 'codex') {
    const active = items.filter(row => row.turn && row.status === 'active').length;
    lines.push(active || complete ? `近期活跃会话 ${active}` : '活跃会话待核验');
  } else {
    const { gateway, scheduler } = data;
    const online = gateway?.state === 'online' && validTime(gateway.at) && gateway.at <= snapshot.fetchedAt + 2000;
    lines.push(online
      ? (gateway.degraded ? '网关部分可用' : '网关在线') + (count(gateway.activeAgents) ? ` · 活动 ${gateway.activeAgents}` : '')
      : gateway?.state === 'offline' ? '网关离线' : '网关待核验');
    if (count(scheduler?.healthy) && count(scheduler?.sources) && scheduler.sources && scheduler.healthy <= scheduler.sources) {
      lines.push(`调度心跳 ${scheduler.healthy} / ${scheduler.sources}`);
    }
  }
  const plans = [scheduled && `排期 ${scheduled}`, paused && `暂停 ${paused}`].filter(Boolean);
  if (plans.length) lines.push(plans.join(' · '));
  return { provider, items, lines, readable, complete, state: complete ? '已读取' : '部分读取' };
}

function providerButton(info, selected) {
  return `<button type="button" data-live-provider="${info.provider}" aria-pressed="${selected === info.provider}">
    <span><strong>${PROVIDERS[info.provider]}</strong><small>${info.state}</small></span>
    ${info.lines.map(line => `<span>${line}</span>`).join('')}
  </button>`;
}

function reportLines(row) {
  // For a Codex heartbeat, last_run_at is dispatch evidence only.
  const dispatched = !row.turn && row.provider === 'codex' && row.reason !== 'reported';
  const label = dispatched ? '上次调度' : row.turn ? '最近活动'
    : row.status === 'paused' ? '暂停时间' : '最近回报';
  const lines = [time(label, row.at, row.turn)];
  if (row.provider==='codex' && row.reason==='heartbeat_report') lines.push(time('心跳回报',row.heartbeatAt,true));
  if (row.provider==='hermes' && row.status==='paused' && row.plannedAt) lines.push(time('原定执行',row.plannedAt));
  if (row.provider==='codex' && row.reason==='no_result' && row.relatedTurnAt) {
    lines.push(time('同期会话完成',row.relatedTurnAt,true));
  }
  if (!row.turn && row.status !== 'paused') lines.push(time('下次计划', row.nextAt));
  if (historical(row)) {
    const failure = row.lastResult === 'delivery_failed' ? '上次投递失败' : '上次执行失败';
    lines.push(`<span class="live-history">${time(failure, row.lastAt) || failure + ' · 时间待核验'}</span>`);
  } else if (row.lastResult === 'completed' && row.status !== 'completed') {
    lines.push(time('上次完成', row.lastAt) || '上次已完成');
  }
  return lines.filter(Boolean).map(line => `<span>${line}</span>`).join('');
}

function pauseBreakdown(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.provider!=='hermes' || row.status!=='paused') continue;
    const day = validTime(row.at) ? clock.format(row.at).slice(0,10) : '日期待核验';
    const description=Object.hasOwn(PAUSE_LABELS,row.pauseCode) ? PAUSE_LABELS[row.pauseCode] : '原因未记录';
    const key=day+' '+description;
    if (!groups.has(key)) groups.set(key,{day,description,n:0});
    groups.get(key).n++;
  }
  if (!groups.size) return '';
  return `<details class="pause-breakdown" open>
    <summary>暂停记录 · 按日期和依据分组</summary>
    <ul>${[...groups.values()].map(g=>`<li><time>${g.day}</time><span>${g.description}</span><b>${g.n} 项</b></li>`).join('')}</ul>
    <p>依据已核对的历史记录，按任务和暂停时间匹配。仅供查看。</p>
  </details>`;
}

function explanation(row) {
  if (row.provider==='codex' && row.reason==='heartbeat_report' && row.heartbeatAt) {
    return row.heartbeatDecision==='notify' ? '已回报 · 请求通知，送达未核验' : '已回报 · 静默处理';
  }
  if (row.provider==='hermes' && row.status==='paused') {
    const kind = row.scheduleKind==='once' ? (row.expired?'一次性预约已过期':'一次性预约') :
      row.scheduleKind==='recurring' ? '周期任务' : '';
    const reason = Object.hasOwn(PAUSE_LABELS,row.pauseCode) ? PAUSE_LABELS[row.pauseCode] : '暂停原因未记录';
    return [kind,reason].filter(Boolean).join(' · ');
  }
  return !historical(row) && Object.hasOwn(REASONS, row.reason) ? REASONS[row.reason] : '';
}

function liveRow(row) {
  const label = row.status === 'active' ? row.turn ? '近期活跃' : '执行中' : STATES[row.status];
  const reason = explanation(row);
  return `<article class="live-row" data-live-item="${row.key}" data-live-state="${row.status}" tabindex="-1">
    <div class="live-owner"><span>${label}</span><b>${PROVIDERS[row.provider]}</b></div>
    <div class="live-task"><strong>${escapeHtml(row.label)}</strong>${reason ? `<small>${reason}</small>` : ''}</div>
    <div class="live-times">${reportLines(row)}</div>
  </article>`;
}

function compareRows(a, b) {
  const state = ORDER.indexOf(a.status) - ORDER.indexOf(b.status);
  if (state) return state;
  if (a.status === 'scheduled') return (validTime(a.nextAt) ? a.nextAt : Infinity) - (validTime(b.nextAt) ? b.nextAt : Infinity);
  return (b.at || 0) - (a.at || 0);
}

function renderRows(rows, expanded, target) {
  const rest = rows.slice(FIRST_ROWS);
  const open = expanded || rest.some(row => row.key === target);
  return rows.slice(0, FIRST_ROWS).map(liveRow).join('') + (rest.length
    ? `<details class="live-more"${open ? ' open' : ''}><summary>其余 ${rest.length} 条记录</summary>${rest.map(liveRow).join('')}</details>` : '');
}

function renderEvidence(items, now, complete) {
  const {next,periods} = liveEvidence(items,now);
  return `<details class="z15-evidence"><summary>自动化成果 · ${next ? '最近排期 '+clock.format(next.nextAt).slice(5,16) : '下次时间待核验'}</summary>
    <div class="z15-periods">${periods.map(p=>`<article class="z15-period"><strong>${p.label}</strong>
      <p>${p.total ? '完成 '+p.completed+' · 执行失败 '+p.failed+' · 投递失败 '+p.delivery : '暂无带时间的执行结果'}</p>
      <small>${p.total ? p.total+' 项任务有结果' : '心跳和调度不算成果'}</small></article>`).join('')}</div>
    ${next ? `<p class="z15-note">${time('下次计划',next.nextAt)} · ${PROVIDERS[next.provider]} · ${escapeHtml(next.label)}</p>` : ''}
    <p class="z15-note">${complete?'':'仅含已读取来源。'}每项自动化仅保留最近一次结果，无法核算完整成功率和耗时。</p></details>`;
}

export function renderLivePanel(model = {}) {
  const snapshot = model.liveStatus;
  if (!snapshot) return '';
  const origin=model.liveRemote || snapshot.remote ? 'Mac' : '本机';
  const provider = Object.hasOwn(PROVIDERS, model.liveProvider) ? model.liveProvider : 'all';
  const filter = Object.hasOwn(FILTERS, model.liveFilter) ? model.liveFilter : 'all';
  const sources = Object.keys(PROVIDERS).map(key => providerInfo(key, snapshot));
  const selected = sources.filter(entry => provider === 'all' || entry.provider === provider);
  const readable = selected.some(entry => entry.readable);
  const complete = selected.every(entry => entry.complete);
  const items = selected.flatMap(entry => entry.items).sort(compareRows);
  const matches = key => key === 'all' ? items : items.filter(row => {
    if (key==='history') return historical(row);
    if (key==='unreported') return row.provider==='codex' && row.reason==='no_result';
    if (key==='receipts') return row.provider==='codex' && row.reason==='heartbeat_report' && row.heartbeatAt;
    if (key==='recurring') return row.provider==='hermes' && row.status==='paused' && row.scheduleKind==='recurring';
    if (key==='expired') return row.provider==='hermes' && row.status==='paused' && row.expired;
    return key===row.status;
  });
  const filters = Object.entries(FILTERS).map(([key, label]) => {
    const n = matches(key).length;
    if (!n && key !== filter && !['all', 'active', 'failed', 'history'].includes(key)) return '';
    return `<button type="button" data-live-filter="${key}" aria-pressed="${key === filter}">${label}<b>${n || (complete ? 0 : '—')}</b></button>`;
  }).join('');
  const receipts=matches('receipts');
  const requests=receipts.filter(row=>row.heartbeatDecision==='notify').length;
  const hints = {
    receipts:`${requests} 项请求通知，${receipts.length-requests} 项静默。这里只核实了任务回报，送达和业务结果需另验。`,
    recurring:'下列周期任务已暂停。历史执行结果与本次暂停分开显示。',
    expired:'这些一次性预约已过原定执行时间，均保持暂停。',
  };
  const busy = snapshot.state === 'loading' || model.liveRefreshing === true;
  const stale = snapshot.state === 'stale';
  const rows = matches(filter);
  if (filter === 'history') rows.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  const empty = snapshot.remoteIssue ? (REMOTE_MESSAGES[snapshot.remoteIssue] || REMOTE_MESSAGES.unavailable) : stale ? '上次读取已过期，请刷新状态。' : busy ? `正在读取${origin}运行状态…`
    : !readable ? '未读取到所选来源，运行情况待核验。'
      : !complete ? '已读取的部分中暂无匹配项，其余状态待核验。'
        : filter === 'history' ? '暂无上次执行或投递失败的历史记录。' : '当前筛选下暂无记录。';
  const stamp = time(stale ? '上次读取' : '读取于', snapshot.fetchedAt, true);
  return `<section id="live-panel" class="live-panel" aria-live="off" aria-labelledby="live-panel-title" tabindex="-1">
    <header><h3 id="live-panel-title">${origin==='Mac'?'Mac 运行状态':'本机运行状态'}</h3>
      <button type="button" data-live-refresh ${busy ? 'disabled' : ''}>${busy ? '读取中' : '刷新状态'}</button>
    </header>
    <div class="live-caption" data-live-checked>${stamp ? stamp + ' · 北京时间' : origin==='Mac'?'等待读取 Mac 状态':'等待读取本机状态'}</div>
    <div class="live-providers" role="group" aria-label="筛选运行来源">
      <button type="button" data-live-provider="all" aria-pressed="${provider === 'all'}">全部来源</button>
      ${sources.map(entry => providerButton(entry, provider)).join('')}
    </div>
    ${readable ? `<div class="agent-outcomes"><div class="agent-outcome" data-tone="warn"><span>当前失败</span><b>${matches('failed').length || (complete ? 0 : '—')}</b><small>执行端核查原因</small></div><div class="agent-outcome" data-tone="wait"><span>待处理</span><b>${matches('waiting').length || (complete ? 0 : '—')}</b><small>负责人确认</small></div><div class="agent-outcome" data-tone="wait"><span>缺少回报</span><b>${matches('unreported').length || (complete ? 0 : '—')}</b><small>Codex 核对调度</small></div></div>` : ''}
    ${readable ? `<div class="live-filters" role="group" aria-label="筛选运行状态">${filters}</div>` : ''}
    ${rows.length && Object.hasOwn(hints,filter) ? `<p class="live-hint">${hints[filter]}</p>` : ''}
    ${['paused','recurring','expired'].includes(filter) ? pauseBreakdown(rows) : ''}
    ${rows.length ? renderRows(rows, model.liveExpanded, model.liveTarget) : `<p class="live-empty">${empty}</p>`}
    ${readable && filter === 'all' ? renderEvidence(items,snapshot.fetchedAt,complete) : ''}
    ${readable ? `<footer>Codex 会话按近 5 分钟活动统计，心跳回报只说明已返回通知决定。Hermes 网关活动可能包含定时任务。历史异常与当前失败分开统计。</footer>` : ''}
  </section>`;
}
