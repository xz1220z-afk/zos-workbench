// A device-only display preference. No identity, session or company data.
export function bindAppearance(doc) {
  const key='zos_appearance_v1';
  const view=doc.defaultView;
  const media=view?.matchMedia?.('(prefers-color-scheme: light)');
  const clean=value=>['dark','light'].includes(value)?value:'auto';
  let mode='auto';
  try { mode=clean(view?.localStorage?.getItem(key)); } catch { /* use OS */ }
  function paint() {
    const scheme=mode==='auto'?(media?.matches?'light':'dark'):mode;
    doc.documentElement.dataset.appearanceMode=mode;
    doc.documentElement.dataset.scheme=scheme;
    doc.querySelector('meta[name="theme-color"]')?.setAttribute('content',scheme==='light'?'#e8edf5':'#0b1626');
    for (const b of doc.querySelectorAll('[data-appearance]')) b.setAttribute('aria-pressed',String(b.dataset.appearance===mode));
  }
  doc.addEventListener('click',e=>{
    const b=e.target?.closest?.('[data-appearance]');
    if (!b) return;
    mode=clean(b.dataset.appearance);
    paint();
    try { view.localStorage.setItem(key,mode); }
    catch {
      const message=b.closest('dialog')?.querySelector('output') || b.closest('.setting-row')?.querySelector('.setting-desc');
      if (message) message.textContent='浏览器限制了存储，外观仅本页生效。';
    }
  });
  view?.addEventListener('storage',e=>{
    if (e.key===key || e.key===null) {mode=clean(e.newValue);paint();}
  });
  if (media?.addEventListener) media.addEventListener('change',paint);
  else media?.addListener?.(paint);
  paint();
}
