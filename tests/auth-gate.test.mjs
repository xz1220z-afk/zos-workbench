import assert from 'node:assert/strict';
import test from 'node:test';
import { AUTH_STORAGE_KEYS, createAuthGate } from '../src/app/auth-gate.mjs';

function createMemoryStorage(seed = {}) {
  const values = new Map(Object.entries(seed));
  const writes = [];
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { writes.push({ key, value: String(value) }); values.set(key, String(value)); },
    removeItem(key) { writes.push({ key, removed: true }); values.delete(key); },
    dump() { return Object.fromEntries(values); },
    writes,
  };
}

function session(userId = 'owner-user', suffix = '1') {
  return { accessToken: `access-${suffix}`, refreshToken: `refresh-${suffix}`, userId };
}

test('bootstrap restores, refreshes and verifies an owner session before authorizing', async () => {
  const storage = createMemoryStorage({
    [AUTH_STORAGE_KEYS.session]: JSON.stringify(session()),
    [AUTH_STORAGE_KEYS.email]: 'owner@example.com',
  });
  const states = [];
  const auth = { refreshSession: async () => session('owner-user', '2') };
  const verified = [];
  const gate = createAuthGate({
    auth,
    verifyOwner: async (accessToken) => { verified.push(accessToken); return { state: 'authorized' }; },
    storage,
    deviceId: 'device-1',
    now: () => new Date('2026-08-16T08:00:00.000Z'),
  });
  gate.subscribe((state) => states.push(state.status));

  const state = await gate.bootstrap();

  assert.equal(state.status, 'authorized');
  assert.equal(state.offlineReadOnly, false);
  assert.equal(state.userId, 'owner-user');
  assert.equal(state.rememberedEmail, 'owner@example.com');
  assert.deepEqual(verified, ['access-2']);
  assert.deepEqual(states, ['checking', 'authorized']);
  assert.deepEqual(gate.getSession(), session('owner-user', '2'));
});

test('no session stays signed out and a rejected owner verification is blocked', async () => {
  const empty = createAuthGate({
    auth: {}, verifyOwner: async () => ({ state: 'authorized' }), storage: createMemoryStorage(),
    deviceId: 'device-1',
  });
  assert.equal((await empty.bootstrap()).status, 'signed_out');

  const storage = createMemoryStorage();
  const rejected = createAuthGate({
    auth: { signInWithPassword: async () => session('not-owner') },
    verifyOwner: async () => { const error = new Error('authorization_forbidden'); error.code = 'authorization_forbidden'; throw error; },
    storage,
    deviceId: 'device-1',
  });
  const state = await rejected.signInWithPassword('other@example.com', 'private-password', true);
  assert.equal(state.status, 'blocked');
  assert.equal(state.reason, 'authorization_forbidden');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), null);
  assert.doesNotMatch(JSON.stringify(storage.writes), /private-password/);
});

test('password sign-in remembers only the selected email and verified session', async () => {
  const storage = createMemoryStorage();
  const gate = createAuthGate({
    auth: { signInWithPassword: async () => session() },
    verifyOwner: async () => ({ state: 'authorized' }),
    storage,
    deviceId: 'device-1',
    now: () => new Date('2026-08-16T08:00:00.000Z'),
  });

  const state = await gate.signInWithPassword('owner@example.com', 'private-password', true);

  assert.equal(state.status, 'authorized');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.email), 'owner@example.com');
  assert.match(storage.getItem(AUTH_STORAGE_KEYS.session), /access-1/);
  assert.match(storage.getItem(AUTH_STORAGE_KEYS.lease), /device-1/);
  assert.doesNotMatch(JSON.stringify(storage.dump()), /private-password/);
});

test('offline bootstrap fails closed even when this device has a recent owner lease', async () => {
  const savedSession = session();
  const lease = { userId: 'owner-user', deviceId: 'device-1', verifiedAt: '2026-08-16T08:00:00.000Z' };
  const createOffline = (now, deviceId = 'device-1') => createAuthGate({
    auth: {}, verifyOwner: async () => { throw new Error('must not call'); },
    storage: createMemoryStorage({
      [AUTH_STORAGE_KEYS.session]: JSON.stringify(savedSession),
      [AUTH_STORAGE_KEYS.lease]: JSON.stringify(lease),
    }),
    deviceId,
    isOnline: () => false,
    now: () => new Date(now),
  });

  const recent = await createOffline('2026-08-16T09:00:00.000Z').bootstrap();
  assert.equal(recent.status, 'blocked');
  assert.equal(recent.reason, 'offline_verification_required');
  assert.equal(recent.offlineReadOnly, false);

  const expired = await createOffline('2026-08-17T08:00:01.000Z').bootstrap();
  assert.equal(expired.status, 'blocked');
  assert.equal(expired.reason, 'offline_verification_required');

  const wrongDevice = await createOffline('2026-08-16T09:00:00.000Z', 'device-2').bootstrap();
  assert.equal(wrongDevice.status, 'blocked');
});

test('sign out preserves remembered email while remove-device clears every local auth artifact', async () => {
  const storage = createMemoryStorage();
  let signedOut = 0;
  let removed = 0;
  const gate = createAuthGate({
    auth: { signInWithPassword: async () => session() },
    verifyOwner: async () => ({ state: 'authorized' }),
    storage,
    deviceId: 'device-1',
    onSignOut: async () => { signedOut += 1; },
    onRemoveDevice: async () => { removed += 1; },
  });
  await gate.signInWithPassword('owner@example.com', 'private-password', true);

  await gate.signOut();
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.email), 'owner@example.com');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.lease), null);
  assert.equal(signedOut, 1);

  await gate.removeDevice();
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.email), null);
  assert.equal(removed, 1);
});

test('OTP flow stays explicit and verifies through the same owner boundary', async () => {
  const calls = [];
  const gate = createAuthGate({
    auth: {
      requestOtp: async (email) => calls.push(['request', email]),
      verifyOtp: async (email, token) => { calls.push(['verify', email, token]); return session(); },
    },
    verifyOwner: async () => ({ state: 'authorized' }),
    storage: createMemoryStorage(),
    deviceId: 'device-1',
  });

  assert.equal((await gate.requestOtp('owner@example.com')).reason, 'otp_sent');
  assert.equal((await gate.verifyOtp('owner@example.com', '123456', true)).status, 'authorized');
  assert.deepEqual(calls, [['request', 'owner@example.com'], ['verify', 'owner@example.com', '123456']]);
});

test('magic-link compatibility still passes through owner verification before authorization', async () => {
  const calls = [];
  const gate = createAuthGate({
    auth: {
      consumeMagicLink: async (fragment) => { calls.push(fragment); return session(); },
    },
    verifyOwner: async (token) => { calls.push(token); return { state: 'authorized' }; },
    storage: createMemoryStorage(),
    deviceId: 'device-1',
  });

  const state = await gate.consumeMagicLink('#access_token=temporary', 'owner@example.com', true);

  assert.equal(state.status, 'authorized');
  assert.deepEqual(calls, ['#access_token=temporary', 'access-1']);
});

test('offline startup keeps the saved session available for online owner verification', async () => {
  const storage = createMemoryStorage({
    [AUTH_STORAGE_KEYS.session]: JSON.stringify(session()),
  });
  let online = false;
  let verifications = 0;
  const gate = createAuthGate({
    auth: { refreshSession: async () => session('owner-user', '2') },
    verifyOwner: async () => { verifications += 1; return { state: 'authorized' }; },
    storage,
    deviceId: 'device-1',
    isOnline: () => online,
  });
  assert.equal((await gate.bootstrap()).reason, 'offline_verification_required');
  assert.equal(gate.getSession(), null);
  assert.equal(verifications, 0);
  assert.deepEqual(JSON.parse(storage.getItem(AUTH_STORAGE_KEYS.session)), session());

  online = true;
  assert.equal((await gate.bootstrap()).status, 'authorized');
  assert.equal(verifications, 1);
});

test('storage read failure still allows a verified tab-only session', async () => {
  const unavailable = () => { throw new Error('storage unavailable'); };
  const gate = createAuthGate({
    auth: { signInWithPassword: async () => session() },
    verifyOwner: async () => ({ state: 'authorized' }),
    storage: { getItem: unavailable, setItem: unavailable, removeItem: unavailable },
    deviceId: 'device-1',
  });
  assert.equal((await gate.bootstrap()).status, 'signed_out');
  assert.equal((await gate.signInWithPassword('owner@example.com', 'test-password')).status, 'authorized');
  assert.deepEqual(gate.getSession(), session());
});

function expiringSession(suffix, expires) {
  const payload = Buffer.from(JSON.stringify({ exp: expires / 1000 })).toString('base64url');
  return { ...session('owner-user', suffix), accessToken: `header.${payload}.${suffix}` };
}

test('protected requests share one renewal and use a freshly owner-verified token', async () => {
  let timestamp = Date.parse('2026-12-10T01:00:00Z');
  const original = expiringSession('original', timestamp + 3600_000);
  const storage = createMemoryStorage();
  const verificationCalls = [];
  const refreshCalls = [];
  const gate = createAuthGate({
    auth: {
      signInWithPassword: async () => original,
      refreshSession: async (token) => {
        refreshCalls.push(token);
        return expiringSession('renewed', timestamp + 3600_000);
      },
    },
    verifyOwner: async (token) => { verificationCalls.push(token); return { state: 'authorized' }; },
    storage, deviceId: 'test', now: () => new Date(timestamp),
  });
  await gate.signInWithPassword('owner@example.com', 'fake-password');
  assert.equal(await gate.getAccessToken(), original.accessToken);
  assert.deepEqual(refreshCalls, []);
  timestamp += 3550_000;
  const [first, second] = await Promise.all([gate.getAccessToken(), gate.getAccessToken()]);
  assert.equal(first, second);
  assert.notEqual(first, original.accessToken);
  assert.deepEqual(verificationCalls, [original.accessToken, first]);
  assert.deepEqual(refreshCalls, [original.refreshToken]);
  assert.equal(JSON.parse(storage.getItem(AUTH_STORAGE_KEYS.session)).accessToken, first);
});

test('rejected renewal locks the session and drops persisted credentials', async () => {
  let timestamp = Date.parse('2026-12-10T01:00:00Z');
  const storage = createMemoryStorage();
  const gate = createAuthGate({
    auth: {
      signInWithPassword: async () => expiringSession('original', timestamp + 1000),
      refreshSession: async () => { throw Object.assign(new Error('revoked'), { status: 400 }); },
    },
    verifyOwner: async () => ({ state: 'authorized' }),
    storage, deviceId: 'test', now: () => new Date(timestamp),
  });
  await gate.signInWithPassword('owner@example.com', 'fake-password');
  timestamp += 2000;
  await assert.rejects(gate.getAccessToken(), /authentication_required/);
  assert.equal(gate.getState().status, 'signed_out');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), null);
});

test('signing out while renewing prevents a late response from restoring the session', async () => {
  let timestamp = Date.parse('2026-12-10T01:00:00Z');
  let finish;
  let started;
  const refreshStarted = new Promise((resolve) => { started = resolve; });
  const storage = createMemoryStorage();
  const gate = createAuthGate({
    auth: {
      signInWithPassword: async () => expiringSession('original', timestamp + 1000),
      refreshSession: () => new Promise((resolve) => { finish = resolve; started(); }),
    },
    verifyOwner: async () => ({ state: 'authorized' }),
    storage, deviceId: 'test', now: () => new Date(timestamp),
  });
  await gate.signInWithPassword('owner@example.com', 'fake-password');
  timestamp += 2000;
  const pending = gate.getAccessToken();
  await refreshStarted;
  await gate.signOut();
  finish(expiringSession('late', timestamp + 3600_000));
  await assert.rejects(pending, /authentication_required/);
  assert.equal(gate.getState().status, 'signed_out');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), null);
});

test('a successful connection check restores the session only after owner verification', async () => {
  const storage = createMemoryStorage({ [AUTH_STORAGE_KEYS.session]: JSON.stringify(session()) });
  const checks = [];
  const gate = createAuthGate({
    storage, deviceId: 'device-1', isOnline: () => false,
    checkConnection: async () => { checks.push('connection'); return true; },
    auth: { refreshSession: async () => { checks.push('refresh'); return session('owner-user', '2'); } },
    verifyOwner: async () => { checks.push('owner'); return { state: 'authorized' }; },
  });
  assert.equal((await gate.bootstrap()).status, 'authorized');
  assert.deepEqual(checks, ['connection', 'refresh', 'owner']);
});

test('late startup verification cannot undo logout in a different tab', async () => {
  const storage = createMemoryStorage({ [AUTH_STORAGE_KEYS.session]: JSON.stringify(session()) });
  let complete;
  const gate = createAuthGate({
    storage, deviceId: 'tab', auth: { refreshSession: async () => session('owner-user', 'new') },
    verifyOwner: () => new Promise((resolve) => { complete = resolve; }),
  });
  const boot = gate.bootstrap();
  await Promise.resolve();
  storage.removeItem(AUTH_STORAGE_KEYS.session);
  complete({ state: 'authorized' });
  assert.equal((await boot).status, 'signed_out');
  assert.equal(gate.getSession(), null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), null);
});

test('renewal does not erase a different owner who signed in elsewhere', async () => {
  const now = Date.parse('2026-12-10T01:00:00Z');
  const storage = createMemoryStorage();
  let complete;
  const gate = createAuthGate({
    storage, deviceId: 'tab', now: () => new Date(now),
    auth: {
      signInWithPassword: async () => expiringSession('before', now + 1000),
      refreshSession: () => new Promise((resolve) => { complete = resolve; }),
    },
    verifyOwner: async () => ({ state: 'authorized' }),
  });
  await gate.signInWithPassword('example@example.com', 'example');
  const old = gate.getAccessToken();
  await Promise.resolve();
  const other = JSON.stringify(session('other'));
  storage.setItem(AUTH_STORAGE_KEYS.session, other);
  storage.setItem(AUTH_STORAGE_KEYS.lease, 'other-lease');
  complete(expiringSession('new', now + 3600_000));
  await assert.rejects(old, /authentication_required/);
  assert.equal(gate.getState().status, 'signed_out');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), other);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.lease), 'other-lease');
});

test('storage owner change notifies the old workspace immediately without a new request', async () => {
  const storage = createMemoryStorage();
  const eventTarget = new EventTarget();
  const gate = createAuthGate({
    storage, eventTarget, deviceId: 'tab', auth: { signInWithPassword: async () => session() },
    verifyOwner: async () => ({ state: 'authorized' }),
  });
  const states = [];
  const unsubscribe = gate.subscribe((state) => states.push(state.status));
  await gate.signInWithPassword('example@example.com', 'example');
  const signal = () => eventTarget.dispatchEvent(Object.assign(new Event('storage'), { key: AUTH_STORAGE_KEYS.session }));
  storage.setItem(AUTH_STORAGE_KEYS.session, JSON.stringify(session('owner-user', 'rotated')));
  signal();
  assert.equal(states.at(-1), 'authorized');
  storage.setItem(AUTH_STORAGE_KEYS.session, JSON.stringify(session('other')));
  signal();
  assert.equal(states.at(-1), 'signed_out');
  assert.equal(gate.getSession(), null);
  unsubscribe();
});

test('logout during password exchange cannot be reversed by its delayed result', async () => {
  let complete;
  const storage = createMemoryStorage();
  const gate = createAuthGate({
    storage, deviceId: 'tab',
    auth: { signInWithPassword: () => new Promise((resolve) => { complete = resolve; }) },
    verifyOwner: async () => ({ state: 'authorized' }),
  });
  const login = gate.signInWithPassword('example@example.com', 'example');
  await gate.signOut();
  complete(session());
  assert.equal((await login).status, 'signed_out');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), null);
});

test('starting explicit OTP login invalidates an older automatic restore', async () => {
  const stored = JSON.stringify(session());
  const storage = createMemoryStorage({ [AUTH_STORAGE_KEYS.session]: stored });
  let complete;
  const gate = createAuthGate({
    storage, deviceId: 'tab',
    auth: {
      refreshSession: () => new Promise((resolve) => { complete = resolve; }),
      requestOtp: async () => {},
    },
    verifyOwner: async () => ({ state: 'authorized' }),
  });
  const old = gate.bootstrap();
  await gate.requestOtp('example@example.com');
  complete(session('owner-user', 'late'));
  await old;
  assert.equal(gate.getState().reason, 'otp_sent');
  assert.equal(gate.getSession(), null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session), stored);
});

test('a temporary owner lookup error keeps the last verified session locked for a later retry', async () => {
  const saved=JSON.stringify(session());
  const storage=createMemoryStorage({[AUTH_STORAGE_KEYS.session]:saved});
  let available=false;
  const gate=createAuthGate({
    storage,deviceId:'tab',
    auth:{refreshSession:async()=>session('owner-user','new')},
    verifyOwner:async()=>{
      if(!available)throw Object.assign(new Error('temporary'),{status:503});
      return {state:'authorized'};
    },
  });
  assert.equal((await gate.bootstrap()).reason,'session_recheck_required');
  assert.equal(gate.getSession(),null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session),saved);
  await assert.rejects(gate.getAccessToken(),/authentication_required/);
  available=true;
  assert.equal((await gate.bootstrap()).status,'authorized');
  assert.equal(await gate.getAccessToken(),'access-new');
});

test('expired credentials offline relock a formerly verified workspace without deleting the renewal token',async()=>{
  let timestamp=Date.parse('2026-12-17T00:00:00Z');
  const original=expiringSession('old',timestamp+2000);
  const storage=createMemoryStorage();
  let online=false;
  const gate=createAuthGate({
    storage,deviceId:'tab',isOnline:()=>online,now:()=>new Date(timestamp),
    auth:{signInWithPassword:async()=>original,refreshSession:async()=>expiringSession('new',timestamp+3600_000)},
    verifyOwner:async()=>({state:'authorized'}),
  });
  await gate.signInWithPassword('owner@demo.invalid','fixture');
  assert.equal(await gate.getAccessToken(),original.accessToken);
  timestamp+=3000;
  await assert.rejects(gate.getAccessToken(),/offline_verification_required/);
  assert.equal(gate.getState().status,'blocked');
  assert.equal(gate.getSession(),null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session),JSON.stringify(original));
  online=true;
  assert.equal((await gate.bootstrap()).status,'authorized');
  assert.notEqual(await gate.getAccessToken(),original.accessToken);
});

test('a rejected owner check after rotation revokes the old token even if still briefly valid',async()=>{
  const timestamp=Date.parse('2026-12-17T00:00:00Z');
  const storage=createMemoryStorage();
  let checks=0;
  const gate=createAuthGate({
    storage,deviceId:'tab',now:()=>new Date(timestamp),
    auth:{signInWithPassword:async()=>expiringSession('old',timestamp+30_000),
      refreshSession:async()=>expiringSession('new',timestamp+3600_000)},
    verifyOwner:async()=>{if(++checks>1)throw Object.assign(new Error('denied'),{status:403});return {state:'authorized'};},
  });
  await gate.signInWithPassword('owner@demo.invalid','fixture');
  await assert.rejects(gate.getAccessToken(),/authentication_required/);
  assert.equal(gate.getState().status,'signed_out');
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session),null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.lease),null);
});

test('a malformed sign-in result never reaches the owner endpoint and rate limits use a safe reason',async()=>{
  const storage=createMemoryStorage();
  let lookups=0;
  const gate=createAuthGate({storage,deviceId:'tab',verifyOwner:async()=>{lookups++;return {state:'authorized'};},
    auth:{signInWithPassword:async()=>({userId:'demo'}),requestOtp:async()=>{throw Object.assign(new Error('private'),{status:429});}}});
  assert.equal((await gate.signInWithPassword('owner@demo.invalid','fixture')).status,'blocked');
  assert.equal(lookups,0);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session),null);
  assert.equal((await gate.requestOtp('owner@demo.invalid')).reason,'otp_rate_limited');
});

test('temporary owner verification failure keeps rotated credentials unusable until verified', async () => {
  const initial = session();
  const storage = createMemoryStorage({ [AUTH_STORAGE_KEYS.session]: JSON.stringify(initial) });
  let refreshed = 0;
  let verified = 0;
  const gate = createAuthGate({
    storage, deviceId:'device',
    auth: { refreshSession:async () => { refreshed++; return session('owner-user','new'); } },
    verifyOwner:async token => {
      assert.equal(token,'access-new');
      if (++verified === 1) throw new TypeError('Failed to fetch');
      return { state:'authorized' };
    },
  });
  assert.equal((await gate.bootstrap()).status,'blocked');
  assert.equal(gate.canRecheck(),true);
  assert.equal(gate.getSession(),null);
  await assert.rejects(gate.getAccessToken(), /authentication_required/);
  assert.deepEqual(JSON.parse(storage.getItem(AUTH_STORAGE_KEYS.session)),initial);
  assert.equal((await gate.bootstrap()).status,'authorized');
  assert.equal(refreshed,1);
  assert.equal(verified,2);
  assert.equal(gate.canRecheck(),false);
  assert.equal(await gate.getAccessToken(),'access-new');
});

test('only temporary failure with matching stored session is retryable', async () => {
  for (const [failure, expected] of [
    [Object.assign(new Error(), {status:503}), true],
    [Object.assign(new Error(), {status:403}), false],
    [Object.assign(new Error(), {code:'authorization_forbidden'}), false],
    [new Error('owner_session_contract_invalid'), false],
  ]) {
    const storage = createMemoryStorage({ [AUTH_STORAGE_KEYS.session]: JSON.stringify(session()) });
    const gate=createAuthGate({
      storage, deviceId:'device', auth:{refreshSession:async()=>session()},
      verifyOwner:async()=>{throw failure;},
    });
    assert.equal((await gate.bootstrap()).status,'blocked');
    assert.equal(gate.canRecheck(),expected);
    storage.setItem(AUTH_STORAGE_KEYS.session, JSON.stringify(session('other')));
    assert.equal(gate.canRecheck(),false);
  }
});

test('removal of a saved session in another tab prevents late owner verification from restoring it', async () => {
  const storage = createMemoryStorage({ [AUTH_STORAGE_KEYS.session]: JSON.stringify(session()) });
  const gate=createAuthGate({
    storage, deviceId:'device', auth:{refreshSession:async()=>session()},
    verifyOwner:async()=>{storage.removeItem(AUTH_STORAGE_KEYS.session);return {state:'authorized'};},
  });
  assert.equal((await gate.bootstrap()).status,'signed_out');
  assert.equal(gate.getSession(),null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session),null);
  assert.equal(gate.canRecheck(),false);
});

test('sign-out during owner recheck does not recreate the saved session or permit another recovery', async () => {
  const storage = createMemoryStorage({ [AUTH_STORAGE_KEYS.session]: JSON.stringify(session()) });
  let finish;
  let online = false;
  const gate = createAuthGate({
    storage, deviceId:'device', auth:{ refreshSession:async()=>session('owner-user','new') },
    isOnline:()=>online,
    verifyOwner:()=>new Promise(resolve=>{ finish=resolve; }),
  });
  await gate.bootstrap();
  assert.equal(gate.canRecheck(),true);
  online=true;
  const attempt=gate.bootstrap();
  await new Promise(resolve=>setImmediate(resolve));
  await gate.signOut();
  finish({state:'authorized'});
  assert.equal((await attempt).status,'signed_out');
  assert.equal(gate.canRecheck(),false);
  assert.equal(gate.getSession(),null);
  assert.equal(storage.getItem(AUTH_STORAGE_KEYS.session),null);
});

test('password login persistence survives refresh only on a trusted browser', async () => {
  for (const keep of [true,false]) {
    const storage=createMemoryStorage();
    const auth={signInWithPassword:async()=>({...session(),accessToken:'x.eyJleHAiOjF9.x'}),
      refreshSession:async()=>session('owner-user','2')};
    const make=()=>createAuthGate({auth,storage,deviceId:'test',verifyOwner:async()=>({state:'authorized'})});
    const gate=make();
    await gate.signInWithPassword('a@example.org','dummy-secret',false,keep);
    assert.equal(await gate.getAccessToken(),'access-2');
    assert.equal(Boolean(storage.getItem(AUTH_STORAGE_KEYS.session)),keep);
    assert.equal(Boolean(storage.getItem(AUTH_STORAGE_KEYS.lease)),keep);
    assert.equal(JSON.stringify(storage.writes).includes('dummy-secret'),false);
    assert.equal((await make().bootstrap()).status==='authorized',keep);
  }
});
