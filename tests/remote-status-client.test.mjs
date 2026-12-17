import test from 'node:test';
import assert from 'node:assert/strict';
import {createRemoteStatusReader} from '../src/app/remote-status-client.mjs';
import {parseRemoteStatus,liveSummary,createLiveMonitor} from '../src/app/live-monitor.mjs';
import {renderLivePanel} from '../src/app/live-panel.mjs';
import {renderAlerts} from '../src/app/studio-alerts.mjs';
import {liveHomeLinks} from '../src/app/studio-home.mjs';
const t=Date.now();
const raw={version:1,state:'ready',fetchedAt:t,sources:{
  codex:{state:'connected',items:[]},
  hermes:{state:'connected',items:[],gateway:{state:'online',activeAgents:2,at:t},scheduler:{healthy:4,sources:4}}
}};
function setup(reply) {
  const calls=[],state={userId:'owner',status:'authorized'}, controller=new AbortController();
  let n=0;
  const gate={getState:()=>state,getAccessToken:async()=>('ephemeral-'+(++n))};
  const args={url:'https://example.supabase.co',anonKey:'public',gate,fetchImpl:async(url,options)=>{
    calls.push({url,options});return reply ? reply() : Response.json(raw);
  }};
  const reader=createRemoteStatusReader(args);
  return {calls,state,gate,controller,args,load:()=>reader(controller.signal)};
}
test('cross-device reads only the owner endpoint with a fresh authorization header and no storage',async()=>{
  const h=setup();
  const m={liveStatus:parseRemoteStatus(await h.load(),t),liveRemote:true};
  await h.load();
  assert.equal(h.calls.length,2);
  for (const [i,{url,options}] of h.calls.entries()) {
    assert.equal(url.href,'https://example.supabase.co/functions/v1/zos-runtime-status');
    assert.equal(options.method,'GET');
    assert.equal(options.headers.Authorization,'Bearer ephemeral-'+(i+1));
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(options.cache,'no-store');
    assert.ok(!options.body && !options.headers['x-zos-runtime-signature']);
  }
  assert.match(renderLivePanel(m),/Mac 运行状态/);
  assert.match(renderAlerts(m),/已读取 Mac 状态/);
  assert.match(liveHomeLinks(m).runs,/Mac 已连接/);
});
test('never read before owner verification, after logout, with an offline session or a new owner',async()=>{
  for (const state of [{status:'blocked'},{userId:'other'},{offlineReadOnly:true}]){
    const h=setup();
    Object.assign(h.state,state);
    assert.equal((await h.load()).remoteIssue,'access');
    assert.equal(h.calls.length,0);
  }
  const h=setup();
  h.gate.getAccessToken=async()=>{h.state.status='signed_out';return 'stale';};
  assert.equal((await h.load()).remoteIssue,'access');
  assert.equal(h.calls.length,0);
  const late=setup(()=>{late.state.userId='different';return Response.json(raw);});
  assert.equal((await late.load()).remoteIssue,'access');
  for (const url of ['http://example.supabase.co','https://example.supabase.co.bad.test','https://user@example.supabase.co','https://example.supabase.co/path']) {
    assert.throws(()=>createRemoteStatusReader({...h.args,url}),/endpoint_invalid/);
  }
});
test('no source, expired, forbidden and unreachable are distinct and do not become zeros',async()=>{
  for (const [status,error,reason] of [[404,'snapshot_missing','pending'],[410,'snapshot_expired','stale'],[403,'forbidden','access'],
    [401,'invalid','access'],[404,'not_found','setup'],[503,'service_not_configured','setup'],[503,'runtime_unavailable','unavailable']]){
    const h=setup(()=>Response.json({error,secret:'do-not-display'},{status}));
    const liveStatus=parseRemoteStatus(await h.load(),t);
    const m={liveStatus,liveRemote:true};
    assert.equal(liveStatus.remoteIssue,reason);
    assert.equal(liveSummary(liveStatus).complete,false);
    assert.doesNotMatch(renderLivePanel(m)+renderAlerts(m),/do-not-display|近期活跃会话 0|网关在线|本机监测未连接/);
    assert.equal(liveSummary(liveStatus).agents,null);
  }
  assert.equal(parseRemoteStatus(raw,t+45000).remoteIssue,'stale');
  assert.equal(parseRemoteStatus(raw,t-3000).state,'unavailable');
});
test('a snapshot near expiry is invalidated on time even between polls',async()=>{
  let now=t+43000;
  const delays=new Map(),updates=[];
  const timers={setTimeout(fn,ms){delays.set(ms,fn);return ms;},clearTimeout(ms){delays.delete(ms);}};
  const worker=createLiveMonitor({remote:true,now:()=>now,timers,load:async()=>raw,onUpdate:x=>updates.push(x)});
  await worker.start();
  assert.equal(updates.at(-1).remote,true);
  assert.ok(delays.has(2000));
  now+=2000;
  await delays.get(2000)();
  assert.equal(updates.at(-1).state,'stale');
  assert.equal(updates.at(-1).remoteIssue,'stale');
  worker.stop();
});

test('a pending manual refresh cannot leave an expired remote snapshot on screen',async()=>{
  let now=t+43000, initial=true, resolveNext;
  const timersByDelay=new Map(), updates=[];
  const timers={setTimeout(fn,ms){timersByDelay.set(ms,fn);return ms;},clearTimeout(ms){timersByDelay.delete(ms);}};
  const worker=createLiveMonitor({remote:true,now:()=>now,timers,
    load:()=>initial?raw:new Promise(resolve=>{resolveNext=resolve;}),onUpdate:x=>updates.push(x)});
  await worker.start();
  initial=false;
  const pending=worker.refresh();
  await Promise.resolve();
  now+=2000;
  timersByDelay.get(2000)();
  assert.equal(updates.at(-1).remoteIssue,'stale');
  assert.deepEqual(updates.at(-1).sources,{});
  resolveNext({...raw,fetchedAt:now});
  await pending;
  assert.equal(updates.at(-1).state,'ready');
  worker.stop();
  assert.equal(timersByDelay.size,0);
});

test('snapshot limit counts actual UTF-8 bytes even without a content length',async()=>{
  const h=setup(()=>Response.json({...raw,padding:'测'.repeat(45_000)}));
  assert.equal((await h.load()).remoteIssue,'unavailable');
});

test('return after a polling gap clears old rows without a false remote expiry',async()=>{
  for(const gap of [37000,141000]){
    let now=t+13000, fresh=false;
    const updates=[], handlers={}, doc={visibilityState:'visible',addEventListener:(key,fn)=>handlers[key]=fn};
    const worker=createLiveMonitor({remote:true,document:doc,now:()=>now,
      load:async()=>fresh?{...raw,fetchedAt:now}:raw,onUpdate:x=>updates.push(x)});
    await worker.start();
    doc.visibilityState='hidden';handlers.visibilitychange();
    now+=gap;fresh=true;doc.visibilityState='visible';
    const reading=handlers.visibilitychange();
    assert.deepEqual(updates.at(-1).sources,{});
    await reading;
    worker.stop();
    assert.deepEqual(updates.map(x=>x.state),['ready','loading','ready']);
  }
});
