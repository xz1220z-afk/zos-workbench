import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sixSections} from '../src/app/industry-digest.mjs';
import {render} from '../src/app/views/intelligence-view.mjs';
const race={externalId:'public:local:1',title:'比赛将于12月20日开跑',publishedAt:'2026-12-15T10:00:00+08:00',area:'阳江',topic:'赛事获客',score:93,kind:'机会',relevantCompanies:['wanjia']};
const input={day:'2026-12-18',operating:true,items:[],watch:[race]};
test('deadline reminders retain the original watch classification and stop after the event',()=>{
 const m=sixSections(input);
 assert.equal(m.must[0].days,2); assert.equal(m.must[0].tracked,true);assert.equal(m.local.length,1);
 assert.equal(m.watch.length,1);assert.equal(m.all.length,1);
 for(const day of ['2026-12-16','2026-12-21'])assert.equal(sixSections({...input,day}).must.length,0);
 for(const title of ['活动取消，原定12月20日','12月20日或12月21日','日期待定'])assert.equal(sixSections({...input,watch:[{...race,title}]}).must.length,0);
 const next={...race,title:'演唱会明年1月1日举行',factSummary:'2027年1月1日',topic:'演出获客'};
 assert.equal(sixSections({...input,day:'2026-12-31',watch:[next]}).must[0].days,1);
});
test('exactly six sections with no fabricated approval and no display of hidden or pending stories',()=>{
 const el={};render(el,{dailyIndustry:input});
 assert.equal(el.innerHTML.match(/data-brief-section=/g).length,6);
 for(const marker of ['今日必看','同行动态','本地商机','经营风险','七日跟踪','老板决策','临期提醒'])assert.ok(el.innerHTML.includes(marker));
 const d={externalId:race.externalId,requiresCeoDecision:true,status:'open',question:'是否追加预算？',options:['是','否']};
 const cases=[d,{...d,status:'pending_resolution'},{...d,options:['是','是']},{...d,externalId:'unknown'},{...d,privacy:'private'}];
 assert.deepEqual(sixSections(input,cases).approval,[d]);
 assert.equal(sixSections({...input,awaiting:true},cases).all.length,0);
 assert.equal(sixSections({...input,watch:[{...race,status:'ignored'}]},cases).approval.length,0);
});
test('must read caps at three, keeps highest scores, and never promotes undated tracking by score alone',()=>{
 const items=[85,94,96,91,83].map(score=>({...race,externalId:String(score),topic:'评价申诉',kind:'风险',score}));
 const m=sixSections({...input,items,watch:[{...race,topic:'同行招生与试听',score:99}]});
 assert.deepEqual(m.must.map(x=>x.score),[96,94,91]);assert.equal(m.risk.length,5);assert.equal(m.peer.length,1);
});
test('explicit CEO scope reaches the linked edition, owner veto wins and unrelated decisions stay out',async()=>{
 const {partitionDecisions}=await import('../src/app/decision-center.mjs');
 const d={externalId:race.externalId,decisionScope:'ceo',status:'open',question:'是否增加场次？',options:['增加','维持']};
 const cases=[d,{...d,requiresCeoDecision:false},{...d,requiresCeoDecision:true,decisionScope:'owner'},{...d,externalId:'other'}];
 assert.deepEqual(sixSections(input,cases).approval,[d]);
 const el={};
 render(el,{dailyIndustry:input,decisionQueues:partitionDecisions(cases)});
 assert.equal(el.innerHTML.split(d.question).length,2);
});
