import assert from 'node:assert/strict';
import test from 'node:test';
import { createRealtimeSyncSignal } from '../src/app/realtime-sync-signal.mjs';

function clock() {
  let queue = [];
  return {
    setTimeout(callback) { queue.push(callback); return callback; },
    clearTimeout(callback) { queue = queue.filter((item) => item !== callback); },
    async flush() { const current = queue; queue = []; for (const callback of current) await callback(); },
    size: () => queue.length,
  };
}

function broadcastHarness() {
  const instances = [];
  class Channel {
    constructor(name) { this.name = name; this.onmessage = null; this.closed = false; instances.push(this); }
    postMessage(data) { for (const item of instances) if (item !== this && !item.closed && item.name === this.name) item.onmessage?.({ data }); }
    close() { this.closed = true; }
  }
  return { Channel, instances };
}

test('realtime subscribes only with an authorized user, token and exact row filter', async () => {
  const created = [];
  const signal = createRealtimeSyncSignal({
    userId: 'owner-user', getAccessToken: async () => 'access-token',
    channelFactory: (options) => { created.push(options); return { start() {}, stop() {}, setAccessToken() {} }; },
    onSignal: async () => {},
  });
  await signal.start();
  assert.equal(created.length, 1);
  assert.equal(created[0].accessToken, 'access-token');
  assert.equal(created[0].filter, 'user_id=eq.owner-user');
  assert.equal(created[0].userId, 'owner-user');
  signal.stop();

  const missing = createRealtimeSyncSignal({
    userId: 'owner-user', getAccessToken: async () => '', channelFactory: () => { throw new Error('must not subscribe'); }, onSignal: async () => {},
  });
  await assert.rejects(() => missing.start(), /authentication_required/);
});

test('database payloads are discarded and bursts coalesce into one authoritative pull signal', async () => {
  const timer = clock();
  let options;
  const received = [];
  const signal = createRealtimeSyncSignal({
    userId: 'owner-user', getAccessToken: async () => 'token', clock: timer,
    channelFactory: (value) => { options = value; return { start() {}, stop() {}, setAccessToken() {} }; },
    onSignal: async (...args) => received.push(args), debounceMs: 25,
  });
  await signal.start();
  options.onChange({ record: { private: 'must-not-flow' }, eventType: 'UPDATE' });
  options.onChange({ record: { private: 'must-not-flow-2' }, eventType: 'DELETE' });
  assert.equal(timer.size(), 1);
  await timer.flush();
  assert.deepEqual(received, [['realtime-signal']]);
  assert.doesNotMatch(JSON.stringify(received), /private|must-not-flow/);
  signal.stop();
});

test('same-browser tabs wake each other without rebroadcast loops', async () => {
  const bus = broadcastHarness();
  const timerA = clock();
  const timerB = clock();
  let databaseChange;
  const reasonsA = [];
  const reasonsB = [];
  const shared = {
    userId: 'owner-user', getAccessToken: async () => 'token', BroadcastChannelImpl: bus.Channel,
    channelFactory: (options) => { if (!databaseChange) databaseChange = options.onChange; return { start() {}, stop() {}, setAccessToken() {} }; },
  };
  const a = createRealtimeSyncSignal({ ...shared, clock: timerA, instanceId: 'a', onSignal: async (reason) => reasonsA.push(reason) });
  const b = createRealtimeSyncSignal({ ...shared, clock: timerB, instanceId: 'b', onSignal: async (reason) => reasonsB.push(reason) });
  await a.start(); await b.start();
  databaseChange({ eventType: 'INSERT' });
  await timerA.flush();
  await timerB.flush();
  assert.deepEqual(reasonsA, ['realtime-signal']);
  assert.deepEqual(reasonsB, ['realtime-tab-signal']);
  assert.equal(timerA.size() + timerB.size(), 0);
  a.stop(); b.stop();
});

test('token refresh is forwarded once and stop cancels every late callback', async () => {
  const timer = clock();
  let options;
  const tokens = [];
  let stopped = 0;
  let signals = 0;
  const signal = createRealtimeSyncSignal({
    userId: 'owner-user', getAccessToken: async () => 'token-1', clock: timer,
    channelFactory: (value) => { options = value; return { start() {}, stop() { stopped += 1; }, setAccessToken(token) { tokens.push(token); } }; },
    onSignal: async () => { signals += 1; },
  });
  await signal.start();
  await signal.setAccessToken('token-2');
  await signal.setAccessToken('token-2');
  options.onChange({ eventType: 'UPDATE' });
  signal.stop();
  await timer.flush();
  options.onChange({ eventType: 'UPDATE' });
  await timer.flush();
  assert.deepEqual(tokens, ['token-2']);
  assert.equal(stopped, 1);
  assert.equal(signals, 0);
});

test('stopping while the token request is pending prevents a late subscription', async () => {
  let releaseToken;
  const signal = createRealtimeSyncSignal({
    userId: 'owner-user', getAccessToken: () => new Promise((resolve) => { releaseToken = resolve; }),
    channelFactory: () => assert.fail('late subscription'), onSignal: async () => {},
  });
  const start = signal.start();
  signal.stop();
  releaseToken('previous-session-token');
  await start;
  assert.equal(signal.getStatus().phase, 'stopped');
});

for (const failure of ['construct', 'subscribe', 'send', 'close']) {
  test('cross-tab ' + failure + ' failure does not interfere with realtime', async () => {
    const timer = clock();
    let pushes = 0, stops = 0, dbChange;
    const received = [];
    class RestrictedChannel {
      constructor() { if (failure === 'construct') throw new Error('blocked'); }
      set onmessage(value) { if (failure === 'subscribe') throw new Error('unsupported'); }
      postMessage() {
        pushes++;
        if (failure === 'send') throw new Error('unavailable');
      }
      close() { if (failure === 'close') throw new Error('already closed'); }
    }
    const signal = createRealtimeSyncSignal({
      userId: 'owner', getAccessToken: async () => 'test', BroadcastChannelImpl: RestrictedChannel,
      clock: timer, onSignal: reason => received.push(reason),
      channelFactory(options) {
        dbChange = options.onChange;
        return { start() { options.onStatus({ phase: 'connected' }); }, stop() { stops++; } };
      },
    });
    await signal.start();
    dbChange(); await timer.flush();
    dbChange(); await timer.flush();
    assert.deepEqual(received, ['realtime-signal', 'realtime-signal']);
    if (failure === 'send') assert.equal(pushes, 1);
    assert.equal(signal.getStatus().phase, 'connected');
    signal.stop(); signal.stop();
    assert.equal(stops, 1);
    assert.equal(signal.getStatus().phase, 'stopped');
  });
}

test('recovered record reads keep a Jarvis warning until both subscriptions are connected', async () => {
  const timer = clock();
  const actions = [];
  let channel;
  const signal = createRealtimeSyncSignal({
    userId: 'fixture', clock: timer, BroadcastChannelImpl: null, getAccessToken: async () => 'fixture',
    channelFactory(options) { channel = options; return {}; },
    async onSignal(reason) {
      actions.push(reason);
      if (actions.length === 1) throw new Error('offline');
    },
  });
  await signal.start();
  channel.onStatus({phase:'reconnecting'});
  channel.onStatus({phase:'connected',safeCode:'jarvis_realtime_unavailable'});
  await timer.flush();
  assert.equal(signal.getStatus().safeCode, 'realtime_sync_failed');
  channel.onChange();
  await timer.flush();
  assert.equal(signal.getStatus().safeCode, 'jarvis_realtime_unavailable');
  channel.onStatus({phase:'reconnecting'});
  channel.onStatus({phase:'connected',safeCode:null});
  channel.onStatus({phase:'connected',safeCode:null});
  await timer.flush();
  assert.deepEqual(actions, ['realtime-reconnected','realtime-signal','realtime-reconnected']);
  assert.equal(signal.getStatus().safeCode, null);
  signal.stop();
});
