import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MOBILE_PRIMARY_ITEMS, buildMobileMoreGroups } from '../src/app/mobile-navigation.mjs';

const root = new URL('../', import.meta.url);
const indexHtml = await readFile(new URL('index.html', root), 'utf8');

test('desktop and mobile navigation expose the approved CEO OS information architecture', () => {
  const required = [
    'dashboard', 'decisions', 'today', 'local-life', 'spark-media', 'enterprise',
    'targets', 'health', 'zos-brain', 'risk', 'inbox', 'tasks', 'settings',
  ];
  const targets = new Set([
    ...indexHtml.matchAll(/data-page="([^"]+)"/g),
    ...buildMobileMoreGroups().flatMap((group) => group.items.map((item) => ['data-page', item.pageId])),
  ].map((match) => match.at(-1)));
  const pages = new Set([...indexHtml.matchAll(/id="page-([^"]+)"/g)].map(([, page]) => page));
  required.forEach((page) => {
    assert.equal(targets.has(page), true, `${page} must be navigable`);
    assert.equal(pages.has(page), true, `${page} must have a page`);
  });

  const bottom = indexHtml.match(/<nav class="bottom-nav" id="bottomNav">([\s\S]*?)<\/nav>/)?.[1] || '';
  const labels = [...bottom.matchAll(/<button class="bottom-nav-item[^>]*>[\s\S]*?<span class="bn-icon"[^>]*>[\s\S]*?<\/span>\s*(?:<span>)?([^<\s][^<]*?)(?:<\/span>)?\s*<\/button>/g)]
    .map(([, label]) => label.trim());
  assert.deepEqual(labels, MOBILE_PRIMARY_ITEMS.map((item) => item.label));
});

test('HTML is a modular shell with external design and application entrypoints', () => {
  assert.match(indexHtml, /<link rel="stylesheet" href="assets\/app\.css\?v=2\.15\.0"\s*\/?>/);
  assert.match(indexHtml, /<script type="module" src="src\/app\.mjs\?v=2\.15\.0"><\/script>/);
  assert.doesNotMatch(indexHtml, /<style>/);
  assert.doesNotMatch(indexHtml, /<script type="module">[\s\S]*?\/functions\/v1\/zos-business-data/);
});

test('responsive CSS preserves dark tokens, safe areas and four-device touch contracts', async () => {
  const css = await readFile(new URL('assets/app.css', root), 'utf8');
  ['--cc-background', '--cc-panel', '--cc-border', '--cc-text', '--cc-accent-gold', '--cc-success', '--cc-warning', '--cc-risk']
    .forEach((token) => assert.match(css, new RegExp(token)));
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /\.calendar-quick-filters button\s*\{[^}]*min-height:\s*44px/s);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /@media\s*\(max-width:\s*375px\)/);
  assert.match(css, /@media\s*\(min-width:\s*768px\)/);
  assert.match(css, /@media\s*\(min-width:\s*1280px\)/);
  assert.match(css, /\.v14-kpi-grid\.decision-center-summary\s*\{[^}]*repeat\(3,/s);
  assert.match(css, /@media \(max-width: 760px\)\s*\{[\s\S]{0,160}\.v14-kpi-grid\.decision-center-summary\s*\{[^}]*grid-template-columns:\s*1fr/s);
  assert.doesNotMatch(css, /\.v13-mobile-dashboard\s*\{\s*display:\s*block/, 'mobile must not duplicate the responsive CEO dashboard');
  assert.match(css, /--motion-fast:\s*140ms/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('mobile dashboard puts company evidence and the decision entry first and never embeds sample KPIs', async () => {
  const { render } = await import('../src/app/views/mobile-view.mjs');
  const rootNode = { innerHTML: '' };
  render(rootNode, { today: '2026-12-11', decisions: [
    { id: 'd-1', title: '检查业务事项', status: 'open', requiresCeoDecision: true },
  ] });
  const source = rootNode.innerHTML;
  const order = ['今日重点', 'data-home-queue="ceo"', 'mobile-business-exceptions', '检查业务事项', '今日日程', 'mobile-agent-metrics'];
  const positions = order.map(key => source.indexOf(key));
  assert.ok(positions.every((position, i) => position >= 0 && (!i || position > positions[i-1])),
    'real mobile output must prioritize decisions, agenda and company information before agent statistics');
  assert.doesNotMatch(source, /(?:GMV|营业额|回款)[^\n]{0,40}(?:482600|243700|183700)/);
});

test('dashboard responsive layout avoids mobile status scrolling and tablet orphan cards', async () => {
  const [css, dashboard] = await Promise.all([
    readFile(new URL('assets/app.css', root), 'utf8'),
    readFile(new URL('src/app/views/dashboard-view.mjs', root), 'utf8'),
  ]);

  assert.match(dashboard, /v14-today-panel/,
    'the main action panel needs a stable responsive-layout hook');
  assert.match(css, /@media \(min-width:\s*768px\) and \(max-width:\s*1199px\)[\s\S]*?\.v14-today-panel\s*\{[^}]*grid-column:\s*auto/,
    'tablet should place Today Top 3 beside Decisions instead of leaving a half-row gap');
  assert.match(css, /@media \(max-width:\s*760px\)[\s\S]*?\.v15-sync-sources\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)[^}]*overflow-x:\s*visible/,
    'mobile source health should wrap into readable columns without a horizontal scrollbar');
});

test('views render explicit loading, empty, stale, failed and conflict states', async () => {
  const files = ['view-utils.mjs', 'dashboard-view.mjs', 'decision-view.mjs', 'targets-view.mjs', 'health-view.mjs', 'business-view.mjs'];
  const source = (await Promise.all(files.map((file) => readFile(new URL(`src/app/views/${file}`, root), 'utf8')))).join('\n');
  ['loading', 'empty', 'stale', 'failed', 'conflict'].forEach((state) => assert.match(source, new RegExp(`['"]${state}['"]`)));
  assert.match(source, /预览更新/);
  assert.match(source, /确认执行/);
});
