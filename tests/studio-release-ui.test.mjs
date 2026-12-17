import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildMobileMoreGroups, MOBILE_PRIMARY_ITEMS } from '../src/app/mobile-navigation.mjs';
import { createLayoutEditor, normalizeLayout } from '../src/app/studio-layout.mjs';
import { parseRemoteStatus } from '../src/app/live-monitor.mjs';
import { liveHomeLinks } from '../src/app/studio-home.mjs';
import { render as desktop } from '../src/app/views/dashboard-view.mjs';
import { render as phone } from '../src/app/views/mobile-view.mjs';

const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const at = Date.parse('2026-12-17T01:00:00Z');

test('desktop and phone cover every route with a labelled navigation destination', async () => {
  const html = await read('index.html');
  const pages = new Set([...html.matchAll(/id="page-([^"]+)"/g)].map(m => m[1]));
  const sidebar = html.split('<aside')[1].split('</aside>')[0];
  const desktopLinks = [...sidebar.matchAll(/class="nav-item[^"]*" data-page="([^"]+)"[^>]*>[\s\S]*?class="nav-label">[^<]+<\/span>/g)];
  assert.deepEqual(new Set(desktopLinks.map(m => m[1])), pages);
  const phoneLinks = [...MOBILE_PRIMARY_ITEMS, ...buildMobileMoreGroups().flatMap(g => g.items)];
  assert.deepEqual(new Set(phoneLinks.filter(link => link.label && link.pageId).map(link => link.pageId)), pages);
  const primary = html.split('id="bottomNav"')[1].split('</nav>')[0];
  for (const item of MOBILE_PRIMARY_ITEMS.filter(item => item.pageId)) {
    assert.ok(primary.includes('data-page="' + item.pageId + '"'));
  }
});

for (const [device, paint] of [['desktop', desktop], ['phone', phone]]) {
  test(device + ' home explains why Mac status is missing without inventing a run count', () => {
    for (const [remoteIssue, expected] of [
      ['setup', '跨设备状态服务尚未接通'],
      ['access', '需要重新核验本人身份'],
      ['stale', 'Mac 上次传回的状态已过期'],
      ['pending', '等待 Mac 首次传回状态'],
    ]) {
      const model = { liveRemote: true, liveStatus: parseRemoteStatus({ remoteIssue }, at) };
      const target = {};
      paint(target, model);
      const card = liveHomeLinks(model).runs;
      assert.ok(target.innerHTML.includes(card));
      assert.ok(card.includes(expected), expected);
      assert.match(card, /data-page="agent-workbench" data-studio-jump="live-panel"/);
      assert.doesNotMatch(card, /已连接|活跃 0|活动 0|1 项待查看/);
    }
  });
}

test('the home card distinguishes missing reports from intentional pauses and past failures', () => {
  const sources = {
    codex: { state: 'connected', items: [
      { kind: 'automation', key: 'codex-a', label: '示例排程', status: 'scheduled', reason: 'no_result', at: at - 1000 },
    ] },
    hermes: { state: 'connected', scheduler: { healthy: 1, sources: 1 },
      gateway: { state: 'online', at, activeAgents: 1 },
      items: [{ kind: 'automation', key: 'hermes-b', label: '示例暂停', status: 'paused', lastResult: 'failed', lastAt: at - 10000 }] },
  };
  const card = () => liveHomeLinks({
    liveRemote: true, liveStatus: parseRemoteStatus({ version: 1, fetchedAt: at, state: 'ready', sources }, at),
  }).runs;
  assert.match(card(), /Codex 1 项缺回报/);
  assert.match(card(), /Hermes 暂停 1/);
  assert.match(card(), /Codex 活跃 0 · Hermes 活动 1/);
  assert.doesNotMatch(card(), /执行失败|1 项失败|data-tone="live"/);
  sources.codex.items = [];
  assert.match(card(), /Mac 已连接/);
  assert.match(card(), /Hermes 暂停 1/);
});

function makeEditor() {
  let snapshot, onStorage;
  const output = {}, save = {}, list = { querySelectorAll: () => [] };
  const dialog = {
    open: false, showModal() { this.open = true; }, close() { this.open = false; },
    querySelector: name => name === 'ol' ? list : name === 'output' ? output : save,
  };
  const document = {
    getElementById: () => dialog,
    defaultView: { addEventListener(type, callback) { if (type === 'storage') onStorage = callback; } },
  };
  const storage = {
    getItem: () => snapshot,
    setItem(key, value) { snapshot = value; },
  };
  const editor = createLayoutEditor({ document, storage, owner: 'owner', render() {} });
  editor.bind();
  const click = (layoutAction, module) => editor.handle({target: {closest: () => ({
    dataset: {layoutAction, module}, closest: () => null,
  })}});
  const update = (hidden, notify = true) => {
    snapshot = hidden ? JSON.stringify(normalizeLayout({hidden})) : null;
    if (notify) onStorage({ key: hidden ? 'zos_home_layout_v1:owner' : null, storageArea: storage });
  };
  return { click, update, dialog, output, save, editor, stored: () => JSON.parse(snapshot) };
}

for (const notify of [true, false]) {
  test('an older editor cannot silently overwrite another tab, storage event received=' + notify, () => {
    const t = makeEditor();
    t.click('open');
    t.click('toggle', 'brief');
    t.update(['companies'], notify);
    t.click('save');
    assert.deepEqual(t.stored().hidden, ['companies']);
    assert.equal(t.dialog.open, true);
    assert.match(t.output.textContent, /另.*标签页/);
    assert.equal(t.save.textContent, '覆盖保存');
    t.click('cancel');
    assert.deepEqual(t.editor.value.hidden, ['companies']);
  });
}
test('clearing preferences in another tab updates the open home and a fresh save is allowed', () => {
  const t = makeEditor();
  t.update(['agenda']);
  assert.deepEqual(t.editor.value.hidden, ['agenda']);
  t.update(null);
  assert.deepEqual(t.editor.value, normalizeLayout());
  t.click('open');
  t.click('toggle', 'insights');
  t.click('save');
  assert.deepEqual(t.stored().hidden, ['insights']);
});
