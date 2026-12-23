import { bindAppearance } from './app/appearance.mjs?v=2.15.0';
bindAppearance(document);
// Native disclosures remain usable without script. Only transient menus dismiss on outside click.
const menus = '.v14-quick-menu, .v15-sync-disclosure';
function dismiss(menu, restoreFocus = false) {
  menu.open = false;
  if (restoreFocus) menu.querySelector('summary')?.focus({ preventScroll: true });
}
function closeOtherMenus(target) {
  for (const menu of document.querySelectorAll(menus)) {
    if (menu.open && !menu.contains(target)) dismiss(menu);
  }
}
document.addEventListener('click', event => {
  closeOtherMenus(event.target);
  const menu = event.target.closest(menus);
  if (menu && event.target.closest('button')) dismiss(menu);
});
document.addEventListener('focusin', event => closeOtherMenus(event.target));
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const target = event.target.closest(`${menus}, .desk-item, .desk-command`);
  if (!target?.open) return;
  event.preventDefault();
  dismiss(target, true);
});
document.addEventListener('toggle', event => {
  const panel = event.target;
  if (panel.matches('.desk-command') && panel.open && panel.querySelector('summary') === document.activeElement) {
    panel.querySelector('textarea')?.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'nearest' });
  }
}, true);
const sidebar = document.getElementById('sidebar');
for (const button of sidebar?.querySelectorAll('.nav-item, .nav-density-toggle') || []) {
  button.title = button.querySelector('.nav-label')?.textContent || '';
}
if (sidebar) {
  const toggle = document.getElementById('sidebarToggle');
  const syncNavigation = () => {
    const collapsed = sidebar.classList.contains('collapsed');
    const label = collapsed ? '展开侧边栏' : '折叠侧边栏';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const all = document.getElementById('navDensityToggle');
    all.title = all.querySelector('.nav-label').textContent;
  };
  syncNavigation();
  new MutationObserver(syncNavigation).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
}
