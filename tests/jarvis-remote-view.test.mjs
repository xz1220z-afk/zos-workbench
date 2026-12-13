import assert from 'node:assert/strict';
import test from 'node:test';
import { renderJarvisRemote } from '../src/app/jarvis-remote-view.mjs';

const generatedAt = '2026-01-01T17:23:45Z';
const first = {
  id: 't_1111aaaa', company: '万嘉', kind: '模拟', source: 'Codex', state: '质检通过',
  receipt: '微信接口已接收 2/2，待本人确认', version: 3, assets: 2, roles: [], updatedAt: generatedAt,
};
const second = {
  ...first, id: 't_2222bbbb', company: '花火', source: '微信', receipt: '本人已确认', version: 5,
};
const feed = { generatedAt, rows: [first, second], state: 'synced' };

test('empty or invalid feeds show no remote UI', () => {
  for (const input of [undefined, null, {}, { rows: 1 }, { rows: [] }, { rows: [null, {}] }]) {
    assert.equal(renderJarvisRemote(input), '');
  }
});

test('read-only Mini view shows both tasks, Beijing time and distinct receipts', () => {
  const html = renderJarvisRemote(feed);
  for (const text of ['Mini 同步', '只读', '2 项任务', '01:23:45', '北京时间', '已同步', '万嘉模拟 · V3',
    '花火模拟 · V5', first.id, second.id, '质检通过', first.receipt, '本人已确认收件', '2 份文件']) {
    assert.ok(html.includes(text), text);
  }
  assert.doesNotMatch(html, /<(?:a|button|input|form|script)\b/);
  assert.doesNotMatch(renderJarvisRemote({ ...feed, rows: [first] }), /本人已确认收件/);
  const incomplete = { ...first, receipt: '微信回传未完成 1/2' };
  assert.ok(renderJarvisRemote({ ...feed, rows: [incomplete] }).includes(incomplete.receipt));
});

test('offline and waiting states distinguish stale data and do not report success', () => {
  for (const [state, text] of [['offline', '离线'], ['waiting', '等待连接']]) {
    const html = renderJarvisRemote({ ...feed, state });
    assert.ok(html.includes(text) && html.includes('上次同步结果'));
    assert.doesNotMatch(html, /已同步/);
  }
});

test('task fields are escaped and extraneous details are never rendered', () => {
  const attack = '<img src=x onerror="alert(1)">&';
  const row = Object.fromEntries(Object.keys(first).map(key => [key, attack]));
  const html = renderJarvisRemote({ generatedAt: attack, rows: [{ ...row, title: 'private draft' }] });
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;&amp;/);
  assert.doesNotMatch(html, /<img|private draft/);
});

test('failed initial read does not suggest local import or report success',()=>{
  const html=renderJarvisRemote({state:'unavailable',rows:[]});
  assert.match(html,/Mini 同步/);
  assert.match(html,/暂时无法读取/);
  assert.doesNotMatch(html,/请导入|已同步/);
});
