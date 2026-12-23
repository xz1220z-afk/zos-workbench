import test from 'node:test';
import assert from 'node:assert/strict';

import { createAutoRefreshController } from '../src/app/auto-refresh-controller.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeClock(startAt = 0) {
  let now = startAt;
  let sequence = 0;
  let timers = [];
  return {
    now: () => now,
    setTimeout(callback, delay = 0) {
      const handle = { id: ++sequence, at: now + delay, callback };
      timers.push(handle);
      return handle;
    },
    clearTimeout(handle) { timers = timers.filter((item) => item !== handle); },
    async advance(milliseconds) {
      const target = now + milliseconds;
      while (true) {
        timers.sort((left, right) => left.at - right.at || left.id - right.id);
        const next = timers[0];
        if (!next || next.at > target) break;
        timers.shift();
        now = next.at;
        await next.callback();
        await Promise.resolve();
      }
      now = target;
      await Promise.resolve();
    },
    pending: () => timers.length,
  };
}

function makeVisibility(state = 'visible') {
  const visibility = new EventTarget();
  visibility.visibilityState = state;
  return visibility;
}

test('manual and automatic refreshes share one in-flight operation', async () => {
  const pending = deferred();
  const calls = [];
  const controller = createAutoRefreshController({
    refreshAll: (reason) => { calls.push(reason); return pending.promise; },
    clock: makeClock(),
    visibility: makeVisibility(),
    eventTarget: new EventTarget(),
    jitterMs: 0,
  });

  const first = controller.refresh('startup');
  const second = controller.refresh('manual');

  assert.equal(first, second);
  await Promise.resolve();
  assert.deepEqual(calls, ['startup']);
  pending.resolve({ succeeded: ['wanjia'], failed: [] });
  await first;
  assert.equal(controller.getStatus().phase, 'idle');
});

test('periodic refresh pauses while hidden and catches up when stale visibility returns', async () => {
  const clock = makeClock(1_000);
  const visibility = makeVisibility('hidden');
  const calls = [];
  const controller = createAutoRefreshController({
    refreshAll: async (reason) => { calls.push(reason); return { succeeded: ['wanjia'], failed: [] }; },
    clock,
    now: clock.now,
    visibility,
    eventTarget: new EventTarget(),
    intervalMs: 15 * 60_000,
    foregroundStaleMs: 5 * 60_000,
    jitterMs: 0,
  });

  controller.start();
  await clock.advance(15 * 60_000);
  assert.deepEqual(calls, []);

  visibility.visibilityState = 'visible';
  visibility.dispatchEvent(new Event('visibilitychange'));
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, ['visibility']);

  controller.stop();
  assert.equal(clock.pending(), 0);
});

test('online recovery triggers once and partial failure remains source-isolated', async () => {
  const eventTarget = new EventTarget();
  const calls = [];
  const statuses = [];
  const controller = createAutoRefreshController({
    refreshAll: async (reason) => {
      calls.push(reason);
      return {
        succeeded: ['wanjia', 'projects'],
        failed: [{ source: 'huahuo', safeCode: 'feishu_permission_denied' }],
      };
    },
    clock: makeClock(),
    visibility: makeVisibility(),
    eventTarget,
    jitterMs: 0,
    onStatus: (status) => statuses.push(status),
  });

  controller.start();
  eventTarget.dispatchEvent(new Event('online'));
  eventTarget.dispatchEvent(new Event('online'));
  await controller.refresh('observer');

  assert.deepEqual(calls, ['online']);
  assert.equal(controller.getStatus().phase, 'partial');
  assert.deepEqual(controller.getStatus().succeeded, ['wanjia', 'projects']);
  assert.equal(controller.getStatus().failed[0].source, 'huahuo');
  assert.equal(statuses.at(-1).phase, 'partial');
  controller.stop();
});

test('offline and hidden periodic checks never issue remote work', async () => {
  const clock = makeClock();
  const visibility = makeVisibility('visible');
  const calls = [];
  let online = false;
  const controller = createAutoRefreshController({
    refreshAll: async (reason) => { calls.push(reason); return { succeeded: [], failed: [] }; },
    clock,
    now: clock.now,
    visibility,
    eventTarget: new EventTarget(),
    isOnline: () => online,
    intervalMs: 100,
    jitterMs: 0,
  });

  controller.start();
  await clock.advance(100);
  assert.deepEqual(calls, []);
  assert.equal(controller.getStatus().phase, 'offline');

  online = true;
  visibility.visibilityState = 'hidden';
  await clock.advance(100);
  assert.deepEqual(calls, []);
  controller.stop();
});

test('partial refresh never advances the last complete success timestamp', async () => {
  const clock = makeClock(1_000);
  const responses = [
    { succeeded: ['wanjia', 'huahuo'], failed: [] },
    { succeeded: ['wanjia'], failed: [{ source: 'huahuo', safeCode: 'source_refresh_failed' }] },
  ];
  const controller = createAutoRefreshController({
    refreshAll: async () => responses.shift(),
    clock,
    now: clock.now,
    visibility: makeVisibility(),
    eventTarget: new EventTarget(),
    jitterMs: 0,
  });

  await controller.refresh('complete');
  const completeAt = controller.getStatus().lastSuccessAt;
  await clock.advance(60_000);
  await controller.refresh('partial');

  assert.equal(controller.getStatus().phase, 'partial');
  assert.equal(controller.getStatus().lastSuccessAt, completeAt);
});

test('network loss publishes offline immediately and an in-flight result cannot clear it', async () => {
  const eventTarget = new EventTarget();
  const pending = deferred();
  let online = true;
  const controller = createAutoRefreshController({
    refreshAll: () => pending.promise,
    eventTarget,
    visibility: makeVisibility(),
    clock: makeClock(1_000),
    isOnline: () => online,
  });
  controller.start();
  const refreshing = controller.refresh();
  online = false;
  eventTarget.dispatchEvent(new Event('offline'));
  assert.equal(controller.getStatus().phase, 'offline');
  pending.resolve({ succeeded: ['wanjia'], failed: [] });
  await refreshing;
  assert.equal(controller.getStatus().phase, 'offline');
  assert.equal(controller.getStatus().lastSuccessAt, null);
  controller.stop();
});

test('a stopped refresh cannot block, clear or publish over a restarted controller', async () => {
  const old = deferred();
  const current = deferred();
  let calls = 0;
  const c = createAutoRefreshController({
    clock: makeClock(1_000), eventTarget: new EventTarget(), visibility: makeVisibility(),
    refreshAll: () => ++calls === 1 ? old.promise : current.promise,
  });
  c.start();
  const stale = c.refresh('stale').catch(() => {});
  await Promise.resolve();
  c.stop();
  c.start();
  const fresh = c.refresh('new');
  await Promise.resolve();
  old.reject(new Error('late'));
  await stale;
  assert.equal(calls, 2);
  assert.equal(c.getStatus().reason, 'new');
  assert.equal(c.refresh('observer'), fresh);
  current.resolve({ succeeded: ['calendar'] });
  assert.equal((await fresh).phase, 'idle');
  c.stop();
});

test('recovery during a pending failed probe schedules exactly one new probe', async () => {
  const first = deferred();
  const eventTarget = new EventTarget();
  let checks = 0;
  let refreshes = 0;
  const c = createAutoRefreshController({
    eventTarget, visibility: makeVisibility(), clock: makeClock(), isOnline: () => false,
    checkConnection: () => ++checks === 1 ? first.promise : true,
    refreshAll: () => { refreshes++; return { succeeded: ['calendar'] }; },
  });
  c.start();
  const boot = c.refresh('startup');
  await Promise.resolve();
  eventTarget.dispatchEvent(new Event('online'));
  eventTarget.dispatchEvent(new Event('online'));
  first.resolve(false);
  await boot;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(checks, 2);
  assert.equal(refreshes, 1);
  assert.equal(c.getStatus().phase, 'idle');
  c.stop();
});

test('when a probe proves reachability, a source error is not labeled as offline', async () => {
  const c = createAutoRefreshController({
    checkConnection: async () => true, isOnline: () => false,
    refreshAll: async () => { throw new Error('redacted'); },
  });
  await assert.rejects(c.refresh(), /refresh_failed/);
  assert.equal(c.getStatus().phase, 'partial');
});

test('hidden reconnect waits for visibility even when the previous success is recent', async () => {
  const visibility = makeVisibility();
  const eventTarget = new EventTarget();
  const clock = makeClock(1_000);
  const calls = [];
  const c = createAutoRefreshController({
    clock, now: clock.now, visibility, eventTarget,
    refreshAll: async (reason) => { calls.push(reason); return { succeeded: ['calendar'] }; },
  });
  c.start();
  await c.refresh('startup');
  visibility.visibilityState = 'hidden';
  eventTarget.dispatchEvent(new Event('online'));
  await Promise.resolve();
  assert.deepEqual(calls, ['startup']);
  visibility.visibilityState = 'visible';
  visibility.dispatchEvent(new Event('visibilitychange'));
  await Promise.resolve();
  assert.deepEqual(calls, ['startup', 'visibility']);
  c.stop();
});

test('offline in flight invalidates late success only after an endpoint recheck', async () => {
  for (const reachable of [false, true]) {
    const eventTarget = new EventTarget();
    const pending = deferred(), reading = deferred();
    const clock = makeClock(1_000);
    let probes = 0, reads = 0;
    const c = createAutoRefreshController({
      eventTarget, clock, now: clock.now, visibility: makeVisibility(),
      isOnline: () => false,
      checkConnection: () => ++probes === 1 || reachable,
      refreshAll: () => { reads++; reading.resolve(); return pending.promise; },
    });
    c.start();
    const p = c.refresh();
    await reading.promise;
    eventTarget.dispatchEvent(new Event('offline'));
    eventTarget.dispatchEvent(new Event('offline'));
    pending.resolve({succeeded:['calendar']});
    const result = await p;
    assert.equal(result.phase, reachable ? 'idle' : 'offline');
    assert.equal(result.lastSuccessAt, reachable ? new Date(1000).toISOString() : null);
    assert.equal(probes, 2);
    assert.equal(reads, 1);
    c.stop();
  }
});

test('a result with no source outcomes cannot clear errors or reuse an old success as fresh evidence', async () => {
  const clock = makeClock(1_000);
  const responses = [{succeeded:['sync']}, {}, {succeeded:[],failed:[]}];
  const c = createAutoRefreshController({ clock, now:clock.now, refreshAll: () => responses.shift() });
  await c.refresh();
  for (let i=0; i<2; i++) {
    await clock.advance(1_000);
    const s = await c.refresh();
    assert.equal(s.phase, 'partial');
    assert.deepEqual(s.failed,[{source:'all',safeCode:'refresh_failed'}]);
    assert.equal(s.lastSuccessAt, new Date(1000).toISOString());
    assert.equal(s.lastCompletedAt, new Date(clock.now()).toISOString());
  }
});

test('restoring a stale tab from back-forward cache refreshes only once and respects teardown', async () => {
  const clock = makeClock(1_000), eventTarget = new EventTarget(), visibility = makeVisibility();
  let calls=0;
  const c = createAutoRefreshController({
    eventTarget, visibility, clock, now:clock.now, jitterMs:0,
    refreshAll: () => {calls++; return {succeeded:['calendar']};},
  });
  c.start();
  await c.refresh();
  const restore = () => eventTarget.dispatchEvent(Object.assign(new Event('pageshow'), {persisted:true}));
  restore();
  assert.equal(calls,1);
  await clock.advance(6*60_000);
  restore();
  await Promise.resolve();
  assert.equal(calls,2);
  visibility.dispatchEvent(new Event('visibilitychange'));
  await c.refresh('observe');
  assert.equal(calls,2);
  c.stop();
  await clock.advance(6*60_000);
  restore();
  await Promise.resolve();
  assert.equal(calls,2);
});

function cloudClock(start, visible = 'visible', read) {
  const clock = makeClock(Date.parse('2026-12-20T' + start + '+08:00'));
  const visibility = makeVisibility(visible), eventTarget = new EventTarget(), calls = [];
  const controller = createAutoRefreshController({
    clock, now: clock.now, visibility, eventTarget, alignToCloud: true, jitterMs: 0,
    refreshAll: async reason => {
      calls.push([reason, new Date(clock.now()).toISOString().slice(11,19)]);
      return read ? read(calls.length) : {succeeded:['wanjia']};
    },
  });
  controller.start();
  return {controller, calls, clock, visibility, eventTarget};
}

test('a pre-rollover read catches the next business batch after the cloud write, then stays on quarter hours', async () => {
  const {clock,controller,calls} = cloudClock('08:59:40');
  await controller.refresh('startup');
  await clock.advance(79_999);
  assert.equal(calls.length,1);
  await clock.advance(1);
  assert.deepEqual(calls[1],['interval','01:01:00']);
  await clock.advance(15*60_000);
  assert.deepEqual(calls[2],['interval','01:16:00']);
  controller.stop();
  assert.equal(clock.pending(),0);
});

test('a hidden page catches a missed cloud slot before five minutes, exactly once', async () => {
  const {clock,controller,calls,visibility,eventTarget} = cloudClock('23:59:40');
  await controller.refresh('startup');
  visibility.visibilityState='hidden';
  await clock.advance(100_000);
  eventTarget.dispatchEvent(new Event('focus'));
  assert.equal(calls.length,1);
  visibility.visibilityState='visible';
  visibility.dispatchEvent(new Event('visibilitychange'));
  eventTarget.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls.map(x=>x[0]),['startup','visibility']);
  eventTarget.dispatchEvent(new Event('focus'));
  assert.equal(calls.length,2);
  controller.stop();
});

test('regaining window focus without a visibility event catches stale cloud data but not after teardown', async () => {
  const {clock,controller,calls,eventTarget} = cloudClock('09:02:00');
  await controller.refresh('startup');
  await clock.advance(301_000);
  eventTarget.dispatchEvent(new Event('focus'));
  eventTarget.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,2);
  controller.stop();
  await clock.advance(20*60_000);
  eventTarget.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,2);
});

test('cloud slot waits for a slow pre-slot request, then catches up without overlap', async () => {
  const slow = deferred();
  const {clock,controller,calls} = cloudClock('08:59:50','visible',n=>n===1?slow.promise:{succeeded:['wanjia']});
  const first=controller.refresh('startup');
  await new Promise(resolve=>setImmediate(resolve));
  const step=clock.advance(70_000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,1);
  slow.resolve({succeeded:['wanjia']});
  await first;
  await step;
  assert.equal(calls.length,2);
  controller.stop();
});

test('a foreground catch-up during interval jitter consumes the slot only once', async () => {
  const clock=makeClock(Date.parse('2026-12-20T00:59:40Z'));
  const eventTarget=new EventTarget(), visibility=makeVisibility();
  const calls=[];
  const c=createAutoRefreshController({
    clock, now:clock.now, visibility, eventTarget, alignToCloud:true, random:()=>0.5,
    refreshAll: async reason => { calls.push(reason); return {succeeded:['wanjia']}; },
  });
  c.start();
  await c.refresh('startup');
  await clock.advance(85_000);
  eventTarget.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setImmediate(resolve));
  await clock.advance(10_000);
  assert.deepEqual(calls,['startup','visibility']);
  await clock.advance(15*60_000);
  assert.deepEqual(calls,['startup','visibility','interval']);
  c.stop();
});

test('stopping during a slow pre-slot request suppresses delayed catch-up', async () => {
  const slow=deferred();
  const {clock,controller,calls}=cloudClock('08:59:50','visible',()=>slow.promise);
  const first=controller.refresh('startup');
  await new Promise(resolve=>setImmediate(resolve));
  const step=clock.advance(70_000);
  await new Promise(resolve=>setImmediate(resolve));
  controller.stop();
  slow.resolve({succeeded:['wanjia']});
  await first;
  await step;
  assert.equal(calls.length,1);
  assert.equal(clock.pending(),0);
});

test('custom polling periods keep fixed-delay semantics', async () => {
  const clock=makeClock(1_000),calls=[];
  const c=createAutoRefreshController({clock,now:clock.now,jitterMs:0,alignToCloud:true,intervalMs:5000,
    refreshAll:async()=>{calls.push(clock.now());return {succeeded:['wanjia']}}});
  c.start();
  await clock.advance(10_000);
  assert.deepEqual(calls,[6000,11000]);
  c.stop();
});

for (const outcome of ['success after hidden','failure while visible']) {
  test('one catch-up after slow preceding read: '+outcome, async () => {
    const slow=deferred();
    const {clock,controller,calls,visibility,eventTarget}=cloudClock('09:00:58','visible',n=>n===1?slow.promise:{succeeded:['wanjia']});
    const first=controller.refresh('startup').catch(()=>null);
    await new Promise(resolve=>setImmediate(resolve));
    if (outcome==='success after hidden') visibility.visibilityState='hidden';
    const step=clock.advance(2_000);
    await new Promise(resolve=>setImmediate(resolve));
    if (outcome==='success after hidden') {
      await step;
      await clock.advance(1_200);
      visibility.visibilityState='visible';
      visibility.dispatchEvent(new Event('visibilitychange'));
      eventTarget.dispatchEvent(new Event('focus'));
      await clock.advance(1_200);
      slow.resolve({succeeded:['wanjia']});
    } else slow.reject(new Error('network unavailable'));
    await Promise.all([first,step]);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls.length,2);
    assert.equal(controller.getStatus().phase,'idle');
    assert.equal(clock.pending(),1);
    controller.stop();
  });
}

test('hiding during a reachability probe defers a cloud read until visible',async()=>{
  const clock=makeClock(Date.parse('2026-12-20T01:00:58Z'));
  const visibility=makeVisibility(),eventTarget=new EventTarget(),calls=[],probe=deferred();
  let checks=0;
  const c=createAutoRefreshController({clock,now:clock.now,visibility,eventTarget,jitterMs:0,alignToCloud:true,
    checkConnection:()=>++checks===2 ? probe.promise : true,
    refreshAll:async reason=>{calls.push([reason,visibility.visibilityState]);return {succeeded:['wanjia']}}});
  c.start();
  await c.refresh('startup');
  const step=clock.advance(2000);
  await new Promise(resolve=>setImmediate(resolve));
  visibility.visibilityState='hidden';
  probe.resolve(true);
  await step;
  assert.deepEqual(calls,[['startup','visible']]);
  visibility.visibilityState='visible';
  visibility.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[['startup','visible'],['visibility','visible']]);
  c.stop();
});
