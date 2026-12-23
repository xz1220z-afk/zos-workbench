const DEFAULT_TITLES = Object.freeze({
  dashboard: 'CEO 指挥中心', decisions: '待我决策', today: '今日行动',
  'local-life': '万嘉网络', 'spark-media': '花火影像', enterprise: '企业项目',
  targets: '经营目标', health: '异常中心', 'zos-brain': 'ZOS 企业大脑',
  risk: '风险中心', inbox: '收集箱', tasks: '任务', privacy: '隐私与数据', settings: '设置',
  life: '生活首页', lingli: '玲丽教育', calendar: '日历中心', intelligence: '情报中心',
  search: '全局搜索', relations: '关系与跟进', reviews: '复盘中心',
  'content-growth': '内容增长中心', 'agent-workbench': 'Agent 工作台',
});

export function pageIdFromHash(hash, hasPage = () => true) {
  const raw = String(hash || '').replace(/^#/, '').trim();
  if (!/^[a-z0-9-]+$/i.test(raw)) return '';
  return hasPage(raw) ? raw : '';
}

export function createRouter({ document, onEnter = {}, titles = DEFAULT_TITLES } = {}) {
  if (!document?.querySelectorAll) throw new Error('document is required');
  let current = document.querySelector('.page.active')?.id?.replace('page-', '') || 'dashboard';

  function navigate(pageId, options = {}) {
    const target = document.getElementById(`page-${pageId}`);
    if (!target) return false;
    document.querySelectorAll('.page').forEach((page) => page.classList.toggle('active', page === target));
    document.querySelectorAll('[data-page]').forEach((item) => item.classList.toggle('active', item.dataset.page === pageId));
    const title = document.getElementById('pageTitle');
    if (title) title.textContent = titles[pageId] || pageId;
    current = pageId;
    onEnter[pageId]?.();
    if (options.focusPage) {
      const focusTarget = target.querySelector('h1, h2') || target;
      focusTarget.setAttribute('tabindex', '-1');
      focusTarget.focus({ preventScroll: true });
    }
    return true;
  }

  function bind() {
    document.querySelectorAll('[data-page]').forEach((item) => {
      if (item.dataset.v13RouterBound) return;
      item.dataset.v13RouterBound = 'true';
      item.addEventListener('click', () => navigate(item.dataset.page));
    });
  }

  return { navigate, bind, current: () => current };
}

// Keep the native browser edge gesture intact. Only sheet headers and the open
// sidebar own a custom swipe. A child screen goes back before its parent closes.
const layers = [
  ['#executiveDialog[open]', '[data-exec-close]'],
  ['#modalOverlay.show', '.modal-actions .btn-ghost'],
  ['.mobile-ai-sheet', '[data-mobile-ai-close]'],
  ['.decision-action-drawer', '[data-decision-close]'],
  ['.calendar-drawer:not(.calendar-day-sheet)', '[data-calendar-close]'],
  ['.calendar-day-sheet', '[data-calendar-day-sheet-close]'],
  ['.task-drawer', '[data-task-close]'],
  ['.agent-detail-drawer', '[data-agent-details-close]'],
  ['.intelligence-question-drawer', '[data-intelligence-question-close]'],
  ['.important-dates-drawer', '[data-important-dates-close]'],
  ['#mobileMoreMenu:not([hidden])', '.mobile-more-close'],
  ['#sidebar.open', '#sidebarOverlay'],
];

export function changedEditor(panel) {
  return [...panel.querySelectorAll('input, textarea, select')].some(field => {
    if (field.disabled || field.readOnly || field.type === 'hidden' || field.matches('[data-exec-query], [data-exec-metric]')) return false;
    if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
    if (field.tagName === 'SELECT') {
      const flags = [...field.options].map(o => o.defaultSelected);
      if (!field.multiple && !flags.includes(true)) return field.selectedIndex > 0;
      return [...field.options].some((o,i) => o.selected !== flags[i]);
    }
    return field.value !== field.defaultValue;
  });
}

export function dismissalSwipe(dx, dy, duration, sidebar = false) {
  if (duration < 0 || duration > 650) return false;
  if (sidebar) return dx <= -72 && -dx > Math.abs(dy) * 1.7;
  return (dx >= 80 && dx > Math.abs(dy) * 1.7) || (dy >= 96 && dy > Math.abs(dx) * 1.7);
}

export function bindLayerNavigation(doc) {
  function top() {
    for (const [selector, close] of layers) {
      for (const panel of doc.querySelectorAll(selector)) {
        if (!panel.getClientRects().length || panel.closest('[hidden], [inert]')) continue;
        const sidebar = close === '#sidebarOverlay';
        const button = sidebar ? doc.querySelector(close) : panel.querySelector('[data-exec-back]') || panel.querySelector(close);
        if (button) return { panel, button, close, sidebar };
      }
    }
  }
  function back(layer = top()) {
    if (!layer) return false;
    layer.button.click();
    if (layer.sidebar) doc.getElementById('hamburger')?.focus();
    return true;
  }
  doc.addEventListener('click', e => {
    const el = e.target;
    if (!el?.closest) return;
    if (!el.closest('[data-task-close],[data-calendar-close],[data-decision-close],[data-intelligence-question-close],#modalOverlay .btn-ghost') && el.id !== 'modalOverlay') return;
    const layer = top();
    if (!layer || !(el.closest(layer.close) || el === layer.panel)) return;
    if (changedEditor(layer.panel) && !doc.defaultView.confirm('有尚未保存的内容。确定放弃并关闭吗？')) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  doc.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (e.isComposing || e.keyCode === 229) {
      e.stopImmediatePropagation();
      return;
    }
    if (e.target?.matches?.('input[type="search"], [data-exec-query]') && e.target.value) {
      e.stopImmediatePropagation();
      return;
    }
    const layer = top();
    if (!layer) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) back(layer);
  }, true);
  let gesture = null;
  doc.addEventListener('touchstart', e => {
    gesture = null;
    if (e.touches.length !== 1 || doc.defaultView.innerWidth > 1024 || e.defaultPrevented) return;
    if (e.target.closest('button, input, textarea, select, a, [contenteditable], [role="slider"]')) return;
    const layer = top();
    if (!layer || !layer.panel.contains(e.target)) return;
    if (doc.activeElement?.matches?.('input,textarea,select,[contenteditable]') && layer.panel.contains(doc.activeElement)) return;
    if (!layer.sidebar && !e.target.closest('header')) return;
    const t = e.touches[0];
    if (t.clientX < 28 || changedEditor(layer.panel) || doc.getSelection?.()?.isCollapsed === false) return;
    gesture = { layer, id:t.identifier, x:t.clientX, y:t.clientY, time:e.timeStamp };
  }, { passive:true });
  doc.addEventListener('touchcancel', () => { gesture = null; }, { passive:true });
  doc.addEventListener('touchend', e => {
    const start = gesture;
    gesture = null;
    if (!start || e.touches.length || e.defaultPrevented) return;
    const t = e.changedTouches[0];
    const layer = top();
    if (!t || t.identifier !== start.id || layer?.button !== start.layer.button || changedEditor(layer.panel)) return;
    if (dismissalSwipe(t.clientX-start.x,t.clientY-start.y,e.timeStamp-start.time,layer.sidebar)) back(layer);
  }, { passive:true });
  return back;
}

// Reuse the app bar so long-list shortcuts never cover rows or bottom tabs.
const listFilters = [
  '.filter-tabs', '.mobile-task-quick-filters', '.mobile-intelligence-filters',
  '.exec-filters', '.wanjia-filter-bar', '.wanjia-history-filter-bar',
  '.agent-os-filters', '.calendar-quick-filters', '.growth-filter-chips',
  '.studio-alert-filters', '.run-filters', '.live-filters', '.decision-toolbar',
].join(',');

export function bindListNavigation(doc) {
  const content = doc.getElementById('content');
  const bar = doc.querySelector('.topbar-actions');
  if (!content || !bar || doc.getElementById('listJump')) return;
  const controls = doc.createElement('div');
  controls.id = 'listJump';
  controls.hidden = true;
  function button(label, action) {
    const el = doc.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.addEventListener('click', action);
    controls.appendChild(el);
    return el;
  }
  const active = () => content.querySelector('.page.active:not(#page-dashboard)');
  function filter() {
    return [...(active()?.querySelectorAll(listFilters) || [])]
      .filter(el => el.getClientRects().length && !el.closest('[hidden], [inert]'))
      .reverse().find(el => el.getBoundingClientRect().bottom < content.getBoundingClientRect().top);
  }
  const jump = button('筛选', () => {
    const target = filter();
    if (!target) return refresh();
    if (target.tagName === 'DETAILS') target.open = true;
    target.scrollIntoView({ block:'start', behavior:'instant' });
    // Focus the group, not the search field, to keep the phone keyboard closed.
    const anchor = target.querySelector('summary') || target;
    if (anchor === target) anchor.setAttribute('tabindex', '-1');
    anchor.focus({preventScroll:true});
  });
  button('回顶', () => {
    content.scrollTop = 0;
    const heading = active()?.querySelector('h1,h2,h3');
    if (heading) {
      heading.setAttribute('tabindex','-1');
      heading.focus({ preventScroll:true });
    }
    refresh();
  });
  bar.prepend(controls);
  function refresh() {
    const hide = !active() || content.scrollTop < Math.max(160, content.clientHeight * .65);
    if (controls.hidden !== hide) controls.hidden = hide;
    if (!hide) jump.hidden = !filter();
  }
  content.addEventListener('scroll', refresh, {passive:true});
  doc.defaultView?.addEventListener('resize', refresh);
  refresh();
  return refresh;
}
