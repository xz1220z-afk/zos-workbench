import assert from 'node:assert/strict';
import test from 'node:test';
import { createSupabaseTransport } from '../src/supabase-transport.mjs';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const row = id => ({id: String(id).padStart(4,'0'), user_id:'user-1', record_id:'task-'+id});

test('pull requests only the authenticated owner rows', async () => {
  const calls = [];
  const transport = createSupabaseTransport({
    url: 'https://project.supabase.co', anonKey: 'public-anon-key',
    getAccessToken: async () => 'session-token',
    fetchImpl: async (url, options) => { calls.push({ url, options }); return jsonResponse([row(1)]); },
  });

  const rows = await transport.pull('user-1');

  assert.deepEqual(rows, [row(1)]);
  assert.match(calls[0].url, /\/rest\/v1\/zos_records\?user_id=eq.user-1/);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer session-token');
  assert.equal(calls[0].options.headers.apikey, 'public-anon-key');
});

test("upsert uses conflict resolution for a user's entity record identity", async () => {
  const calls = [];
  const transport = createSupabaseTransport({
    url: 'https://project.supabase.co/', anonKey: 'public-anon-key',
    getAccessToken: async () => 'session-token',
    fetchImpl: async (url, options) => { calls.push({ url, options }); return jsonResponse([]); },
  });

  await transport.upsert([{ user_id: 'user-1', entity_type: 'tasks', record_id: 'task-1' }]);

  assert.match(calls[0].url, /on_conflict=user_id%2Centity_type%2Crecord_id/);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Prefer, 'resolution=merge-duplicates,return=representation');
  assert.deepEqual(JSON.parse(calls[0].options.body), [{ user_id: 'user-1', entity_type: 'tasks', record_id: 'task-1' }]);
});

test('transport rejects a failed Supabase response with a safe message', async () => {
  const transport = createSupabaseTransport({
    url: 'https://project.supabase.co', anonKey: 'public-anon-key',
    getAccessToken: async () => 'session-token',
    fetchImpl: async () => new Response('permission denied', { status: 401 }),
  });

  await assert.rejects(() => transport.pull('user-1'), /Supabase request failed \(401\)/);
});

test('transport forwards cancellation signals for automatic four-device sync', async () => {
  const calls = [];
  const controller = new AbortController();
  const transport = createSupabaseTransport({
    url: 'https://project.supabase.co', anonKey: 'public-anon-key',
    getAccessToken: async () => 'session-token',
    fetchImpl: async (url, options) => { calls.push({ url, options }); return jsonResponse([]); },
  });

  await transport.pull('user-1', { signal: controller.signal });
  await transport.upsert([{ user_id: 'user-1', entity_type: 'tasks', record_id: 'task-1' }], { signal: controller.signal });
  assert.equal(calls[0].options.signal, controller.signal);
  assert.equal(calls[1].options.signal, controller.signal);
});

test('pull follows ordered sync pages and refreshes authorization for each request', async () => {
  const calls = [];
  const pages = Array.from({ length: 5 }, (_,n) =>
    Array.from({ length: 100 }, (_, i) => row(n*100+i)));
  pages.push([row(500)]);
  const transport = createSupabaseTransport({
    url: 'https://project.supabase.co', anonKey: 'public-key',
    getAccessToken: async () => `session-${calls.length}`,
    fetchImpl: async (url, options) => {
      calls.push({ url: new URL(url), options });
      return jsonResponse(pages.shift());
    },
  });
  assert.equal((await transport.pull('user-1')).length, 501);
  assert.equal(calls[0].url.searchParams.get('order'), 'id.asc');
  assert.equal(calls[0].url.searchParams.get('limit'), '100');
  assert.equal(calls[1].url.searchParams.get('id'), 'gt.0099');
  assert.equal(calls[1].url.searchParams.get('user_id'), 'eq.user-1');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer session-1');
  assert.equal(calls[5].url.searchParams.get('id'), 'gt.0499');
  assert.equal(calls[5].options.headers.Authorization, 'Bearer session-5');
});

test('pull rejects a later page failure without returning a partial snapshot', async () => {
  const transport = createSupabaseTransport({
    url: 'https://project.supabase.co', anonKey: 'public-key',
    fetchImpl: async (url) => new URL(url).searchParams.has('id')
      ? jsonResponse([], 503)
      : new Response(JSON.stringify([row(1)]), { status: 206 }),
  });
  await assert.rejects(transport.pull('user-1'), /503/);
});

function ranged(rows, range, status=200) {
  return new Response(JSON.stringify(rows),{status,headers:{'Content-Range':range}});
}

function queued(...pages) {
  let calls=0, tokens=0;
  const transport=createSupabaseTransport({
    url:'https://demo.invalid',anonKey:'public',
    getAccessToken:async()=> 'session-' + ++tokens,
    fetchImpl:async()=>{
      if(calls>=pages.length)assert.fail('unexpected extra request');
      return pages[calls++];
    },
  });
  return {pull:signal=>transport.pull('user-1',{signal}), calls:()=>calls, tokens:()=>tokens};
}

test('465 synthetic rows with a large payload read in five independently authorized, bounded GETs',async()=>{
  const payload='x'.repeat(12400);
  const source=Array.from({length:465},(_,i)=>({...row(i),payload:i===203?'y'.repeat(227000):payload}));
  let calls=0,tokens=0;
  const transport=createSupabaseTransport({
    url:'https://demo.invalid',anonKey:'public',
    getAccessToken:async()=> 'fake-' + ++tokens,
    fetchImpl:async(url,options)=>{
      const params=new URL(url).searchParams;
      const start=calls*100;
      assert.equal(params.get('limit'),'100');
      assert.equal(params.get('select'),'*');
      assert.equal(params.get('order'),'id.asc');
      assert.equal(params.get('user_id'),'eq.user-1');
      assert.equal(params.get('id'),start?'gt.'+source[start-1].id:null);
      assert.equal(params.has('offset'),false);
      assert.equal(options.headers.Prefer,'count=exact');
      assert.equal(options.headers.Authorization,'Bearer fake-'+ ++calls);
      assert.equal(options.cache,'no-store');
      assert.equal(options.redirect,'error');
      const page=source.slice(start,start+100);
      const remaining=source.length-start;
      return ranged(page,'0-'+(page.length-1)+'/'+remaining,page.length<remaining?206:200);
    },
  });
  const items=await transport.pull('user-1');
  assert.deepEqual(items.map(item=>item.id),source.map(item=>item.id));
  assert.equal(items[203].payload.length,227000);
  assert.equal(calls,5);
  assert.equal(tokens,5);
});

test('an explicit final count avoids a wasteful empty request and a smaller server cap is respected',async()=>{
  const first=Array.from({length:100},(_,i)=>row(i));
  const exact=queued(ranged(first,'0-99/100'));
  assert.equal((await exact.pull()).length,100);
  assert.equal(exact.calls(),1);
  const smaller=queued(ranged(first.slice(0,50),'0-49/100',206),ranged(first.slice(50),'0-49/50'));
  assert.deepEqual(await smaller.pull(),first);
  const empty=queued(ranged([],'*/0'));
  assert.deepEqual(await empty.pull(),[]);
  const unknown=queued(jsonResponse(first),jsonResponse([]));
  assert.deepEqual(await unknown.pull(),first);
  assert.equal(unknown.calls(),2);
  const wildcard=queued(ranged([row(0)],'0-0/*'),ranged([row(1)],'0-0/*'),ranged([],'*/*'));
  assert.deepEqual(await wildcard.pull(),[row(0),row(1)]);
  assert.equal(wildcard.calls(),3);
});

test('no page or retry is returned on truncation, missing JSON, malformed ranges or a changed count',async()=>{
  const badPages=[
    new Response(''),new Response(null,{status:204}), new Response('[{"payload":"not-for-logs"'),
    jsonResponse(null), jsonResponse({records:[row(1)]}),jsonResponse(Array.from({length:101},(_,i)=>row(i+1))),
    ranged([],'*/0'),ranged([],'*/*',206),ranged([row(1)],'0-1/2'),ranged([row(1)],'2-2/2'),
    ranged([row(1)],'0-0/0'),ranged([row(1)],'0-0/3'),ranged([row(1)],'oops'),ranged([row(1)],'*/2'),
  ];
  for(const next of badPages){
    const q=queued(ranged([row(0)],'0-0/3',206),next);
    await assert.rejects(q.pull(),error=>error.message==='Supabase returned an invalid sync page');
    assert.equal(q.calls(),2);
  }
  const q=queued(jsonResponse([row(0)],206),jsonResponse([]));
  await assert.rejects(q.pull(),/invalid sync page/);
  const failed=queued(ranged([row(0)],'0-0/2',206),new Response('statement timeout',{status:500}));
  await assert.rejects(failed.pull(),error=>error.message==='Supabase request failed (500)');
  assert.equal(failed.calls(),2);
});

test('a foreign or missing owner and any non-increasing cursor invalidate the complete pull',async()=>{
  for(const bad of [
    [{...row(1),user_id:'other'}],[{id:'0001'}],[null],
    [{user_id:'user-1'}],[{...row(1),id:0}],[{...row(1),id:' '}],
    [row(0)],[row(2),row(1)],[row(1),row(1)],[row(2),row(0),row(3)],
  ]){
    const q=queued(jsonResponse([row(0)],206),jsonResponse(bad));
    await assert.rejects(q.pull(),/owner mismatch|invalid sync cursor/);
    assert.equal(q.calls(),2);
  }
});

test('abort is checked before authorization and after asynchronous token, response and body boundaries',async()=>{
  for (const stage of ['before','token','fetch','body']) {
    const controller=new AbortController();
    let tokens=0,calls=0;
    if(stage==='before')controller.abort();
    const transport=createSupabaseTransport({
      url:'https://demo.invalid',anonKey:'public',
      getAccessToken:async()=>{
        if (++tokens===2&&stage==='token')controller.abort();
        return 'fixture';
      },
      fetchImpl:async()=>{
        if (++calls===1)return ranged([row(0)],'0-0/2',206);
        if(stage==='fetch')controller.abort();
        const last=ranged([row(1)],'0-0/1');
        if(stage==='body')last.text=async()=>{controller.abort();return JSON.stringify([row(1)]);};
        return last;
      },
    });
    await assert.rejects(transport.pull('user-1',{signal:controller.signal}),{name:'AbortError'});
    assert.equal(tokens,stage==='before'?0:2);
    assert.equal(calls,stage==='before'?0:stage==='token'?1:2);
  }
});

test('a revoked session between pages prevents another GET or a partial result',async()=>{
  let tokens=0,calls=0;
  const transport=createSupabaseTransport({
    url:'https://demo.invalid',anonKey:'public',
    getAccessToken:async()=>{if(++tokens>1)throw new Error('authentication_required');return 'fixture';},
    fetchImpl:async()=>{calls++;return ranged([row(0)],'0-0/2',206);},
  });
  await assert.rejects(transport.pull('user-1'),/authentication_required/);
  assert.equal(tokens,2);
  assert.equal(calls,1);
});
