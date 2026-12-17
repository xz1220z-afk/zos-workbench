import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLiveMonitor,parseLiveStatus,liveSummary} from '../src/app/live-monitor.mjs';
import {renderLivePanel} from '../src/app/live-panel.mjs';
import {buildAlerts,renderAlerts} from '../src/app/studio-alerts.mjs';
import {liveHomeLinks} from '../src/app/studio-home.mjs';

const t=Date.parse('2026-12-16T03:00:00+08:00');
const snapshot=()=>({state:'ready',version:1,fetchedAt:t,sources:{
  codex:{state:'connected',items:[
    {kind:'turn',key:'codex-thread',at:t-900,label:'会话 · A112',status:'active'},
    {kind:'automation',key:'codex-plan',at:t-8000,label:'提醒 · C111',status:'scheduled',reason:'no_result',relatedTurnAt:t-200},
    {kind:'automation',key:'codex-plan2',label:'提醒 · C112',status:'scheduled',reason:'no_run'}
  ]},
  hermes:{state:'connected',gateway:{state:'online',at:t-2000,activeAgents:2},scheduler:{healthy:3,sources:3},items:[
    {kind:'automation',key:'hermes-job',at:t-10000,label:'Hermes · 定时任务 122A',status:'paused',lastAt:t-20000,lastResult:'delivery_failed'}
  ]}
}});
const model=raw=>({liveStatus:parseLiveStatus(raw,t),tasks:[],today:'2026-12-16'});

test('real transport remains opt-in and synthetic or old snapshots never pose as online',()=>{
  assert.equal(renderLivePanel({}),'');
  assert.doesNotMatch(renderAlerts({}),/live-coverage/);
  for(const raw of [null,{}, {...snapshot(),version:0},{...snapshot(),fetchedAt:t+2001}]) {
    assert.equal(model(raw).liveStatus.state,'unavailable');
    assert.doesNotMatch(renderLivePanel(model(raw)),/网关在线|data-live-item/);
  }
  const liveStatus=parseLiveStatus(snapshot(),t+45000);
  assert.equal(liveStatus.state,'stale');
  assert.match(renderAlerts({liveStatus}),/本机状态已过期/);
  assert.doesNotMatch(liveHomeLinks({liveStatus}).runs,/活动 0|活跃 0|已连接/);
});
test('home separates conversation count from gateway count and paused historical incidents',()=>{
  const m=model(snapshot());
  const r=buildAlerts(m);
  assert.equal(r.counts.automation,1);
  assert.equal(r.critical,0);
  assert.equal(r.items.find(i=>i.id==='codex-coverage').severity,'waiting');
  assert.equal(r.live.history.length,1);
  assert.equal(r.live.reported,1);
  assert.equal(r.live.related,1);
  assert.equal(r.live.scheduled,2);
  assert.match(liveHomeLinks(m).runs,/Codex 活跃 1 · Hermes 活动 2/);
  const html=renderAlerts(m,'automation');
  assert.match(html,/data-live-target="hermes-job"/);
  assert.match(html,/上次投递失败/);
  assert.doesNotMatch(html,/Hermes · Hermes/);
  assert.doesNotMatch(renderAlerts(m,'tasks'),/历史异常/);
});
test('only matching Codex dispatches show related conversation evidence, never a success',()=>{
  const raw=snapshot();
  const html=renderLivePanel({...model(raw),liveProvider:'codex',liveFilter:'unreported'});
  assert.match(html,/同期会话完成.*2026-12-16 02:59:59/);
  assert.match(html,/未收到执行结果/);
  assert.doesNotMatch(html,/已完成|data-live-item="codex-plan2"/);
  assert.match(renderAlerts(model(raw),'automation'),/data-studio-filter="unreported"/);
  for (const relatedTurnAt of [null,t-10000,t+2100]) {
    raw.sources.codex.items[1].relatedTurnAt=relatedTurnAt;
    assert.equal(liveSummary(model(raw).liveStatus).related,0);
  }
});
test('current failure links to one row and is not a historical incident',()=>{
  const raw=snapshot();
  Object.assign(raw.sources.hermes.items[0],{status:'failed',reason:'dispatch_failed'});
  const m=model(raw), r=buildAlerts(m);
  assert.equal(r.counts.automation,2);
  assert.equal(r.live.history.length,0);
  assert.equal(r.live.issues[0].severity,'critical');
  assert.match(renderAlerts(m,'automation'),/调度失败[\s\S]*data-studio-filter="failed"[^>]*data-live-target="hermes-job"/);
});
test('overdue and waiting are unresolved without being reported as failed',()=>{
  const raw=snapshot();
  Object.assign(raw.sources.codex.items[1],{status:'unknown',reason:'overdue'});
  Object.assign(raw.sources.codex.items[2],{status:'waiting',reason:'reported'});
  const live=liveSummary(model(raw).liveStatus);
  assert.deepEqual(live.issues.map(i=>i.severity),['waiting','waiting']);
  assert.equal(live.reported,0);
});
test('missing, stale or future gateway timestamps cannot confirm availability',()=>{
  for (const at of [null,t-130000,t+3000]) {
    const raw=snapshot(); raw.sources.hermes.gateway.at=at;
    const m=model(raw);
    assert.equal(liveSummary(m.liveStatus).agents,null);
    assert.doesNotMatch(renderLivePanel(m),/网关在线/);
    assert.equal(buildAlerts(m).counts.automation,2);
  }
});
test('degraded services and heartbeat gaps have separate warnings without duplicate connection alerts',()=>{
  const raw=snapshot(); raw.sources.hermes.state='partial';
  raw.sources.hermes.gateway.degraded=true;
  raw.sources.hermes.scheduler.healthy=2;
  const m=model(raw), summary=liveSummary(m.liveStatus);
  assert.equal(summary.complete,false);
  assert.equal(summary.agents,2);
  assert.equal(summary.issues.length,2);
  assert.match(renderAlerts(m),/网关部分服务不可用/);
  assert.match(renderLivePanel(m),/网关部分可用/);
});
test('one bad source or duplicate does not hide the other or leak debug fields',()=>{
  const raw=snapshot(), c=raw.sources.codex;
  c.items[0].prompt='private-message';
  c.items.push(c.items[0],null,{...c.items[1],key:'hermes-bad'});
  const m=model(raw);
  assert.equal(m.liveStatus.sources.codex.state,'partial');
  assert.doesNotMatch(JSON.stringify(m),/private-message|hermes-bad/);
  assert.equal(liveSummary(m.liveStatus).turns,1);
  delete raw.sources.codex;
  assert.match(liveHomeLinks(model(raw)).runs,/Hermes 活动 2/);
  assert.doesNotMatch(liveHomeLinks(model(raw)).runs,/Codex 活跃 0/);
});

function harness(loader) {
  const calls=[], events=new Map(), handlers=new Map(), snapshots=[];
  const timers={
    setTimeout(fn,ms){events.set(ms,fn);return fn;},
    clearTimeout(fn){for (const [key,cb] of events) if(cb===fn)events.delete(key);}
  };
  const doc={visibilityState:'visible',addEventListener:(k,h)=>handlers.set(k,h),removeEventListener:k=>handlers.delete(k)};
  doc.defaultView=doc;
  let now=t;
  const controller=createLiveMonitor({document:doc,load:signal=>{calls.push(signal);return loader(signal);},
    onUpdate:s=>snapshots.push(s),timers,now:()=>now});
  return {controller,calls,handlers,events,snapshots,doc,tick(ms){now+=ms;}};
}
test('same-flight refresh, background pause, foreground expiry and teardown',async()=>{
  const h=harness(()=>snapshot());
  const startup=h.controller.start();
  assert.equal(h.controller.refresh(),startup);
  await startup;
  assert.equal(h.calls.length,1);
  assert.ok(h.events.has(15000));
  h.doc.visibilityState='hidden';
  h.handlers.get('visibilitychange')();
  assert.equal(h.events.size,0);
  h.tick(50000);
  h.doc.visibilityState='visible';
  const refresh=h.handlers.get('visibilitychange')();
  assert.equal(h.snapshots.at(-1).state,'stale');
  await refresh;
  h.controller.stop();
  assert.equal(h.events.size+h.handlers.size,0);
});
test('timeout downgrades to unavailable and successful next read recovers',async()=>{
  let first=true;
  const h=harness(()=>first?new Promise(()=>{}):snapshot());
  const start=h.controller.start();
  await Promise.resolve();
  h.events.get(6000)();
  await start;
  assert.equal(h.calls[0].aborted,true);
  assert.equal(h.snapshots.at(-1).state,'unavailable');
  first=false;
  await h.events.get(15000)();
  assert.equal(h.snapshots.at(-1).state,'ready');
  h.controller.stop();
});
test('stop cancels the in-flight load, rejects stale results and can restart cleanly',async()=>{
  let finish;
  const h=harness(()=>new Promise(resolve=>{finish=resolve;}));
  const p=h.controller.start();
  await Promise.resolve();
  h.controller.stop();
  finish(snapshot());
  await p;
  assert.equal(h.snapshots.length+h.handlers.size+h.events.size,0);
  const q=h.controller.start();
  await Promise.resolve();
  finish(snapshot());
  await q;
  assert.equal(h.snapshots.length,1);
  h.controller.stop();
});

test('a heartbeat receipt resolves only its own coverage warning and stays scheduled',()=>{
  const raw=snapshot(), item=raw.sources.codex.items[1];
  Object.assign(item,{scheduleKind:'heartbeat',reason:'heartbeat_report',heartbeatAt:t-1000,heartbeatDecision:'notify'});
  const m=model(raw), result=buildAlerts(m);
  assert.equal(result.counts.automation,0);
  assert.equal(result.live.notify,1);
  assert.equal(result.live.silent,0);
  assert.equal(result.live.receipts,1);
  assert.equal(result.live.scheduled,2);
  const html=renderLivePanel({...m,liveFilter:'receipts'});
  assert.match(html,/已回报 · 请求通知，送达未核验/);
  assert.doesNotMatch(html,/已完成|已送达|同期会话完成|未收到执行结果/);
  assert.match(renderAlerts(m,'automation'),/查看回报/);
  item.heartbeatDecision='silent';
  assert.equal(buildAlerts(model(raw)).live.silent,1);
  assert.match(renderLivePanel(model(raw)),/静默处理/);
});
test('wrong job kind, invalid decision or impossible times never count as an actual receipt',()=>{
  for(const attrs of [{scheduleKind:'cron'},{heartbeatAt:t+6000},{heartbeatAt:t-20000},{heartbeatDecision:'PRIVATE'}]){
    const raw=snapshot();
    Object.assign(raw.sources.codex.items[1],{scheduleKind:'heartbeat',reason:'heartbeat_report',heartbeatAt:t-1000,heartbeatDecision:'notify',...attrs});
    const m=model(raw), live=buildAlerts(m).live;
    assert.equal(live.receipts,0);
    assert.equal(live.reported,1);
    assert.doesNotMatch(renderAlerts(m,'automation'),/查看回报|PRIVATE/);
  }
});
test('paused recurring and expired appointments use different counts and original time is preserved',()=>{
  const raw=snapshot(),p=raw.sources.hermes.items[0];
  Object.assign(p,{scheduleKind:'recurring',pauseCode:'stop_automation'});
  raw.sources.hermes.items.push({...p,key:'hermes-once',scheduleKind:'once',pauseCode:'plan_hold',plannedAt:t-5000,lastResult:'unknown'});
  const m=model(raw), live=buildAlerts(m).live;
  assert.deepEqual([live.hermesPaused,live.recurring,live.expired,live.history.length],[2,1,1,1]);
  const once=renderLivePanel({...m,liveFilter:'expired'});
  assert.match(once,/原定执行/);
  assert.match(once,/保留原排期/);
  assert.doesNotMatch(once,/下次计划|停用清单/);
  const recurring=renderLivePanel({...m,liveFilter:'recurring'});
  assert.match(recurring,/停用清单/);
  assert.match(recurring,/上次投递失败/);
  assert.doesNotMatch(recurring,/原定执行/);
  assert.match(renderAlerts(m,'automation'),/查看暂停依据/);
});
test('missing evidence leaves the reason unverified and a future appointment does not count as expired',()=>{
  const raw=snapshot();
  Object.assign(raw.sources.hermes.items[0],{scheduleKind:'once',plannedAt:t+5000,pauseCode:'private text'});
  const m=model(raw);
  assert.equal(buildAlerts(m).live.expired,0);
  const html=renderLivePanel({...m,liveFilter:'paused'});
  assert.match(html,/原因未记录/);
  assert.doesNotMatch(html,/private text|已过期/);
});

test('status ages at display time while future evidence is bounded by the sampled snapshot', () => {
  const raw=snapshot();
  raw.sources.hermes.gateway.at=t-115000;
  raw.sources.codex.items[0].at=t-291000;
  raw.sources.codex.items[1].relatedTurnAt=t+5100;
  const live=parseLiveStatus(raw,t+12000);
  assert.equal(live.sources.hermes.gateway.state,'unknown');
  assert.equal(live.sources.codex.items[0].reason,'stale');
  assert.equal(live.sources.codex.items[1].relatedTurnAt,null);
  assert.equal(liveSummary(live).agents,null);
  assert.equal(liveSummary(live).turns,null);
});

test('the same display-alias rule is applied to current and historical failure alerts as to the agent page',()=>{
  const raw=snapshot();
  Object.assign(raw.sources.codex.items[1],{status:'failed',reason:'dispatch_failed',label:'secret-private'});
  raw.sources.hermes.items[0].label='private@example.invalid';
  const m=model(raw);
  assert.doesNotMatch(renderLivePanel(m),/secret-private|example.invalid/);
  assert.doesNotMatch(renderAlerts(m),/secret-private|example.invalid/);
  assert.equal(buildAlerts(m).critical,1);
  assert.equal(buildAlerts(m).live.history.length,1);
});
