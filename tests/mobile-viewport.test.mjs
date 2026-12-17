import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderMobileCommandSheetHtml } from '../src/app/views/mobile-command-sheet.mjs';

const read = (file) => readFile(new URL('../' + file, import.meta.url), 'utf8');
const [base, sections, html] = await Promise.all(['assets/app.css', 'assets/sections.css', 'index.html'].map(read));

// Check the declared layers against the existing navigation, not a fixed magic number.
function layer(css, selector) {
  const rule = css.split(selector + ' {')[1]?.split('}')[0] || '';
  const value = rule.match(/z-index:\s*(\d+)/)?.[1];
  assert.ok(value, selector + ' needs an explicit layer');
  return Number(value);
}

test('phone AI dialog covers navigation but never the login screen', () => {
  const markup = renderMobileCommandSheetHtml({ open: true });
  assert.match(markup, /class="mobile-ai-backdrop"/);
  assert.match(markup, /class="mobile-ai-sheet"[^>]+aria-modal="true"/);
  const backdrop = layer(sections, '.mobile-ai-backdrop');
  const sheet = layer(sections, '.mobile-ai-sheet');
  assert.ok(backdrop > Math.max(layer(base, '.bottom-nav'), layer(base, '.mobile-more-menu')));
  assert.ok(sheet > backdrop && sheet < layer(base, '#zosLoginRoot'));
});

test('a short viewport or a long live caption can scroll inside the sheet', () => {
  const markup = renderMobileCommandSheetHtml({
    open: true, realtimeVoice: { state: 'speaking', captionsEnabled: true, caption: 'X'.repeat(512) },
  });
  assert.match(markup, /aria-live="polite">X{512}/);
  const sheet = sections.match(/\.mobile-ai-sheet\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(sheet, /max-height:[^;]*100dvh[^;]*safe-area-inset-top/);
  assert.match(sheet, /overflow-y:\s*auto/);
  assert.match(sheet, /overflow-wrap:\s*anywhere/);
  assert.match(sheet, /overscroll-behavior:\s*contain/);
  assert.match(sections, /\.mobile-ai-sheet header button\s*\{[^}]*flex-shrink:\s*0/);
});

test('the phone menu reserves space for the notch and its close control while scrolling', () => {
  assert.match(html, /id="mobileMoreMenu"[\s\S]*?class="mobile-more-close"/);
  assert.match(sections, /#mobileMoreMenu\s*\{[^}]*safe-area-inset-top[^}]*scroll-padding-top/);
  assert.match(sections, /#mobileMoreMenu \.mobile-more-menu-header\s*\{[^}]*position:\s*sticky/);
  assert.match(sections, /#sidebar\.open\s*\{[^}]*safe-area-inset-left/);
});

test('task completion, quick editing and calendar filters have touch-sized hit areas', () => {
  assert.match(sections, /\[data-task-toggle\]\s*\{[^}]*width:\s*44px[^}]*height:\s*44px/);
  assert.match(sections, /\[data-task-edit\][^{}]*\.calendar-layer-filters label[^{}]*\{[^}]*min-height:\s*44px/);
  assert.doesNotMatch(html, /maximum-scale=1|user-scalable=no/);
});

test('landscape drawers fit between safe edges without moving centered prompts', () => {
  const landscape = sections.split('(orientation: landscape) {').at(-1);
  assert.match(landscape, /\.task-drawer[^{}]*\.calendar-drawer[^{}]*:not\(\.calendar-scope-dialog, \.calendar-delete-confirm\)[^{]*\{[^}]*max-width:[^;]*safe-area-inset-left[^;]*safe-area-inset-right/);
  assert.match(sections, /\.calendar-drawer\.calendar-delete-confirm\s*\{[^}]*max-height:[^;]*safe-area-inset-top[^;]*safe-area-inset-bottom/);
});
