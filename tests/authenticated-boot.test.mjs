import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthenticatedBootstrap } from '../src/app/authenticated-bootstrap.mjs';

function root() {
  const attrs = new Map();
  return {
    hidden: false, inert: false, innerHTML: '',
    setAttribute(name, value) { attrs.set(name, String(value)); },
    removeAttribute(name) { attrs.delete(name); },
    getAttribute(name) { return attrs.get(name) || null; },
  };
}

test('remote application is not constructed before owner authorization', async () => {
  let resolveAuth;
  const waiting = new Promise((resolve) => { resolveAuth = resolve; });
  let created = 0;
  const appRoot = root();
  const loginRoot = root();
  const controller = createAuthenticatedBootstrap({
    gate: { bootstrap: () => waiting }, appRoot, loginRoot,
    renderLogin: () => {},
    createApplication: () => { created += 1; return { start: async () => {}, stop() {} }; },
  });

  const start = controller.start();
  assert.equal(created, 0);
  assert.equal(appRoot.hidden, true);
  assert.equal(appRoot.inert, true);
  resolveAuth({ status: 'authorized', userId: 'owner-user', offlineReadOnly: false });
  await start;
  assert.equal(created, 1);
  assert.equal(appRoot.hidden, false);
  assert.equal(appRoot.inert, false);
  assert.equal(loginRoot.hidden, true);
});

test('signed-out and blocked states keep deep-linked workspace content inaccessible', async () => {
  for (const state of [
    { status: 'signed_out', reason: 'session_missing' },
    { status: 'blocked', reason: 'authorization_forbidden' },
  ]) {
    let created = 0;
    const appRoot = root();
    const loginRoot = root();
    const rendered = [];
    const controller = createAuthenticatedBootstrap({
      gate: { bootstrap: async () => state }, appRoot, loginRoot,
      renderLogin: (_root, value) => rendered.push(value.status),
      createApplication: () => { created += 1; return {}; },
    });
    await controller.start();
    assert.equal(created, 0);
    assert.equal(appRoot.hidden, true);
    assert.equal(appRoot.getAttribute('aria-hidden'), 'true');
    assert.equal(loginRoot.hidden, false);
    assert.equal(rendered.at(-1), state.status);
  }
});

test('logout hides the workspace before stopping runtimes and returning to login', async () => {
  const order = [];
  const appRoot = root();
  const loginRoot = root();
  const gate = {
    bootstrap: async () => ({ status: 'authorized', userId: 'owner-user' }),
    signOut: async () => { order.push(`gate:${appRoot.hidden}`); return { status: 'signed_out', reason: 'signed_out' }; },
  };
  const controller = createAuthenticatedBootstrap({
    gate, appRoot, loginRoot, renderLogin: () => order.push('login'),
    createApplication: () => ({ start: async () => order.push('start'), stop: () => order.push(`stop:${appRoot.hidden}`) }),
  });
  await controller.start();
  await controller.signOut();
  assert.deepEqual(order, ['login', 'start', 'stop:true', 'gate:true', 'login']);
});

test('valid offline owner lease opens only the local read-only application mode', async () => {
  let received;
  const controller = createAuthenticatedBootstrap({
    gate: { bootstrap: async () => ({ status: 'authorized', userId: 'owner-user', offlineReadOnly: true }) },
    appRoot: root(), loginRoot: root(), renderLogin: () => {},
    createApplication: (options) => { received = options; return { start: async () => {} }; },
  });
  await controller.start();
  assert.deepEqual(received, { offlineReadOnly: true });
});

test('only retryable saved sessions resume on foreground events, with one owner check in flight', async () => {
  const browser = new EventTarget();
  const document = new EventTarget();
  const appRoot = root();
  let attempts = 0;
  let finish;
  let started = 0;
  const controller = createAuthenticatedBootstrap({
    gate: {
      canRecheck: () => true,
      bootstrap: async () => {
        attempts += 1;
        if (attempts === 1) return { status:'blocked',reason:'offline_verification_required' };
        return new Promise(resolve => { finish = resolve; });
      },
    },
    browser, document, appRoot, loginRoot: root(), renderLogin: () => {},
    createApplication: () => ({ start: () => { started += 1; } }),
  });
  await controller.start();
  document.visibilityState = 'hidden';
  browser.dispatchEvent(new Event('online'));
  assert.equal(attempts, 1);
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  for (const name of ['online', 'pageshow', 'focus']) browser.dispatchEvent(new Event(name));
  assert.equal(attempts, 2);
  assert.equal(started, 0);
  assert.equal(appRoot.hidden, true);
  finish({ status:'authorized', userId:'owner' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started, 1);
  assert.equal(appRoot.hidden, false);
  browser.dispatchEvent(new Event('online'));
  assert.equal(attempts, 2);
});

test('sign-out and removal invalidate late recovery and detach listeners', async () => {
  for (const method of ['signOut', 'removeDevice']) {
    const browser = new EventTarget();
    let calls = 0;
    let finish;
    let starts = 0;
    const appRoot = root();
    const controller = createAuthenticatedBootstrap({
      gate: {
        canRecheck: () => true,
        bootstrap: () => ++calls === 1 ? { status:'blocked' } : new Promise(resolve => { finish = resolve; }),
        [method]: async () => ({ status:'signed_out' }),
      },
      browser, appRoot, loginRoot:root(), renderLogin:()=>{},
      createApplication: () => { starts += 1; return {}; },
    });
    await controller.start();
    browser.dispatchEvent(new Event('pageshow'));
    await controller[method]();
    finish({ status:'authorized' });
    await new Promise(resolve => setImmediate(resolve));
    browser.dispatchEvent(new Event('online'));
    assert.equal(calls,2);
    assert.equal(starts,0);
    assert.equal(appRoot.hidden,true);
  }
});

test('denial, missing session and non-retryable errors cannot restart automatically', async () => {
  for (const reason of ['authorization_forbidden','session_missing','authentication_invalid','session_recheck_required']) {
    let calls = 0;
    const browser = new EventTarget();
    const controller = createAuthenticatedBootstrap({
      gate: { canRecheck:()=>false, bootstrap: async () => { calls++; return { status:'blocked',reason }; } },
      browser, appRoot:root(), loginRoot:root(), renderLogin:()=>{}, createApplication:()=>assert.fail(),
    });
    await controller.start();
    browser.dispatchEvent(new Event('focus'));
    assert.equal(calls,1);
  }
});
