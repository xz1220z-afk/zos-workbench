import test from 'node:test';
import assert from 'node:assert/strict';

import { createSupabaseReachability } from '../src/app/browser-runtime.mjs';
import { fetchBusinessData } from '../src/business-data-client.mjs';
import { createCeoOsApplication } from '../src/app.mjs';
import { render as renderDashboard } from '../src/app/views/dashboard-view.mjs';

function fakeStore() {
  const state = {
    schemaVersion: '1.4', deviceId: 'device-1', tombstones: [],
    collections: {
      tasks: [], inbox: [], projects: [], commands: [], decisions: [], targets: [],
      intelligence: [], calendar: [], life: [],
    },
  };
  return {
    load: () => structuredClone(state),
    subscribe() { return () => {}; },
    saveEntity(type, item) {
      state.collections[type] = [...(state.collections[type] || []).filter((row) => row.id !== item.id), structuredClone(item)];
      return structuredClone(item);
    },
  };
}

function fakeAutoRefreshFactory(log) {
  return ({ refreshAll, onStatus }) => ({
    start() { log.push('controller:start'); },
    stop() { log.push('controller:stop'); },
    async refresh(reason) {
      onStatus({ phase: 'refreshing', reason, succeeded: [], failed: [] });
      const result = await refreshAll(reason);
      onStatus({ phase: result.failed.length ? 'partial' : 'idle', reason, ...result, lastSuccessAt: '2026-08-02T08:00:00.000Z' });
      return result;
    },
    getStatus() { return { phase: 'idle', succeeded: [], failed: [] }; },
  });
}

test('startup refreshes every connected source without visiting company pages', async () => {
  const calls = [];
  const sources = {};
  const operatingLoop = {
    async refresh(source) {
      calls.push(`business:${source}`);
      sources[source] = { source, records: [], summary: {}, health: { recordCount: 0, lastSuccessAt: '2026-08-02T08:00:00.000Z' } };
      return sources[source];
    },
    confirmTargets() {},
    ensureDailyBrief() { return null; },
    getState() {
      return { decisions: [], targets: [], gaps: [], briefs: [], health: [], conflicts: [], approvals: [], sources };
    },
  };
  const app = createCeoOsApplication({
    document: { getElementById: () => null, addEventListener() {} },
    storage: { getItem: () => 'device-1', setItem() {} },
    store: fakeStore(),
    operatingRuntime: {
      operatingLoop,
      syncController: { start() { calls.push('sync:start'); }, async sync(reason) { calls.push(`sync:${reason}`); } },
      async loadIntelligence({ refresh }) { calls.push(`intelligence:${refresh}`); return { items: [], state: 'cached' }; },
      async loadExternalCalendar() { calls.push('calendar'); return { items: [], state: 'pending_configuration' }; },
    },
    autoRefreshFactory: fakeAutoRefreshFactory(calls),
  });

  await app.start();
  await app.whenIdle();

  assert.deepEqual(calls, [
    'sync:start', 'controller:start', 'sync:startup',
    'business:wanjia', 'business:huahuo', 'business:lingli', 'business:projects', 'intelligence:true', 'calendar',
  ]);
  assert.equal(app.viewModel().autoRefresh.phase, 'partial');
  assert.deepEqual(app.viewModel().autoRefresh.succeeded.sort(), ['huahuo', 'lingli', 'projects', 'sync', 'wanjia']);
  assert.deepEqual(app.viewModel().autoRefresh.failed, [
    { source: 'intelligence', safeCode: 'source_cached' },
    { source: 'calendar', safeCode: 'feishu_configuration_missing' },
  ]);
  assert.equal(app.viewModel().calendarSyncState, 'pending_configuration');
});

test('one source failure keeps other sources successful and exposes only a safe code', async () => {
  const calls = [];
  const operatingLoop = {
    async refresh(source) {
      if (source === 'huahuo') throw new Error('Feishu app has no permission for the configured Bitable');
      return { source };
    },
    confirmTargets() {}, ensureDailyBrief() { return null; },
    getState() { return { decisions: [], targets: [], gaps: [], briefs: [], health: [], conflicts: [], approvals: [], sources: {} }; },
  };
  const app = createCeoOsApplication({
    document: { getElementById: () => null, addEventListener() {} },
    storage: { getItem: () => 'device-1', setItem() {} }, store: fakeStore(),
    operatingRuntime: {
      operatingLoop,
      syncController: { start() {}, async sync() {} },
      async loadIntelligence() { return { items: [], state: 'synced' }; },
      async loadExternalCalendar() { return { items: [], state: 'synced' }; },
    },
    autoRefreshFactory: fakeAutoRefreshFactory(calls),
  });

  await app.start();
  await app.whenIdle();

  assert.equal(app.viewModel().autoRefresh.phase, 'partial');
  assert.deepEqual(app.viewModel().autoRefresh.failed, [{ source: 'huahuo', safeCode: 'feishu_permission_denied' }]);
  assert.ok(app.viewModel().autoRefresh.succeeded.includes('wanjia'));
  assert.doesNotMatch(JSON.stringify(app.viewModel().autoRefresh), /configured Bitable/);
});

test('dashboard renders a single refresh-all control and source-level status', () => {
  const container = { innerHTML: '' };
  renderDashboard(container, {
    today: '2026-08-02', health: [], decisions: [], gaps: [], todayTop3: [], mustRead: [],
    calendarConflicts: [], calendar: [], sources: {},
    autoRefresh: {
      phase: 'partial', lastSuccessAt: '2026-08-02T08:00:00.000Z',
      succeeded: ['wanjia', 'projects'],
      failed: [{ source: 'huahuo', safeCode: 'feishu_permission_denied' }],
    },
  });

  assert.equal((container.innerHTML.match(/data-refresh-all/g) || []).length, 1);
  assert.match(container.innerHTML, /自动更新/);
  assert.match(container.innerHTML, /万嘉/);
  assert.match(container.innerHTML, /花火/);
  assert.match(container.innerHTML, /部分来源未更新/);
});

test('authorized application starts and stops realtime with the existing sync lifecycle', async () => {
  const calls = [];
  const app = createCeoOsApplication({
    document: { getElementById: () => null, addEventListener() {} },
    storage: { getItem: () => 'device-1', setItem() {} }, store: fakeStore(),
    operatingRuntime: {
      operatingLoop: {
        async refresh() {}, confirmTargets() {}, ensureDailyBrief() { return null; },
        getState() { return { decisions: [], targets: [], gaps: [], briefs: [], health: [], conflicts: [], approvals: [], sources: {} }; },
      },
      syncController: { start() { calls.push('sync:start'); }, stop() { calls.push('sync:stop'); }, async sync() {} },
      realtimeSignal: { async start() { calls.push('realtime:start'); }, stop() { calls.push('realtime:stop'); } },
      async loadIntelligence() { return { items: [], state: 'cached' }; },
    },
    autoRefreshFactory: fakeAutoRefreshFactory(calls),
  });
  await app.start();
  await app.whenIdle();
  app.stop();
  assert.ok(calls.indexOf('realtime:start') > calls.indexOf('sync:start'));
  assert.ok(calls.indexOf('realtime:stop') < calls.indexOf('sync:stop'));
});

test('dashboard reports offline and uses the Shanghai date before UTC midnight', () => {
  const app = createCeoOsApplication({
    document: { getElementById: () => null, addEventListener() {} },
    storage: { getItem: () => 'device-1', setItem() {} },
    store: fakeStore(),
    isOnline: () => false,
    now: () => '2026-12-09T17:00:00.000Z',
  });
  const model = app.viewModel();
  assert.equal(model.online, false);
  assert.equal(model.today, '2026-12-10');
  assert.equal(model.calendarAnchor, '2026-12-10');
});

test('calendar navigation ignores late ranges and clears obsolete success time on configuration loss', async () => {
  const requests = [];
  const app = createCeoOsApplication({
    document: { getElementById: () => null, addEventListener() {} },
    storage: { getItem: () => 'device-1', setItem() {} }, store: fakeStore(),
    operatingRuntime: {
      loadExternalCalendar: (range) => new Promise((resolve) => requests.push({ ...range, resolve })),
    },
  });

  const old = app.refreshCalendarRange({ force: true });
  const next = app.navigateCalendar(1);
  assert.notEqual(requests[0].start, requests[1].start);
  const fetchedAt = '2026-12-10T00:00:00Z';
  requests[1].resolve({ items: [], state: 'synced', fetchedAt });
  await next;
  requests[0].resolve({ items: [], state: 'pending_configuration' });
  await old;
  assert.equal(app.viewModel().externalCalendarState, 'synced');
  assert.equal(app.viewModel().externalCalendarFetchedAt, fetchedAt);

  const current = app.refreshCalendarRange({ force: true });
  requests[2].resolve({ items: [], state: 'pending_configuration' });
  await current;
  assert.equal(app.viewModel().externalCalendarState, 'pending_configuration');
  assert.equal(app.viewModel().externalCalendarFetchedAt, null);
});

test('startup reads Huahuo and Wanjia through the protected endpoint despite a false offline hint', async () => {
  let networkAvailable = true;
  const calls = [];
  const successes = {};
  const now = '2026-12-10T01:00:00Z';
  const project = { id: 'HH-PROJ-LEG-0036', stage: '执行中', shootingDate: '1788537600000' };
  const merchant = { id: 'merchant-sample', paymentGmv: 12 };
  const url = 'https://project.example';
  const fetchImpl = async (value, options) => {
    const request = new URL(value);
    calls.push(request);
    if (request.pathname === '/auth/v1/health') {
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers.Authorization, undefined);
      if (!networkAvailable) throw new TypeError('Network unavailable');
      return new Response(null, { status: 401 });
    }
    assert.equal(options.headers.Authorization, 'Bearer owner-token');
    const source = request.searchParams.get('source');
    return Response.json({
      meta: { mode: 'read_only', fetchedAt: now },
      [source]: {
        records: { records: source === 'huahuo' ? [project] : source === 'wanjia' ? [merchant] : [] },
        health: { lastSuccessAt: now },
        ...(source === 'wanjia' ? { dataStatus: { state: 'pending_sync' } } : {}),
      },
    });
  };
  const reachability = createSupabaseReachability({ url, anonKey: 'public-key', fetchImpl, browserOnline: () => false });
  const app = createCeoOsApplication({
    ...reachability,
    document: { getElementById: () => null, addEventListener() {} },
    storage: { getItem: () => 'device-1', setItem() {} }, store: fakeStore(),
    operatingRuntime: {
      operatingLoop: {
        async refresh(source) {
          const facts = await fetchBusinessData({ url, anonKey: 'public-key', accessToken: 'owner-token', source, fetchImpl });
          successes[source] = facts;
          return facts;
        },
        confirmTargets() {}, ensureDailyBrief() { return null; },
        getState() { return { decisions: [], targets: [], gaps: [], briefs: [], health: [], conflicts: [], approvals: [], sources: successes }; },
      },
      syncController: { start() {}, async sync() {} },
      async loadIntelligence() { return { items: [], state: 'synced' }; },
      async loadExternalCalendar() { return { items: [], state: 'synced' }; },
    },
  });
  await app.start();
  await app.whenIdle();
  assert.equal(calls[0].pathname, '/auth/v1/health');
  assert.deepEqual(successes.huahuo.records, [project]);
  assert.deepEqual(successes.wanjia.records, [merchant]);
  assert.equal(app.viewModel().online, true);
  assert.ok(app.viewModel().autoRefresh.succeeded.includes('huahuo'));
  assert.deepEqual(app.viewModel().autoRefresh.failed, [{ source: 'wanjia', safeCode: 'source_pending_sync' }]);
  networkAvailable = false;
  assert.equal(await reachability.checkConnection(), false);
  assert.equal(app.viewModel().online, false);
  app.stop();
});
