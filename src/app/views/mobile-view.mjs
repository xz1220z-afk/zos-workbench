import { buildWorkHomepagePresence, homeDataUnverified } from '../homepage-presence.mjs?v=2.12.2';
import { escapeHtml } from './view-utils.mjs?v=2.12.2';
import { partitionDecisions } from '../decision-center.mjs?v=2.12.2';
import { humanText } from '../value-utils.mjs?v=2.12.2';
import { buildMobileDashboard } from '../mobile-dashboard.mjs?v=2.12.2';

function count(items) { return Array.isArray(items) ? items.length : 0; }

const METRIC_LABELS = Object.freeze({ total: 'Agent 总数', running: '运行中', completed: '已完成', failed: '需处理' });
const SECTION_LABELS = Object.freeze({ companies: '公司经营', calendar: '今日日程', intelligence: '行业情报', health: '数据健康' });
const LEGACY_SECTION_IDS = Object.freeze({ companies: 'mobile-business-exceptions', calendar: 'mobile-quick-capture', intelligence: 'mobile-target-gaps', health: 'mobile-health' });

function renderTopActions(actions, unverified) {
  const items = actions.length
    ? actions.map((item, index) => `<li><strong>0${index + 1} · ${escapeHtml(humanText(item.title || item.factSummary || item.id, '待确认行动'))}</strong><small>${escapeHtml(humanText(item.reason, '今日优先行动'))}</small></li>`).join('')
    : unverified ? '<li>今日行动待核验</li>' : '<li><strong>暂未生成行动</strong><small>刷新来源后会显示今日优先事项。</small></li>';
  return `<section id="mobile-today" class="mobile-ceo-panel mobile-ceo-actions"><header><h3>今日 Top 3</h3><button class="v13-action" data-page="today">查看行动</button></header><ol>${items}</ol></section>`;
}

function renderMobileSections(sections, unverified) {
  return `<section class="mobile-ceo-sections" aria-label="行动摘要">${sections.map((section) => `<details id="${LEGACY_SECTION_IDS[section.id]}" class="mobile-ceo-summary"><summary><span>${SECTION_LABELS[section.id]}</span><strong>${unverified ? '待核验' : section.count}</strong></summary><p>${unverified ? '请查看来源状态。' : section.count ? `有 ${section.count} 项需要查看。` : '当前没有需要处理的事项。'}</p><button class="v13-action" data-page="${section.pageId}">查看${SECTION_LABELS[section.id]}</button></details>`).join('')}</section>`;
}

export function render(container, viewModel = {}) {
  if (!container) return;
  const decisions = partitionDecisions(viewModel.decisions).ceo;
  const mobile = buildMobileDashboard(viewModel);
  const unverified = homeDataUnverified(viewModel);
  const headline = unverified ? buildWorkHomepagePresence(viewModel) : mobile.headline;
  container.innerHTML = `<section id="mobile-decisions" class="mobile-ceo-head"><small>CEO ACTION COCKPIT</small><h2>${escapeHtml(headline.title)}</h2><p>${escapeHtml(headline.summary)}</p><span>${unverified ? '待决策数量待核验' : `${count(decisions)} 项需要确认`}</span></section>
    ${renderTopActions(mobile.topActions, unverified)}
    <section class="mobile-agent-metrics" aria-label="Agent 运行状态">${Object.entries(mobile.agentMetrics).map(([key, value]) => `<article data-agent-metric="${key}"><strong>${value}</strong><span>${METRIC_LABELS[key]}</span></article>`).join('')}</section>
    ${renderMobileSections(mobile.sections, unverified)}`;
}
