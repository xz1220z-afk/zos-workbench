import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createOwnerSessionClient } from '../src/app/owner-session-client.mjs';

test('owner session client accepts only the exact authorized contract', async () => {
  const calls = [];
  const client = createOwnerSessionClient({
    url: 'https://project.supabase.co',
    anonKey: 'public-key',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ state: 'authorized' }), { status: 200 });
    },
  });

  assert.deepEqual(await client.verify('access-token'), { state: 'authorized' });
  assert.match(calls[0].url, /\/functions\/v1\/zos-auth-session$/);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer access-token');
  assert.equal(calls[0].options.headers.apikey, 'public-key');

  const invalid = createOwnerSessionClient({
    url: 'https://project.supabase.co', anonKey: 'public-key',
    fetchImpl: async () => new Response(JSON.stringify({ state: 'authorized', userId: 'leak' }), { status: 200 }),
  });
  await assert.rejects(() => invalid.verify('access-token'), /owner_session_contract_invalid/);
});

test('owner session client preserves only safe server error codes', async () => {
  const client = createOwnerSessionClient({
    url: 'https://project.supabase.co', anonKey: 'public-key',
    fetchImpl: async () => new Response(JSON.stringify({ error: 'authorization_forbidden', detail: 'private' }), { status: 403 }),
  });
  await assert.rejects(
    () => client.verify('access-token'),
    (error) => error.code === 'authorization_forbidden' && error.message === 'authorization_forbidden',
  );
});

test('owner session edge function is identity-only and JWT protected', async () => {
  const source = await readFile(new URL('../supabase/functions/zos-auth-session/index.ts', import.meta.url), 'utf8');
  const config = await readFile(new URL('../supabase/config.toml', import.meta.url), 'utf8');

  assert.match(source, /requireOwnerUser\(req\)/);
  assert.match(source, /\{ state: 'authorized' \}/);
  assert.match(source, /error instanceof AuthError[^\n]*error\.code/);
  assert.match(source, /error instanceof AuthError[^\n]*error\.status/);
  assert.doesNotMatch(source, /createClient|service_role|FEISHU|OPENAI|\.from\(/i);
  assert.doesNotMatch(source, /user\.id|token/);
  assert.match(config, /\[functions\.zos-auth-session\][\s\S]*?verify_jwt\s*=\s*true/);
});

test('a gateway 401 without an application error code remains a definitive refusal and cannot be cached',async()=>{
  const client=createOwnerSessionClient({url:'https://demo.invalid',anonKey:'public',
    fetchImpl:async(_url,init)=>{
      assert.equal(init.cache,'no-store');
      assert.equal(init.redirect,'error');
      assert.equal(init.signal.aborted,false);
      return new Response('{"message":"do-not-propagate"}',{status:401});
    }});
  await assert.rejects(client.verify('fake'),error=>error.status===401 && error.message==='owner_session_failed');
});

test('verification failures carry the numeric status without exposing server text', async()=>{
  for(const status of [403,503]){
    const client=createOwnerSessionClient({url:'https://example.invalid',anonKey:'public-key',
      fetchImpl:async()=>new Response('private upstream message',{status})});
    await assert.rejects(()=>client.verify('test'),e=>e.status===status && e.message==='owner_session_failed');
  }
});
