import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {buildPwa, requireCurrent} from '../scripts/build-pwa.mjs';
import {verifyRelease} from '../scripts/verify-release-readback.mjs';

const scope = 'https://example.test/zos-workbench/';
const root = new URL('../', import.meta.url);
const build = await buildPwa();
const prefix = 'zos-workbench-v' + build.version;
const previous = prefix + '-' + '0'.repeat(64);
const current = prefix + '-' + build.id;
const files = new Map(await Promise.all([...build.entries, ['sw.js']].map(async ([asset]) => [
  new URL(asset, scope).href, await readFile(new URL(asset === './' ? 'index.html' : asset, root)),
])));
const badUrl = scope + 'src/app/live-monitor.mjs?v=' + build.version;

function harness({broken, existing = false} = {}) {
  const listeners = new Map();
  const oldShell = new Map([[scope, 'previous shell']]);
  const stores = new Map([
    [prefix, new Map()], [previous, oldShell], ['zos-workbench-private', new Map()],
  ]);
  if (existing) stores.set(current, new Map([[scope, 'still active']]));
  let skipped = 0, claimed = 0;
  const context = {
    URL, TextEncoder, crypto:webcrypto, Response,
    fetch: async (url, opts) => {
      if (opts.cache === 'no-store') throw new Error('offline');
      assert.equal(opts.cache, 'reload');
      const fault = url === badUrl && broken;
      if (fault === 'offline') throw new Error('offline');
      if (fault === '503') return {ok: false, status: 503};
      const bytes = fault === 'stale' ? Buffer.from('older same-version file') : files.get(url);
      assert.ok(bytes, 'unexpected request ' + url);
      const page = url === scope || url === scope + 'index.html';
      return new Response(bytes, {headers: {'content-type': page ? 'text/html; charset=utf-8' : 'text/javascript'}});
    },
    caches: {
      has: async name => stores.has(name),
      open: async name => {
        if (!stores.has(name)) stores.set(name, new Map());
        return {match:async req=>stores.get(name).get(req.url||req)?.clone(), put: async (url, response) => {
          if (url === badUrl && broken === 'quota') throw new Error('quota');
          stores.get(name).set(url, response.clone());
        }};
      },
      delete: async name => stores.delete(name),
      keys: async () => [...stores.keys()],
      match: async (request, options) => stores.get(options.cacheName)?.get(request.url),
    },
    self: {
      location: {origin: 'https://example.test'}, registration: {scope},
      addEventListener: (type, handler) => listeners.set(type, handler),
      skipWaiting: async () => { skipped++; },
      clients: {claim:async () => { claimed++; }},
    },
  };
  vm.runInNewContext(files.get(scope+'sw.js').toString(), context, {filename:'sw.js'});
  function fire(event, request) {
    let output;
    const record = promise => { output = promise; };
    listeners.get(event)({request, waitUntil:record, respondWith:record});
    return output;
  }
  return {stores, fire, skipped:()=>skipped, claimed:()=>claimed};
}

test('the committed fingerprint covers every precache byte and worker code', async () => {
  requireCurrent(build);
  assert.match(build.id, /^[a-f0-9]{64}$/);
  assert.throws(() => requireCurrent({...build, current:false}), /build-pwa.mjs --write/);
  const result = await verifyRelease({version:build.version, local:true, fetchImpl:assert.fail});
  assert.equal(result.count, files.size);
});

for (const [broken, error] of [
  ['offline', /offline/], ['503', /Failed to refresh .*503/],
  ['stale', /fingerprint mismatch/], ['quota', /quota/],
]) {
  test('failed install keeps the same-version active and legacy caches intact · '+broken, async () => {
    const h = harness({broken});
    await assert.rejects(h.fire('install'), error);
    assert.ok(h.stores.has(prefix));
    assert.equal(h.stores.get(previous).get(scope), 'previous shell');
    assert.ok(!h.stores.has(current));
    assert.equal(h.skipped(), 0);
    assert.equal(h.claimed(), 0);
  });
}

test('a reinstall cannot delete an existing cache of the identical build', async () => {
  const h = harness({broken:'quota',existing:true});
  await assert.rejects(h.fire('install'), /quota/);
  assert.ok(h.stores.has(current));
  assert.equal(h.skipped(), 0);
});

test('verified shell works offline, activation cleans retired builds, sensitive requests bypass Cache Storage', async () => {
  const h = harness();
  await h.fire('install');
  assert.equal(h.skipped(), 1);
  assert.equal(h.stores.size, 4);
  assert.equal(h.stores.get(current).size, build.entries.length);
  const get = path => h.fire('fetch', new Request(new URL(path,scope)));
  assert.equal(await (await get('./')).text(), files.get(scope).toString());
  assert.equal(await (await get(badUrl)).text(), files.get(badUrl).toString());
  await h.fire('activate');
  assert.equal(h.claimed(), 1);
  assert.ok(h.stores.has(current));
  assert.ok(h.stores.has('zos-workbench-private'));
  assert.ok(!h.stores.has(previous));
  assert.ok(!h.stores.has(prefix));
  // A callback can use the verified public shell offline, but no callback URL is stored.
  assert.equal(await (await get('?code=fake')).text(), files.get(scope).toString());
  assert.equal(h.stores.get(current).has(scope+'?code=fake'),false);
  for (const path of ['_local/run-status.json', 'snapshot.mjs', 'api/private', 'https://other.invalid/']) {
    assert.equal(get(path), undefined);
  }
  assert.equal(h.fire('fetch', {method:'POST',url:scope}), undefined);
});

test('mock HTTP readback verifies all exact URLs and rejects stale assets, 404, and incorrect module MIME', async () => {
  const called = new Set();
  async function read(problem) {
    return verifyRelease({version:build.version, base:scope, fetchImpl:async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      called.add(url.href);
      const fault = url.href === badUrl && problem;
      if (fault === '404') return new Response(null, {status:404});
      const mime = fault === 'mime' ? 'text/html' : url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
      const bytes = fault === 'stale' ? 'obsolete' : files.get(url.href);
      return new Response(bytes, {headers:{'content-type':mime}});
    }});
  }
  await read();
  assert.deepEqual(called, new Set(files.keys()));
  await assert.rejects(read('stale'), /live-monitor.*SHA-256 mismatch/);
  await assert.rejects(read('404'), /live-monitor.*HTTP 404/);
  await assert.rejects(read('mime'), /live-monitor.*invalid MIME/);
});


const CACHE_NAME = current;
const version = build.version;
const html = files.get(scope).toString();
const page = (body = html) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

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
