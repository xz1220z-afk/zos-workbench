import test from 'node:test';
import assert from 'node:assert/strict';
import { reminderStrip,composeHome } from '../src/app/studio-home.mjs';
const model={today:'2026-12-23',runNow:'2026-12-23T13:29:00Z', morningDigest:{body:'晨间',date:'2026-12-23'},eveningDigest:{body:'晚间',date:'2026-12-23'}};
const board={items:[],critical:0};
test('Only current Beijing AM or PM rollup shown, not stale reminders',()=>{
  assert.match(reminderStrip(model,board),/晨间简报/);
  assert.match(reminderStrip({...model,runNow:'2026-12-23T13:30:00Z'},board),/晚间简报/);
  for (const runNow of ['2026-12-22T23:29:59Z','2026-12-24T01:00:00Z']) assert.doesNotMatch(reminderStrip({...model,runNow},board),/站内提醒/);
});
test('One scoped button per group, hidden alert preference respected',()=>{
  const item={category:'business',title:'<b>test',severity:'critical'};
  const s=reminderStrip(model,{critical:2,items:[item,item]});
  assert.match(s,/经营 · 2/);
  assert.match(s,/&lt;b&gt;test/);
  assert.equal(s.match(/data-studio-filter/g).length,1);
  assert.doesNotMatch(composeHome({...model,homeLayout:{hidden:['alerts']}},{}),/站内提醒/);
});
import { refreshReceipts } from '../src/app/studio-alerts.mjs';
test('refresh receipts isolate accounts, deduplicate and expire without retaining source data',()=>{
 const data = new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 const now=Date.now(), s={lastAttemptAt:now-500,lastCompletedAt:now,phase:'idle',succeeded:['sensitive']};
 for(let i=0;i<2;i++) assert.deepEqual(refreshReceipts(storage,'owner',now,s),[[now,true]]);
 assert.deepEqual(refreshReceipts(storage,'another',now),[]);
 assert.deepEqual(refreshReceipts(storage,'owner',now+604800000),[]);
 assert.ok(![...data.values()][0].includes('sensitive'));
});
