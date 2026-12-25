import { digestHeadline } from '../industry-digest.mjs?v=2.15.2';
import { composeHome } from '../studio-home.mjs?v=2.15.2';
import { buildRunBoard } from '../studio-runs.mjs?v=2.15.2';
import { deskHeader, highlightModules, renderCompanyOverviewHtml } from './dashboard-view.mjs?v=2.15.2';
import { buildWorkHomepagePresence, DECISION_SOURCES, homeDataUnverified, homeSourcesUnverified } from '../homepage-presence.mjs?v=2.15.2';
import { escapeHtml } from './view-utils.mjs?v=2.15.2';
import { partitionDecisions } from '../decision-center.mjs?v=2.15.2';
import { todayWorkEvents } from '../calendar-center.mjs?v=2.15.2';
import { buildMobileDashboard } from '../mobile-dashboard.mjs?v=2.15.2';

function count(items) { return Array.isArray(items) ? items.length : 0; }

const METRIC_LABELS = Object.freeze({ total: 'Agent 总数', running: '运行中', completed: '已完成', failed: '需处理' });
const SECTION_LABELS = Object.freeze({ companies: '公司经营', intelligence: '行业情报', health: '数据健康' });
const LEGACY_SECTION_IDS = Object.freeze({ companies: 'mobile-business-exceptions', intelligence: 'mobile-target-gaps', health: 'mobile-health' });

function renderMobileSections(sections, unverified, viewModel) {
  const needsVerification = {
    intelligence: homeSourcesUnverified(viewModel, 'intelligence'),
    health: unverified,
  };
  // The live agenda above already links to the calendar and shows its verified count.
  const cards = sections.filter(section => section.id !== 'calendar').map((section) => {
    const isCompanies = section.id === 'companies';
    const sectionUnverified = needsVerification[section.id];
    const value = section.id === 'intelligence' ? '今日必看 '+section.count+' 条' : section.count;
    const countLabel = isCompanies ? '' : `<strong>${sectionUnverified ? '待核验' : value}</strong>`;
    const detail = section.id === 'intelligence' && viewModel.dailyIndustry && !sectionUnverified
      ? escapeHtml(digestHeadline(viewModel.dailyIndustry))
      : sectionUnverified ? '请查看来源状态。'
      : section.count ? `有 ${section.count} 项需要查看。` : '当前没有需要处理的事项。';
    const body = isCompanies ? `<div class="company-overview">${renderCompanyOverviewHtml(viewModel)}</div>` : `<p>${detail}</p>`;
    const action = isCompanies ? '' : `<button class="v13-action" data-page="${section.pageId}">查看${SECTION_LABELS[section.id]}</button>`;
    return `<details id="${LEGACY_SECTION_IDS[section.id]}" class="mobile-ceo-summary"${isCompanies ? ' open' : ''}><summary><span>${SECTION_LABELS[section.id]}</span>${countLabel}</summary>${body}${action}</details>`;
  }).join('');
  return `<section class="mobile-ceo-sections" aria-label="行动摘要">${cards}</section>`;
}

export function render(container, viewModel = {}) {
  if (!container) return;
  const decisions = partitionDecisions(viewModel.decisions).ceo;
  const mobile = buildMobileDashboard(viewModel);
  const unverified = homeDataUnverified(viewModel);
  const decisionsUnverified = homeSourcesUnverified(viewModel, ...DECISION_SOURCES);
  const headline = unverified ? buildWorkHomepagePresence({ ...viewModel, decisions }) : mobile.headline;
  const agenda = todayWorkEvents(viewModel.calendar, viewModel.today);
  const prior = new Map([...(container.querySelectorAll?.('details[id], [data-focus-key]') || [])]
    .map(row => [row.id || row.dataset.focusKey, row.open]));
  const highlights = highlightModules(viewModel, decisions, agenda, homeSourcesUnverified(viewModel, 'calendar', 'sync'), true);
  const companies = renderMobileSections(mobile.sections.filter(s => s.id === 'companies'), unverified, viewModel);
  const board = buildRunBoard(viewModel);
  const metrics = { ...mobile.agentMetrics };
  for (const [key, state] of [['running','active'], ['completed','completed'], ['failed','failed']]) {
    metrics[key] = board.known ? (board[state] || (board.unknown ? null : 0)) : metrics.total === 0 ? 0 : null;
  }
  const insights = `<div data-module="insights"><details class="z15-more" id="z15-more"><summary>情报与工作概览</summary>
    ${renderMobileSections(mobile.sections.filter(s => s.id === 'intelligence'), unverified, viewModel)}
    <details id="mobile-decisions" class="mobile-ceo-summary" aria-description="CEO ACTION COCKPIT">
      <summary>待我决策 <strong>${decisionsUnverified ? '待决策数量待核验' : `${count(decisions)} 项需要确认`}</strong></summary>
      <strong>${escapeHtml(headline.title)}</strong><p>${escapeHtml(headline.summary)}</p>
      <button class="v13-action" data-page="decisions">查看决策</button>
    </details>
    ${viewModel.liveStatus && !board.known ? '' : `<details id="mobile-runs" class="mobile-ceo-summary"><summary>岗位与记录概览</summary>
    <section class="mobile-agent-metrics" aria-label="Agent 运行状态">${Object.entries(metrics).map(([key, value]) => `<article data-agent-metric="${key}" data-verified="${value !== null}"><strong>${value ?? '待核验'}</strong><span>${METRIC_LABELS[key]}</span></article>`).join('')}</section>
</details>`}</details></div>`;
  container.innerHTML = `${deskHeader(viewModel, headline)}<div id="mobile-today">
    ${composeHome(viewModel, {...highlights, companies, insights})}</div>`;
  for (const row of container.querySelectorAll?.('details[id], [data-focus-key]') || []) {
    const key = row.id || row.dataset.focusKey;
    if (prior.has(key)) row.open = prior.get(key);
  }
}
