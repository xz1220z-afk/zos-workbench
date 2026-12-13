import test from 'node:test';
import assert from 'node:assert/strict';
import {createJarvisRemote} from '../src/app/jarvis-remote.mjs';
function setup(){
  const f={rev:1,results:[],count:0,code:200,browser:new EventTarget(),document:new EventTarget()};
  const opts={owner:'only-owner',url:'https://example.invalid',anonKey:'anon',token:async()=>'test-only',
    document:f.document,browser:f.browser,onFeed:r=>f.results.push(r),fetchImpl:async(endpoint,init)=>{
      assert.equal(init.method,'GET');
      assert.equal(endpoint.searchParams.get('user_id'),'eq.only-owner');
      assert.equal(init.headers.Authorization,'Bearer test-only');
      f.count++;
      return {ok:f.code===200,status:f.code,json:async()=>[{revision:f.rev,generated_at:new Date().toISOString(),
        items:[{id:'t_abba0011',version:f.rev,roles:[]}]}]};
    }};
  f.reader=createJarvisRemote(opts);
  return f;
}
test('read-only task summary ignores duplicate or regressing revisions',async()=>{
 const f=setup();await f.reader.start();await f.reader.refresh();
 assert.equal(f.results.length,1);
 f.rev=3;await f.reader.refresh();f.rev=2;await f.reader.refresh();
 assert.equal(f.results.at(-1).revision,3);
 f.reader.stop();
});
test('offline summary is cleared on loss of authorization',async()=>{
 const f=setup();await f.reader.start();f.code=503;await f.reader.refresh();
 assert.equal(f.results.at(-1).state,'offline');f.code=401;await f.reader.refresh();
 assert.equal(f.results.at(-1),null);f.reader.stop();
});
test('hidden client catches up on return; logout cancels late updates',async()=>{
 const f=setup();await f.reader.start();f.document.visibilityState='hidden';f.rev=4;
 await f.reader.refresh();assert.equal(f.count,1);f.document.visibilityState='visible';
 f.document.dispatchEvent(new Event('visibilitychange'));await new Promise(r=>setImmediate(r));
 assert.equal(f.results.at(-1).revision,4);
 const pending=f.reader.refresh();f.reader.stop();await pending;assert.equal(f.results.at(-1),null);
 f.browser.dispatchEvent(new Event('focus'));assert.equal(f.count,2);
});
test('no session cannot construct a remote reader',()=>assert.equal(createJarvisRemote({}),null));

test('offline event marks the last summary stale and cancels a late request; online restores even at the same revision',async()=>{
  const f=setup();await f.reader.start();
  const pending=f.reader.refresh();
  f.browser.dispatchEvent(new Event('offline'));
  await pending;
  assert.equal(f.results.at(-1).state,'offline');
  assert.equal(f.results.at(-1).revision,1);
  await f.reader.refresh();assert.equal(f.count,1);
  f.browser.dispatchEvent(new Event('online'));
  await new Promise(r=>setImmediate(r));
  assert.equal(f.results.at(-1).state,'synced');
  assert.equal(f.count,2);
  f.reader.stop();
  f.browser.dispatchEvent(new Event('online'));
  await new Promise(r=>setImmediate(r));
  assert.equal(f.count,2);assert.equal(f.results.at(-1),null);
});
