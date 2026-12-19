import { digestHeadline } from '../industry-digest.mjs?v=2.12.10';
import { buildMorningBrief } from '../studio-brief.mjs?v=2.12.10';
import { composeHome, layoutButton } from '../studio-home.mjs?v=2.12.10';
import { studioIcon } from '../studio-layout.mjs?v=2.12.10';
import { evidenceSummary } from '../source-evidence.mjs?v=2.12.10';
import { displayValue, escapeHtml, renderState, VIEW_STATES } from './view-utils.mjs?v=2.12.10';
import { formatBeijingReadTime, formatBusinessDate, formatCurrency, humanText } from '../value-utils.mjs?v=2.12.10';
import { partitionDecisions } from '../decision-center.mjs?v=2.12.10';
import { buildWorkHomepagePresence, DECISION_SOURCES, homeAppearsOffline, homeDataUnverified, homeRefreshStatus, homeSourcesUnverified } from '../homepage-presence.mjs?v=2.12.10';
import { latestWanjiaSnapshot, wanjiaMatchScope } from '../wanjia-ops-center.mjs?v=2.12.10';
import { todayWorkEvents } from '../calendar-center.mjs?v=2.12.10';
import { renderAiCommandHtml } from './ai-command-view.mjs?v=2.12.10';

export { VIEW_STATES };

const COMPANY_LABEL = { wanjia: '万嘉网络', huahuo: '花火影像', lingli: '玲丽教育', ceo: '个人工作' };
const ACTION_LABELS = { task: '任务', decision: '待决策', risk: '风险', calendar_conflict: '日程冲突', intelligence: '行业情报' };

function dayLabel(day) {
  const date = new Date(`${day}T12:00:00+08:00`);
  return Number.isFinite(+date)
    ? `${date.getUTCMonth() + 1}月${date.getUTCDate()}日 ${new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' }).format(date)}`
    : '工作首页';
}

function focusItems(model, decisions) {
  const rows = [];
  for (const item of model.morningBrief.items) {
    const source = item.sourceType;
    const record = source === 'decision' ? decisions.find(d => d.id === item.sourceId) : null;
    const title = item.title;
    const identity = source + ':' + item.sourceId;
    const target = source === 'task' ? ` data-alert-task="${escapeHtml(item.sourceId)}"`
      : source === 'decision' ? ` data-home-queue="ceo" data-home-decision="${escapeHtml(item.sourceId)}"`
      : source === 'calendar_conflict' ? ' data-home-agenda="today"' : '';
    const company = item.company || record?.company || record?.source;
    const label = Object.hasOwn(COMPANY_LABEL, company) ? COMPANY_LABEL[company] : ACTION_LABELS[source] || '今日行动';
    const reason = humanText(item.reason, '待确认').replace(/^待确认经营决策$/, '待确认');
    const detail = humanText(item.recommendedAction || record?.recommendedAction, '');
    const short = title.replace(/^(.+?)[：:]\s*存在未完成动作\s*\/\s*交付\s*\/\s*任务[；;]\s*回款\s*\/\s*收款待处理$/, '核对$1的交付与回款');
    const due = source === 'calendar_conflict' || reason.includes('今天') ? '' : humanText(item.dueAt);
    const dueText = due.includes('T') ? formatBeijingReadTime(due).replace('（北京时间）', '') : due;
    const subtitle = reason === '高优先级经营决策' ? '优先确认' : reason;
    const text = [label, subtitle, dueText && '截止 ' + dueText].filter(Boolean);
    rows.push(`<details class="desk-item" data-focus-key="${escapeHtml(identity)}">
      <summary><span class="desk-number" aria-hidden="true">0${rows.length + 1}</span>
        <span class="desk-description"><strong>${escapeHtml(short)}</strong><small>${escapeHtml(text.join(' · '))}</small></span>
        ${rows.length ? '<span aria-hidden="true" class="desk-chevron desk-glyph"></span>' : '<span class="desk-detail">查看详情</span>'}
      </summary><div class="desk-expanded">${short !== title ? `<strong>${escapeHtml(title)}</strong>` : ''}
        ${detail && detail !== title ? `<p>${escapeHtml(detail)}</p>` : ''}
        <button class="v13-action" data-page="${escapeHtml(item.page)}"${target}>${escapeHtml(item.action)}</button>
        ${source === 'decision' && record?.sourceRecordId && record.recommendedAction ? `<button class="v13-action" data-open-source="${escapeHtml(item.sourceId)}">查看来源</button>` : ''}
      </div></details>`);
    if (rows.length === 3) break;
  }
  return rows.join('');
}

function agendaRows(agenda, unverified, mobile) {
  const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const count = mobile && !unverified ? `<strong>${agenda.length}</strong>` : '';
  return `<section class="desk-agenda" data-module="agenda"${!agenda.length ? ' data-empty' : ''}><h2><button type="button" data-page="calendar" data-home-agenda="today" title="查看今天的日历"><span>今日日程</span>${count}</button></h2>
    ${agenda.length ? `${unverified ? '<small>上次记录 · 待核验</small>' : ''}<ol>${agenda.slice(0, 3).map(event => `<li><button type="button" data-page="calendar" data-home-agenda="today"><time>${event.allDay ? '全天' : time.format(new Date(event.startAt))}</time><span>${escapeHtml(event.title || '未命名日程')}</span></button></li>`).join('')}</ol>` : `<p>${unverified ? '今日日程待核验' : '今天暂无安排'}</p>`}
    ${!agenda.length || agenda.length > 3 ? '<button type="button" class="desk-link" data-page="calendar" data-home-agenda="today">完整日历</button>' : ''}
  </section>`;
}

export function highlightModules(viewModel, decisions, agenda, calendarUnverified, mobile = false) {
  const model = { ...viewModel, morningBrief: buildMorningBrief(viewModel) };
  const rows = focusItems(model, decisions);
  const pending = model.morningBrief.state === 'unverified' || homeSourcesUnverified(model, ...DECISION_SOURCES);
  const review = partitionDecisions(model.decisions).followUp.filter(item => item.verificationReason);
  const isHuahuo = review.every(item => item.source === 'huahuo');
  const fallback = review.length
    ? `<div class="desk-quiet desk-review"><strong>${review.length} 条${isHuahuo ? '花火' : ''}提醒待核验</strong>
       <p>已归入负责人跟进，暂不计入待我决策。</p>
       <button data-page="decisions" data-home-queue="owner" class="v13-action">查看跟进记录</button></div>`
    : `<div class="desk-quiet"><strong>${pending ? '今日行动待核验' : '今天暂无优先事项'}</strong><button class="v13-action" data-page="${pending ? 'health' : 'today'}">${pending ? '查看数据健康' : '查看行动'}</button></div>`;
  const brief = model.morningBrief;
  return {
    brief: `<section class="v14-today-panel desk-focus" data-module="brief" aria-label="今日 Top 3">
      <div class="studio-morning"><h2>${studioIcon('brief')}优先处理</h2>
        ${rows ? `<small>${escapeHtml(brief.summary)}</small>` : ''}</div>
      ${rows || fallback}
      ${model.dailyIndustry ? `<button type="button" class="industry-home-link" data-page="intelligence"><span>${escapeHtml(digestHeadline(model.dailyIndustry))}${model.dailyIndustry.operating && !model.dailyIndustry.awaiting && !model.dailyIndustry.historical ? ' · 必看 '+(model.mustRead?.length||0)+' 条' : ''}</span><span aria-hidden="true">›</span></button>` : ''}
    </section>`,
    agenda: agendaRows(agenda, calendarUnverified, mobile),
    count: brief.items.length,
  };
}

function importantDateRows(items = [], limit = 4) {
  if (!items.length) return renderState('empty', '未来 30 天关键期限');
  return `<div class="v13-list">${items.slice(0, limit).map((item) => `<div class="v13-row"><div><strong>${escapeHtml(item.title)}</strong><div class="v13-meta">${escapeHtml(item.occurrence)} · ${escapeHtml(item.company || 'CEO')}</div></div><span class="v13-chip">${item.days === 0 ? '今天' : `${item.days} 天`}</span></div>`).join('')}</div>`;
}

function importantDatesDrawer(viewModel, items) {
  if (viewModel.importantDatesPanel !== 'work') return '';
  return `<aside class="important-dates-drawer" role="dialog" aria-modal="true" aria-label="全部关键期限"><header><div><small>未来 30 天</small><h2>关键期限</h2></div><button data-important-dates-close aria-label="关闭">×</button></header>${importantDateRows(items, items.length)}<footer><button class="v13-action v13-action-primary" data-countdown-capture>＋ 新增关键期限</button></footer></aside><div class="task-drawer-backdrop" data-important-dates-close></div>`;
}

function continuityPanel(items = []) {
  return `<article class="v13-panel v14-span-3 ai-continuity-panel"><div class="v14-section-head"><div><span class="v14-kicker">CONTINUITY LOOP</span><h3>AI 推进提醒</h3></div><button class="v13-action" data-page="tasks">任务中心</button></div>${items.length ? `<div class="ai-continuity-list">${items.slice(0, 4).map((item) => `<div class="ai-continuity-row" data-continuity-kind="${escapeHtml(item.kind)}"><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></div>${item.action === 'open_task' ? `<button class="v13-action" data-page="tasks">打开任务</button>` : `<button class="v13-action v13-action-primary" data-continuity-draft="${escapeHtml(item.id)}" data-continuity-title="${escapeHtml(item.title)}">生成任务草案</button>`}</div>`).join('')}</div>` : renderState('empty', 'AI 推进提醒')}</article>`;
}

const SOURCE_LABELS = Object.freeze({
  sync: '跨端', wanjia: '万嘉', huahuo: '花火', lingli: '玲丽', projects: '项目', intelligence: '情报', calendar: '日历', all: '全部',
});

const SAFE_MESSAGES = Object.freeze({
  authentication_required: '需要重新登录',
  feishu_auth_failed: '飞书应用认证失败',
  feishu_permission_denied: '飞书读取权限待检查',
  feishu_resource_not_found: '数据表配置待检查',
  feishu_field_mismatch: '字段配置待检查',
  feishu_configuration_missing: '来源尚未配置',
  preview_excluded: '本地快照未载入',
  source_timeout: '连接超时',
  source_refresh_failed: '本轮未更新',
  refresh_failed: '本轮未更新',
  source_pending_sync: '等待来源数据',
  sync_conflict: '有跨端冲突待处理',
  source_stale: '数据已过期',
  source_validation_failed: '来源数据校验失败',
  source_cached: '使用上次缓存',
  source_partial: '部分数据已更新',
  source_offline: '设备离线',
});

function syncRail(autoRefresh = {}) {
  const phase = autoRefresh.phase || 'idle';
  const clockIssue = autoRefresh.staleReason === 'invalid_time';
  const succeeded = new Set(autoRefresh.succeeded || []);
  const failed = new Map((autoRefresh.failed || []).map(item => [item.source, item.safeCode || 'refresh_failed']));
  const time = formatBeijingReadTime(autoRefresh.lastSuccessAt);
  const verified = phase === 'idle' && time !== '待核验' && !failed.size;
  const blocked = {
    offline: '当前离线', stale: clockIssue ? '时间待核验' : '已过期', refreshing: '更新中', authentication_required: '需要登录',
  }[phase];
  const sources = ['wanjia', 'huahuo', 'lingli', 'projects', 'intelligence', 'calendar', 'sync'].map(source => {
    const code = failed.get(source) || failed.get('all');
    const state = blocked ? 'pending' : code ? 'failed' : succeeded.has(source) ? 'synced' : 'pending';
    const errorText = Object.hasOwn(SAFE_MESSAGES, code) ? SAFE_MESSAGES[code] : '本轮未更新';
    const detail = blocked || (code ? errorText : state === 'synced' ? '已更新' : '等待本轮');
    return {source, state, detail};
  });
  const problems = sources.filter(item => item.state === 'failed');
  const statusText = phase === 'refreshing' ? '后台更新中'
    : phase === 'offline' ? '离线 · 使用缓存'
      : phase === 'authentication_required' ? '需要重新登录'
        : phase === 'stale' ? (clockIssue ? '刷新时间待核验' : '数据已过期，请刷新')
          : phase === 'partial' || failed.size ? '部分来源未更新'
            : verified ? '自动更新已开启' : '等待首次完整刷新';
  const priority = { failed: 0, pending: 1, synced: 2 };
  const sourceItems = sources.sort((a,b) => priority[a.state] - priority[b.state]).map(({source,state,detail}) =>
    `<span class="v15-sync-source is-${state}"><b>${SOURCE_LABELS[source]}</b> ${escapeHtml(detail)}</span>`
  ).join('');
  const summary = problems.length && problems.length < sources.length
    ? problems.map(item => SOURCE_LABELS[item.source]).join('、') : '';
  const lastRead = clockIssue ? '请检查设备时间' : time === '待核验' ? '暂无完整刷新记录' : '最近完整刷新 ' + time;
  return `<section class="v15-sync-rail" data-sync-phase="${escapeHtml(phase)}" data-verified="${verified}">
    <details class="v15-sync-disclosure"><summary title="查看来源"><span class="v15-sync-dot"></span><strong role="status" aria-atomic="true">${statusText}</strong>${summary ? `<em class="desk-source-issues">${summary}</em>` : ''}<i aria-hidden="true" class="desk-caret"></i></summary>
      <div class="desk-popover"><b>数据自动更新</b><small>${escapeHtml(lastRead)} · 前台每 15 分钟检查</small>
      <div class="v15-sync-sources">${sourceItems}</div>
      <div class="desk-popover-actions"><button class="v13-action" data-page="health">查看来源</button>
      <button class="v13-action" data-refresh-all ${phase === 'refreshing' ? 'disabled' : ''}>${phase === 'refreshing' ? '更新中…' : '全部刷新'}</button></div></div>
    </details>
  </section>`;
}

function companyCard({ page, name, value, label, source, unverified, dateLabel = '数据截至' }) {
  const amount = unverified ? '待核验' : formatCurrency(value, '待核验');
  const businessDate = formatBusinessDate(source?.dataStatus?.dataDate ?? source?.dataDate);
  const readTime = formatBeijingReadTime(source?.fetchedAt);
  const hasValue = amount !== '待核验';
  const unavailable = unverified ? '本轮未核实' : source?.summary?.unverifiedReceiptCount > 0
    ? '收款凭证待核实' : source?.dataStatus?.currentMonthIncomeRows === 0 ? '本月暂无入账凭证' : '缺少核算依据';
  const period = businessDate === '待核验' && readTime !== '待核验' && !hasValue ? unavailable : dateLabel + ' ' + businessDate;
  return `<button data-page="${page}" data-value-state="${hasValue ? 'available' : 'unverified'}"><span>${name}</span><strong>${amount}</strong><small>${label}</small><small>${period}</small><small>最近读取 ${readTime}</small><span class="desk-company-action">${amount === '待核验' ? '查看来源' : '查看明细'}<i class="desk-glyph desk-chevron" aria-hidden="true"></i></span></button>`;
}

export function renderCompanyOverviewHtml(viewModel = {}) {
  const companies = viewModel.companyOperating || {};
  const sourceUnverified = (source) => {
    const payload = viewModel.sources?.[source];
    return homeSourcesUnverified(viewModel, source) || ['failed', 'error'].includes(payload?.state)
      || payload?.health?.state === 'failed' || Boolean(payload?.safeCode);
  };
  const { huahuo, lingli, wanjia } = viewModel.sources || {};
  const hh = evidenceSummary('huahuo', huahuo);
  const ll = evidenceSummary('lingli', lingli);
  const outstanding = hh && Object.hasOwn(hh, 'outstandingAmount') ? hh.outstandingAmount : companies.huahuo?.finance?.outstanding?.value;
  const cashIn = ll && Object.hasOwn(ll, 'received') ? ll.received : companies.lingli?.finance?.cashIn?.value;
  const latest = latestWanjiaSnapshot(wanjia);
  const currentWanjia = !wanjia?.dataStatus || (
    wanjia.dataStatus.state === 'realtime_validated'
    && (wanjia.dataStatus.validation === 'passed' || wanjia.dataStatus.validation == null)
    && (!viewModel.today || wanjia.dataStatus.dataDate === viewModel.today)
    && !wanjia.latestSnapshot && wanjia.dataStatus.latestRecordCount == null
  );
  const paymentGmv = latest ? latest.paymentGmv : currentWanjia
    ? companies.wanjia?.businessVolume?.value ?? wanjia?.summary?.paymentGmv : null;
  const matched = latest && !sourceUnverified('wanjia') && wanjia.latestSnapshot.records.every(row => row.syncBatchId);
  const scope = matched ? wanjiaMatchScope(wanjia, latest) : null;
  const paymentLabel = scope
    ? `匹配商户支付 GMV<br>${scope.matched}${scope.total == null ? '' : ' / ' + scope.total} 家 · 非收入`
    : latest ? '最近批次支付 GMV · 非收入' : '支付 GMV · 非收入';
  return `${companyCard({ page: 'local-life', name: '万嘉网络', value: paymentGmv, label: paymentLabel, source: wanjia, unverified: sourceUnverified('wanjia') })}
        ${companyCard({ page: 'spark-media', name: '花火影像', value: outstanding, label: '待回款', source: viewModel.sources?.huahuo, unverified: sourceUnverified('huahuo') })}
        ${companyCard({ page: 'lingli', name: '玲丽教育', value: cashIn, dateLabel: lingli?.dataStatus?.dataDate ? '最近入账' : '数据截至', label: '本月实收', source: viewModel.sources?.lingli, unverified: sourceUnverified('lingli') })}`;
}

function weatherSummary(weather = {}) {
  const locationAction = `<button class="v13-action v13-action-quiet weather-location-action" type="button" data-weather-location>使用当前位置</button>`;
  if (weather.state === 'ready') return `<aside class="v15-weather" aria-label="今日天气"><i class="desk-cloud desk-glyph" aria-hidden="true"></i><div><strong>${escapeHtml(weather.location?.name || '天气')} · ${escapeHtml(weather.summary || '待确认')}</strong><small>${escapeHtml(`${weather.temperatureC ?? '—'}°C`)}${weather.apparentTemperatureC != null ? ` · 体感 ${escapeHtml(`${weather.apparentTemperatureC}°C`)}` : ''}</small>${locationAction}<small>仅在点击后请求本机定位，不保存精确位置</small></div></aside>`;
  return `<aside class="v15-weather is-pending" aria-label="今日天气"><i class="desk-cloud desk-glyph" aria-hidden="true"></i><div><strong>天气${weather.state === 'loading' || weather.state === 'locating' ? '读取中' : '暂不可用'}</strong>${locationAction}<small>${escapeHtml(weather.message || '仅在点击后请求本机定位；拒绝后继续使用默认城市')}</small></div></aside>`;
}

export function deskHeader(viewModel, presence) {
  const autoRefresh = homeAppearsOffline(viewModel) ? { ...viewModel.autoRefresh, phase: 'offline' } : homeRefreshStatus(viewModel);
  const queue = partitionDecisions(viewModel.decisions);
  const pending = homeSourcesUnverified(viewModel, ...DECISION_SOURCES);
  const queueCount = pending ? '待核验' : queue.ceo.length;
  return `<section class="v14-hero desk-head" data-home-presence="work" data-presence-tone="${escapeHtml(presence.tone)}">
    <div class="desk-toolbar">
      <time>${escapeHtml(dayLabel(viewModel.today))}</time>${syncRail(autoRefresh)}${layoutButton()}
      <button type="button" class="desk-plus desk-icon-button" data-quick-capture aria-label="快速收集" title="快速收集"></button>
      <details class="v14-quick-menu"><summary aria-label="更多操作" title="更多操作">更多操作</summary><div>
        <button class="v13-action" data-agent-draft="ceo">生成 CEO 建议</button>
        <button class="v13-action" data-task-capture>新建任务</button>
        <button class="v13-action" data-page="enterprise">查看项目</button>
        <button class="v13-action" data-page="today">查看行动</button>
        <button class="v13-action" data-page="life">生活首页</button>
        <div class="desk-menu-info"><b>${escapeHtml(presence.title)}</b><p>${escapeHtml(presence.summary)}</p>
          <button class="v13-action v13-action-primary" data-page="${escapeHtml(presence.primaryAction?.target || 'decisions')}">${escapeHtml(presence.primaryAction?.label || '待我决策')}</button>
        </div>
      </div></details>
    </div>
    <span role="status" class="studio-note" data-layout-note></span>
    <div class="desk-title"><h1>今日重点</h1>
      <button type="button" data-page="decisions" data-home-queue="ceo">待我决策 <b>${queueCount}</b><i aria-hidden="true" class="desk-chevron desk-glyph"></i></button>
    </div>
  </section>`;
}

function commandPanel(model = {}, expanded) {
  return `<details class="desk-command" ${expanded ? 'open' : ''}>
    <summary><i class="desk-glyph desk-query" aria-hidden="true"></i><span>问 AI，或快速记录</span><i class="desk-glyph desk-mic" aria-hidden="true"></i></summary>
    ${renderAiCommandHtml(model)}
  </details>`;
}

export function render(container, viewModel = {}) {
  if (!container) return;
  const state = viewModel.state;
  if (VIEW_STATES.includes(state)) {
    container.innerHTML = renderState(state, 'CEO 总览');
    return;
  }
  const health = Array.isArray(viewModel.health) ? viewModel.health : [];
  const synced = health.filter((item) => item.state === 'synced').length;
  const mustRead = viewModel.mustRead || [];
  const activeDecisions = partitionDecisions(viewModel.decisions).ceo;
  const workDates = viewModel.importantDates?.work || [];
  const agenda = todayWorkEvents(viewModel.calendar, viewModel.today);
  const decisionsUnverified = homeSourcesUnverified(viewModel, ...DECISION_SOURCES);
  const calendarUnverified = homeSourcesUnverified(viewModel, 'sync', 'calendar');
  const intelligenceUnverified = homeSourcesUnverified(viewModel, 'intelligence');
  const unverified = homeDataUnverified(viewModel);
  const presence = (!unverified && viewModel.homePresence) || buildWorkHomepagePresence({ ...viewModel, decisions: activeDecisions });
  const metric = (value, needsVerification = unverified) => needsVerification ? '待核验' : displayValue(value, '待核验');
  const refresh = homeRefreshStatus(viewModel);
  const outdated = refresh?.phase === 'stale' || refresh?.staleReason;
  const healthCount = health.length && !outdated ? `${synced}/${health.length}` : '待核验';
  const commandOpen = container.querySelector?.('.desk-command')?.open;
  const expanded = [...(container.querySelectorAll?.('.desk-item[open]') || [])].map(row => row.dataset.focusKey);
  const retained = ['.desk-metrics', '.desk-more', '.v15-sync-disclosure', '.v14-quick-menu'].filter(key => container.querySelector?.(key)?.open);
  const highlights = highlightModules(viewModel, activeDecisions, agenda, calendarUnverified);
  const companies = `<section class="desk-business" data-module="companies" aria-label="公司经营"><h2>公司经营</h2><div class="company-overview">${renderCompanyOverviewHtml(viewModel)}</div></section>`;
  const insights = `<div data-module="insights">
    <details class="desk-metrics"><summary>数据概览</summary>
    <div class="v14-kpi-grid">
      <article><span>待我决策</span><strong>${metric(activeDecisions.length, decisionsUnverified)}</strong><small>需本人判断</small></article>
      <article><span>目标差距</span><strong>${metric(viewModel.gaps?.length, homeSourcesUnverified(viewModel, ...DECISION_SOURCES))}</strong><small>仅确认目标</small></article>
      <article><span>今日行动</span><strong>${metric(highlights.count)}</strong><small>最多三项</small></article>
      <article><span>行业情报</span><strong>${metric(mustRead.length, intelligenceUnverified)}</strong><small>今日必看</small></article>
      <article><span>日历冲突</span><strong>${metric(viewModel.calendarConflicts?.length, calendarUnverified)}</strong><small>工作/生活占位</small></article>
      <article><span>数据健康</span><strong>${healthCount}</strong><small>正常来源</small></article>
    </div>
    </details>
    ${viewModel.continuityPrompts?.length ? continuityPanel(viewModel.continuityPrompts) : ''}
    <details class="desk-more"><summary>简报与更多</summary>
    <section class="v14-secondary-region" aria-label="经营与支持信息"><div class="v14-main-grid">
      <article class="v13-panel"><h3>今日天气</h3>${weatherSummary(viewModel.weather)}</article>
      <article class="v13-panel"><div class="v14-section-head"><h3>行动与提醒</h3><button class="v13-action" data-page="today">查看行动</button></div><p>${unverified ? '提醒待核验' : `${displayValue(viewModel.reminderQueue?.length)} 条提醒`}</p><p>事实来自飞书与 Supabase，正式写入须确认。</p></article>
      <article class="v13-panel"><div class="v14-section-head"><h3>今日行业情报</h3><button class="v13-action" data-page="intelligence">情报中心</button></div>${mustRead.length ? `<div class="v13-list">${mustRead.slice(0, 5).map((item) => `<div class="v13-row"><div><strong>${escapeHtml(item.title)}</strong><div class="v13-meta">${escapeHtml(item.sourceName)} · ${escapeHtml((item.relevantCompanies || []).join('/'))}</div></div><span class="v13-chip">${escapeHtml(item.score ?? '—')}</span></div>`).join('')}</div>` : renderState(viewModel.intelligenceState || 'empty', '每日行业情报')}</article>
      <article class="v13-panel"><div class="v14-section-head"><h3>关键期限</h3><button class="v13-action" data-important-dates-open="work">查看全部</button></div>${importantDateRows(workDates)}</article>
      <article class="v13-panel"><div class="v14-section-head"><h3>晨间简报</h3><span>07:30</span></div><p>${escapeHtml(viewModel.morningDigest?.body || '等待今日数据')}</p><div class="v14-section-head"><h3>晚间简报</h3><span>21:30</span></div><p>${escapeHtml(viewModel.eveningDigest?.body || '等待今日数据')}</p><small>仅在你开启系统提醒后推送，不会自动外发。</small></article>
      <article class="v13-panel"><h3>系统健康</h3><div class="v13-value">${healthCount}</div><p>${outdated ? '上次数据待核验' : escapeHtml(viewModel.syncStatus || '等待同步')}</p></article>
    </div></section></details></div>`;
  container.innerHTML = `<div class="v14-dashboard">
    ${deskHeader(viewModel, presence)}
    ${composeHome(viewModel, { ...highlights, companies, insights })}
    ${commandPanel(viewModel.aiCommand, commandOpen)}
    ${importantDatesDrawer(viewModel, workDates)}</div>`;
  for (const key of retained) { const row = container.querySelector(key); if (row) row.open = true; }
  for (const row of container.querySelectorAll?.('.desk-item') || []) {
    if (expanded.includes(row.dataset.focusKey)) row.open = true;
  }
}
