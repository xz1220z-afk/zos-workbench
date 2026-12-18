import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAlerts, renderAlerts } from '../src/app/studio-alerts.mjs';
import { render as renderTasks } from '../src/app/views/task-view.mjs';

const today = '2026-12-16';
const runNow = '2026-12-16T10:00:00+08:00';
const earlier = '2026-12-16T09:54:00+08:00';
const succeeded = ['sync', 'projects', 'calendar', 'intelligence', 'wanjia', 'huahuo', 'lingli'];
const autoRefresh = { phase: 'idle', lastAttemptAt: earlier, lastSuccessAt: runNow, succeeded, failed: [] };
const task = { id: 'task1', status: 'todo', title: '过期任务', dueDate: '2026-12-14' };
const run = { id: 'run1', agentId: 'DEMO', title: '检查报表', updatedAt: earlier, status: 'failed' };
const base = { today, runNow, autoRefresh, tasks: [], agentRuns: [{ ...run, status: 'completed' }] };
const partial = (source, safeCode) => ({...autoRefresh, phase: 'partial', succeeded: succeeded.filter(key => key !== source),
  failed: [{ source, safeCode }] });

test('no records is not a clean bill of health, and archived or unconfirmed activity is not a failure', () => {
  assert.equal(buildAlerts({}).known, false);
  assert.match(renderAlerts({}), /待核验/);
  assert.doesNotMatch(renderAlerts({}), /<span>0<\/span>|未发现异常/);
  const unsupported = { ...base, agentRuns: [{ ...run, archivedAt: earlier }], reminderScheduleState: 'disabled' };
  assert.equal(buildAlerts(unsupported).total, 0);
  assert.equal(buildAlerts(unsupported).known, false);
  assert.equal(buildAlerts(base).known, true);
  assert.match(renderAlerts(base), /未发现异常/);
});

test('one offline or login issue suppresses cascading errors, a working business endpoint trumps a false Edge signal', () => {
  const offline = { ...base, online: false, autoRefresh: {...partial('all', 'refresh_failed'), phase:'offline'},
    health:[{source:'wanjia',state:'failed'}], reliability:{ phase:'offline',pendingUploads: 2 } };
  assert.deepEqual(buildAlerts(offline).items.map(item=>item.id), ['offline']);
  const denied = { ...base, autoRefresh: {phase:'partial', failed: ['all','calendar','sync'].map(source=>({source,safeCode:'authentication_required'}))} };
  assert.deepEqual(buildAlerts(denied).items.map(item=>item.id), ['session']);
  assert.match(renderAlerts(denied), /data-page="settings"/);
  assert.equal(buildAlerts({...base, online:false}).total, 0);
  assert.deepEqual(buildAlerts({...base, online:false,autoRefresh:partial('intelligence','source_cached')}).items.map(item=>item.id),['source-intelligence']);
});

test('source health, status, and poll failures collapse into one row with a safe explanation', () => {
  const model = { ...base, autoRefresh:partial('wanjia','source_validation_failed'),
    health:[{source:'wanjia',state:'failed',safeCode:'internal_messages_should_never_leak'}],
    sources:{wanjia:{dataStatus:{state:'validation_failed'}}} };
  assert.equal(buildAlerts(model).counts.data,1);
  const html = renderAlerts(model);
  assert.match(html,/万嘉 ERP · 校验未通过/);
  assert.match(html,/data-alert-section="studio-sources"/);
  assert.doesNotMatch(html,/internal_messages_should_never_leak/);
  assert.doesNotMatch(renderAlerts({...base,autoRefresh:partial('projects','<raw-token>')}),/raw-token/);
  assert.match(renderAlerts({...base,autoRefresh:partial('intelligence','preview_excluded')}),/快照未载入/);
  assert.equal(buildAlerts({...base,autoRefresh:partial('calendar','source_cached')}).critical,0);
});

test('successful manual reread clears a prior failure, not vice versa', () => {
  const model = { ...base, autoRefresh:partial('wanjia','source_timeout') };
  const success = {source:'wanjia',state:'synced',checkedAt:runNow,lastSuccessAt:runNow};
  const prior = {source:'wanjia',state:'failed',checkedAt:earlier};
  assert.equal(buildAlerts({...model,health:[success,prior]}).total,0);
  assert.equal(buildAlerts({...model,health:[{...success,lastSuccessAt:earlier}]}).total,1);
  assert.equal(buildAlerts({...base,health:[prior]}).total,0);
  assert.equal(buildAlerts({...model,autoRefresh:{...model.autoRefresh,phase:'refreshing'}}).total,0);
  assert.match(renderAlerts({...model,autoRefresh:{...model.autoRefresh,phase:'refreshing'}}),/正在更新/);
});

test('sync conflict count and retries have independent evidence and do not double count the failed poll', () => {
  const conflict = { ...base, autoRefresh:partial('sync','sync_conflict'), syncConflicts:[{id:'s1'},{id:'s2'}], reliability:{conflicts:2,pendingUploads:2} };
  assert.equal(buildAlerts(conflict).total,1);
  assert.equal(buildAlerts({...base,syncConflicts:[{id:'s2',status:'resolved'}]}).total,0);
  assert.equal(buildAlerts({...base,reliability:{phase:'needs-attention'}}).items[0].id,'conflict');
  assert.match(renderAlerts(conflict),/2 条记录/);
  assert.match(renderAlerts(conflict),/data-alert-section="studio-sync"/);
  assert.equal(buildAlerts({...conflict,syncConflicts:[],reliability:{phase:'conflict-resolved'}}).total,0);
  const retry = buildAlerts({...base,autoRefresh:partial('sync','refresh_failed'),reliability:{phase:'retry-wait', pendingUploads:1}});
  assert.equal(retry.total,1);
  assert.equal(retry.waiting,1);
  assert.equal(retry.items[0].id,'sync-retry');
});

test('task quick filter and alerts agree on Beijing dates, current time, completed tasks, date-only and invalid deadlines', () => {
  const tasks = [
    task,
    { ...task,id:'past',title:'今日已过时限',dueAt:'2026-12-16T01:59:00Z' },
    { ...task,id:'local',title:'今日九点',dueAt:'2026-12-16T09:00' },
    { ...task,id:'exact',title:'恰好到点',dueAt:'2026-12-16T10:00' },
    { ...task,id:'future',title:'今天稍后',dueAt:'2026-12-16T11:00' },
    { ...task,id:'date',title:'今日截止',dueDate:today },
    { ...task,id:'all',title:'全天任务',allDay:true,dueAt:'2026-12-16T00:00' },
    { ...task,id:'done',title:'已完成任务',status:'completed' },
    { ...task,id:'delete',title:'已删除任务',deletedAt:earlier },
    { ...task,id:'invalid',title:'无效日期',dueAt:'2026-02-30' },
  ];
  const model = {...base,tasks};
  const result = buildAlerts(model);
  assert.deepEqual(result.items.map(item=>item.taskId),['task1','past','local']);
  assert.match(result.items[0].detail,/逾期 2 天/);
  assert.match(result.items[1].detail,/09:59/);
  const node = {innerHTML:''};
  renderTasks(node,{...model,taskQuickFilter:'overdue'});
  assert.deepEqual([...node.innerHTML.matchAll(/data-task-id="([^"]+)"/g)].map(match=>match[1]),['task1','past','local']);
  assert.equal(buildAlerts({...model,runNow:null}).total,1);
  assert.equal(buildAlerts({...model,today:null}).total,0);
});

test('the most recent task and execution records win and private summaries stay hidden', () => {
  const model = { ...base, tasks:[{...task,status:'done',updatedAt:runNow},{...task,updatedAt:earlier}],
    localAgentTasks:[{...task,id:'local',title:'不该显示的标题',agentContext:{localOnly:true}}],
    agentRuns:[run,{...run,updatedAt:runNow,status:'completed'},{...run,id:'rel',agentId:'REL-001',title:'不该显示的执行'}] };
  assert.equal(buildAlerts(model).total,2);
  assert.doesNotMatch(renderAlerts(model),/不该显示|检查报表/);
  assert.match(renderAlerts(model),/私密任务/);
});

test('priority, filter, and navigation contracts work with waiting runs, failed reminders and overdue tasks', () => {
  const model = { ...base, tasks:[task], agentRuns:[run,{...run,id:'review',status:'awaiting_approval',title:'待确认样例'}],
    autoRefresh:partial('intelligence','source_cached'),reminderScheduleState:'schedule_failed' };
  const result = buildAlerts(model);
  assert.deepEqual(result.counts,{all:5, data:1,tasks:1,automation:3,sync:0});
  assert.deepEqual(result.items.map(item=>item.severity),['critical','critical','warning','waiting','waiting']);
  const html = renderAlerts(model,'automation');
  assert.match(html,/data-alert-filter="automation" aria-pressed="true"/);
  assert.match(html,/独立定时任务需另查执行日志/);
  assert.match(html,/data-alert-section="studio-reminders"/);
  assert.match(html,/data-studio-filter="waiting" data-alert-run="review"/);
  assert.match(html,/data-studio-filter="failed" data-alert-run="run1"/);
  assert.doesNotMatch(html,/过期任务|使用缓存/);
  assert.match(renderAlerts(model,'tasks'),/data-alert-task="task1"/);
  assert.match(renderAlerts(model,'data'),/data-page="intelligence"/);
  assert.match(renderAlerts(model,'__proto__'),/data-alert-filter="all" aria-pressed="true"/);
  assert.doesNotMatch(html,/data-agent-approve|data-sync-resolution|data-owner-sign-out|data-refresh-all/);
});

test('long lists remain reachable, task labels and attributes are escaped', () => {
  const tasks = Array.from({length:11},(_,i)=>({...task,id:'t"'+i,title:'<img src=x onerror="alert(1)">'}));
  const html = renderAlerts({...base,tasks});
  assert.match(html,/查看其余 3 项/);
  assert.equal((html.match(/data-alert-task=/g)||[]).length,11);
  assert.doesNotMatch(html,/<img|data-alert-task="t"/);
  assert.match(html,/&lt;img/);
});

test('a stale or future last success cannot silently clear the alert center', () => {
  const previous = { ...autoRefresh, lastSuccessAt:'2026-12-16T09:29:00+08:00' };
  assert.match(renderAlerts({...base, autoRefresh:previous}),/数据已过期/);
  assert.match(renderAlerts({...base,autoRefresh:{...previous,lastSuccessAt:'2026-12-17T09:29:00+08:00'}}),/来源刷新 · 待核验/);
  const partialNow = { ...previous, ...partial('calendar','source_cached'), lastSuccessAt:previous.lastSuccessAt };
  assert.equal(buildAlerts({...base,autoRefresh:partialNow}).total,1);
});

test('same-round health cannot clear a later failure, but a manual read after completion can', () => {
  const failed = {...partial('projects','source_refresh_failed'),lastCompletedAt:'2026-12-16T09:56:00+08:00'};
  const healthy = {source:'projects',state:'synced',checkedAt:'2026-12-16T09:55:09+08:00',lastSuccessAt:'2026-12-16T09:55:07+08:00'};
  const check = entry => buildAlerts({...base,autoRefresh:failed,health:[entry]});
  assert.equal(check(healthy).counts.data,1);
  assert.equal(check({...healthy,checkedAt:runNow,lastSuccessAt:runNow}).counts.data,0);
});

test('Feishu app authentication problems are not owner sign-in failures',()=>{
  const model = {...base,autoRefresh:partial('projects','feishu_auth_failed')};
  assert.match(renderAlerts(model),/飞书应用认证失败/);
  assert.doesNotMatch(renderAlerts(model),/登录状态待恢复/);
});

test('successful transport cannot hide outdated finance or a missed daily batch',()=>{
  const src=dataDate=>({dataStatus:{dataDate}});
  const sources={wanjia:src('2026-12-14'),lingli:src('2026-07-16')};
  const model={...base,sources};
  assert.match(renderAlerts(model),/昨日批次待核验/);
  assert.match(renderAlerts(model),/最近入账日期为 2026-07-16/);
  assert.equal(buildAlerts(model).total,2);
  assert.equal(buildAlerts({...model,autoRefresh:partial('wanjia','source_timeout')}).total,2);
  assert.doesNotMatch(renderAlerts({...model,runNow:today+'T08:45:00+08:00'}),/昨日批次待核验/);
  assert.equal(buildAlerts({...base,sources:{wanjia:src('2026-12-15'),lingli:src('2026-12-01')}}).total,0);
});

test('scheduled channel history distinguishes transient failures, stale reads and recovery',async()=>{
  const {render}=await import('../src/app/views/intelligence-view.mjs');
  for(const [n,at,show] of [[1,earlier,false],[2,earlier,true],[0,earlier,false],[0,'2026-12-15T00:00:00Z',true]]){
    const m={...base,intelligenceSources:{intelligence_public:{providerHistory:[
      {provider:'yj_bmzx',failure_count:n,observed_at:at,last_success_at:null}]}}};
    assert.equal(buildAlerts(m).items.some(i=>i.id==='source-intelligence'),show);
    const el={};render(el,m);assert.match(el.innerHTML,/阳江部门资讯/);
  }
});
