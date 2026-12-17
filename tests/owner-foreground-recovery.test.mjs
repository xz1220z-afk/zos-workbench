import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthenticatedBootstrap } from '../src/app/authenticated-bootstrap.mjs';
import { createAuthGate, AUTH_STORAGE_KEYS } from '../src/app/auth-gate.mjs';

const settle = () => new Promise(resolve => setImmediate(resolve));
const temporary = () => Object.assign(new Error('unavailable'), { status: 503 });
const saved = { accessToken: 'previous', refreshToken: 'old', userId: 'owner' };

function fixture() {
  const clock = new Map();
  const browser = new EventTarget();
  let id = 0;
  browser.setTimeout = (fn, delay) => { clock.set(++id, { fn, delay }); return id; };
  browser.clearTimeout = id => clock.delete(id);
  const document = new EventTarget();
  document.visibilityState = 'visible';
  const values = new Map([[AUTH_STORAGE_KEYS.session, JSON.stringify(saved)]]);
  const store = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const env = {
    browser, document, clock, values, refreshes: 0, verifies: 0, starts: 0, online: true,
    appRoot: {}, loginRoot: new EventTarget(),
    verify: async () => { throw temporary(); },
    authorize() { env.verify = async () => ({ state: 'authorized' }); },
    async tick(delay) {
      assert.equal(clock.size, 1);
      const [[ticket, timer]] = clock;
      assert.equal(timer.delay, delay);
      clock.delete(ticket);
      timer.fn();
      await settle();
    },
    visible(state) {
      document.visibilityState = state;
      document.dispatchEvent(new Event('visibilitychange'));
    },
  };
  env.gate = createAuthGate({
    storage: store, eventTarget: browser, deviceId: 'fixture', isOnline: () => env.online,
    auth: { refreshSession: async () => {
      env.refreshes++;
      return { ...saved, accessToken: env.token || 'renewed', refreshToken: 'rotated-' + env.refreshes };
    } },
    verifyOwner: async token => { env.verifies++; return env.verify(token); },
  });
  env.controller = createAuthenticatedBootstrap({
    gate: env.gate, appRoot: env.appRoot, loginRoot: env.loginRoot, browser, document,
    renderLogin(_, view, actions) { env.view = view; env.actions = actions; },
    createApplication: () => ({ start() { env.starts++; } }),
  });
  return env;
}

test('a visible tab recovers without a focus event and rechecks the rotated owner', async () => {
  const f = fixture();
  await f.controller.start();
  assert.equal(f.appRoot.hidden, true);
  assert.equal(f.values.get(AUTH_STORAGE_KEYS.session), JSON.stringify(saved));
  f.authorize();
  await f.tick(5000);
  assert.deepEqual([f.refreshes, f.verifies, f.starts, f.clock.size], [1, 2, 1, 0]);
  assert.equal(f.appRoot.hidden, false);
  assert.equal(await f.controller.getAccessToken(), 'renewed');
});

test('an active session locks on expiry, then restarts after temporary owner failure', async () => {
  const f = fixture();
  f.authorize();
  f.token = 'fixture.' + btoa(JSON.stringify({ exp: 1 })) + '.fixture';
  await f.controller.start();
  assert.equal(f.starts, 1);
  f.token = 'renewed';
  f.verify = async () => { throw temporary(); };
  await assert.rejects(f.controller.getAccessToken(), /authentication_required/);
  assert.equal(f.appRoot.hidden, true);
  assert.equal(f.controller.application, null);
  f.authorize();
  await f.tick(5000);
  assert.deepEqual([f.refreshes, f.verifies, f.starts, f.clock.size], [2, 3, 2, 0]);
  assert.equal(f.appRoot.hidden, false);
});

test('a continuously visible outage gets only three timer retries and stays locked', async () => {
  const f = fixture();
  await f.controller.start();
  for (const delay of [5000, 15000, 45000]) await f.tick(delay);
  assert.deepEqual([f.verifies, f.starts, f.clock.size], [4, 0, 0]);
  assert.equal(f.appRoot.inert, true);
  f.authorize();
  f.browser.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(f.starts, 1);
});

test('hidden pages do not retry and are rechecked once on return', async () => {
  const f = fixture();
  f.online = false;
  await f.controller.start();
  const [old] = f.clock.values();
  assert.ok(old);
  f.visible('hidden');
  assert.equal(f.clock.size, 0);
  f.authorize();
  f.online = true;
  old.fn();
  f.browser.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(f.refreshes, 0);
  f.visible('visible');
  await settle();
  assert.deepEqual([f.verifies, f.starts, f.clock.size], [1, 1, 0]);
});

test('a tab initially hidden waits for visibility before scheduling a recovery', async () => {
  const f = fixture();
  f.document.visibilityState = 'hidden';
  await f.controller.start();
  assert.equal(f.clock.size, 0);
  f.visible('visible');
  await settle();
  assert.equal(f.clock.size, 1);
  f.authorize();
  await f.tick(5000);
  assert.equal(f.starts, 1);
});

test('no timer is armed for a rejected, malformed or revoked identity', async () => {
  for (const failure of [{ status: 401 }, { status: 403 }, { code: 'owner_session_contract_invalid' },
      { code: 'authorization_forbidden', status: 503 }, { code: 'service_not_configured' }]) {
    const f = fixture();
    f.verify = async () => { throw Object.assign(new Error(), failure); };
    await f.controller.start();
    f.browser.dispatchEvent(new Event('online'));
    await settle();
    assert.deepEqual([f.verifies, f.clock.size, f.starts], [1, 0, 0]);
  }
});

test('revocation during a scheduled recheck ends recovery', async () => {
  const f = fixture();
  await f.controller.start();
  f.verify = async () => { throw Object.assign(new Error(), { status: 403 }); };
  await f.tick(5000);
  assert.equal(f.values.has(AUTH_STORAGE_KEYS.session), false);
  f.browser.dispatchEvent(new Event('focus'));
  await settle();
  assert.deepEqual([f.verifies, f.clock.size, f.starts], [2, 0, 0]);
});

test('a timer cannot switch to another owner or restore a cleared session', async () => {
  for (const replace of [true, false]) {
    const f = fixture();
    await f.controller.start();
    f.authorize();
    if (replace) f.values.set(AUTH_STORAGE_KEYS.session, JSON.stringify({ ...saved, userId: 'different' }));
    else f.values.clear();
    await f.tick(5000);
    assert.deepEqual([f.verifies, f.clock.size, f.starts], [1, 0, 0]);
    assert.equal(f.appRoot.hidden, true);
  }
});

test('a queued callback is harmless after logout or device removal', async () => {
  for (const method of ['signOut','removeDevice']) {
    const f = fixture();
    await f.controller.start();
    const [old] = f.clock.values();
    assert.ok(old);
    await f.controller[method]();
    old.fn();
    await settle();
    assert.deepEqual([f.verifies, f.clock.size, f.starts], [1, 0, 0]);
  }
});

test('automatic, manual and visibility recovery share one in-flight owner check', async () => {
  const f = fixture();
  await f.controller.start();
  let release;
  f.verify = () => new Promise(resolve => { release = resolve; });
  await f.tick(5000);
  const manual = f.actions.onRecheck();
  f.browser.dispatchEvent(new Event('focus'));
  await settle();
  assert.equal(f.verifies, 2);
  release({ state: 'authorized' });
  await manual;
  await settle();
  assert.deepEqual([f.verifies, f.starts, f.clock.size], [2, 1, 0]);
});

test('switching accounts or signing out during a retry discards its late success', async () => {
  for (const change of ['switch', 'logout']) {
    const f = fixture();
    await f.controller.start();
    let release;
    f.verify = () => new Promise(resolve => { release = resolve; });
    await f.tick(5000);
    if (change === 'switch') f.values.set(AUTH_STORAGE_KEYS.session, JSON.stringify({ ...saved, userId: 'other' }));
    else await f.controller.signOut();
    release({ state: 'authorized' });
    await settle();
    assert.equal(f.clock.size, 0);
    assert.equal(f.appRoot.hidden, true);
    assert.equal(f.starts, 0);
    if (change === 'switch') assert.equal(JSON.parse(f.values.get(AUTH_STORAGE_KEYS.session)).userId, 'other');
    else assert.equal(f.values.has(AUTH_STORAGE_KEYS.session), false);
  }
});

test('editing the login form cancels the scheduled automatic retry', async () => {
  const f = fixture();
  await f.controller.start();
  const [old] = f.clock.values();
  assert.ok(old);
  f.loginRoot.dispatchEvent(new Event('input'));
  f.browser.dispatchEvent(new Event('focus'));
  old.fn();
  await settle();
  assert.deepEqual([f.verifies, f.starts, f.clock.size], [1, 0, 0]);
});
