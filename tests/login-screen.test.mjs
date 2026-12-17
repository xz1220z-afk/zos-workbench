import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { renderLogin } from '../src/app/views/login-view.mjs';

test('static shell starts with an owner login root and a hidden inert workspace', async () => {
  const [html, css, legacy] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../assets/app.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/legacy-app.mjs', import.meta.url), 'utf8'),
  ]);
  assert.match(html, /id="zosLoginRoot"/);
  assert.match(html, /id="zosAppRoot"[^>]*hidden[^>]*inert/);
  assert.match(css, /\.zos-login-screen/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /@media \(max-width:\s*767px\)[\s\S]*?\.zos-login-card/);
  assert.doesNotMatch(html, /id="syncPassword"|onclick="signInSyncPassword\(\)"|onclick="requestSyncOtp\(\)"/);
  assert.match(html, /data-owner-sign-out/);
  assert.match(legacy, /create_user:\s*false/);
});

test('login view uses password-manager semantics without embedding credentials', () => {
  const root = { innerHTML: '', querySelectorAll: () => [] };
  renderLogin(root, { status: 'signed_out', rememberedEmail: 'owner@example.com' }, {});
  assert.match(root.innerHTML, /autocomplete="username"/);
  assert.match(root.innerHTML, /autocomplete="current-password"/);
  assert.match(root.innerHTML, /autocomplete="one-time-code"/);
  assert.match(root.innerHTML, /type="checkbox"[^>]*data-login-remember/);
  assert.doesNotMatch(root.innerHTML, /data-login-remember[^>]*checked/);
  assert.doesNotMatch(root.innerHTML, /value="[^"]*password/i);
  assert.match(root.innerHTML, /owner@example\.com/);
});

test('blocked login view reveals only a safe owner-only explanation', () => {
  const root = { innerHTML: '', querySelectorAll: () => [] };
  renderLogin(root, { status: 'blocked', reason: 'authorization_forbidden' }, {});
  assert.match(root.innerHTML, /仅限朱帅本人账号/);
  assert.doesNotMatch(root.innerHTML, /user[_ -]?id|secret|authorization_forbidden/i);
});

test('mobile login keeps OTP open, escapes transient email and makes offline recovery explicit',()=>{
  const root={};
  renderLogin(root,{status:'signed_out',reason:'otp_sent',inputEmail:'owner@example.invalid"><x>',rememberEmail:true});
  assert.match(root.innerHTML,/class="zos-login-otp" open/);
  assert.match(root.innerHTML,/data-login-otp-form/);
  assert.match(root.innerHTML,/data-login-remember checked/);
  assert.match(root.innerHTML,/data-login-otp-email [^>]*owner@example.invalid&quot;&gt;&lt;x&gt;/);
  assert.doesNotMatch(root.innerHTML,/<x>|novalidate/);
  assert.equal((root.innerHTML.match(/font-size:16px/g)||[]).length,4);
  assert.match(root.innerHTML,/data-login-otp-token [^>]*enterkeyhint="go"/);
  renderLogin(root,{status:'checking'});
  for (const input of root.innerHTML.matchAll(/<(?:input|button) [^>]*>/g))assert.match(input[0],/disabled/);
  renderLogin(root,{status:'blocked',reason:'offline_verification_required'});
  assert.match(root.innerHTML,/data-login-recheck/);
  assert.match(root.innerHTML,/联网后会自动重新核验/);
});

test('OTP submit preserves leading zeroes, clears the input and prevents duplicate in-flight requests',async()=>{
  const elements=new Map();
  const element=selector=>{
    if(!elements.has(selector))elements.set(selector,{
      disabled:false,value:'',addEventListener(event,handler){this[event]=handler;},
      focus(){this.focused=true;},
    });
    return elements.get(selector);
  };
  const root={querySelector:element,querySelectorAll:()=>[...elements.values()]};
  const sent=[],verified=[];
  let done;
  renderLogin(root,{status:'signed_out',reason:'otp_sent'},{
    onRequestOtp:value=>sent.push(value),
    onVerifyOtp:value=>{verified.push(value);return new Promise(resolve=>{done=resolve;});},
  });
  const email=element('[data-login-otp-email]'),token=element('[data-login-otp-token]');
  assert.ok(token.focused);
  email.value='bad format';
  email.reportValidity=()=>false;
  element('[data-login-request-otp]').click();
  assert.equal(sent.length,0);
  email.value=' owner@example.invalid ';
  token.value='004201';
  element('[data-login-remember]').checked=true;
  const verify=()=>element('[data-login-otp-form]').submit({preventDefault(){}});
  verify();
  assert.equal(token.value,'');
  assert.equal(token.disabled,true);
  token.value='000000';
  verify();
  assert.deepEqual(verified,[{email:'owner@example.invalid',token:'004201',rememberEmail:true}]);
  done();
  await Promise.resolve();
  assert.equal(token.disabled,false);
});

test('login clears the password on submit and never displays raw client failures',async()=>{
  let submit;
  const message={};
  const root={querySelector:selector=>selector==='[data-login-password-form]'?
    {addEventListener(_event,handler){submit=handler;}}:selector==='[data-login-message]'?message:null};
  renderLogin(root,{status:'signed_out'},{onPassword:async()=>{throw new Error('private-failure');}});
  const fields={email:{value:'owner@demo.invalid'},password:{value:'fixture-only'}};
  submit({preventDefault(){},currentTarget:{elements:fields}});
  assert.equal(fields.password.value,'');
  await Promise.resolve();
  assert.doesNotMatch(message.textContent,/private-failure|fixture-only/);
  assert.match(message.textContent,/重试/);
});

test('password login offers device persistence and respects opt-out on retry',()=>{
  const root={innerHTML:'',querySelectorAll:()=>[]};
  renderLogin(root,{status:'signed_out'});
  assert.match(root.innerHTML,/data-keep-login checked/);
  renderLogin(root,{status:'signed_out',keepLogin:false});
  assert.doesNotMatch(root.innerHTML,/data-keep-login checked/);
});
