import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderLivePanel } from '../src/app/live-panel.mjs';

const fetchedAt = Date.parse('2026-01-31T16:01:02Z');
const at = fetchedAt - 20000;
const codex = [
  {key:'c001', kind:'turn', label:'会话 · C001', status:'active', reason:'live_turn', at},
  {key:'c002', kind:'automation', label:'定时任务 · C002', status:'scheduled', reason:'no_result', at, nextAt:at+3600000},
  {key:'c003', kind:'automation', label:'定时任务 · C003', status:'paused', reason:'paused', at},
];
const hermes = [
  {key:'h001', kind:'automation', label:'报表任务 · H001', status:'paused', at, lastResult:'delivery_failed', lastAt:at-86400000},
  {key:'h002', kind:'automation', label:'同步任务 · H002', status:'failed', reason:'execution_failed', at, lastResult:'failed', lastAt:at},
  {key:'h003', kind:'automation', label:'汇总任务 · H003', status:'active', at},
];
function sample() {
  return {
    state:'ready', fetchedAt,
    sources:{
      codex:{state:'connected',items:codex},
      hermes:{state:'connected',items:hermes,
        gateway:{state:'online',at,activeAgents:4},
        scheduler:{sources:7,healthy:6}},
    },
  };
}
const render = (args={},liveStatus=sample()) => renderLivePanel({liveStatus,...args});
const visibleKeys = html => Array.from(html.matchAll(/data-live-item="([^"]*)"/g),m=>m[1]);

test('local dashboard is opt-in and offers only filters and a read-only refresh',()=>{
  assert.equal(renderLivePanel(), '');
  assert.equal(renderLivePanel({liveStatus:null}), '');
  const html=render();
  assert.match(html,/id="live-panel"/);
  assert.match(html,/data-live-checked/);
  assert.match(html,/data-live-refresh/);
  assert.doesNotMatch(html,/data-(agent-approve|agent-submit|agent-run-delete)|<form|href=|onclick=|onload=/);
});
test('Codex activity and Hermes gateway counters stay separate from scheduled work',()=>{
  const html=render();
  assert.match(html,/近期活跃会话 1/);
  assert.match(html,/网关在线 · 活动 4/);
  assert.match(html,/调度心跳 6 \/ 7/);
  assert.match(html,/近 5 分钟/);
  assert.match(html,/data-live-filter="active"[^>]*>活跃<b>2<\/b>/);
  assert.deepEqual(visibleKeys(render({liveFilter:'active'})),['c001','h003']);
  assert.deepEqual(visibleKeys(render({liveProvider:'codex',liveFilter:'active'})),['c001']);
});
test('Codex dispatch times do not assert successful execution and always use Beijing time',()=>{
  const html=render({liveFilter:'scheduled'});
  assert.deepEqual(visibleKeys(html),['c002']);
  assert.match(html,/未收到执行结果/);
  assert.match(html,/上次调度 <time [^>]+>2026-02-01 00:00<\/time>/);
  assert.match(html,/下次计划 <time [^>]+>2026-02-01 01:00<\/time>/);
  assert.doesNotMatch(html,/已完成|已成功/);
  const paused=render({liveFilter:'paused',liveProvider:'codex'});
  assert.match(paused,/上次调度/);
  assert.doesNotMatch(paused,/暂停时间/);
});
test('history isolates a previous delivery or execution error from present failures',()=>{
  const html=render({liveFilter:'history'});
  assert.deepEqual(visibleKeys(html),['h001']);
  assert.match(html,/上次投递失败/);
  assert.match(html,/data-live-state="paused"/);
  assert.match(html,/暂停时间/);
  assert.doesNotMatch(html,/下次计划/);
  const current=render({liveFilter:'failed'});
  assert.deepEqual(visibleKeys(current),['h002']);
  assert.match(current,/执行失败/);
  assert.doesNotMatch(current,/上次投递失败|上次执行失败/);
  const clean=render({liveProvider:'codex', liveFilter:'history'});
  assert.match(clean,/data-live-filter="history" aria-pressed="true">历史异常<b>0/);
  assert.deepEqual(visibleKeys(clean),[]);
});
test('stale, loading and unavailable bridges suppress old activity and success claims',()=>{
  for(const state of ['stale','loading','unavailable']){
    const snapshot=sample();
    snapshot.state=state;
    const html=render({},snapshot);
    assert.doesNotMatch(html,/网关在线|近期活跃|调度心跳|已完成|data-live-item=|data-live-filter=/);
    assert.match(html,/运行状态待核验/);
    if(state==='loading')assert.match(html,/data-live-refresh disabled/);
    if(state==='stale')assert.match(html,/读取已过期/);
  }
  assert.doesNotMatch(render({}, {...sample(),fetchedAt:null}), /网关在线|data-live-item=/);
});
test('a missing source does not hide the other side or fabricate zeroes',()=>{
  const snapshot=sample();
  snapshot.sources.hermes.state='unavailable';
  const html=render({},snapshot);
  assert.match(html,/未接通/);
  assert.doesNotMatch(html,/网关在线|data-live-item="h/);
  assert.match(html,/data-live-filter="failed"[^>]*>失败<b>—/);
  assert.deepEqual(visibleKeys(html),['c001','c002','c003']);
  const absent=render({liveProvider:'hermes'},snapshot);
  assert.match(absent,/未读取到所选来源/);
  assert.deepEqual(visibleKeys(absent),[]);
  snapshot.sources.codex={state:'partial',items:[]};
  assert.match(render({},snapshot),/部分读取/);
  assert.doesNotMatch(render({},snapshot),/近期活跃会话 0/);
});
test('missing and future activity stamps do not count as live',()=>{
  const snapshot=sample();
  snapshot.sources.codex.items=[{...codex[0], at:null},{...codex[0],key:'c004',at:fetchedAt+10000}];
  snapshot.sources.hermes.gateway.at=null;
  const html=render({liveProvider:'codex'},snapshot);
  assert.doesNotMatch(html,/data-live-state="active"|网关在线/);
  assert.match(html,/网关待核验/);
  assert.deepEqual(visibleKeys(render({liveFilter:'unknown'},snapshot)),['c001','c004']);
});
test('history follows last reported result time, independent of when a job was paused',()=>{
  const snapshot=sample();
  snapshot.sources.hermes.items=[hermes[0],{
    ...hermes[0],key:'h008',at:at-3600000,lastAt:at-7200000,lastResult:'failed',
  }];
  const html=render({liveProvider:'hermes',liveFilter:'history'},snapshot);
  assert.match(html,/上次执行失败/);
  assert.deepEqual(visibleKeys(html),['h008','h001']);
});
test('long lists remain collapsed until explicitly opened or targeted',()=>{
  const snapshot=sample();
  snapshot.sources.hermes.items=Array.from({length:9},(_,i)=>({...hermes[0],key:'x'+i,at:at-i*10}));
  const all=render({liveProvider:'hermes'},snapshot);
  assert.match(all,/<details class="live-more"><summary>其余 3 条记录/);
  assert.equal(visibleKeys(all.split('<details')[0]).length,6);
  for (const options of [{liveTarget:'x8'},{liveExpanded:true}]) {
    assert.match(render({liveProvider:'hermes',...options},snapshot),/<details class="live-more" open>/);
  }
});
test('sensitive fields, untrusted markup and raw reason codes cannot leak into the panel',()=>{
  const snapshot=sample();
  snapshot.sources.hermes.items=[
    {...hermes[2],key:'unsafe" onclick="oops'},
    {...hermes[2],key:'test1',label:'<img src=x onerror="secretSpy">',reason:'privateStackTrace'},
    {...hermes[2],key:'test2',label:'/Users/me/privateFile',error:'privateError',status:'constructor'},
    {...hermes[2],key:'test3',label:'安全 & 展示',prompt:'privateText'},
  ];
  const html=render({liveProvider:'hermes',liveFilter:'__proto__'},snapshot);
  assert.doesNotMatch(html,/onclick|<img|secretSpy|privateStackTrace|privateFile|privateError|privateText/);
  assert.match(html,/安全 &amp; 展示/);
  assert.equal(visibleKeys(html).length,3);
});
test('panel CSS scopes mobile layout and uses touch-sized filter controls',async()=>{
  const css=await readFile(new URL('../assets/live-panel.css',import.meta.url),'utf8');
  assert.match(css,/\.live-panel button\s*\{[^}]*min-height: 44px/);
  assert.match(css,/@media \(max-width: 767px\)[\s\S]*\.live-row \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css,/focus-visible/);
});
