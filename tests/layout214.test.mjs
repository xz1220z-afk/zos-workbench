import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeLayout,changeLayout} from '../src/app/studio-layout.mjs';
for (const [mode,first,count] of [['business','companies',6],['execution','brief',6],['minimal','companies',3]]) {
 test('layout preset '+mode,()=>{
 const initial=normalizeLayout(),next=changeLayout(initial,mode);
 assert.equal(next.order[0],first);
 assert.equal(next.order.length-next.hidden.length,count);
 assert.deepEqual(initial,normalizeLayout());
 assert.deepEqual(changeLayout(next,'reset'),initial);
 assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(next))),next);
 });
}
