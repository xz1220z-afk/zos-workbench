import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRunBoard, renderRunBoard } from '../src/app/studio-runs.mjs';
import { render } from '../src/app/views/agent-workbench-view.mjs';

const runNow = '2026-12-16T02:00:00.000Z';
const report = { id: 'run', agentId: 'huahuo-producer', objective: '准备样片清单', updatedAt: runNow, status: 'running' };
const board = (...agentRuns) => buildRunBoard({runNow, agentRuns});

test('an agent directory, summaries and historical task archives cannot create active runs', () => {
  const model = {
    runNow, agentRuns: [], agentSummary: { total: 9 },
    agentTaskArchives: [report], agentOsAgents: [{ agentId: 'huahuo-producer', status: 'active' }],
    aiOffice: { summary: {running: 4}, organizations: [{departments: [{agents: [
      {agentId: 'huahuo-producer', officeState: 'running', currentTask: '归档的旧项目'},
    ]}]}]},
  };
  assert.equal(buildRunBoard(model).known, false);
  const node = {};
  render(node, model);
  assert.match(node.innerHTML, /暂无运行记录/);
  assert.doesNotMatch(node.innerHTML, /归档的旧项目|data-office-state="running"|data-run-filter="active"/);
});

test('a fresh execution identifies its owner, phase, local time and reported progress only', () => {
  const model = {runNow, agentRuns: [{...report, status:'executing', progress:65, progressLabel:'已完成第一轮'}]};
  const result = buildRunBoard(model);
  assert.equal(result.active, 1);
  assert.equal(result.items[0].agentName, '花火制片 Agent');
  assert.equal(result.items[0].progress, 65);
  assert.equal(result.items[0].timeLabel, '2026-12-16 10:00');
  assert.match(renderRunBoard(model), /已完成第一轮.*<progress.*value="65".*65%/);
  for (const invalid of [NaN, null, -1, 101, '7']) {
    assert.equal(board({...report, progress: invalid}).items[0].progress, null);
  }
  assert.equal(board({...report, progress:0}).items[0].progress, 0);
});

test('reports with no usable timestamp, unknown provenance, future dates, or stale activity require verification', () => {
  for (const patch of [
    {updatedAt:null}, {updatedAt:null, createdAt:runNow}, {updatedAt:'2026-12-16'},
    {updatedAt:'2026-12-16T02:01:00Z'}, {updatedAt:'2026-12-16T01:30:00Z'},
    {archivedAt:runNow}, {status:'unknown'}, {completedAt:runNow}, {id:undefined}, {agentId:null},
  ]) {
    const result = board({...report, ...patch});
    assert.equal(result.active, 0);
    assert.equal(result.unknown, 1);
    assert.equal(result.items[0].progress, null);
  }
  assert.equal(board({...report, updatedAt:'2026-12-16T09:30:01+08:00'}).active, 1);
});

test('active counts respect trusted connectivity and do not depend on unrelated source failures', () => {
  const count = autoRefresh => buildRunBoard({runNow, online:false, agentRuns:[report], autoRefresh}).active;
  assert.equal(count(undefined), 0);
  assert.equal(count({phase:'offline', succeeded:['sync']}), 0);
  assert.equal(count({phase:'stale', succeeded:['sync']}), 0);
  assert.equal(count({phase:'partial', succeeded:['wanjia'], failed:[{source:'sync'}]}), 0);
  assert.equal(count({phase:'partial', succeeded:['sync'], failed:[{source:'calendar'}]}), 1);
});

test('one id uses its latest timestamp, independent jobs stay separate, and approvals outrank history', () => {
  const done = {...report, status:'completed', outputSummary:'已归纳三项要点'};
  const old = {...report, status:'failed', updatedAt:'2026-12-16T09:10:00+08:00'};
  const pending = {...report, id:'pending', status:'awaiting_approval'};
  for (const list of [[done, old], [old, done]]) {
    const result = board(...list, pending, {...report, id:'draft', status:'queued'});
    assert.deepEqual(result.items.map(row => row.status), ['waiting','completed','draft']);
    assert.equal(result.items[1].detail, '已归纳三项要点');
    assert.equal(result.total, 3);
    assert.equal(result.failed, 0);
  }
  const approved = board({...done, approval:{scope:'draft_only', approved:true}}).items[0];
  assert.equal(approved.statusLabel, '已审核');
  assert.match(approved.detail, /未执行外部操作/);
});

test('status filters keep the existing draft actions and do not display raw execution data', () => {
  const model = {runNow, agentRuns: [
    {...report, status:'draft', id:'draft'},
    {...report, status:'awaiting_approval', id:'approve'},
    {...report, status:'failed', id:'bad', safeCode:'source_timeout', error:'RAW-LOG'},
    {...report, status:'completed', id:'done', outputSummary:'<img onerror=malicious />'},
  ]};
  const raw = renderRunBoard(model);
  assert.match(raw, /data-agent-submit="draft"/);
  assert.match(raw, /data-agent-approve="approve"/);
  assert.match(raw, /data-agent-run-delete="bad"/);
  assert.match(raw, /读取来源超时/);
  assert.doesNotMatch(raw, /RAW-LOG|<img|awaiting_approval/);
  const waiting = renderRunBoard(model, 'waiting');
  assert.match(waiting, /data-run-filter="waiting" aria-pressed="true"/);
  assert.match(waiting, /data-run-item="approve"/);
  assert.doesNotMatch(waiting, /data-run-item="bad"|data-agent-submit/);
  assert.equal(renderRunBoard(model, '__proto__'), raw);
});

test('private identities and paths never reappear in other sections of the Agent page', () => {
  const node = {};
  const model = {
    runNow, agentOsIndex:{agents:[{agentId:'private-role', confidentiality:'private'}]},
    agentRuns: [
      {...report,id:'secret1',agentId:'REL-001',objective:'私人摘要A'},
      {...report,id:'secret2',agentId:'private-role',objective:'私人摘要B',progressLabel:'私人进度'},
      {...report,id:'secret3',privacy:'private',objective:'私人摘要C',outputSummary:'私人结果',status:'completed'},
      {...report,id:'secret4',objective:'检查 /Users/test/file',outputSummary:'secret=abc',status:'completed'},
      {...report,id:'safe', objective:'<img onerror="x">'},
    ],
    executionLedger:[{kind:'agent_run',id:'secret2',agentId:'private-role',summary:'私人摘要B'}],
  };
  render(node, model);
  assert.match(node.innerHTML, /私密任务/);
  assert.match(node.innerHTML, /&lt;img onerror=&quot;x&quot;&gt;/);
  assert.doesNotMatch(node.innerHTML, /私人摘要|私人进度|私人结果|Users|secret=abc|<img/);
});

test('record pages stay bounded and deep links open the right page and disclosure', () => {
  const model = {runNow, agentRuns:Array.from({length:75}, (_,i) => ({...report,id:'job-'+i}))};
  const first = renderRunBoard(model);
  assert.equal(first.match(/data-run-item=/g).length,30);
  assert.match(first, /data-run-page="1"/);
  assert.doesNotMatch(first, /data-run-item="job-74"/);
  const last = renderRunBoard({...model,runTarget:'job-74'});
  assert.match(last, /<details class="run-rest" open>.*[\s\S]*data-run-item="job-74"/);
  assert.match(last, /第 3 \/ 3 页/);
  assert.match(last, /data-run-page="1"/);
  assert.equal(last.match(/id="studio-runs"/g).length,1);
});

test('report details distinguish source configuration from user sign-in problems',()=>{
  const cases=[['feishu_auth_failed','飞书应用认证'],['feishu_configuration_missing','飞书来源配置'],
    ['feishu_resource_not_found','目标表'],['feishu_field_mismatch','字段映射']];
  for (const [safeCode,text] of cases) {
    assert.ok(board({...report,status:'failed',safeCode}).items[0].detail.includes(text));
  }
});
