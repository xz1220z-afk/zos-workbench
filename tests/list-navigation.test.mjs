import test from 'node:test';
import assert from 'node:assert/strict';
import {bindListNavigation} from '../src/app/router.mjs';

test('long-list actions jump to visible filters, open collapsed filters and restore heading focus',()=>{
  let focus, controls, active, bottom=-40;
  const heading={setAttribute(){},focus(){focus='heading'}};
  const details={tagName:'DETAILS',getClientRects:()=>[1],closest:()=>null,getBoundingClientRect:()=>({bottom}),
    scrollIntoView(){bottom=40},querySelector:()=>({focus(){focus='filter'}})};
  active={querySelectorAll:()=>[details,{getClientRects:()=>[]}],querySelector:()=>heading};
  const content={querySelector:()=>active,scrollTop:0,clientHeight:600,getBoundingClientRect:()=>({top:0}), addEventListener(){}};
  const doc={getElementById:id=>id==='content'?content:controls,querySelector:()=>({prepend(el){controls=el}}),
    createElement:()=>({children:[],appendChild(el){this.children.push(el)},addEventListener(_,fn){this.click=fn}})};
  const refresh=bindListNavigation(doc);
  assert.ok(controls.hidden);
  content.scrollTop=750;refresh();
  const [filter,top]=controls.children;
  assert.ok(!controls.hidden&&!filter.hidden);
  filter.click();assert.ok(details.open);assert.equal(focus,'filter');
  refresh();assert.ok(filter.hidden);
  top.click();assert.equal(content.scrollTop,0);assert.equal(focus,'heading');assert.ok(controls.hidden);
  active=null;content.scrollTop=600;refresh();assert.ok(controls.hidden);
});
