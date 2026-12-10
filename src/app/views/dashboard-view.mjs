import { displayValue, escapeHtml, renderState, VIEW_STATES } from './view-utils.mjs?v=2.12.2';
import { formatCurrency, humanText } from '../value-utils.mjs?v=2.12.2';
import { partitionDecisions } from '../decision-center.mjs?v=2.12.2';
import { buildWorkHomepagePresence, homeDataUnverified } from '../homepage-presence.mjs?v=2.12.2';
import { renderAiCommandHtml } from './ai-command-view.mjs?v=2.12.2';

export { VIEW_STATES };

function decisionRows(decisions = [], unverified = false) {
  if (!decisions.length) return unverified ? '<p class="v13-meta">待决策数量待核验</p>' : renderState('empty', '待我决策');
  return `<div class="v13-list">${decisions.slice(0, 4).map((item) => `
    <div class="v13-row"><div><strong>${escapeHtml(item.status === 'pending_resolution' ? humanText(item.decisionNote, '来源风险已消失，待确认解除') : humanText(item.factSummary || item.title, '待核对事项'))}</strong><div class="v13-meta">${escapeHtml(humanText(item.recommendedAction, '等待人工判断'))}</div></div><span class="v13-chip">${escapeHtml(humanText(item.severity, '关注'))}</span></div>
  `).join('')}</div>`;
}

function importantDateRows(items = []) {
  if (!items.length) return renderState('empty', '未来 30 天关键期限');
  return `<div class="v13-list">${items.slice(0, 4).map((item) => `<div class="v13-row"><div><strong>${escapeHtml(item.title)}</strong><div class="v13-meta">${escapeHtml(item.occurrence)} · ${escapeHtml(item.company || 'CEO')}</div></div><span class="v13-chip">${item.days === 0 ? '今天' : `${item.days} 天`}</span></div>`).join('')}</div>`;
}

function importantDatesDrawer(viewModel, items) {
  if (viewModel.importantDatesPanel !== 'work') return '';
  return `<aside class="important-dates-drawer" role="dialog" aria-modal="true" aria-label="全部关键期限"><header><div><small>未来 30 天</small><h2>关键期限</h2></div><button data-important-dates-close aria-label="关闭">×</button></header>${importantDateRows(items)}<footer><button class="v13-action v13-action-primary" data-countdown-capture>＋ 新增关键期限</button></footer></aside><div class="task-drawer-backdrop" data-important-dates-close></div>`;
}

function continuityPanel(items = []) {
  return `<article class="v13-panel v14-span-3 ai-continuity-panel"><div class="v14-section-head"><div><span class="v14-kicker">CONTINUITY LOOP</span><h3>✦ AI 推进提醒</h3></div><button class="v13-action" data-page="tasks">任务中心</button></div>${items.length ? `<div class="ai-continuity-list">${items.slice(0, 4).map((item) => `<div class="ai-continuity-row" data-continuity-kind="${escapeHtml(item.kind)}"><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></div>${item.action === 'open_task' ? `<button class="v13-action" data-page="tasks">打开任务</button>` : `<button class="v13-action v13-action-primary" data-continuity-draft="${escapeHtml(item.id)}" data-continuity-title="${escapeHtml(item.title)}">生成任务草案</button>`}</div>`).join('')}</div>` : renderState('empty', 'AI 推进提醒')}</article>`;
}

const SOURCE_LABELS = Object.freeze({
  sync: '跨端', wanjia: '万嘉', huahuo: '花火', lingli: '玲丽', projects: '项目', intelligence: '情报', calendar: '日历', all: '全部',
});

const SAFE_MESSAGES = Object.freeze({
  authentication_required: '需要重新登录',
  feishu_permission_denied: '飞书读取权限待检查',
  feishu_resource_not_found: '数据表配置待检查',
  feishu_field_mismatch: '字段配置待检查',
  feishu_configuration_missing: '来源尚未配置',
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
  const succeeded = new Set(autoRefresh.succeeded || []);
  const failed = new Map((autoRefresh.failed || []).map((item) => [item.source, item.safeCode]));
  const statusText = phase === 'refreshing' ? '后台更新中'
    : phase === 'partial' ? '部分来源未更新'
      : phase === 'offline' ? '离线 · 使用缓存'
        : phase === 'authentication_required' ? '需要登录 Supabase'
          : phase === 'stale' ? '数据超过 30 分钟未更新'
            : autoRefresh.lastSuccessAt ? '自动更新已开启' : '等待首次完整刷新';
  const sourceItems = ['wanjia', 'huahuo', 'lingli', 'projects', 'intelligence', 'calendar', 'sync'].map((source) => {
    const code = failed.get(source) || failed.get('all');
    const state = code ? 'failed' : succeeded.has(source) ? 'synced' : 'pending';
    const detail = code ? SAFE_MESSAGES[code] || '本轮未更新' : state === 'synced' ? '已更新' : '等待本轮';
    return `<span class="v15-sync-source is-${state}"><b>${SOURCE_LABELS[source]}</b> ${escapeHtml(detail)}</span>`;
  }).join('');
  const time = autoRefresh.lastSuccessAt ? new Date(autoRefresh.lastSuccessAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + '（北京时间）' : '尚无完整时间';
  return `<section class="v15-sync-rail" data-sync-phase="${escapeHtml(phase)}">
    <details class="v15-sync-disclosure"><summary><span class="v15-sync-dot"></span><span><strong>数据自动更新 · ${statusText}</strong><small>最近完整刷新 ${escapeHtml(time)} · 前台每 15 分钟检查</small></span><em>查看来源</em></summary>
      <div class="v15-sync-sources">${sourceItems}</div>
    </details>
    <button class="v13-action" data-refresh-all ${phase === 'refreshing' ? 'disabled' : ''}>${phase === 'refreshing' ? '更新中…' : '全部刷新'}</button>
  </section>`;
}

function weatherSummary(weather = {}) {
  const locationAction = `<button class="v13-action v13-action-quiet weather-location-action" type="button" data-weather-location>使用当前位置</button>`;
  if (weather.state === 'ready') return `<aside class="v15-weather" aria-label="今日天气"><span>☀</span><div><strong>${escapeHtml(weather.location?.name || '天气')} · ${escapeHtml(weather.summary || '待确认')}</strong><small>${escapeHtml(`${weather.temperatureC ?? '—'}°C`)}${weather.apparentTemperatureC != null ? ` · 体感 ${escapeHtml(`${weather.apparentTemperatureC}°C`)}` : ''}</small>${locationAction}<small>仅在点击后请求本机定位，不保存精确位置</small></div></aside>`;
  return `<aside class="v15-weather is-pending" aria-label="今日天气"><span>☀</span><div><strong>天气${weather.state === 'loading' || weather.state === 'locating' ? '读取中' : '暂不可用'}</strong>${locationAction}<small>${weather.message || '仅在点击后请求本机定位；拒绝后继续使用默认城市'}</small></div></aside>`;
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
  const companies = viewModel.companyOperating || {};
  const workDates = viewModel.importantDates?.work || [];
  const unverified = homeDataUnverified(viewModel);
  const presence = (!unverified && viewModel.homePresence) || buildWorkHomepagePresence({ ...viewModel, decisions: activeDecisions });
  const metric = (value) => unverified ? '待核验' : displayValue(value);
  const autoRefresh = viewModel.online === false ? { ...viewModel.autoRefresh, phase: 'offline' } : viewModel.autoRefresh;
  container.innerHTML = `<div class="v14-dashboard">
    ${syncRail(autoRefresh)}
    <section class="v14-hero v25-glass-hero" data-home-presence="work" data-presence-tone="${escapeHtml(presence.tone)}"><div><span class="v14-kicker">${escapeHtml(presence.kicker)} · ${escapeHtml(viewModel.today || '')}</span><h2>${escapeHtml(presence.title)}</h2><p>${escapeHtml(presence.summary)}</p><div class="v14-hero-actions"><button class="v13-action v13-action-primary" data-page="${escapeHtml(presence.primaryAction.target)}">${escapeHtml(presence.primaryAction.label)}</button><button class="v13-action" data-quick-capture>＋ ${escapeHtml(presence.secondaryAction.label)}</button><details class="v14-quick-menu"><summary>更多操作</summary><div><button class="v13-action" data-agent-draft="ceo">生成 CEO 建议</button><button class="v13-action" data-page="tasks">新建任务</button><button class="v13-action" data-page="enterprise">查看项目</button></div></details></div></div><div class="v14-hero-aside">${weatherSummary(viewModel.weather)}<div class="v25-hero-boundary">事实来自飞书与 Supabase；AI 只做建议，所有正式写入须确认。</div></div></section>
    <div class="v14-kpi-grid">
      <article><span>待我决策</span><strong>${metric(activeDecisions.length)}</strong><small>需本人判断</small></article>
      <article><span>目标差距</span><strong>${metric(viewModel.gaps?.length)}</strong><small>仅确认目标</small></article>
      <article><span>今日行动</span><strong>${metric(viewModel.todayTop3?.length)}</strong><small>最多三项</small></article>
      <article><span>行业情报</span><strong>${metric(mustRead.length)}</strong><small>今日必看</small></article>
      <article><span>日历冲突</span><strong>${metric(viewModel.calendarConflicts?.length)}</strong><small>工作/生活占位</small></article>
      <article><span>数据健康</span><strong>${health.length && !unverified ? `${synced}/${health.length}` : '待核验'}</strong><small>正常来源</small></article>
    </div>
    <div class="v14-main-grid">
      <article class="v13-panel v14-span-2 v14-today-panel"><div class="v14-section-head"><h3>◎ 今日 Top 3 <span class="v13-chip">${displayValue(viewModel.reminderQueue?.length)} 条提醒</span></h3><button class="v13-action" data-page="today">查看行动</button></div>${(viewModel.todayTop3 || []).length ? `<div class="v13-list">${viewModel.todayTop3.slice(0, 3).map((item, index) => `<div class="v13-row"><div><strong>0${index + 1} · ${escapeHtml(humanText(item.title || item.factSummary || item.id, '待确认行动'))}</strong><div class="v13-meta">${escapeHtml(humanText(item.reason, '待确认优先原因'))}${item.dueAt ? ` · ${escapeHtml(item.dueAt)}` : ''}</div></div><div>${item.sourceType === 'decision' ? `<button class="v13-action" data-preview-decision="${escapeHtml(item.sourceId)}">预览催办</button>` : ''}<span class="v13-chip">${escapeHtml(humanText(item.sourceType, '行动'))}</span></div></div>`).join('')}</div>` : unverified ? '<p class="v13-meta">今日行动待核验</p>' : renderState('empty', '今日行动')}</article>
      <article class="v13-panel"><div class="v14-section-head"><h3>◎ 待我决策</h3><button class="v13-action" data-page="decisions">全部</button></div>${decisionRows(activeDecisions, unverified)}</article>
    </div>
    ${renderAiCommandHtml(viewModel.aiCommand)}
    <div class="v14-main-grid">${continuityPanel(viewModel.continuityPrompts || [])}</div>
    <section class="v14-secondary-region" aria-label="经营与支持信息"><div class="v14-main-grid">
      <article class="v13-panel v14-span-2"><div class="v14-section-head"><h3>◫ 三家公司经营全景</h3><span>真实来源</span></div><div class="company-overview">
        <button data-page="local-life"><span>万嘉网络</span><strong>${unverified ? '待核验' : formatCurrency(companies.wanjia?.businessVolume?.value ?? viewModel.sources?.wanjia?.summary?.paymentGmv)}</strong><small>支付 GMV · 非收入</small></button>
        <button data-page="spark-media"><span>花火影像</span><strong>${unverified ? '待核验' : formatCurrency(companies.huahuo?.finance?.outstanding?.value ?? viewModel.sources?.huahuo?.summary?.outstandingAmount)}</strong><small>待回款</small></button>
        <button data-page="lingli"><span>玲丽教育</span><strong>${unverified ? '待核验' : formatCurrency(companies.lingli?.finance?.cashIn?.value ?? viewModel.sources?.lingli?.summary?.received)}</strong><small>本月实收</small></button>
      </div></article>
      <article class="v13-panel"><div class="v14-section-head"><h3>◌ 今日行业情报</h3><button class="v13-action" data-page="intelligence">情报中心</button></div>${mustRead.length ? `<div class="v13-list">${mustRead.slice(0, 5).map((item) => `<div class="v13-row"><div><strong>${escapeHtml(item.title)}</strong><div class="v13-meta">${escapeHtml(item.sourceName)} · ${escapeHtml((item.relevantCompanies || []).join('/'))}</div></div><span class="v13-chip">${escapeHtml(item.score ?? '—')}</span></div>`).join('')}</div>` : renderState(viewModel.intelligenceState || 'empty', '每日行业情报')}</article>
      <article class="v13-panel"><div class="v14-section-head"><h3>▦ 我的日程</h3><button class="v13-action" data-page="calendar">完整日历</button></div>${(viewModel.calendar || []).length ? `<div class="v13-list">${viewModel.calendar.slice(0, 5).map((event) => `<div class="v13-row"><div><strong>${escapeHtml(event.title)}</strong><div class="v13-meta">${escapeHtml(event.startAt.slice(5, 16).replace('T', ' '))}</div></div><span class="v13-chip">${escapeHtml(event.company)}</span></div>`).join('')}</div>` : renderState('empty', '今日日程')}</article>
      <article class="v13-panel"><div class="v14-section-head"><h3>⏳ 关键期限</h3><button class="v13-action" data-important-dates-open="work">查看全部</button></div>${importantDateRows(workDates)}</article>
      <article class="v13-panel"><div class="v14-section-head"><h3>☀ 晨间简报</h3><span>07:30</span></div><p>${escapeHtml(viewModel.morningDigest?.body || '等待今日数据')}</p><div class="v14-section-head"><h3>☾ 晚间简报</h3><span>21:30</span></div><p>${escapeHtml(viewModel.eveningDigest?.body || '等待今日数据')}</p><small>仅在你开启系统提醒后推送，不会自动外发。</small></article>
      <article class="v13-panel"><h3>◉ 系统健康</h3><div class="v13-value">${health.length && !unverified ? `${synced}/${health.length}` : '待核验'}</div><p>${escapeHtml(viewModel.syncStatus || '等待同步')}</p></article>
    </div></section>${importantDatesDrawer(viewModel, workDates)}</div>`;
}
