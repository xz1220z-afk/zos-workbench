import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSourceFacts } from '../src/app/source-evidence.mjs';
import { buildCalendar } from '../src/app/calendar-center.mjs';
import { queryAvailability } from '../src/app/availability-center.mjs';
import { extractHuahuoRecord } from '../src/huahuo-data.mjs';
import { renderCompanyOverviewHtml } from '../src/app/views/dashboard-view.mjs';
import { render as renderMobile } from '../src/app/views/mobile-view.mjs';

const clock = '2026-12-15T16:15:09.478Z';
const legacy = {
  source:'huahuo', contractVersion:'1.3', mode:'read_only', fetchedAt:clock,
  summary:{contractAmount:0, receivedAmount:100, outstandingAmount:0},
  records:[
    {id:'a', shootingDate:clock, updatedAt:clock, deliveryStatus:'待交付', revenueStatus:'待回款'},
    {id:'b', shootingDate:'1788537600000', updatedAt:'1788537600000'},
    {id:'c', shootingDate:'2026-09-05', stage:'已关闭'},
    {id:'d', shootingDate:'2026-09-05', projectName:'TEST-验收'},
  ],
};
test('old adapter defaults cannot create cash, day, status or update evidence', () => {
  const safe = normalizeSourceFacts('huahuo', legacy);
  assert.equal(safe.summary.outstandingAmount, null);
  assert.equal(safe.summary.contractAmount, null);
  assert.equal(safe.summary.receivedAmount, null);
  assert.equal(safe.summary.receiptLedgerAmount, 100);
  assert.equal(actualMetrics({huahuo:legacy})['huahuo.receivedAmount'].value,null);
  assert.equal(safe.records[0].shootingDate, null);
  assert.equal(safe.records[0].revenueStatus, '未提供');
  assert.equal(safe.records[0].deliveryStatus, '未提供');
  assert.equal(safe.records[1].updatedAt, null);
  assert.equal(safe.records[1].shootingDate, '2026-09-05');
  assert.equal(legacy.records[0].shootingDate, clock);
  assert.deepEqual(normalizeSourceFacts('huahuo', safe), safe);
  const events = buildCalendar({projects:safe.records});
  assert.deepEqual(events.map(e=>e.id), ['b']);
  assert.equal(events[0].allDay, true);
  assert.deepEqual(queryAvailability(safe.records,{date:'2026-09-05'}).assignments.map(a=>a.projectId), ['b']);
});
test('a verified project status and a real zero survive the compatibility path', () => {
  const facts=normalizeSourceFacts('huahuo',{...legacy, summary:{amountBasis:'project_matched',outstandingAmount:0,contractAmount:100},records:[{...legacy.records[0],statusEvidence:'source'}]});
  assert.equal(facts.records[0].revenueStatus,'待回款');
  assert.equal(facts.records[0].shootingDate,clock);
  assert.equal(facts.summary.outstandingAmount,0);
  assert.equal(extractHuahuoRecord({id:'t', projectName:'A'}).shootingDate,null);
  assert.equal(extractHuahuoRecord({id:'t', projectName:'A'}).deliveryStatus,'未提供');
  assert.equal(extractHuahuoRecord({id:'t', projectName:'A', 回款状态:'未提供'}).revenueStatus,'未提供');
});
test('a receipt needs current-period evidence and confirmed zero is distinct from missing',()=>{
  const facts={source:'lingli',contractVersion:'1.6',summary:{received:0,cost:null,grossProfit:null}};
  const old=normalizeSourceFacts('lingli',facts);
  assert.equal(old.summary.received,null);
  const verified=normalizeSourceFacts('lingli',{...facts,dataStatus:{currentMonthIncomeRows:1,period:'2026-12'}});
  assert.equal(verified.summary.received,0);
  assert.doesNotMatch(renderCompanyOverviewHtml({sources:{huahuo:legacy,lingli:facts}}), /¥0\.00/);
  assert.match(renderCompanyOverviewHtml({sources:{lingli:verified}}), /¥0\.00/);
});
test('mobile uses one agenda and preserves navigation even with an unverified calendar',()=>{
  const el={};
  renderMobile(el,{today:'2026-12-16',autoRefresh:{phase:'partial',succeeded:['sync'],failed:[{source:'calendar'}]}});
  assert.doesNotMatch(el.innerHTML,/mobile-quick-capture|今天暂无安排/);
  assert.match(el.innerHTML,/data-page="calendar"/);
});

import { latestWanjiaSnapshot, wanjiaMatchScope } from '../src/app/wanjia-ops-center.mjs';
import { actualMetrics } from '../src/app/targets.mjs';
test('matching scope requires evidence from the same export, not just a similar count', () => {
  const dataDate='2026-12-14', batch='day-batch';
  const exportCoverage={dataDate,batch,matched:2,total:3,paymentGmv:21.2,excludedPayment:1.1};
  const source={summary:{paymentGmv:0},dataStatus:{exportCoverage,state:'historical_snapshot',validation:'passed',latestRecordCount:2,dataDate},
    latestSnapshot:{dataDate,records:[1,2].map(i=>({dataDate,syncBatchId:batch,merchantId:String(i),paymentGmv:10.05}))}};
  assert.deepEqual(wanjiaMatchScope(source),{matched:2,total:3,excluded:1,excludedPayment:1.1});
  assert.equal(actualMetrics({wanjia:source})['wanjia.paymentGmv'].value,null);
  assert.match(renderCompanyOverviewHtml({sources:{wanjia:source}}),/匹配商户支付 GMV.*2 \/ 3 家/);
  exportCoverage.excludedPayment=8;
  assert.equal(wanjiaMatchScope(source).total,null);
  exportCoverage.excludedPayment=1.1;
  exportCoverage.batch='other';
  assert.equal(wanjiaMatchScope(source).total,null);
  source.latestSnapshot.records[0].syncBatchId='other';
  assert.equal(latestWanjiaSnapshot(source),null);
  source.latestSnapshot.records[0].syncBatchId=batch;
  source.latestSnapshot.records[0].merchantId='2';
  assert.equal(latestWanjiaSnapshot(source),null);
});

import { renderCalendarHtml } from '../src/app/views/calendar-view.mjs';
test('an event in a different month cannot hide a pending external range in any calendar view',()=>{
  for(const calendarView of ['day','week','month','list']){
    const opts={calendarView, calendarAnchor:'2026-12-16',calendar:[{id:'earlier',title:'曾经',startAt:'2026-08-01T03:00:00Z'}]};
    assert.match(renderCalendarHtml({...opts,externalCalendarState:'authentication_required'}),/外部日程尚未核实/);
    assert.match(renderCalendarHtml({...opts,externalCalendarState:'synced'}),/当前时间范围没有日程/);
  }
});
test('verified zero ledger and contract can coexist with an unknown receivable',()=>{
  const summary={receivedAmount:0,contractAmount:0,outstandingAmount:null,amountBasis:'unverified'};
  assert.deepEqual(normalizeSourceFacts('huahuo',{summary,contractVersion:'1.3'}).summary,summary);
});
test('an invalidated Wanjia snapshot cannot fall through to the summary total',()=>{
  const dataDate='2026-12-16';
  const wanjia={dataStatus:{dataDate,validation:'passed',state:'realtime_validated',latestRecordCount:2},
    summary:{paymentGmv:400},latestSnapshot:{dataDate,records:[{dataDate,paymentGmv:400}]}};
  assert.doesNotMatch(renderCompanyOverviewHtml({today:dataDate,sources:{wanjia}}),/¥400/);
  wanjia.latestSnapshot.records.push({dataDate,paymentGmv:false});
  assert.doesNotMatch(renderCompanyOverviewHtml({today:dataDate,sources:{wanjia}}),/¥400/);
});
