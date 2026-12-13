import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const CACHE_NAME = 'zos-workbench-v2.12.6';

const scope = 'https://example.test/zos-workbench/';
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const version = CACHE_NAME.split('-v').pop();
const page = (body = html) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

async function installHarness({ failingAsset, document = html } = {}) {
  const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const cacheNames = new Set(['zos-workbench-v2.9.0']);
  const deleted = [];
  const cachedAssets = [];
  let skipWaitingCalls = 0;
  let installation;
  const cache = {
    put: async (assetUrl) => { cachedAssets.push(assetUrl); },
  };
  const context = {
    URL,
    console: { error() {} },
    fetch: async (assetUrl) => assetUrl.includes(failingAsset)
      ? { ok: false, status: 503 }
      : assetUrl === scope || assetUrl === scope + 'index.html' ? page(document) : new Response('asset'),
    caches: {
      open: async (name) => { cacheNames.add(name); return cache; },
      delete: async (name) => { deleted.push(name); return cacheNames.delete(name); },
      keys: async () => [...cacheNames],
      match: async () => undefined,
    },
    self: {
      location: { origin: 'https://example.test' },
      registration: { scope: 'https://example.test/zos-workbench/' },
      addEventListener: (type, handler) => listeners.set(type, handler),
      skipWaiting: async () => { skipWaitingCalls += 1; },
    },
  };
  vm.runInNewContext(source, context, { filename: 'sw.js' });
  listeners.get('install')({ waitUntil: (promise) => { installation = promise; } });
  return { cachedAssets, cacheNames, deleted, installation, skipWaitingCalls: () => skipWaitingCalls };
}

test('a failed precache install removes only the partial new generation and rejects before activation can delete an old cache', async () => {
  const harness = await installHarness({ failingAsset: 'src/data-model.mjs' });

  await assert.rejects(harness.installation, /Failed to refresh .*503/);
  assert.ok(harness.cachedAssets.length > 0, 'the failure must occur after the new cache has received entries');
  assert.deepEqual(harness.deleted, [CACHE_NAME]);
  assert.equal(harness.cacheNames.has(CACHE_NAME), false);
  assert.equal(harness.cacheNames.has('zos-workbench-v2.9.0'), true);
  assert.equal(harness.skipWaitingCalls(), 0);
});

test('only a coherent shell for this release can activate', async () => {
  const good = await installHarness();
  await good.installation;
  assert.equal(good.skipWaitingCalls(), 1);
  for (const document of ['<html>Portal login</html>', html.replaceAll(version, '1.0.0'), html.replace('app.css?v=' + version, 'app.css?v=1.0.0')]) {
    const bad = await installHarness({ document });
    await assert.rejects(bad.installation, /Invalid app shell asset/);
    assert.deepEqual(bad.deleted, [CACHE_NAME]);
    assert.equal(bad.skipWaitingCalls(), 0);
  }
});

async function fetchHarness(network, lookup = () => undefined) {
  const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const handlers = new Map();
  const calls = [];
  const writes = [];
  const context = {
    URL, Response, AbortSignal,
    fetch: async (request, options) => { calls.push(['network', request.url, options.cache]); return network(); },
    caches: {
      async open(name) {
        calls.push(['open', name]);
        return {
          async match(request) {
            const url = request.url || request;
            calls.push(['read', url]);
            return lookup(url);
          },
          async put(...args) { writes.push(args); },
        };
      },
    },
    self: {
      location: new URL(scope),
      registration: { scope },
      addEventListener: (type, handler) => handlers.set(type, handler),
    },
  };
  vm.runInNewContext(source, context, { filename: 'sw.js' });
  function load(path, options) {
    let result;
    handlers.get('fetch')({ request: new Request(new URL(path, scope), options), respondWith(promise) { result = promise; } });
    return result;
  }
  return { load, calls, writes };
}

test('home, installed PWA and legacy query links use fresh HTML without caching login parameters', async () => {
  const newer = html.replaceAll(version, '99.0.0');
  for (const path of ['./', 'index.html', '?v=1.2.3', 'index.html?code=simulated']) {
    const h = await fetchHarness(() => page(newer), () => page());
    assert.equal(await (await h.load(path)).text(), newer);
    assert.deepEqual(h.calls, [['network', new URL(path, scope).href, 'no-store']]);
    assert.deepEqual(h.writes, []);
  }
});

test('offline, captive login, stale deployment and server errors all use just the current canonical cache', async () => {
  for (const network of [
    () => { throw new Error('offline'); },
    () => new Response('', { status: 503 }),
    () => page('<html>Portal</html>'),
    () => page(html.replaceAll(version, '1.0.0')),
    () => new Response(html),
    () => Object.defineProperty(page(), 'redirected', { value: true }),
  ]) {
    const h = await fetchHarness(network, url => url === scope ? page() : page('<html>Invalid</html>'));
    assert.equal(await (await h.load('?v=1.0.0')).text(), html);
    assert.deepEqual(h.calls.slice(1), [['open', CACHE_NAME], ['read', scope + 'index.html'], ['read', scope]]);
    assert.deepEqual(h.writes, []);
  }
});

test('offline without storage returns a non-cacheable retry page, even when storage throws', async () => {
  for (const lookup of [() => undefined, () => { throw new Error('unavailable'); }]) {
    const h = await fetchHarness(() => { throw new Error('offline'); }, lookup);
    const response = await h.load('./');
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(await response.text(), /刷新重试/);
  }
});

test('only exact public assets are intercepted and private or other-version requests are bypassed', async () => {
  const h = await fetchHarness(() => new Response('network'), () => new Response('cached'));
  for (const path of ['api/jobs', 'https://other.test/', 'src/app.mjs?v=1.0.0', 'manifest.json?code=simulated']) {
    assert.equal(h.load(path), undefined);
  }
  assert.equal(h.load('./', { method: 'POST' }), undefined);
  assert.equal(h.load('./', { headers: { Authorization: 'Bearer simulated' } }), undefined);
  assert.deepEqual(h.calls, []);
  assert.equal(await (await h.load('src/app.mjs?v=' + version)).text(), 'cached');
  assert.deepEqual(h.calls, [['open', CACHE_NAME], ['read', scope + 'src/app.mjs?v=' + version]]);
  assert.deepEqual(h.writes, []);
});
