import test from 'node:test';
import assert from 'node:assert/strict';
import { operatingFigures, companyRows, operatingRisks, beijingDay } from '../src/app/executive-facts.mjs';
import { buildAlerts } from '../src/app/studio-alerts.mjs';
import { buildTrend, trendWindow, readTrend } from '../src/app/executive-trends.mjs';
import { executiveSummary, analysisRequest } from '../src/app/executive-report.mjs';

const today = '2026-12-19', runNow = today+'T12:01:00+08:00';
function fixture() {
  const dataDate='2026-12-18';
  const records=[{merchantId:'001',dataDate,merchantName:'示例商户',syncBatchId:'B',paymentGmv:88.5},
    {merchantId:'002',dataDate,merchantName:'另一家',syncBatchId:'B',paymentGmv:0}];
  return {today,runNow,online:true,projects:[],tasks:[],agentRuns:[],decisions:[],sources:{
    wanjia:{records:{records:[]},summary:{paymentGmv:666},fetchedAt:runNow,
      latestSnapshot:{dataDate,records},dataStatus:{state:'historical_snapshot',dataDate,validation:'passed',latestRecordCount:2}},
    huahuo:{fetchedAt:runNow,summary:{amountBasis:'unverified',outstandingAmount:0,activeProjects:2},records:{records:[
      {id:'p',projectName:'晚场',stage:'制作',shootingDate:'2026-11-10',clientName:'隐私姓名'},
      {id:'x',projectName:'测试项目',deliveryDueDate:'2026-12-01'}]}},
    lingli:{summary:{received:0},dataStatus:{dataDate:'2026-07-16',currentMonthIncomeRows:0},fetchedAt:runNow},
  }};
}
test('most recent confirmed matched cohort wins, missing financial evidence never becomes zero',()=>{
  const m=fixture();
  const [w,h,l]=operatingFigures(m);
  assert.equal(w.value,88.5);assert.equal(w.date,'2026-12-18');
  assert.equal(w.readAt,runNow);assert.equal(w.count,2);
  assert.equal(h.value,null);assert.equal(l.value,null);
  assert.equal(companyRows(m,'huahuo').length,1);
  assert.equal(companyRows(m,'wanjia').length,2);
  m.sources.wanjia.latestSnapshot.records[1].syncBatchId='other';
  assert.equal(operatingFigures(m)[0].value,null);
  assert.deepEqual(companyRows(m,'wanjia'),[]);
  m.sources.lingli.dataStatus={dataDate:today,currentMonthIncomeRows:1};
  assert.equal(operatingFigures(m)[2].value,0);
  m.online=false;
  assert.ok(operatingFigures(m).every(x=>x.value===null));
  assert.deepEqual(companyRows(m,'huahuo'),[]);
});
test('deadlines use explicit delivery dates, never infer delay from shooting date or missing status',()=>{
  const m=fixture();
  m.projects=[{id:'p1',title:'过期项目',dueDate:'2026-12-18',status:'active'},
    {id:'p2',title:'已完工',deadline:'2026-09-01',status:'completed'},
    {id:'p3',title:'未来',deadline:'2026-12-19T10:00:00Z',status:'active'},
    {id:'p4',title:'私事',dueDate:'2026-12-15',privacy:'private',status:'active'}];
  m.sources.huahuo.records.records.push({id:'x1',projectName:'外景',stage:'制作中',deliveryDueDate:'2026-12-16',deliveryStatus:'待交付'});
  assert.deepEqual(operatingRisks(m).map(i=>i.title).sort(),['外景','过期项目'].map(t=>'项目逾期 · '+t).sort());
  assert.equal(buildAlerts(m).items.filter(i=>i.category==='business').length,2);
  m.sources.huahuo.records.records.at(-1).deliveryStatus='已交付';
  assert.equal(operatingRisks(m).length,1);
  assert.equal(beijingDay('2026-12-18T16:01:00Z'),today);
  for(const v of [null,0,'2026-02-30','not-a-date'])assert.equal(beijingDay(v),null);
});
test('inactive merchant watch requires recent validated consecutive daily increments for exactly the same merchant',()=>{
  const m=fixture(), w=m.sources.wanjia;
  const rows=[15,16,17,18].map((n,i)=>({sourceKind:'daily_increment',businessDate:'2026-12-'+n,merchantId:'002',paymentGmv:i?0:100}));
  w.history={availability:{state:'validated'},rows};
  assert.equal(operatingRisks(m).length,1);
  assert.match(operatingRisks(m)[0].title,/动销中断/);
  for(const change of [x=>x.pop(),x=>x.push(x[0]),x=>x[2].paymentGmv=null,x=>x[2].merchantId='001',x=>x[0].sourceKind='period_snapshot']) {
    w.history.rows=structuredClone(rows);change(w.history.rows);
    assert.equal(operatingRisks(m).length,0);
  }
  w.history.rows=rows;w.history.availability.state='pending';
  assert.equal(operatingRisks(m).length,0);
});
test('week/month points keep only last observation, gaps remain blank and future or conflicting observations never count',()=>{
  const metric='huahuo.activeProjects';
  const point=(date,value)=>({source:'huahuo',metric_key:metric,captured_on:date,metric_value:value});
  const rows=[point('2026-12-02',3),point('2026-12-14',3),point('2026-12-16',6),point('2026-12-19',0),
    point('2026-12-20',9),point('2026-12-17',1),point('2026-12-17',2),point('2026-12-18',null),
    {...point('2026-12-18',3),source:'wanjia'}];
  const day=buildTrend({today,metric,rows,period:'day'});
  assert.deepEqual(day.points.map(p=>p.value),[null,3,null,6,null,null,0]);
  assert.equal(day.change,null);
  const week=buildTrend({today,metric,rows,period:'week'});
  assert.equal(week.points.at(-1).start,'2026-12-14');
  assert.equal(week.points.at(-1).value,0);
  assert.equal(week.points.at(-1).count,3);
  const month=buildTrend({today,metric,rows,period:'month'});
  assert.equal(month.points.at(-1).value,0);
  assert.equal(month.points.at(-1).count,4);
  assert.equal(trendWindow('2027-01-01','week').at(-1).start,'2026-12-28');
  assert.equal(trendWindow('2024-03-02','day').at(-3).start,'2024-02-29');
});
test('trend read is bounded, authenticated and owner scoped, without record details or mutations',async()=>{
  let sent;
  const input={base:'https://example.test',owner:'me',anonKey:'public',token:'session',today,metric:'huahuo.activeProjects',
    request:async(url,options)=>{sent={url,options};return [];}};
  await readTrend(input);
  assert.equal(sent.options.method,'GET');
  assert.equal(sent.options.cache,'no-store');
  assert.equal(sent.url.searchParams.get('user_id'),'eq.me');
  assert.equal(sent.url.searchParams.get('metric_key'),'eq.huahuo.activeProjects');
  assert.equal(sent.url.searchParams.get('select'),'source,metric_key,metric_value,captured_on,contract_version');
  assert.equal(sent.options.headers.Authorization,'Bearer session');
  assert.ok(!String(sent.url).includes('session'));
  for(const patch of [{owner:''},{token:''},{metric:'__proto__'},{today:'2026-02-30'}]){
    sent=null;await assert.rejects(readTrend({...input,...patch}));assert.equal(sent,null);
  }
});
test('daily brief uses explicit Beijing completion evidence and AI receives an aggregate allowlist only',()=>{
  const m=fixture();
  m.tasks=[{id:'a',title:'昨日成果',status:'done',completedAt:'2026-12-17T16:01:00Z'},
    {id:'b',title:'没有完成时间',status:'done',updatedAt:'2026-12-18T01:30:00Z'},
    {id:'c',title:'私事',privacy:'private',status:'done',completedAt:'2026-12-18T02:00:00Z'}];
  m.decisions=[{id:'a',title:'内部事项',status:'open',decisionScope:'ceo'}];
  const report=executiveSummary(m);
  assert.deepEqual(report.done.map(item=>item.title),['昨日成果']);
  assert.equal(report.yesterday,'2026-12-18');
  const req=analysisRequest(m);
  assert.equal(req.mode,'command');assert.equal(req.command.riskLevel,'L0');
  assert.match(req.question,/88\.5/);assert.ok(req.question.length<=1200);
  assert.doesNotMatch(JSON.stringify(req),/内部事项|隐私姓名|昨日成果|私事|666|示例商户|晚场|另一家/);
  assert.equal(analysisRequest({...m,online:false}),null);
});
test('REST decimal strings are valid observations, blank and loosely parsed values never turn into zero',()=>{
  const metric='wanjia.paymentGmv';
  const rows=['0.00','24.30','0xff','1,00','','99元',false].map((metric_value,i)=>({
    metric_value,metric_key:metric,source:'wanjia',captured_on:'2026-12-'+(13+i),contract_version:'1.4'}));
  assert.deepEqual(buildTrend({today,metric,rows}).points.map(p=>p.value),[0,24.3,null,null,null,null,null]);
  const old=[{metric_value:'0',metric_key:'huahuo.outstandingAmount',source:'huahuo',captured_on:today,contract_version:'1.3'}];
  assert.equal(buildTrend({today,metric:'huahuo.outstandingAmount',rows:old}).available,0);
  assert.equal(buildTrend({today,metric,rows:rows.map(r=>({...r,contract_version:'1.3'}))}).points[0].value,null);
});
test('ERP high-risk labels are one review group, never evidence of churn, and disappear when the batch expires',()=>{
  const m=fixture();
  const w=m.sources.wanjia;
  for (const r of w.latestSnapshot.records) r.riskLevel='高';
  let items=operatingRisks(m);
  assert.equal(items.length,1);
  assert.equal(items[0].id,'merchant-flags');
  assert.equal(items[0].severity,'waiting');
  assert.match(items[0].title,/2 家/);
  assert.ok(!items[0].title.includes('流失'));
  w.latestSnapshot.records[0].anomalyFlag='正常';
  assert.match(operatingRisks(m)[0].title,/1 家/);
  assert.equal(operatingRisks({...m,today:'2026-12-20'}).length,0);
  assert.deepEqual(operatingRisks({...m,online:false}),[]);
  assert.equal(buildAlerts(m).verified.business,false);
});

test('delivery coverage counts auditable open projects, distinguishes unknown from an empty list',async()=>{
  const {deliveryWatch,isWork}=await import('../src/app/executive-facts.mjs');
  assert.equal(isWork(null),false);
  const m=fixture();
  assert.deepEqual(deliveryWatch(m),{total:1,covered:0,unresolved:null,complete:false});
  m.sources.huahuo.records.records[0].deliveryDueDate='2026-12-20';
  m.sources.huahuo.records.records.push({id:'closed',stage:'已关闭',deliveryDueDate:'2026-10-01'});
  m.sources.huahuo.dataStatus={deliveryCoverage:{unresolved:1}};
  assert.deepEqual(deliveryWatch(m),{total:1,covered:1,unresolved:1,complete:false});
  m.sources.huahuo.dataStatus.deliveryCoverage.unresolved=0;
  assert.equal(deliveryWatch(m).complete,true);
  assert.equal(deliveryWatch({...m,online:false}).total,null);
});
test('a new batch invalidates a detail view and draft approvals never count as finished work',async()=>{
  const {renderExecutive}=await import('../src/app/executive-view.mjs');
  const {companyBatch}=await import('../src/app/executive-facts.mjs');
  const model=fixture();
  model.agentRuns=[{id:'draft',objective:'草稿未执行',status:'completed',approval:{scope:'draft_only'},completedAt:'2026-12-18T16:45:00+08:00'}];
  assert.deepEqual(executiveSummary(model).done,[]);
  const state={pane:'company',company:'wanjia',batch:companyBatch(model,'wanjia'),record:'001'};
  assert.match(renderExecutive(model,state),/示例商户/);
  for (const r of model.sources.wanjia.latestSnapshot.records) r.syncBatchId='C';
  assert.match(renderExecutive(model,state),/批次已更新/);
  assert.doesNotMatch(renderExecutive(model,state),/示例商户/);
});
test('selected period compares against the adjacent period only, preserving gaps',async()=>{
  const {renderExecutive}=await import('../src/app/executive-view.mjs');
  const m=fixture(),metric='huahuo.activeProjects';
  const rows=[['2026-08-19',6],['2026-09-09',4],['2026-11-08',2],['2026-12-02',10]]
    .map(([captured_on,metric_value])=>({source:'huahuo',metric_key:metric,captured_on,metric_value}));
  const base={pane:'history',period:'month',metric,rows,trendState:'ready'};
  const view=selected=>renderExecutive(m,{...base,selected});
  assert.match(view('2026-09-01'),/9月较8月.*-2/);
  assert.match(view('2026-12-01'),/12月较11月.*\+8/);
  assert.doesNotMatch(view('2026-11-01'),/末次观察相差/);
});
test('guidance for fully active merchants must not suggest contacting an inactive merchant',async()=>{
  const {analyzeOperating}=await import('../src/app/executive-report.mjs');
  const m=fixture();
  m.sources.wanjia.latestSnapshot.records[1].paymentGmv=50;
  assert.match(analyzeOperating(m)[0].fact,/100\.0%/);
  assert.doesNotMatch(analyzeOperating(m)[0].advice,/先核对未动销/);
});
test('matched D-1 metrics keep separate keys, use true capture dates and plot the prior business day only',async()=>{
  const {createOperatingLoop}=await import('../src/app/operating-loop.mjs');
  const {actualMetrics}=await import('../src/app/targets.mjs');
  const m=fixture(),w=m.sources.wanjia;
  w.health={recordCount:2,lastSuccessAt:runNow};
  w.dataStatus.singleDay=true;
  w.latestSnapshot.records[0].redeemedGmv=0.19;
  w.latestSnapshot.records[1].redeemedGmv=0.10;
  const saved=[];
  const loop=createOperatingLoop({userId:'demo',deviceId:'test',now:()=>runNow,approvalClient:{},
    saveSnapshots:async rows=>saved.push(...rows),refreshBusiness:async s=>m.sources[s]});
  await loop.refresh('wanjia');
  const key='wanjia.matchedPaymentGmv';
  assert.equal(actualMetrics(m.sources)['wanjia.paymentGmv'].value,null);
  assert.deepEqual(saved.map(r=>r.metricKey).sort(),['wanjia.matchedActiveMerchants',key,'wanjia.matchedRedeemedGmv']);
  assert.ok(saved.every(row=>row.source==='wanjia' && row.capturedOn===today && row.contractVersion==='matched-d1.v1'));
  assert.doesNotMatch(JSON.stringify(saved),/示例商户|另一家|merchantId|syncBatchId/);
  assert.equal(saved.find(r=>r.metricKey==='wanjia.matchedRedeemedGmv').value,0.29);
  const rows=saved.map(r=>({source:r.source,metric_key:r.metricKey,metric_value:r.value,captured_on:r.capturedOn,contract_version:r.contractVersion}));
  const series=buildTrend({today,metric:key,rows});
  assert.equal(series.points.at(-1).start,'2026-12-18');
  assert.equal(series.points.at(-1).value,88.5);
  assert.equal(series.points.at(-1).captured,today);
  assert.equal(buildTrend({today,metric:key,rows:rows.map(row=>({...row,contract_version:'1.4'}))}).available,0);
  assert.equal(buildTrend({today,metric:'wanjia.paymentGmv',rows}).available,0);
  saved.length=0;w.dataStatus.singleDay=false;
  await loop.refresh('wanjia');
  assert.equal(saved.length,0);
  w.dataStatus.singleDay=true;w.latestSnapshot.records[0].paymentGmv=null;
  await loop.refresh('wanjia');
  assert.equal(saved.length,0);
});
test('browser trend reads renew the current owner token, stop after cancellation, and never transfer a session to another origin',async()=>{
  const {createBrowserOperatingRuntime}=await import('../src/app/browser-runtime.mjs');
  const calls=[];
  let token='start';
  const runtime=await createBrowserOperatingRuntime({
    storage:{getItem:key=>key==='zos_supabase_config'?JSON.stringify({url:'https://unit.invalid',anonKey:'example'}):null},
    store:{load:()=>({collections:{tasks:[],decisions:[],targets:[],inbox:[]},tombstones:[]}),loadBaseRevisions:()=>({}),saveBaseRevisions(){},replaceSnapshot(){}},
    deviceId:'fixture',ownerUserId:'account',ownerAccessToken:async()=>token,
    fetchImpl:async(url,options)=>{
      calls.push({url:new URL(url),options});
      return Response.json([]);
    },
  });
  const args={today,metric:'wanjia.matchedActiveMerchants'};
  await runtime.loadExecutiveTrend(args);
  token='renewed';await runtime.loadExecutiveTrend(args);
  assert.deepEqual(calls.map(call=>call.options.headers.Authorization),['Bearer start','Bearer renewed']);
  for(const {url,options} of calls) {
    assert.equal(url.searchParams.get('user_id'),'eq.account');
    assert.equal(url.origin,'https://unit.invalid');
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.ok(options.signal instanceof AbortSignal);
  }
  const controller=new AbortController();controller.abort();
  await assert.rejects(runtime.loadExecutiveTrend({...args,signal:controller.signal}));
  assert.equal(calls.length,2);
});
