import assert from 'node:assert/strict';
import test from 'node:test';
import {industryDigest,digestHeadline,latestFeishuCapture} from '../src/app/industry-digest.mjs';
import {filterIntelligence} from '../src/app/intelligence-center.mjs';
import {render} from '../src/app/views/intelligence-view.mjs';
import {highlightModules} from '../src/app/views/dashboard-view.mjs';
const day='2026-12-16';
const time=h=>day+'T'+h+':00+08:00';
const item=(id,h,score=90)=>({externalId:id,sourceName:'行业',title:id==='recA'?'全国普通高校招生新闻':'婚礼跟拍合同交付期限调整 '+id,
  sourceUrl:'https://www.chinanews.com.cn/cul/'+encodeURIComponent(id),score,credibility:'high',
  factSummary:'一次测试',status:'candidate',publishedAt:time(h),relevantCompanies:['huahuo']});
const rows=[item('public:feed:1','04:30'),item('public:feed:a','07:30'),item('public:feed:b','07:31'),item('recA','05:00',74)];
const sources={intelligence_aihot:{state:'synced',count:2},intelligence_public:{state:'synced',count:1},
  intelligence_feishu:{state:'cached',count:128,latestCapturedAt:'2026-08-10T23:33:08Z'}};
const run=(h,overrides={})=>industryDigest({now:time(h),fetchedAt:time(h),sources,items:rows,...overrides});
test('ZOS generates an in-app preview, then a Beijing 07:30 cutoff without another job',()=>{
  const early=run('06:59'), issue=run('07:30'), noon=run('12:24');
  assert.deepEqual([early.preview,early.total,early.day],[true,1,day]);
  assert.match(digestHeadline(early),/晨报预览/);
  assert.deepEqual([noon.preview,noon.total,noon.day],[false,2,day]);
  assert.deepEqual(noon.items,issue.items);
  assert.equal(noon.items.some(x=>x.externalId==='public:feed:b'),false);
  assert.equal(noon.recentCount,3);
  assert.equal(noon.end,'2026-12-15T23:30:00.000Z');
  assert.equal(filterIntelligence(rows,{source:'channel:public'}).length,3);
  assert.equal(filterIntelligence(rows,{source:'channel:feishu'}).length,1);
});
test('one failed source does not suppress other recent verified submissions or imply full coverage',()=>{
  const partial=run('05:30',{sources:{...sources,intelligence_aihot:{state:'failed'}}});
  assert.equal(partial.incomplete,true);
  assert.equal(partial.total,1);
  assert.match(digestHeadline(partial),/部分来源/);
  for(const input of [{fetchedAt:time('01:01')},{state:'cached'},{sources:{}},{fetchedAt:time('11:02')}]){
    const stale=run('06:30',input);assert.equal(stale.historical,true);assert.match(digestHeadline(stale),/待核验/);
  }
  assert.equal(latestFeishuCapture(rows,sources),'2026-08-10T23:33:08.000Z');
});
test('morning shortcuts and confidential previews route to intelligence without enabling writes',()=>{
  const dailyIndustry=run('09:31');
  const emptyModel={dailyIndustry,runNow:time('09:31'),today:day,decisions:[],tasks:[],sources:{},calendar:[]};
  const html=highlightModules(emptyModel,[],[],false).brief;
  assert.match(html,/优先处理/);
  assert.doesNotMatch(html,/智能晨报/);
  assert.match(html,/industry-home-link.*data-page="intelligence"/);
  assert.match(html,/07:30 行业晨报 · 2 条精选/);
  const container={};
  render(container,{...emptyModel,intelligence:rows,intelligenceAll:rows,
    intelligenceSources:{...sources,intelligence_aihot:{state:'sampled',sampleCount:2,count:2}}});
  assert.match(container.innerHTML,/行业公开来源/);
  assert.match(container.innerHTML,/历史数据/);
  assert.match(container.innerHTML,/精选门槛 75 分/);
  assert.match(container.innerHTML,/channel:public/);
  assert.doesNotMatch(container.innerHTML,/data-intelligence-status|data-intelligence-task-draft/);
});

test('issue can reveal all selected items and date-only reporting never suggests an exact midnight',()=>{
  const latest=Array.from({length:8},(_,n)=>item('public:feed:'+n,'06:45',90-n));
  const dayOnly={...item('public:meituan:1','00:00'),tags:['仅标日期'],score:null};
  const all=[...latest,dayOnly];
  const daily=run('08:00',{items:all});
  assert.equal(daily.total,8);
  assert.equal(daily.items.length,6);
  assert.equal(daily.more.length,2);
  const el={};render(el,{dailyIndustry:daily,intelligence:all,intelligenceAll:all,
    runNow:time('08:00'),intelligenceSources:sources});
  assert.match(el.innerHTML,/8 条精选/);
  assert.equal(el.innerHTML.match(/aria-label="评分 /g)?.length,9);
  assert.doesNotMatch(el.innerHTML,/12\/16 00:00/);
});

test('07:15 cached refresh cannot act as the current edition; across days a boundary story appears once',()=>{
  assert.equal(run('07:30',{fetchedAt:time('07:15')}).historical,true);
  const pending=run('07:30',{edition:{state:'pending'}});
  assert.equal(digestHeadline(pending),'07:30 行业晨报待生成');
  assert.equal(digestHeadline(run('07:30',{edition:null})),'行业晨报生成状态待核验');
  const next='2026-12-17T07:30:00+08:00';
  const tomorrow=industryDigest({items:rows,now:next,fetchedAt:next,sources});
  assert.deepEqual(tomorrow.items.map(r=>r.externalId),['public:feed:b']);
  assert.equal(run('07:30').items.filter(r=>r.externalId==='public:feed:a').length,1);
});

test('a saved edition survives new arrivals but never brings back an ignored item or another day',()=>{
  const original=run('07:30');
  const edition={day,operating:true,state:'generated',generatedAt:time('07:31'),end:original.end,
    recentCount:original.recentCount,cards:original.items};
  const extra=item('public:feed:late','07:29',98);
  const withLate=run('18:00',{edition,state:'cached',fetchedAt:time('07:31'),items:[...rows,extra]});
  assert.equal(withLate.historical,false);
  assert.deepEqual(withLate.items,original.items);
  const card=original.items[0].externalId;
  const reviewed=rows.map(r=>r.externalId===card?{...r,status:'ignored'}:r);
  assert.equal(run('18:00',{edition,items:reviewed}).total,original.total-1);
  assert.equal(run('18:00',{edition:{...edition,day:'2026-12-15'}}).unavailable,true);
  assert.equal(run('18:00',{state:'authentication_required',edition}).historical,true);
  const el={};
  render(el,{dailyIndustry:withLate,intelligence:rows,intelligenceAll:rows,runNow:time('18:00'),intelligenceSources:sources});
  assert.match(el.innerHTML,/后台生成于/);
  assert.match(el.innerHTML,/07:30 行业晨报 · 2 条精选/);
});
