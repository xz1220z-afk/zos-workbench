import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../src/app/views/agent-workbench-view.mjs';
import { render as renderTasks } from '../src/app/views/task-view.mjs';
import { buildMobileAgentDirectory } from '../src/app/mobile-agent-directory.mjs';

function container() { return { innerHTML: '' }; }

const base = {
  agentSummary: { total: 1 }, agentRuns: [], agentOsFilter: 'all',
  agentOsIndex: { schemaVersion: 'agent-os-index-v1', generatedAt: '2026-08-07T01:15:00.000Z' },
  agentOsOverview: { generatedAt: '2026-08-07T01:15:00.000Z', summary: { total: 2, status: { draft: 1, pilot: 1, active: 0, deprecated: 0 } } },
  agentOsPatrol: { message: 'Agent OS 无结构变化。', added: [], modified: [], missing: [], deprecated: [], risks: [] },
  agentOsAgents: [{ agentId: 'WANJIA-001', name: '万嘉运营 Agent', category: 'wanjia', status: 'pilot', sections: { mission: '经营诊断' }, skillIds: ['SK-WJ-001'], updatedAt: '2026-08-07', logIds: ['PILOT-WJ-001'], recentPilot: { status: 'review', name: '万嘉试运行', updatedAt: '2026-08-07' } }],
};

test('Agent OS view keeps execution history and adds dynamic overview, filters and actions', () => {
  const node = container();
  render(node, base);
  assert.match(node.innerHTML, /Agent OS 管理与调用中心/);
  assert.match(node.innerHTML, /总控与共享中台/);
  assert.match(node.innerHTML, /我的生活/);
  assert.match(node.innerHTML, /data-agent-index-import/);
  assert.match(node.innerHTML, /data-knowledge-context-import/);
  assert.match(node.innerHTML, /data-agent-details="WANJIA-001"/);
  assert.match(node.innerHTML, /data-agent-analyze="WANJIA-001"/);
  assert.match(node.innerHTML, /data-agent-invoke="WANJIA-001"/);
  assert.match(node.innerHTML, /Pilot 待复核/);
  assert.match(node.innerHTML, /执行记录与审批链/);
  assert.match(node.innerHTML, /派任务/);
});

test('mobile Agent directory keeps dynamic identity actions and existing task handoff', () => {
  const node = container();
  render(node, {
    ...base,
    mobileAgentDirectory: [{ name: '万嘉网络', departments: [{ name: '运营', agents: base.agentOsAgents }] }],
  });
  assert.match(node.innerHTML, /mobile-agent-organization/);
  assert.match(node.innerHTML, /万嘉网络/);
  assert.match(node.innerHTML, /运营/);
  assert.match(node.innerHTML, /data-agent-invoke="WANJIA-001"/);
});

test('mobile Agent directory renders the selected organization and department disclosures as open', () => {
  const node = container();
  render(node, {
    ...base,
    mobileAgentDirectory: [{
      id: '万嘉网络', name: '万嘉网络', open: true,
      departments: [{ id: '万嘉网络::运营', name: '运营', open: true, agents: base.agentOsAgents }],
    }],
  });
  assert.match(node.innerHTML, /data-agent-organization="万嘉网络" open/);
  assert.match(node.innerHTML, /data-agent-department="万嘉网络::运营" open/);
});

test('mobile Agent directory shows recent and abnormal Agents immediately while preserving the full hierarchy', () => {
  const node = container();
  const agents = [
    { agentId: 'RECENT-VISIBLE', name: '近期 Agent', category: 'wanjia', organization: '万嘉网络', department: '运营', status: 'active' },
    { agentId: 'FAILED-VISIBLE', name: '异常 Agent', category: 'huahuo', organization: '花火影像', department: '制作', status: 'pilot', recentPilot: { status: 'failed' } },
    { agentId: 'NORMAL-HIERARCHY', name: '常规 Agent', category: 'lingli', organization: '玲丽教育', department: '教务', status: 'active' },
  ];
  const directory = buildMobileAgentDirectory(agents, { recentAgentIds: ['RECENT-VISIBLE'] });
  render(node, { ...base, agentOsAgents: agents, mobileAgentDirectory: directory });

  const priorityStart = node.innerHTML.indexOf('data-mobile-agent-priority');
  const hierarchyStart = node.innerHTML.indexOf('data-agent-organization');
  assert.notEqual(priorityStart, -1);
  assert.ok(priorityStart < hierarchyStart);
  const priorityMarkup = node.innerHTML.slice(priorityStart, hierarchyStart);
  assert.match(priorityMarkup, /data-agent-id="RECENT-VISIBLE"/);
  assert.match(priorityMarkup, /data-agent-id="FAILED-VISIBLE"/);
  assert.doesNotMatch(priorityMarkup, /data-agent-id="NORMAL-HIERARCHY"/);
  const hierarchyMarkup = node.innerHTML.slice(hierarchyStart);
  for (const agent of agents) assert.match(hierarchyMarkup, new RegExp(`data-agent-id="${agent.agentId}"`));
});

test('mobile priority never duplicates REL-001 outside its open private personal branch', () => {
  const node = container();
  const agents = [
    { agentId: 'REL-001', name: '私密 Agent', category: 'wanjia', organization: '万嘉网络', department: '运营', status: 'pilot', confidentiality: 'private', recentPilot: { status: 'failed' } },
  ];
  const directory = buildMobileAgentDirectory(agents, { recentAgentIds: ['REL-001'] });
  render(node, { ...base, agentOsAgents: agents, mobileAgentDirectory: directory });

  const directoryStart = node.innerHTML.indexOf('<section class="mobile-agent-directory"');
  const catalogStart = node.innerHTML.indexOf('<div class="agent-catalog">');
  const directoryMarkup = node.innerHTML.slice(directoryStart, catalogStart);
  assert.doesNotMatch(directoryMarkup, /data-mobile-agent-priority/);
  assert.match(directoryMarkup, /data-agent-organization="个人中心" open/);
  assert.match(directoryMarkup, /data-agent-department="个人中心::私密关系" open/);
  assert.equal(directoryMarkup.match(/data-agent-id="REL-001"/g)?.length, 1);
});

test('Agent details expose local task history and confirmation-only context candidates', () => {
  const node = container();
  render(node, {
    ...base,
    agentOsDetails: { agentId: 'WANJIA-001', name: '万嘉运营 Agent', status: 'pilot', sections: { mission: '经营诊断' }, skills: [], workflows: [], evaluations: [], logs: [], runbooks: [], knowledgeEntries: [] },
    agentTaskArchives: [{ id: 'archive-1', agentId: 'WANJIA-001', objective: '核验今日 P0 商家', phase: 'result_ready', createdAt: '2026-08-08T10:00:00.000Z' }],
    agentContextCandidates: [{ id: 'context-1', archiveId: 'archive-1', agentId: 'WANJIA-001', summary: '数据日期待校验；先核验 P0 商家', status: 'pending_confirmation' }],
  });
  assert.match(node.innerHTML, /本机任务记录/);
  assert.match(node.innerHTML, /核验今日 P0 商家/);
  assert.match(node.innerHTML, /确认写入上下文/);
  assert.match(node.innerHTML, /data-agent-context-confirm="context-1"/);
});

test('private relationship details display local drafts and controlled metadata only', () => {
  const node = container();
  render(node, {
    ...base, agentOsFilter: 'private-relations',
    agentOsAgents: [{ agentId: 'REL-001', name: '关系关怀 Agent', category: 'life', confidentiality: 'private', status: 'draft', sections: { mission: '只使用确认信息', scopeOut: '不读取私密聊天全文' }, skillIds: [], updatedAt: '2026-08-07' }],
    agentOsDetails: { agentId: 'REL-001', name: '关系关怀 Agent', status: 'draft', sections: { mission: '只使用确认信息', scopeOut: '不读取私密聊天全文' }, skills: [], workflows: [], evaluations: [], logs: [], runbooks: [], knowledgeEntries: [] },
    relationReminderDrafts: [{ kind: 'daily-care', title: '今天是否有一件具体关怀动作？', delivery: 'local_draft' }],
  });
  assert.match(node.innerHTML, /私密关系/);
  assert.match(node.innerHTML, /今天是否有一件具体关怀动作/);
  assert.match(node.innerHTML, /不自动发送/);
});

test('existing task drawer shows the selected Agent context as a draft-only handoff', () => {
  const node = container();
  renderTasks(node, {
    tasks: [],
    taskDrawerOpen: true,
    taskDraft: {
      title: '请补充具体任务',
      company: 'wanjia',
      agentContext: {
        agentId: 'WANJIA-001',
        agentName: '万嘉运营 Agent',
        agentStatus: 'pilot',
        mode: 'draft_or_readonly_analysis',
      },
    },
  });
  assert.match(node.innerHTML, /已带入 Agent 上下文/);
  assert.match(node.innerHTML, /WANJIA-001/);
  assert.match(node.innerHTML, /万嘉运营 Agent/);
  assert.match(node.innerHTML, /草稿或只读分析/);
  assert.match(node.innerHTML, /不会自动执行外部动作/);
});

test('private Agent task drawer clearly marks local-only storage', () => {
  const node = container();
  renderTasks(node, {
    tasks: [], localAgentTasks: [], taskDrawerOpen: true,
    taskDraft: { title: '关系关怀草稿', company: 'life', agentContext: { agentId: 'REL-001', agentName: '关系关怀 Agent', localOnly: true } },
  });
  assert.match(node.innerHTML, /只保存在本机/);
  assert.match(node.innerHTML, /不参与云同步/);
});

test('signed-in Mini progress without a local folder does not ask a phone or a second computer to import', () => {
  for (const jarvisLive of [undefined, {state:'idle',message:'请选择专用文件夹'}]) {
    const node = container();
    render(node, {
      agentOsImportState:'manual_required', agentOsImportMessage:'请手动导入本机生成的只读索引。',
      jarvisLive, jarvisRemote:{state:'synced',generatedAt:'2026-01-01T00:00:00Z',
        rows:[{id:'t_1234aaaa',company:'万嘉',kind:'模拟',state:'执行中',version:1,assets:0,roles:[]}]},
    });
    assert.match(node.innerHTML,/Mini 同步 · 只读 · 1 项任务/);
    assert.match(node.innerHTML,/t_1234aaaa/);
    assert.match(node.innerHTML,/无需导入/);
    assert.match(node.innerHTML,/本机 Agent 目录（可选）/);
    assert.doesNotMatch(node.innerHTML,/请手动导入|请选择专用文件夹|请导入扫描器|连接 Mini 实时同步/);
    assert.match(node.innerHTML,/data-agent-index-import/);
  }
});

test('local folder controls and a separate offline summary can coexist without claiming a live cloud connection', () => {
  const node = container();
  render(node, {...base,jarvisLive:{state:'watching',message:'本机文件读取中'},
    jarvisRemote:{state:'offline',generatedAt:'2026-01-01T00:00:00Z',
      rows:[{id:'t_1234bbbb',company:'花火',kind:'模拟',state:'质检中',version:2,assets:0,roles:[]}]}});
  assert.match(node.innerHTML,/本机文件读取中/);
  assert.match(node.innerHTML,/data-jarvis-live="disconnect"/);
  assert.match(node.innerHTML,/离线，显示上次同步结果/);
  assert.match(node.innerHTML,/data-agent-details="WANJIA-001"/);
});
