import test from 'node:test';
import assert from 'node:assert/strict';
import { sixSections, digestHeadline, industryDigest } from '../src/app/industry-digest.mjs';
import { render as intel } from '../src/app/views/intelligence-view.mjs';
import { highlightModules } from '../src/app/views/dashboard-view.mjs';
const item={externalId:'public:demo',title:'12月20日举行',publishedAt:'2026-12-15T10:00:00+08:00',area:'阳江',topic:'赛事获客',score:93,relevantCompanies:['wanjia']};
const other=Array.from({length:10},(_,i)=>({...item,externalId:'public:watch'+i,topic:'同行招生与试听'}));
const today={day:'2026-12-20',generatedAt:'2026-12-20T07:30:10+08:00',operating:true,items:[],total:0,watch:[...other,item]};
const html=(d,mobile=false)=>highlightModules({dailyIndustry:d,mustRead:sixSections(d).must,runNow:'2026-12-20T08:49:00+08:00',today:d.day,decisions:[],tasks:[],sources:{},calendar:[]},[],[],false,mobile).brief;
for(const mobile of [true,false])test('shared morning label across home + detail '+mobile,()=>{
 const el={};intel(el,{dailyIndustry:today});
 for (const page of [html(today,mobile),el.innerHTML]){
  assert.match(page,/07:30 行业晨报 · 临期提醒 1 条/);
  assert.doesNotMatch(page,/暂无达标情报|必看 0 条|11 条精选|0 条精选/);
 }
 assert.match(el.innerHTML,/近 7 日跟踪 11 条/);
 assert.match(el.innerHTML,/本期无新增精选/);
 assert.match(el.innerHTML,/提醒来自七日跟踪/);
});
test('fresh count stays separate from a tracked deadline',()=>{
 const d={...today,total:1,items:[{...item,topic:'同行招生与试听',externalId:'public:new',score:86}]};
 assert.match(digestHeadline(d),/1 条精选 · 必看 2 条/);
 assert.equal(sixSections(d).must.filter(i=>i.tracked).length,1);
});
test('standalone watch list never counts as fresh',()=>{
 const d={...today,watch:other};
 assert.match(digestHeadline(d),/跟踪 10 条/);assert.doesNotMatch(digestHeadline(d),/必看|临期/);
 assert.match(digestHeadline({...today,watch:[]}),/暂无新增精选/);
});
test('ignore expired, hidden and cancelled reminders',()=>{
 for(const m of [{privacy:'private'},{status:'ignored'},{deletedAt:'2026-12-19'},{title:'原定12月20日的活动取消'},{title:'12月18日举行'}]){
  assert.doesNotMatch(digestHeadline({...today,watch:[{...item,...m}]}),/临期|必看/);
 }
});
test('pending and obsolete do not expose a count',()=>{
 for(const k of ['historical','unavailable','awaiting']) assert.doesNotMatch(html({...today,[k]:true}),/临期|必看 \d+ 条/);
});
test('partial edition stays explicit even with a tracked reminder',()=>{
 const d={...today,incomplete:true};
 assert.match(digestHeadline(d),/部分来源待核验/);assert.doesNotMatch(digestHeadline(d),/暂无|0 条精选/);
 const el={};intel(el,{dailyIndustry:d});assert.doesNotMatch(el.innerHTML,/0 条精选|本期无新增精选/);
});
test('an older pending record cannot claim a delay while the app refreshes',()=>{
 const d=industryDigest({items:[],now:'2026-12-20T08:48:00+08:00',fetchedAt:'2026-12-20T02:45:00+08:00',edition:{state:'pending'},refreshing:true});
 assert.equal(digestHeadline(d),'正在核对今日晨报');
 assert.equal(digestHeadline({...d,refreshing:false}),'07:30 行业晨报待生成');
});
import {render as mobileRender} from '../src/app/views/mobile-view.mjs';
import {render as deskRender} from '../src/app/views/dashboard-view.mjs';
function modelFor(d){
 return {dailyIndustry:d,mustRead:sixSections(d).must,runNow:'2026-12-20T08:49:00+08:00',today:d.day,decisions:[],tasks:[],sources:{},calendar:[]};
}
for (const key of ['historical','unavailable','awaiting','incomplete','preview']) {
 test('no zero count on unverified phone and desktop '+key,()=>{
  const model=modelFor({...today,[key]:true,watch:[]});
  const phone={},desk={};mobileRender(phone,model);deskRender(desk,model);
  const detail=phone.innerHTML.match(/<details id="mobile-target-gaps".*?<\/details>/s)?.[0];
  assert.match(detail,/待核验/);assert.doesNotMatch(detail,/今日必看 0 条|当前没有需要处理的事项/);
  assert.match(desk.innerHTML,/<span>行业情报<\/span><strong>待核验<\/strong>/);
 })
}
test('one reminder stays visible in folded mobile details',()=>{
 const phone={};mobileRender(phone,modelFor(today));
 const detail=phone.innerHTML.match(/<details id="mobile-target-gaps".*?<\/details>/s)?.[0];
 assert.match(detail,/临期提醒 1 条/);assert.match(detail,/今日必看 1 条/);
});
test('lead does not repeat as other selected content',()=>{
 const el={};const lead={...item,externalId:'public:lead',topic:'综合',title:'首条精选的实例'};
 intel(el,{dailyIndustry:{...today,total:1,items:[lead],watch:[]}});
 assert.equal(el.innerHTML.split(lead.title).length,2);
});
