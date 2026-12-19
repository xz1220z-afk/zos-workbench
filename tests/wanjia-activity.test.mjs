import test from 'node:test';
import assert from 'node:assert/strict';
import { buildActivityWindow, attachActivityWindow, isSingleDay } from '../supabase/functions/_shared/wanjia-activity.mjs';
import { activityWatch } from '../src/app/executive-facts.mjs';

function daily(day,amount=0) {
  const dataDate='2026-12-'+day;
  const r={syncBatchId:dataDate+'-demo',dataDate,merchantId:'001',paymentGmv:amount,merchantName:'不应被保留',refundGmv:15};
  return {dataStatus:{dataDate,singleDay:true,state:'historical_snapshot',validation:'passed',latestRecordCount:2},
    latestSnapshot:{dataDate,records:[r,{...r,merchantId:'002',paymentGmv:20}]}};
}
function accumulate(...days) {
  let result=null;
  for(const d of days) result=buildActivityWindow(d,result);
  return result;
}
const model=wanjia=>({today:'2026-12-19',sources:{wanjia},online:true});
test('a rolling trail counts business days once, keeps only four payment indicators and isolates unmatched merchants',()=>{
  const a=daily(15,125),b=daily(16),c=daily(17),d=daily(18);
  const window=accumulate(daily(14),a,b,b,c,d,d);
  assert.deepEqual(window,{version:1,day:'2026-12-18',rows:[['001','1000'],['002','1111']]});
  assert.doesNotMatch(JSON.stringify(window),/不应被保留|125|demo|GMV/);
  const result=activityWatch(model({...d,paymentWindow:window}));
  assert.equal(result.covered,2);
  assert.deepEqual(result.atRisk.map(r=>r.merchantId),['001']);
  b.latestSnapshot.records[0].merchantId='003';
  assert.equal(activityWatch(model({...d,paymentWindow:accumulate(a,b,c,d)})).covered,1);
});
test('same-day correction replaces the last bit, a date gap, a corrupt trail or an unsupported period cannot trigger a risk',()=>{
  const a=daily(15,1),b=daily(16),c=daily(17),d=daily(18);
  const corrected=accumulate(a,b,c,d,daily(18,1));
  assert.equal(corrected.rows[0][1],'1001');
  assert.equal(accumulate(daily(14,1),b,c,d).rows[0][1],'000');
  for(const paymentWindow of [corrected,accumulate(a,b,c),{version:1,day:'2026-12-18',rows:[['001','1000'],['001','1000']]},
     {version:1,day:'2026-12-18',rows:[['001','?000']]},null]) {
    assert.equal(activityWatch(model({...d,paymentWindow})).atRisk.length,0);
  }
  const snapshot=structuredClone(d);
  snapshot.dataStatus.singleDay=false;
  assert.equal(buildActivityWindow(snapshot,corrected),null);
  assert.equal(activityWatch(model({...snapshot,paymentWindow:accumulate(a,b,c,d)})).covered,0);
  assert.equal(isSingleDay('2026-12-18',['2026-12-18~2026-12-18']),true);
  for(const v of [[],['2026-12-18'],['2026-12-17~2026-12-18'],['2026-12-18~2026-12-18',''],[null]]) {
    assert.equal(isSingleDay('2026-12-18',v),false);
  }
});
test('mixed batches, duplicate IDs, ambiguous payments, invalid and missing dates stop the window',()=>{
  for (const mutate of [
    s=>s.latestSnapshot.records[1].syncBatchId='changed',
    s=>s.latestSnapshot.records[0].merchantId='002',
    s=>s.latestSnapshot.records[1].dataDate='2026-12-17',
    s=>s.latestSnapshot.records[0].paymentGmv=null,
    s=>s.latestSnapshot.records[0].paymentGmv=-1,
    s=>s.dataStatus.latestRecordCount++,
    s=>s.dataStatus.validation='pending',
    s=>s.dataStatus.state='validation_failed',
    s=>s.latestSnapshot.dataDate=null,
  ]) {const d=daily(18);mutate(d);assert.equal(buildActivityWindow(d),null);}
});
test('window read is owner and source bound, has a deadline, and failure never invents continuity',async()=>{
  const filters=[];
  const db={from(name){assert.equal(name,'zos_business_cache');return this;},
    select(key){assert.equal(key,'window:payload->paymentWindow');return this;},
    eq(k,v){filters.push([k,v]);return this;},
    abortSignal(signal){assert.ok(signal instanceof AbortSignal);return this;},
    async maybeSingle(){return {data:{window:accumulate(daily(15,1),daily(16),daily(17))}};}};
  const row={source:'wanjia',user_id:'user1',payload:daily(18)};
  await attachActivityWindow(row,db);
  assert.deepEqual(filters,[['user_id','user1'],['source','wanjia']]);
  assert.equal(row.payload.paymentWindow.rows[0][1],'1000');
  db.maybeSingle=async()=>{throw Error('read failed');};
  await attachActivityWindow(row,db);
  assert.equal(row.payload.paymentWindow.rows[0][1],'0');
  const other={...row,source:'huahuo',payload:{}};
  await attachActivityWindow(other,db);
  assert.deepEqual(other.payload,{});
});
test('one-source business API and application normalization preserve the rolling evidence only for Wanjia',async()=>{
  const {fetchBusinessData}=await import('../src/business-data-client.mjs');
  const {normalizeSourceFacts}=await import('../src/app/source-evidence.mjs');
  const d=daily(18);
  d.paymentWindow=accumulate(daily(15,4),daily(16),daily(17),d);
  const get=async source=>normalizeSourceFacts(source,await fetchBusinessData({
    url:'https://fixture.invalid',anonKey:'demo',accessToken:'unit-test',source,history:true,
    fetchImpl:async()=>Response.json({[source]:{...d,records:[]},meta:{mode:'read_only'}}),
  }));
  assert.equal(activityWatch(model(await get('wanjia'))).atRisk.length,1);
  assert.equal((await get('huahuo')).paymentWindow,undefined);
});
