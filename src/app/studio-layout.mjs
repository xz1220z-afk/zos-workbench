// Preferences contain module identifiers only. Never add this device preference to the sync queue.
export const HOME_MODULES = Object.freeze({
  companies: '公司经营', alerts: '异常中心', runs: 'Agent 状态',
  brief: '优先处理', agenda: '今日日程',
  insights: '数据与提醒',
});
const names = Object.keys(HOME_MODULES);
const allowed = id => typeof id === 'string' && Object.hasOwn(HOME_MODULES, id);
export function normalizeLayout(raw) {
  const clean = list => Array.isArray(list) ? list.filter(allowed) : [];
  const order = [...new Set([...clean(raw?.order), ...names])];
  const hidden = [...new Set(clean(raw?.hidden))];
  return { order, hidden: hidden.length === names.length ? [] : hidden };
}

export function changeLayout(raw, action, id) {
  const next = normalizeLayout(raw);
  if (action === 'business') return normalizeLayout({order:['companies','insights','alerts','runs','brief','agenda']});
  if (action === 'execution') return normalizeLayout({order:['brief','agenda','alerts','runs','companies','insights']});
  if (action === 'minimal') return normalizeLayout({hidden:['agenda','brief','insights']});
  if (action === 'reset') return normalizeLayout();
  if (!allowed(id)) return next;
  const { order, hidden } = next;
  const at = order.indexOf(id);
  const to = at + (action === 'up' ? -1 : action === 'down' ? 1 : 0);
  if (action === 'toggle') {
    if (hidden.includes(id)) hidden.splice(hidden.indexOf(id), 1);
    else if (hidden.length < order.length - 1) hidden.push(id);
  } else if (to >= 0 && to < order.length) {
    [order[at], order[to]] = [order[to], order[at]];
  }
  return next;
}

const paths = {
  find:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M15.3 15.3 21 21',
  report:'M5 3H15L19 7V20Q19 21 18 21H5Q4 21 4 20V4Q4 3 5 3M14 3V8H19M8 12H15M8 16H13',
  analysis:'M11 4C11.7 10.3 12.7 11.3 19 12C12.7 12.7 11.7 13.7 11 20C10.3 13.7 9.3 12.7 3 12C9.3 11.3 10.3 10.3 11 4ZM19 2V7M16.5 4.5H21.5',
  history:'M3 4V20H21M6 15L11 9L15 12L21 5M16 5H21V10',
  people:'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20a7 6 0 0 1 14 0M16 5a3 3 0 0 1 0 6M18 14q4 1 4 6',
  back:'M16 5l-7 7 7 7',
  arrow:'M9 5l7 7-7 7',
  sun:'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  moon:'M9 3a9 9 0 1 0 12 12A10 10 0 0 1 9 3Z',
  auto:'M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M8 21h8m-4-4v4',

  edit: 'M3 6h7m4 0h7M3 18h3m4 0h11M3 12h12m4 0h2 M14 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M19 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  up: 'M6 14l6-6 6 6', down: 'M6 10l6 6 6-6', close:'M6 6l12 12M18 6 6 18',
  brief:'M3 18h18M6 21h12M6 15a6 6 0 0 1 12 0M12 3v3M3.5 6.5l2 2m13 0 2-2M1.5 13H3m18 0h1.5',
  agenda:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m-7 3h2',
  alerts:'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7.5v5.4m0 3.6v-.1',
  runs:'M7 7h10q4 0 4 4v5q0 4-4 4H7q-4 0-4-4v-5q0-4 4-4M12 7V3M9 12v3m6-3v3M1 12v3m22-3v3',
  companies:'M3 21h18M5 20V5l9-2v17m0-11h5v11M9 8h1m-1 4h1m-1 4h1',
  insights:'M4 20V10m6 10V4m6 16v-7m5 7V8',
};
export function studioIcon(id) {
  return `<svg class="studio-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;
}

function layoutRows({order, hidden}) {
  return order.map((id, i) => {
    const label = HOME_MODULES[id];
    const on = !hidden.includes(id);
    const move = (action, title, disabled) => `<button type="button" data-layout-action="${action}" data-module="${id}" aria-label="${title}${label}" ${disabled ? 'disabled' : ''}>${studioIcon(action)}</button>`;
    return `<li data-on="${on}"><span>${studioIcon(id)}${label}</span>
      ${move('up', '上移', !i)}${move('down', '下移', i === order.length - 1)}
      <button type="button" role="switch" aria-checked="${on}" aria-label="显示${label}" data-layout-action="toggle" data-module="${id}" ${on && hidden.length === order.length - 1 ? 'disabled' : ''}><i></i></button></li>`;
  }).join('');
}

export function createLayoutEditor({document, storage, owner, render}) {
  const key = 'zos_home_layout_v1:' + (owner || 'device');
  function read() {
    try { return normalizeLayout(JSON.parse(storage?.getItem?.(key) || 'null')); }
    catch { return normalizeLayout(); }
  }
  // Keep the last persisted value separate from a fallback layout stored in this tab only.
  let current = read(), persistedLayout = current, draft, opener, openedWith;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function syncPreference() {
    const latest = read();
    if (same(latest, persistedLayout)) return;
    current = persistedLayout = latest;
    render();
  }
  const element = () => document?.getElementById?.('studioLayoutDialog');
  function paint(dialog, message, action, id) {
    const list = dialog.querySelector('ol');
    list.innerHTML = layoutRows(draft);
    dialog.querySelector('output').textContent = message || '至少保留一个模块，数据状态和决策入口始终可用。';
    if (id && allowed(id)) {
      const controls = [...list.querySelectorAll('button')].filter(b => b.dataset.module === id && !b.disabled);
      (controls.find(b => b.dataset.layoutAction === action) || controls[0])?.focus({preventScroll:true});
      document.activeElement?.closest?.('li')?.scrollIntoView?.({block:'nearest'});
    }
  }
  function open(button) {
    const dialog = element();
    if (!dialog || dialog.open) return;
    openedWith = persistedLayout;
    draft = normalizeLayout(current);
    opener = button;
    dialog.innerHTML = `<div class="studio-layout-body">
      <header><h2 id="studioLayoutTitle">自定义首页</h2><button type="button" data-layout-action="cancel" aria-label="关闭首页设置">${studioIcon('close')}</button></header>
      <div class="exec-segment" role="group" aria-label="外观">
        ${[['auto','跟随系统'],['light','浅色'],['dark','深色']].map(([mode,title])=>
          `<button type="button" data-appearance="${mode}" aria-pressed="${(document.documentElement?.dataset?.appearanceMode || 'auto')===mode}">${studioIcon({auto:'auto',light:'sun',dark:'moon'}[mode])}${title}</button>`).join('')}
      </div><p>外观即时生效。选择起始布局，再调整模块顺序与显示。</p>
      <div class="layout-presets" role="group" aria-label="起始布局">
        <button type="button" data-layout-action="business">经营优先</button>
        <button type="button" data-layout-action="execution">执行优先</button>
        <button type="button" data-layout-action="minimal">精简视图</button>
      </div>
      <ol aria-label="首页模块顺序"></ol>
      <output aria-live="polite"></output>
      <footer><button type="button" data-layout-action="reset">恢复默认</button>
        <button type="button" data-layout-action="cancel">取消</button>
        <button type="button" data-layout-action="save">保存布局</button></footer></div>`;
    paint(dialog);
    dialog.showModal();
  }
  function handle(event) {
    const button = event.target?.closest?.('[data-layout-action]');
    const action = button?.dataset?.layoutAction;
    if (!action) return false;
    if (action === 'open') { open(button); return true; }
    const dialog = element();
    if (!dialog?.open || !draft) return false;
    if (action === 'cancel') { dialog.close(); return true; }
    if (action === 'save') {
      // A background tab may not have received its storage event yet.
      syncPreference();
      if (!same(openedWith, persistedLayout) && !same(draft, persistedLayout)) {
        openedWith = persistedLayout;
        dialog.querySelector('output').textContent = '另一标签页已更改布局。取消可保留最新布局，再次保存将覆盖它。';
        const save = dialog.querySelector('[data-layout-action="save"]');
        if (save) save.textContent = '覆盖保存';
        return true;
      }
      current = normalizeLayout(draft);
      let persisted = false;
      try {
        storage.setItem(key, JSON.stringify(current));
        persisted = storage.getItem(key) === JSON.stringify(current);
        if (persisted) persistedLayout = current;
      } catch { /* Use this tab's copy when browser storage is restricted. */ }
      const root = opener?.closest('#mobileDashboardRoot, #ceoDashboardRoot');
      dialog.close();
      render();
      root?.querySelector('[data-layout-action="open"]')?.focus({preventScroll:true});
      const status = root?.querySelector('[data-layout-note]');
      if (status) {
        status.textContent = persisted ? '布局已保存' : '浏览器未能保存，仅在此页面生效';
        if (persisted) document?.defaultView?.setTimeout?.(() => { status.textContent = ''; }, 2600);
      }
      return true;
    }
    const id = button.dataset.module;
    draft = changeLayout(draft, action, id);
    const message = ['business','execution','minimal'].includes(action) ? '已选'+button.textContent+'，保存后生效。'
      : action === 'reset' ? '已恢复默认顺序，保存后生效。'
      : action === 'toggle' ? `${HOME_MODULES[id]}已${draft.hidden.includes(id) ? '隐藏' : '显示'}`
      : `${HOME_MODULES[id]}已移到第 ${draft.order.indexOf(id) + 1} 位`;
    paint(dialog, message, action, id);
    return true;
  }
  function bind(options) {
    document?.defaultView?.addEventListener?.('storage', event => {
      if ((event.key !== key && event.key !== null) || (event.storageArea && event.storageArea !== storage)) return;
      syncPreference();
    }, options);
  }
  function stop() {
    const dialog = element();
    if (dialog?.open) dialog.close();
    draft = opener = openedWith = null;
  }
  return {handle, bind, stop, get value() { return normalizeLayout(current); }};
}
