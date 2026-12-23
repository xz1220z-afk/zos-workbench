import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthGate, AUTH_STORAGE_KEYS } from '../src/app/auth-gate.mjs';
import { createAuthenticatedBootstrap } from '../src/app/authenticated-bootstrap.mjs';
import { createBrowserOperatingRuntime } from '../src/app/browser-runtime.mjs';
import { buildDurableStateView, buildSafeMergeSnapshot } from '../src/app/data-durability.mjs';
import { applyRemoteSnapshot, buildLocalSyncInput, toCloudRow } from '../src/sync-engine.mjs';
import { createSupabaseTransport } from '../src/supabase-transport.mjs';
import { createSupabaseAuth } from '../src/supabase-auth.mjs';
import { createRealtimeSyncSignal } from '../src/app/realtime-sync-signal.mjs';
import { createOwnerSessionClient } from '../src/app/owner-session-client.mjs';
import { createSupabaseRealtimeChannelFactory } from '../src/app/supabase-realtime-channel.mjs';

const stamp = '2026-12-16T00:00:00Z';
const userId = 'fixture-owner';
const remote = { url: 'https://fixture.invalid', anonKey: 'placeholder' };
function storage() {
  const values = new Map();
  return {
    setItem: (key, value) => values.set(key, value),
    getItem: key => values.get(key) ?? null,
    removeItem: key => values.delete(key),
  };
}
function fixtureSession(seconds) {
  const exp = Date.parse(stamp) / 1000 + seconds;
  const payload = Buffer.from(JSON.stringify({exp})).toString('base64url');
  return { userId, accessToken: 'test.' + payload + '.fixture', refreshToken: 'sample-' + seconds };
}

test('an offline probe cannot return a signed-out token after another tab clears the owner', async () => {
  const local = storage();
  let finish;
  const gate = createAuthGate({
    deviceId: 'mobile', storage: local, isOnline: () => false,
    now: () => new Date(stamp), checkConnection: () => new Promise(resolve => { finish = resolve; }),
    auth: { signInWithPassword: async () => fixtureSession(15) },
    verifyOwner: async () => ({ state: 'authorized' }),
  });
  await gate.signInWithPassword('fixture@example.invalid', 'fixture');
  const pending = gate.getAccessToken();
  local.removeItem(AUTH_STORAGE_KEYS.session);
  finish(false);
  await assert.rejects(pending, /authentication_required/);
  assert.equal(gate.getSession(), null);
});

test('a failing connection probe keeps expired sessions locked and preserves renewal on retry', async () => {
  const local = storage();
  local.setItem(AUTH_STORAGE_KEYS.session, JSON.stringify(fixtureSession(-30)));
  const gate = createAuthGate({
    deviceId: 'tab', storage: local, isOnline: () => false, now: () => new Date(stamp),
    auth: {}, verifyOwner: assert.fail,
    checkConnection: async () => { throw new Error('probe failed'); },
  });
  assert.equal((await gate.bootstrap()).reason, 'offline_verification_required');
  assert.equal(gate.getSession(), null);
  assert.ok(local.getItem(AUTH_STORAGE_KEYS.session));
});

test('late sign-out cleanup cannot invalidate a newer owner verification', async () => {
  let finish;
  const gate = createAuthGate({
    deviceId: 'tab', storage: storage(), now: () => new Date(stamp),
    auth: { signInWithPassword: async () => fixtureSession(7200) },
    verifyOwner: async () => ({ state: 'authorized' }),
    onSignOut: () => new Promise(resolve => { finish = resolve; }),
  });
  const earlier = gate.signOut();
  await gate.signInWithPassword('fixture@example.invalid', 'fixture');
  finish();
  await earlier;
  assert.equal(gate.getState().status, 'authorized');
  assert.equal(gate.getSession().userId, userId);
});

test('callback credentials after unrelated parameters are scrubbed before startup, with no normal restore', async () => {
  const eventTarget = new EventTarget();
  const hash = '#unknown=first&access_token=fake&refresh_token=sample&type=magiclink&token_type=bearer';
  eventTarget.location = { href: remote.url + '/' + hash, pathname: '/', hash };
  eventTarget.history = { replaceState() { eventTarget.location.hash = ''; } };
  const runtime = createAuthenticatedBootstrap({
    eventTarget, loginRoot: {}, appRoot: {}, renderLogin() {}, createApplication: assert.fail,
    gate: { bootstrap: async () => ({ status: 'signed_out' }), consumeMagicLink: assert.fail },
  });
  assert.equal((await runtime.start()).reason, 'invalid_email_link');
  assert.equal(eventTarget.location.hash, '');
});

test('malformed auth and upload receipts never leak response fragments through errors', async () => {
  const fetchImpl = async () => new Response('LEAK broken');
  const auth = createSupabaseAuth({ ...remote, fetchImpl });
  const transport = createSupabaseTransport({ ...remote, fetchImpl });
  const safe = error => !error.message.includes('LEAK');
  await assert.rejects(auth.refreshSession('fixture'), safe);
  await assert.rejects(transport.upsert([{ user_id: userId }]), safe);
});

test('logout during upload authorization cancels before POST and private uploads refuse redirects', async () => {
  const stop = new AbortController();
  let finish;
  const calls = [];
  const transport = createSupabaseTransport({
    ...remote, getAccessToken: () => new Promise(resolve => { finish = resolve; }),
    fetchImpl: async (_url, options) => { calls.push(options); return new Response('[]'); },
  });
  const rows = [{ user_id: userId }];
  const old = transport.upsert(rows, { signal: stop.signal });
  stop.abort();
  finish('fixture');
  await assert.rejects(old, { name: 'AbortError' });
  assert.equal(calls.length, 0);
  const next = transport.upsert(rows);
  finish('fixture');
  await next;
  assert.equal(calls[0].redirect, 'error');
  assert.equal(calls[0].cache, 'no-store');
});

const live = {id: 'one', deviceId: 'phone', title: 'fixture', createdAt: stamp, updatedAt: stamp, revision: 5, deletedAt: null};
const deleted = { ...live, entity: 'tasks', deviceId: 'desktop', updatedAt: '2026-12-16T00:05:00Z',
  deletedAt: '2026-12-16T00:05:00Z', revision: 4 };
const cloud = (record, entityType = 'tasks') => toCloudRow({userId, entityType, record});

test('a higher restored revision beats an older deletion even when clocks differ, in both directions', () => {
  for (const [left, right] of [[live, deleted], [deleted, live]]) {
    const result = applyRemoteSnapshot({userId, local: {tasks: [left]}, remoteRows: [cloud(right)]});
    assert.deepEqual(result.collections.tasks, [live]);
    assert.deepEqual(result.tombstones, []);
    assert.equal(result.uploads.length, Number(left === live));
  }
});

test('restoring an old backup advances past the latest deletion and survives the next sync', () => {
  const restored = buildSafeMergeSnapshot({tombstones: [deleted]},
    {collections: {tasks: [{...live, revision: 1}]}}, {now: stamp, deviceId: 'backup'});
  const result = applyRemoteSnapshot({userId, local: buildLocalSyncInput(restored), remoteRows: [cloud(deleted)]});
  assert.equal(restored.collections.tasks[0].revision, 5);
  assert.equal(result.collections.tasks.length, 1);
  assert.equal(result.uploads.length, 1);
});

test('legacy backup merging compares time instants, not the lexical order of UTC offsets', () => {
  const older = {...live, title: 'earlier local clock', updatedAt: '2026-12-16T07:59:59+08:00'};
  const view = buildDurableStateView({collections: {tasks:[live]}}, {collections: {tasks:[older]}});
  assert.equal(view.collections.tasks[0].title, 'fixture');
});

test('synchronization keeps private local deletions recoverable and never uploads them', async () => {
  const privateItem = {...deleted, entity:'local_agent_tasks'};
  let snapshot = { collections: { tasks: [], inbox: [], local_agent_tasks: [] }, tombstones: [privateItem] };
  const store = {load: () => snapshot, loadBaseRevisions: () => ({}), saveBaseRevisions() {},
    replaceSnapshot: state => { snapshot = state; }};
  const runtime = await createBrowserOperatingRuntime({
    storage: storage(), store, deviceId: 'tab', ownerUserId: userId, ownerAccessToken: async () => 'fixture',
    fetchImpl: async (_url, options) => {
      assert.notEqual(options.method, 'POST');
      return new Response('[]');
    },
  });
  try {
    await runtime.syncController.sync();
    assert.deepEqual(snapshot.tombstones, [privateItem]);
  } finally { runtime.syncController.stop(); }
});

test('every private calendar, intelligence and knowledge read is bounded, and source timeouts survive', async () => {
  const options = [];
  const runtime = await createBrowserOperatingRuntime({
    storage: storage(), deviceId: 'tab', ownerUserId: userId, ownerAccessToken: async () => 'fixture',
    store: {load: () => ({collections: {}})},
    fetchImpl: async (_url, init) => {
      options.push(init);
      return new Response(JSON.stringify({ error: 'source_timeout' }), { status: 504 });
    },
  });
  for (const method of ['loadExternalCalendar', 'loadIntelligence', 'loadKnowledgeContextStatus']) {
    await assert.rejects(runtime[method](), /source_timeout/);
  }
  assert.equal(options.length, 3);
  for (const init of options) {
    assert.equal(init.signal?.aborted, false);
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
  }
});

test('an active owner renewal keeps the rotated token in memory only through a temporary lookup failure', async () => {
  const local = storage();
  let refreshes = 0, checks = 0;
  const gate = createAuthGate({
    deviceId: 'tab', storage: local, now: () => new Date(stamp),
    auth: {
      signInWithPassword: async () => fixtureSession(30),
      refreshSession: async () => { refreshes++; return fixtureSession(7200); },
    },
    verifyOwner: async () => {
      if (++checks === 2) throw Object.assign(new Error('temporary'), { status: 503 });
      return { state: 'authorized' };
    },
  });
  await gate.signInWithPassword('fixture@example.invalid', 'fixture');
  assert.equal(await gate.getAccessToken(), fixtureSession(30).accessToken);
  assert.equal(local.getItem(AUTH_STORAGE_KEYS.session), JSON.stringify(fixtureSession(30)));
  assert.equal(await gate.getAccessToken(), fixtureSession(7200).accessToken);
  assert.equal(refreshes, 1);
  assert.equal(checks, 3);
});

test('newest deletion reaches a second device once, without replaying the same marker', () => {
  const next = {...deleted, revision: deleted.revision + 2, updatedAt: stamp};
  const result = applyRemoteSnapshot({ userId, local: {tasks: [next]}, remoteRows: [cloud(deleted)] });
  assert.deepEqual(result.tombstones, [next]);
  assert.equal(result.uploads.length, 1);
  const again = applyRemoteSnapshot({ userId, local: {tasks: [next]}, remoteRows: result.uploads });
  assert.equal(again.uploads.length, 0);
});

test('a successful reconnect after an outage schedules one catch-up pull even with no later mutations', async () => {
  const queue = new Set();
  const clock = {
    setTimeout(callback) {queue.add(callback);return callback;},
    clearTimeout(callback) {queue.delete(callback);},
    async tick() {for (const cb of [...queue]) { queue.delete(cb); await cb(); }},
  };
  const reasons = [];
  let channel;
  const signal = createRealtimeSyncSignal({
    userId, getAccessToken: async () => 'fixture', BroadcastChannelImpl: null, clock,
    channelFactory: options => { channel = options; return {}; },
    onSignal: reason => reasons.push(reason),
  });
  await signal.start();
  channel.onStatus({phase:'connected'});
  await clock.tick();
  assert.equal(reasons.length, 0);
  for (const phase of ['reconnecting', 'connecting', 'connected', 'connected']) channel.onStatus({phase});
  await clock.tick();
  assert.deepEqual(reasons, ['realtime-reconnected']);
  signal.stop();
});


test('timeouts while reading owner verification keep a rotated login available for a later check', async () => {
  const local = storage();
  local.setItem(AUTH_STORAGE_KEYS.session, JSON.stringify(fixtureSession(-30)));
  const client = createOwnerSessionClient({...remote, fetchImpl: async () => ({
    ok: true, status: 200,
    async json() { throw new DOMException('slow response', 'TimeoutError'); },
  }) });
  const gate = createAuthGate({
    deviceId: 'tab', storage: local, verifyOwner: client.verify, now: () => new Date(stamp),
    auth: {refreshSession: async () => fixtureSession(3600)},
  });
  assert.equal((await gate.bootstrap()).reason, 'session_recheck_required');
  assert.equal(gate.canRecheck(), true);
  assert.equal(gate.getSession(), null);
  assert.ok(local.getItem(AUTH_STORAGE_KEYS.session));
});

test('timeouts arriving after headers use the same safe code for calendar and intelligence', async () => {
  const runtime = await createBrowserOperatingRuntime({
    storage: storage(), deviceId: 'tab', ownerUserId: userId, ownerAccessToken: async () => 'fixture',
    store: {load: () => ({collections: {}})},
    fetchImpl: async () => ({
      ok: true, status: 200,
      async json() { throw new DOMException('slow response', 'TimeoutError'); },
    }),
  });
  for (const method of ['loadExternalCalendar', 'loadIntelligence']) {
    await assert.rejects(runtime[method](), error => error.safeCode === 'source_timeout');
  }
});

test('a broken socket during token renewal reconnects with the verified token without blocking reads', async () => {
  const sockets = [];
  let reconnect;
  class Socket {
    constructor() { sockets.push(this); this.handlers = {}; this.readyState = 1; }
    addEventListener(name, handler) {this.handlers[name] = handler;}
    send(data) {this.last = JSON.parse(data);}
    close() { this.handlers.close(); }
  }
  const channel = createSupabaseRealtimeChannelFactory({
    ...remote, WebSocketImpl: Socket, clock: {setTimeout(cb) {reconnect = cb; return 1;}},
  })({ userId, filter:'user_id=eq.' + userId, accessToken: 'first' });
  channel.start();
  sockets[0].handlers.open();
  sockets[0].send = () => { throw new Error('broken pipe'); };
  await channel.setAccessToken('renewed');
  reconnect();
  sockets[1].handlers.open();
  assert.equal(sockets[1].last.payload.access_token, 'renewed');
  channel.stop();
});

test('a phone decision reaches both the live queue and the next ERP reconciliation without a second upload', async () => {
  let snapshot = { collections: {decisions: []}, tombstones: [] };
  let shown;
  const record = {...live, source:'wanjia', sourceRecordId:'m', category:'high_risk', status:'approved'};
  const runtime = await createBrowserOperatingRuntime({
    storage: storage(), deviceId: 'tab', ownerUserId: userId, ownerAccessToken: async () => 'fixture',
    store: {load: () => snapshot, loadBaseRevisions: () => ({}), saveBaseRevisions() {},
      replaceSnapshot: state => { snapshot = state; }},
    onSyncedDecisions: rows => { shown = rows; },
    fetchImpl: async (_url, options) => {
      assert.notEqual(options.method, 'POST');
      return new Response(JSON.stringify([{...cloud(record,'decisions'),id:'row-1'}]));
    },
  });
  try {
    await runtime.syncController.sync('realtime');
    assert.deepEqual(shown,[record]);
    shown.pop();
    assert.deepEqual(runtime.operatingLoop.getState().decisions,[record]);
    assert.deepEqual(snapshot.collections.decisions,[record]);
  } finally { runtime.syncController.stop(); }
});
