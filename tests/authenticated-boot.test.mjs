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

test('after offline startup, online rechecks the saved session once before unlocking', async () => {
  const appRoot = root();
  const events = new EventTarget();
  let checks = 0;
  let launches = 0;
  let complete;
  const controller = createAuthenticatedBootstrap({
    eventTarget: events, appRoot, loginRoot: root(), renderLogin: () => {},
    gate: { bootstrap: async () => ++checks === 1
      ? { status: 'blocked', reason: 'offline_verification_required' }
      : new Promise((resolve) => { complete = resolve; }) },
    createApplication: () => { launches++; return {}; },
  });
  await controller.start();
  events.dispatchEvent(new Event('online'));
  events.dispatchEvent(new Event('online'));
  assert.equal(appRoot.hidden, true);
  assert.equal(checks, 2);
  complete({ status: 'authorized', userId: 'owner' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(launches, 1);
  assert.equal(appRoot.hidden, false);
  events.dispatchEvent(new Event('online'));
  assert.equal(checks, 2);
});

import {createAuthGate, AUTH_STORAGE_KEYS} from '../src/app/auth-gate.mjs';
import {readFile} from 'node:fs/promises';

const fakeLink = '#access_token=test-only&refresh_token=also-test&token_type=bearer&type=magiclink&expires_in=3600';

function callbackBrowser(hash) {
  const browser = new EventTarget();
  browser.location = {href:'https://demo.invalid/zos-workbench/?v=sample' + hash, pathname:'/zos-workbench/', search:'?v=sample', hash};
  browser.replaced = [];
  browser.history = {replaceState(state, title, path) {
    browser.location.hash='';
    browser.replaced.push(path);
  }};
  return browser;
}

test('email callback is scrubbed before a single exchange and storage waits for owner approval', async () => {
  for (const allowed of [true,false]) {
    const browser = callbackBrowser(fakeLink);
    const values=new Map();
    const storage = {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
    let exchanges = 0, checks=0, launches=0;
    const gate = createAuthGate({
      storage,deviceId:'device',
      auth:{consumeMagicLink:async fragment=>{
        exchanges++;
        assert.equal(fragment,fakeLink);
        assert.equal(browser.location.hash,'');
        return {accessToken:'memory-only',refreshToken:'not-a-secret',userId:'fixture'};
      }},
      verifyOwner:async()=>{
        checks++;
        assert.equal(values.has(AUTH_STORAGE_KEYS.session),false);
        if(!allowed)throw Object.assign(new Error('blocked'),{code:'authorization_forbidden'});
        return {state:'authorized'};
      },
    });
    const appRoot=root();
    const bootstrap=createAuthenticatedBootstrap({
      gate,appRoot,loginRoot:root(),eventTarget:browser,
      renderLogin(_root,state){assert.doesNotMatch(JSON.stringify(state),/test-only|also-test|memory-only/);},
      createApplication(){launches++;return {};},
    });
    const result=await bootstrap.start();
    assert.deepEqual(browser.replaced,['/zos-workbench/?v=sample']);
    assert.equal(exchanges,1);
    assert.equal(checks,1);
    assert.equal(result.status,allowed?'authorized':'blocked');
    assert.equal(launches,Number(allowed));
    assert.equal(appRoot.hidden,!allowed);
    assert.equal(values.has(AUTH_STORAGE_KEYS.session),allowed);
    assert.equal(values.has(AUTH_STORAGE_KEYS.lease),allowed);
  }
});

test('business navigation stays intact and incomplete, duplicate or non-login callbacks never exchange credentials', async()=>{
  for (const hash of ['#agent-workbench','#health','#calendar','#decisions',
    '#access_token=invalid',fakeLink+'&refresh_token=duplicate',fakeLink.replace('magiclink','recovery'),
    fakeLink.replace('bearer','other'),fakeLink+'&extra=ignore','#error=access_denied']) {
    const eventTarget=callbackBrowser(hash);
    let restores=0,exchanges=0;
    const gate={bootstrap:async()=>{restores++;return {status:'signed_out'};},consumeMagicLink:async()=>{exchanges++;return {status:'signed_out'};}};
    const bootstrap=createAuthenticatedBootstrap({eventTarget,gate,appRoot:root(),loginRoot:root(),renderLogin(){},createApplication:assert.fail});
    const state=await bootstrap.start();
    const ordinary=!hash.includes('=');
    assert.equal(restores,Number(ordinary));
    assert.equal(exchanges,0);
    assert.equal(eventTarget.location.hash,ordinary?hash:'');
    if(!ordinary)assert.equal(state.reason,'invalid_email_link');
  }
});

test('legacy fallback consumes the callback only outside the owner shell and is removable by the local replay',async()=>{
  const legacy=await readFile(new URL('../src/legacy-app.mjs',import.meta.url),'utf8');
  assert.match(legacy,/if \(!document.getElementById\('zosLoginRoot'\)\) \{\s+consumeSyncMagicLink\(\);\s*\}/);
  const replay=legacy.replace('  consumeSyncMagicLink();','');
  assert.doesNotMatch(replay,/consumeSyncMagicLink\(\);/);
  assert.match(replay,/if \(!document.getElementById\('zosLoginRoot'\)\) \{\s*\}/);
});

test('OTP requests return to the hosted workspace and errors keep only transient input state',async()=>{
  let actions,state,requested;
  const gate={bootstrap:async()=>({status:'signed_out'}),
    requestOtp:async(...args)=>{requested=args;return {status:'signed_out',reason:'otp_sent'};},
    verifyOtp:async()=>({status:'blocked',reason:'authentication_invalid'})};
  const controller=createAuthenticatedBootstrap({
    eventTarget:callbackBrowser('#health'),gate,appRoot:root(),loginRoot:root(),
    renderLogin(_root,view,handlers){state=view;actions=handlers;},createApplication:assert.fail,
  });
  await controller.start();
  const email='owner@demo.invalid';
  await actions.onRequestOtp({email,rememberEmail:true});
  assert.deepEqual(requested,[email,'https://demo.invalid/zos-workbench/']);
  assert.equal(state.inputEmail,email);
  assert.equal(state.otpOpen,true);
  await actions.onVerifyOtp({email,rememberEmail:true,token:'008813'});
  assert.equal(state.inputEmail,email);
  assert.equal(state.rememberEmail,true);
  assert.equal(state.otpOpen,true);
  assert.doesNotMatch(JSON.stringify(state),/008813/);
});

test('restoring an old tab after logout locks its workspace even if no storage event arrived',async()=>{
  const values=new Map([[AUTH_STORAGE_KEYS.session,JSON.stringify({accessToken:'a',refreshToken:'b',userId:'demo'})]]);
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  const browser=callbackBrowser('#calendar');
  const gate=createAuthGate({storage,eventTarget:browser,deviceId:'test',
    auth:{refreshSession:async()=>({accessToken:'new',refreshToken:'newR',userId:'demo'})},verifyOwner:async()=>({state:'authorized'})});
  const appRoot=root();
  let stops=0;
  const controller=createAuthenticatedBootstrap({gate,eventTarget:browser,appRoot,loginRoot:root(),renderLogin(){},createApplication:()=>({stop(){stops++;}})});
  await controller.start();
  assert.equal(appRoot.hidden,false);
  storage.removeItem(AUTH_STORAGE_KEYS.session);
  browser.dispatchEvent(new Event('pageshow'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(appRoot.hidden,true);
  assert.equal(appRoot.inert,true);
  assert.equal(stops,1);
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
