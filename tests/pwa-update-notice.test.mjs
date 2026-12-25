import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const source=readFileSync(new URL('../src/legacy-app.mjs',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
assert.match(html,/id="workbenchUpdateAction" hidden/);
assert.match(html,/v2\.15\.2 · 当前页面/);
for(const controlled of [true,false]){
  const workers=new EventTarget(), button=new EventTarget(), action={hidden:true}, status={};
  workers.controller=controlled?{}:null;
  let reloads=0, notices=0;
  const nodes={workbenchUpdateStatus:status,workbenchUpdateAction:action,workbenchUpdateRefresh:button};
  vm.runInNewContext(source.slice(source.indexOf("  if ('serviceWorker' in navigator)"),source.indexOf('  // ==================== INIT ====================',source.indexOf("  if ('serviceWorker' in navigator)"))),{
    navigator:{serviceWorker:workers},document:{getElementById:id=>nodes[id]},
    window:{addEventListener(){},location:{reload(){reloads++}}},toast(){notices++}
  });
  function activate(){workers.controller={};workers.dispatchEvent(new Event('controllerchange'))}
  if(!controlled){activate();assert.equal(action.hidden,true);assert.equal(notices,0)}
  activate();
  assert.equal(action.hidden,false);
  assert.match(status.textContent,/先保存/);
  assert.equal(notices,1);
  assert.equal(reloads,0);
  button.dispatchEvent(new Event('click'));
  assert.equal(reloads,1);
}

// Returning from a hidden mobile tab retries even when Edge reports offline.
{
  const workers=new EventTarget(),document=new EventTarget(),window=new EventTarget();
  const status={},action={hidden:true};
  document.getElementById=id=>({workbenchUpdateStatus:status,workbenchUpdateAction:action}[id]);
  document.readyState='complete';
  document.visibilityState='hidden';
  let checks=0,announcements=0,probes=0;
  workers.controller={postMessage(){probes++}};
  workers.register=async()=>({update:async()=>{checks++}});
  const start=source.indexOf("  if ('serviceWorker' in navigator)");
  vm.runInNewContext(source.slice(start,source.indexOf('  // ==================== INIT ====================',start)),{
    navigator:{serviceWorker:workers,onLine:false},document,window,APP_VERSION:'2.15.2',
    toast(){announcements++},setInterval(){},console
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(checks,0);
  document.visibilityState='visible';
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(checks,1);
  workers.dispatchEvent(new Event('controllerchange'));
  assert.equal(probes,1);
  function version(value){workers.dispatchEvent(Object.assign(new Event('message'),{source:workers.controller,data:{type:'zos-shell-version',version:value}}))}
  version('2.15.2');
  assert.equal(announcements,0);
  version('2.15.3');
  assert.equal(announcements,1);
  assert.equal(action.hidden,false);
}
