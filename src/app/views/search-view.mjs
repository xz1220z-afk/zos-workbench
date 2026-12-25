import { escapeHtml, renderState } from './view-utils.mjs?v=2.15.2';
import { SEARCH_SCOPES } from '../search-center.mjs?v=2.15.2';

const AUTHORITY = {
  business_fact: '飞书事实', knowledge_metadata: '知识元数据', intelligence_candidate: '情报候选',
  user_action: '本人行动', private_life: '个人私有', content_work: '内容工作',
  agent_record: 'Agent 记录', content_asset: '素材资产',
};
export function renderSearchResults(viewModel) {
  const results=viewModel.searchResults || [];
  if (!viewModel.searchQuery?.trim()) return '<p class="exec-note">输入关键词，空格可组合公司、客户和项目名。仅搜索已载入的资料。</p>';
  return results.length ? `<p class="exec-note" role="status">找到 ${viewModel.searchTotal ?? results.length} 条 · 显示 ${results.length} 条</p>
    <div class="search-result-list">${results.map((item, position) => `<article><span class="source-pill">${escapeHtml(AUTHORITY[item.authority] || item.authority)}</span><h3>${item.target ? `<button type="button" class="v13-action" data-search-result="${position}" aria-label="${item.target.kind ? '打开' : '查看来源 '}${escapeHtml(item.title)}">${escapeHtml(item.title)}</button>` : escapeHtml(item.title)}</h3><p>${escapeHtml(item.subtitle || item.source)}</p></article>`).join('')}</div>
    ${results.length<viewModel.searchTotal?'<button class="exec-link" type="button" data-search-more>显示更多结果</button>':''}`
    : renderState('empty','搜索结果');
}
export function render(container, viewModel = {}) {
  if (!container) return;
  const active=viewModel.searchScope || 'all';
  const focused=container.ownerDocument?.activeElement;
  const selection=focused?.id==='globalSearchInput'?[focused.selectionStart,focused.selectionEnd]:null;
  container.innerHTML = `<form class="global-search" id="globalSearchForm" role="search"><label for="globalSearchInput">搜索工作台</label>
    <div><input type="search" id="globalSearchInput" name="query" value="${escapeHtml(viewModel.searchQuery || '')}" maxlength="120" placeholder="项目、客户、商户编号、任务、历史情报" autocomplete="off" enterkeyhint="search"><button class="v13-action v13-action-primary">搜索</button></div></form>
    <div class="exec-filters" role="group" aria-label="搜索范围">${Object.entries(SEARCH_SCOPES).map(([value,title])=>
      `<button type="button" data-search-scope="${value}" aria-pressed="${value===active}">${title}</button>`).join('')}</div>
    <p class="exec-note">${active==='private'?'仅查看本人的私人记录。离开搜索页后将退出私人范围。':'默认不含私人记录。未核验的经营批次不进入搜索。'}</p>
    <div id="searchMatches" aria-live="polite">${renderSearchResults(viewModel)}</div>`;
  if (selection) {
    const field=container.querySelector('#globalSearchInput');
    field.focus({preventScroll:true});field.setSelectionRange(...selection);
  }
}
