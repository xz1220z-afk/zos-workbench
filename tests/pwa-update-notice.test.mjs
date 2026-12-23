import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const source=readFileSync(new URL('../src/legacy-app.mjs',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
assert.match(html,/id="workbenchUpdateAction" hidden/);
assert.match(html,/v2\.15\.0 · 当前页面/);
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
