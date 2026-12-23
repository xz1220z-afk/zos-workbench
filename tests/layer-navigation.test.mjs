import test from 'node:test';
import assert from 'node:assert/strict';
import {bindLayerNavigation, changedEditor, dismissalSwipe} from '../src/app/router.mjs';

test('requires a fast deliberate gesture in the direction of dismissal', () => {
  assert.equal(dismissalSwipe(84,5,330),true);
  assert.equal(dismissalSwipe(5,103,330),true);
  assert.equal(dismissalSwipe(-76,12,300,true),true);
  for (const a of [[82,80,300],[70,0,120],[90,0,780],[85,3,300,true],[-76,82,120,true]]) assert.equal(dismissalSwipe(...a),false);
});

test('detect text, checkbox and selection edits without penalizing unchanged inputs', () => {
  const changed = entry => changedEditor({ querySelectorAll:()=>[{matches:()=>false,...entry}] });
  assert.equal(changed({value:'编辑',defaultValue:'编辑'}),false);
  assert.equal(changed({value:'修改',defaultValue:'编辑'}),true);
  assert.equal(changed({type:'checkbox',checked:false,defaultChecked:true}),true);
  assert.equal(changed({tagName:'SELECT',options:[{defaultSelected:false}],selectedIndex:0}),false);
  assert.equal(changed({tagName:'SELECT',options:[{defaultSelected:true,selected:false}],selectedIndex:1}),true);
});

function setup() {
  const log=[], handlers={};
  const back={click:()=>log.push('back')}, close={click:()=>log.push('close')};
  const panel={getClientRects:()=>[{}],closest:()=>null,contains:()=>true,
    querySelector:s=>s==='[data-exec-back]'?back:close,querySelectorAll:()=>[]};
  const doc={defaultView:{innerWidth:390},querySelectorAll:s=>s.startsWith('#executiveDialog')?[panel]:[],
    addEventListener:(name,callback)=>{handlers[name]=callback;}};
  const dismiss=bindLayerNavigation(doc);
  return {log,handlers,panel,dismiss};
}

test('Escape and browser back consume only the top child layer; composition and repeat do not dismiss',()=>{
  const {log,handlers,dismiss}=setup();
  const esc={key:'Escape',preventDefault(){},stopImmediatePropagation(){}};
  handlers.keydown({...esc,isComposing:true});
  handlers.keydown({...esc,repeat:true});
  handlers.keydown({...esc,target:{matches:()=>true,value:'abc'}});
  assert.deepEqual(log,[]);
  handlers.keydown(esc);
  assert.equal(dismiss(),true);
  assert.deepEqual(log,['back','back']);
});

test('header gestures ignore browser edge, interactive elements, cancellations and multitouch',()=>{
  const {log,handlers}=setup();
  const start=(x=35,interactive=false)=>handlers.touchstart({timeStamp:1,target:{closest:s=>s==='header'||interactive},touches:[{identifier:1,clientX:x,clientY:20}]});
  const end=()=>handlers.touchend({timeStamp:170,touches:[],changedTouches:[{identifier:1,clientX:155,clientY:20}]});
  start(10);end();start(36,true);end();start();handlers.touchcancel();end();
  start();handlers.touchstart({touches:[{},{}]});end();
  assert.deepEqual(log,[]);
  start();end();
  assert.deepEqual(log,['back']);
});

test('an edited task survives a rejected close from either backdrop or close control',()=>{
  let accept=false;
  const handlers={},field={value:'未保存',defaultValue:'',matches:()=>false};
  const panel={getClientRects:()=>[{}],closest:()=>null,querySelector:s=>s==='[data-task-close]'?{}:null,querySelectorAll:()=>[field]};
  const doc={defaultView:{confirm:()=>accept},querySelectorAll:s=>s==='.task-drawer'?[panel]:[],addEventListener:(name,callback)=>{handlers[name]=callback;}};
  bindLayerNavigation(doc);
  const attempt=()=>{
    let stopped=false;
    handlers.click({target:{closest:s=>s.includes('[data-task-close]')},preventDefault(){},stopImmediatePropagation(){stopped=true;}});
    return stopped;
  };
  assert.equal(attempt(),true);
  assert.equal(field.value,'未保存');
  accept=true;
  assert.equal(attempt(),false);
});
