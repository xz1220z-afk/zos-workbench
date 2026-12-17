import test from 'node:test';
import assert from 'node:assert/strict';

import { createBrowserOperatingRuntime } from '../src/app/browser-runtime.mjs';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return structuredClone(body); },
  };
}

function signedInStorage() {
  const values = new Map([
    ['zos_supabase_session', JSON.stringify({ userId: 'user-1', accessToken: 'access-token' })],
    ['zos_supabase_config', JSON.stringify({ url: 'https://example.supabase.co', anonKey: 'anon' })],
  ]);
  return {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

test('browser runtime sends encoded calendar range boundaries', async () => {
  const store = {
    load: () => ({ collections: { tasks: [], decisions: [], targets: [], inbox: [] }, tombstones: [] }),
    loadBaseRevisions: () => ({}), saveBaseRevisions() {}, replaceSnapshot() {},
  };
  const urls = [];
  const runtime = await createBrowserOperatingRuntime({
    storage: signedInStorage(), store, deviceId: 'd1',
    fetchImpl: async (url) => {
      urls.push(String(url));
      return String(url).includes('zos-calendar-data')
        ? jsonResponse({ items: [], state: 'synced', range: { start: 'x', end: 'y' } })
        : jsonResponse([]);
    },
  });
  const result = await runtime.loadExternalCalendar({
    start: '2026-08-03T00:00:00+08:00', end: '2026-08-10T00:00:00+08:00',
  });
  assert.match(urls.at(-1), /start=2026-08-03T00%3A00%3A00%2B08%3A00/);
  assert.match(urls.at(-1), /end=2026-08-10T00%3A00%3A00%2B08%3A00/);
  assert.deepEqual(result.range, { start: 'x', end: 'y' });
});

test('browser runtime preserves only safe calendar permission diagnostics', async () => {
  const store = {
    load: () => ({ collections: { tasks: [], decisions: [], targets: [], inbox: [] }, tombstones: [] }),
    loadBaseRevisions: () => ({}), saveBaseRevisions() {}, replaceSnapshot() {},
  };
  const runtime = await createBrowserOperatingRuntime({
    storage: signedInStorage(), store, deviceId: 'd1',
    fetchImpl: async (url) => String(url).includes('zos-calendar-data')
      ? jsonResponse({ error: 'calendar_feishu_permission_denied', secret: 'must-not-surface' }, 502)
      : jsonResponse([]),
  });
  await assert.rejects(runtime.loadExternalCalendar({
    start: '2026-08-03T00:00:00+08:00', end: '2026-08-10T00:00:00+08:00',
  }), /calendar_feishu_permission_denied/);
});

test('browser runtime exposes an owner-authenticated realtime SDP exchange', async () => {
  const store = {
    load: () => ({ collections: { tasks: [], decisions: [], targets: [], inbox: [] }, tombstones: [] }),
    loadBaseRevisions: () => ({}), saveBaseRevisions() {}, replaceSnapshot() {},
  };
  const calls = [];
  const runtime = await createBrowserOperatingRuntime({
    storage: signedInStorage(), store, deviceId: 'd1',
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return { ok: true, text: async () => 'v=0\r\no=answer', json: async () => ({}) };
    },
  });
  const answer = await runtime.exchangeRealtimeSdp('v=0\r\no=offer', { page: { route: 'dashboard' } });
  assert.equal(answer, 'v=0\r\no=answer');
  assert.match(calls.at(-1).url, /\/functions\/v1\/zos-ai-realtime-session$/);
  assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer access-token');
});

test('protected browser readers and reminders obtain the current owner token per request', async () => {
  let token = 'first-token';
  const calls = [];
  const runtime = await createBrowserOperatingRuntime({
    storage: signedInStorage(),
    store: { load: () => ({ collections: { inbox: [] } }) },
    deviceId: 'd1',
    ownerUserId: 'user-1',
    ownerAccessToken: async () => token,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), token: init.headers.Authorization });
      return jsonResponse({ items: [], state: 'synced' });
    },
  });
  await runtime.loadExternalCalendar();
  token = 'renewed-token';
  await Promise.all([
    runtime.loadIntelligence(), runtime.loadKnowledgeContextStatus(), runtime.pushClient.status(),
  ]);
  assert.equal(calls[0].token, 'Bearer first-token');
  assert.deepEqual(calls.slice(1).map((call) => call.token), Array(3).fill('Bearer renewed-token'));
});

test('the older app-only Feishu response cannot certify owner events or an empty calendar', async () => {
  const store = {
    load: () => ({collections:{tasks:[], decisions:[], targets:[], inbox:[]}, tombstones:[]}),
    loadBaseRevisions: () => ({}), saveBaseRevisions() {}, replaceSnapshot() {},
  };
  const body = {source:'feishu',state:'synced',items:[{id:'unproven'}]};
  const runtime = await createBrowserOperatingRuntime({
    storage: signedInStorage(), store, deviceId:'d1',
    fetchImpl: async url => jsonResponse(String(url).includes('zos-calendar-data') ? body : []),
  });
  const legacy = await runtime.loadExternalCalendar();
  assert.equal(legacy.state,'owner_unverified');
  assert.deepEqual(legacy.items,[]);
  body.state = 'busy_only';
  assert.equal((await runtime.loadExternalCalendar()).state,'busy_only');
  body.scope = 'owner_primary'; body.state = 'synced';
  assert.deepEqual((await runtime.loadExternalCalendar()).items,body.items);
  body.source='ics'; delete body.scope;
  assert.equal((await runtime.loadExternalCalendar()).state,'synced');
});
