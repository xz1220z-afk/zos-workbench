import assert from 'node:assert/strict';
import test from 'node:test';
import {buildTrend,readTrend} from '../src/app/executive-trends.mjs';
import {renderExecutive} from '../src/app/executive-view.mjs';
import {render} from '../src/app/views/decision-view.mjs';

const today='2026-12-23',metric='huahuo.activeProjects';
const row=(captured_on,metric_value,contract_version='2')=>({captured_on,metric_value,contract_version,source:'huahuo',metric_key:metric});
const finalPoint=rows=>buildTrend({metric,today,rows}).points.at(-1);

test('daily comparisons use exact dates beyond the chart, including last year only when available',()=>{
  const rows=[row(today,6),row('2026-12-22',4),row('2026-12-16',3),row('2025-12-23',0)];
  assert.deepEqual(finalPoint(rows).comparisons.map(c=>[c.baseline,c.delta,c.percent]),[
    ['2026-12-22',2,50],['2026-12-16',3,100],['2025-12-23',6,null]]);
  const view=renderExecutive({today},{pane:'history',period:'week',metric,rows,trendState:'ready'});
  assert.match(view,/上周同日 2026-12-16.*100%/);
  assert.match(view,/去年同日 2025-12-23.*基数不为正/);
  assert.doesNotMatch(view,/Infinity|NaN/);
});
test('no substitute dates, contract mixing, or conflicting duplicates',()=>{
  const rows=[row(today,2),row('2026-12-22',7,'1'),row('2026-12-17',1),row('2026-12-16',3),row('2026-12-16',4)];
  const point=finalPoint(rows);
  assert.deepEqual(point.comparisons.map(c=>c.delta),[null,null]);
  assert.match(point.comparisons[0].reason,/口径/);
  assert.match(point.comparisons[1].reason,/缺少/);
  assert.equal(buildTrend({metric,today,rows}).change,null);
});
test('matched snapshots use transaction date, not capture date',()=>{
  const metric='wanjia.matchedPaymentGmv';
  const rows=[today,'2026-12-16'].map((day,i)=>({...row(day,i?200:100,'matched-d1.v1'),metric_key:metric,source:'wanjia'}));
  const point=buildTrend({metric,today,rows}).points.at(-1);
  assert.equal(point.date,'2026-12-22');
  assert.equal(point.comparisons[1].baseline,'2026-12-15');
  assert.equal(point.comparisons[1].percent,-50);
});
test('snapshot request bounds include the six-month chart and last year comparisons',async()=>{
  await readTrend({metric,today,owner:'owner',token:'test',anonKey:'test',base:'https://example.test',request:async(url,opts)=>{
    assert.equal(opts.method,'GET');
    const [start,end]=url.searchParams.getAll('captured_on');
    assert.ok(start<='gte.2025-07-01');
    assert.equal(end,'lte.'+today);
    return [];
  }});
});
test('decision ownership, due date and result are read-only, escaped, and independent of approval',()=>{
  const out={}, item={id:'a',source:'huahuo',owner:'<负责人>',dueAt:'2026-12-22T19:00:00Z',status:'approved',decisionNote:'同意'};
  const before=structuredClone(item);
  render(out,{decisions:[item]});
  assert.match(out.innerHTML,/&lt;负责人&gt;/);
  assert.match(out.innerHTML,/2026-12-23/);
  assert.match(out.innerHTML,/暂无回报/);
  assert.match(out.innerHTML,/采纳建议不代表已执行/);
  assert.deepEqual(item,before);
});

test('matched detail uses true business dates even for late receipts and compares to D-1',async()=>{
  const key='wanjia.matchedPaymentGmv';
  const rows=await readTrend({metric:key,today,owner:'owner',token:'test',anonKey:'test',base:'https://example.test',request:async url=>{
    assert.equal(url.pathname,'/rest/v1/zos_wanjia_daily_trends');
    assert.equal(url.searchParams.get('user_id'),'eq.owner');
    assert.equal(url.searchParams.getAll('business_date')[1],'lte.2026-12-22');
    return [15,16,17].map((d,i)=>({source:'wanjia',metric_key:key,business_date:'2026-12-'+d,
      captured_on:i?'2026-12-18':today,metric_value:100+i,contract_version:i===2?'matched-d1.v1':'matched-detail.v1'}));
  }});
  const t=buildTrend({metric:key,today,rows});
  assert.deepEqual(t.points.filter(p=>p.date).map(p=>p.value),[100,101,102]);
  assert.equal(t.points.find(p=>p.value===100).captured,today);
  assert.equal(t.points.find(p=>p.value===102).comparisons[0].delta,1);
  assert.equal(buildTrend({metric:key,today,rows:[{...rows[0],business_date:null}]}).available,0);
});
