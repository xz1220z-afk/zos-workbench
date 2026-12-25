import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createLayoutEditor, changeLayout, normalizeLayout, HOME_MODULES } from '../src/app/studio-layout.mjs';
import { render as desktop } from '../src/app/views/dashboard-view.mjs';
import { render as phone } from '../src/app/views/mobile-view.mjs';
import { render as health } from '../src/app/views/health-view.mjs';
import { render as agents } from '../src/app/views/agent-workbench-view.mjs';

const now = '2026-12-16T09:30:00+08:00';
const model = {
  today:'2026-12-16', runNow:now,
  autoRefresh:{phase:'idle',lastSuccessAt:now,succeeded:['sync','projects','wanjia','lingli','huahuo','calendar','intelligence'],failed:[]},
  tasks:[{id:'t1',title:'待处理的报告',dueAt:'2026-12-16T09:00:00+08:00',status:'todo'}],
  agentRuns:[
    {id:'r1',objective:'重试读取',agentId:'support',status:'failed',updatedAt:now},
    {id:'r2',objective:'整理概览',agentId:'editor',status:'running',progress:45,updatedAt:now},
    {id:'r3',objective:'草稿审核',agentId:'review',status:'awaiting_approval',updatedAt:now},
  ],
};
function paint(renderer, overrides={}) {
  const node={};
  renderer(node,{...model,...overrides});
  return node.innerHTML;
}

test('layout validation rejects unrecognised module keys, duplicates and all hidden', () => {
  assert.deepEqual(normalizeLayout({order:['__proto__', 'constructor', {}, 'companies', 'companies', null], hidden:Object.keys(HOME_MODULES)}),normalizeLayout());
  assert.deepEqual(normalizeLayout({order:'bad', hidden:{}}),normalizeLayout());
  const layout=normalizeLayout({order:['agenda'],hidden:['agenda','agenda','unknown']});
  assert.equal(layout.order[0],'agenda');
  assert.equal(layout.order.length,6);
  assert.deepEqual(layout.hidden,['agenda']);
});
test('layout cannot hide the final module and has reversible, bounded ordering', () => {
  const start=normalizeLayout();
  let next=start;
  for(const id of start.order)next=changeLayout(next,'toggle',id);
  assert.equal(next.hidden.length,5);
  assert.deepEqual(changeLayout(next,'reset'),start);
  assert.deepEqual(changeLayout(start,'up','companies'),start);
  assert.deepEqual(changeLayout(start,'down','insights'),start);
  assert.deepEqual(changeLayout(changeLayout(start,'up','agenda'),'down','agenda'),start);
  assert.equal(start.hidden.length,0);
});
function edit(storage, owner='demo') {
  const note={},list={querySelectorAll:()=>[]},output={};
  const surface={
    open:false,showModal(){this.open=true;},close(){this.open=false;},
    querySelector:selector=>selector==='ol'?list:output,
  };
  const root={querySelector:selector=>selector==='[data-layout-note]'?note:null};
  const document={getElementById:()=>surface};
  let renders=0;
  const editor=createLayoutEditor({document,storage,owner,render:()=>{renders++;}});
  const click=(layoutAction,module)=>editor.handle({target:{closest:()=>({dataset:{layoutAction,module},closest:()=>root})}});
  return {editor,click,note,surface,renders:()=>renders};
}
test('cancel discards draft, save persists only schema keys per owner, reset restores defaults', () => {
  const values=new Map();
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const {click,editor,renders}=edit(storage);
  click('open');click('up','alerts');click('toggle','companies');click('cancel');
  assert.deepEqual(editor.value,normalizeLayout());
  assert.equal(values.size,0);
  click('open');click('up','alerts');click('toggle','companies');click('save');
  assert.equal(renders(),1);
  const next=edit(storage);
  assert.equal(next.editor.value.order[0],'alerts');
  assert.deepEqual(next.editor.value.hidden,['companies']);
  assert.deepEqual(Object.keys(JSON.parse([...values.values()][0])),['order','hidden']);
  assert.deepEqual(edit(storage,'another').editor.value,normalizeLayout());
  next.click('open');next.click('reset');next.click('save');
  assert.deepEqual(edit(storage).editor.value,normalizeLayout());
});
test('corrupt or unavailable browser storage still allows tab-only layouts and logout cleanup',()=>{
  const {click,editor,note,surface}=edit({getItem(){return '{bad';},setItem(){throw Error('quota');}});
  click('open');click('toggle','brief');click('save');
  assert.deepEqual(editor.value.hidden,['brief']);
  assert.match(note.textContent,/仅在此页面/);
  click('open');editor.stop();assert.equal(surface.open,false);
});
for(const [name,renderer] of [['desktop',desktop],['phone',phone]]){
  test(name+' layout is applied in content order and the pinned controls survive hiding modules',()=>{
    const html=paint(renderer,{homeLayout:{order:['runs','agenda','alerts','brief'], hidden:['insights','companies']}});
    const positions=['data-module="runs"','data-module="agenda"','data-module="alerts"','data-module="brief"'].map(x=>html.indexOf(x));
    assert.ok(positions.every((idx,i)=>idx>=0&&(!i||idx>positions[i-1])));
    assert.doesNotMatch(html,/data-module="insights"|class="company-overview"/);
    const minimal=paint(renderer,{homeLayout:{hidden:['agenda','brief','runs','companies','alerts']}});
    assert.match(minimal,/自定义首页/);
    assert.match(minimal,/data-home-queue="ceo"/);
    assert.match(minimal,/data-sync-phase/);
    assert.doesNotMatch(minimal,/studio-morning|data-studio-jump=/);
  });
  test(name+' home uses the same real task and status totals as the destination views',()=>{
    const html=paint(renderer);
    for(const item of ['优先处理','data-alert-task="t1"','2 项需处理','执行失败 · 重试读取','1 执行中 · 1 待确认','data-studio-jump="studio-alerts"','data-studio-jump="studio-runs"']) assert.ok(html.includes(item),item);
    const unknown=paint(renderer,{agentRuns:[],agentOsOverview:{summary:{total:20}}});
    assert.match(unknown,/暂无运行记录/);
    assert.doesNotMatch(unknown,/20 执行中|0 执行中/);
  });
}
test('task and run links land on filtered, keyboard-focusable destination elements',()=>{
  const h=paint(health,{alertFilter:'automation'});
  assert.match(h,/data-studio-filter="failed" data-alert-run="r1"/);
  assert.doesNotMatch(h,/data-alert-task="t1"/);
  for(const id of ['alerts','sources','sync','reminders'])assert.ok(h.includes('id="studio-'+id+'"'));
  const a=paint(agents,{runFilter:'failed',runTarget:'r1'});
  assert.match(a,/data-run-item="r1" data-run-state="failed" tabindex="-1"/);
  assert.doesNotMatch(a,/data-run-item="r2"/);
});
test('all studio assets and the shared editor are registered for local and offline views',async()=>{
  const [html,sw]=await Promise.all(['index.html','sw.js'].map(p=>readFile(new URL('../'+p,import.meta.url),'utf8')));
  for(const key of ['home','layout','runs','alerts','brief'])assert.ok(sw.includes('src/app/studio-'+key+'.mjs'));
  for(const key of ['studio','studio-runs','studio-alerts'])for(const source of [sw,html])assert.ok(source.includes('assets/'+key+'.css?v=2.15.2'));
  assert.equal(html.match(/id="studioLayoutDialog"/g)?.length,1);
});

test('company summary precedes technical status only in the default layout', () => {
  const order = ['companies','alerts','runs','brief','agenda','insights'];
  assert.deepEqual(normalizeLayout().order,order);
  const custom = {order:[...order].reverse(),hidden:['brief']};
  assert.deepEqual(normalizeLayout(custom),custom);
});
