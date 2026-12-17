import test from 'node:test';
import assert from 'node:assert/strict';
import {createBrowserOperatingRuntime} from '../src/app/browser-runtime.mjs';

const day1='2026-12-17T15:55:00.000Z';
const day2='2026-12-17T16:03:00.000Z';
function createHarness(){
  const writes=[];
  const state={now:day1,readAt:day1,fail:''};
  const setup=createBrowserOperatingRuntime({
    storage:{getItem:()=>null}, deviceId:'sim', store:{load:()=>({collections:{}})},
    ownerUserId:'sim-owner',ownerAccessToken:async()=>'fixture', now:()=>state.now,
    fetchImpl:async (url,init)=>{
      const {pathname,searchParams}=new URL(url);
      if (pathname.endsWith('/zos-business-data')) {
        const source=searchParams.get('source');
        return Response.json({
          [source]:{contractVersion:'1.6',summary:source==='lingli'?{leads:2,received:0}:{},records:[],
            dataStatus:{currentMonthIncomeRows:1}, health:{lastSuccessAt:state.readAt,durationMs:25,recordCount:4}},
          meta:{mode:'read_only',fetchedAt:state.readAt},
        });
      }
      const table=pathname.split('/').at(-1);
      writes.push({table,rows:JSON.parse(init.body)});
      return new Response(null,{status:table===state.fail?503:204});
    },
  });
  return {setup,writes,state};
}

test('Lingli persists the actual contract, duration, source time and proven zero under this owner only',async()=>{
  const {setup,writes}=createHarness();
  const {operatingLoop}=await setup;
  await operatingLoop.refresh('lingli');
  const health=writes.find(x=>x.table==='zos_source_health').rows[0];
  assert.equal(health.user_id,'sim-owner');
  assert.equal(health.contract_version,'1.6');
  assert.equal(health.duration_ms,25);
  const snapshots=writes.find(x=>x.table==='zos_business_snapshots').rows;
  assert.equal(snapshots.length,2);
  assert.equal(snapshots.find(x=>x.metric_key==='lingli.received').metric_value,0);
  assert.ok(snapshots.every(x=>x.user_id==='sim-owner' && x.contract_version==='1.6' && x.source_updated_at===day1));
});
test('an unrelated refresh and a previous-day cache cannot stamp old Lingli values into today',async()=>{
  const {setup,writes,state}=createHarness();
  const {operatingLoop}=await setup;
  await operatingLoop.refresh('lingli');
  writes.length=0;
  state.now=day2;
  await operatingLoop.refresh('projects');
  await operatingLoop.refresh('lingli');
  assert.equal(writes.filter(x=>x.table==='zos_business_snapshots').length,0);
});
for(const table of ['zos_business_snapshots','zos_source_health']){
  test('failed '+table+' persistence preserves prior facts and prevents a false success',async()=>{
    const {setup,writes,state}=createHarness();
    const {operatingLoop}=await setup;
    await operatingLoop.refresh('lingli');
    writes.length=0;
    state.fail=table;
    state.now=state.readAt=day2;
    await assert.rejects(operatingLoop.refresh('lingli'),/persist_failed/);
    const result=operatingLoop.getState();
    assert.equal(result.health[0].state,'failed');
    assert.equal(result.health[0].lastSuccessAt,day1);
    assert.equal(result.sources.lingli.fetchedAt,day1);
    if (table==='zos_business_snapshots') assert.ok(!writes.some(x=>x.table==='zos_source_health' && x.rows[0].state==='synced'));
  });
}
