import { renderLivePanel } from '../live-panel.mjs?v=2.12.10';
import { buildRunBoard, renderRunBoard, runText } from '../studio-runs.mjs?v=2.12.10';
import { formatBeijingReadTime } from '../value-utils.mjs?v=2.12.10';
import { renderJarvisRemote } from '../jarvis-remote-view.mjs?v=2.12.10';
import { AGENT_OS_CATEGORIES } from '../agent-os-center.mjs?v=2.12.10';
import { escapeHtml, renderState } from './view-utils.mjs?v=2.12.10';

const FILTERS = Object.freeze([
  ['all', '全部可见'], ['shared', '总控与共享中台'], ['wanjia', '万嘉网络'],
  ['huahuo', '花火影像'], ['lingli', '玲丽教育'], ['life', '我的生活'], ['private-relations', '私密关系'],
]);
const STATUS_LABEL = Object.freeze({ draft: '草稿', pilot: '试运行', active: '已启用', deprecated: '已停用' });
const PILOT_LABEL = Object.freeze({ draft: '草稿', pilot: '试运行', review: '待复核', passed: '已通过', failed: '未通过', active: '已启用', evidence: '有证据' });
const OFFICE_STATE_LABEL = Object.freeze({ idle: '空闲', draft: '草稿', awaiting_confirmation: '待确认', running: '执行中', completed: '已完成', failed: '异常' });
const CAPABILITY_STATE_LABEL = Object.freeze({ ready: '可用', pending: '待配置', unsupported: '当前端不支持', confirmation_required: '必须确认' });

function agentCard(agent) {
  const mission = runText(agent.sections?.mission, '职责待身份卡补充');
  const pilot = agent.recentPilot
    ? `Pilot ${PILOT_LABEL[agent.recentPilot.status] || agent.recentPilot.status}${agent.recentPilot.updatedAt ? ` · ${String(agent.recentPilot.updatedAt).slice(0, 10)}` : ''}`
    : '待补 Pilot 证据';
  const privateMark = agent.agentId === 'REL-001' ? '<span class="agent-private-mark">私密关系</span>' : '';
  return `<article class="agent-card agent-os-card" data-agent-id="${escapeHtml(agent.agentId)}">
    <div class="agent-orb">${escapeHtml((agent.name || agent.agentId).slice(0, 1))}</div>
    <div class="agent-card-copy"><div class="agent-card-eyebrow"><span>${escapeHtml(AGENT_OS_CATEGORIES[agent.category] || agent.category)}</span>${privateMark}</div>
      <h3>${escapeHtml(agent.name || agent.agentId)}</h3><code>${escapeHtml(agent.agentId)}</code><p>${escapeHtml(mission)}</p>
      <div class="agent-card-meta"><span data-agent-status="${escapeHtml(agent.status)}">${escapeHtml(STATUS_LABEL[agent.status] || agent.status)}</span><span data-agent-runtime="${escapeHtml(agent.runtimeAvailability || 'can_draft')}">${escapeHtml(agent.runtimeAvailability === 'can_analyze' ? '可直接分析' : agent.runtimeAvailability === 'pilot_limited' ? '试运行分析' : '可派任务')}</span><span>${Number(agent.skillIds?.length) || 0} Skills</span><span>上下文 ${Number(agent.confirmedContextCount) || 0}</span><span>${escapeHtml(String(agent.updatedAt || '待更新').slice(0, 10))}</span><span>${escapeHtml(pilot)}</span></div>
    </div>
    <div class="agent-card-actions"><button class="v13-action" data-agent-details="${escapeHtml(agent.agentId)}">查看详情</button><button class="v13-action v13-action-primary" data-agent-analyze="${escapeHtml(agent.agentId)}">直接分析</button><button class="v13-action" data-agent-invoke="${escapeHtml(agent.agentId)}">派任务</button></div>
  </article>`;
}

function mobileAgentRows(agents = []) {
  return agents.map((agent) => {
    const isPrivateRelationship = agent.agentId === 'REL-001';
    return `<article class="mobile-agent-row" data-agent-id="${escapeHtml(agent.agentId)}"><div><strong>${escapeHtml(agent.name || agent.agentId)}</strong><small>${escapeHtml(agent.agentId)} · ${escapeHtml(STATUS_LABEL[agent.status] || agent.status || '草稿')}${agent.recent ? ' · 最近调用' : ''}${agent.abnormal ? ' · 异常' : ''}</small></div><div class="mobile-agent-row-actions"><button class="v13-action" data-agent-details="${escapeHtml(agent.agentId)}">详情</button>${isPrivateRelationship ? '' : `<button class="v13-action" data-agent-analyze="${escapeHtml(agent.agentId)}">分析</button>`}<button class="v13-action v13-action-primary" data-agent-invoke="${escapeHtml(agent.agentId)}">派任务</button></div></article>`;
  }).join('');
}

function mobileAgentPriority(directory = []) {
  const agents = directory
    .flatMap((organization) => organization.departments.flatMap((department) => department.agents))
    .filter((agent) => agent.priority && agent.agentId !== 'REL-001');
  if (!agents.length) return '';
  return `<details class="mobile-agent-department" data-mobile-agent-priority open><summary><span>最近使用与异常 Agent</span><small>${agents.length} Agents</small></summary>${mobileAgentRows(agents)}</details>`;
}

function mobileAgentDirectory(directory = []) {
  if (!directory.length) return '';
  return `<section class="mobile-agent-directory" aria-label="手机 Agent 组织目录"><header><span class="growth-kicker">MOBILE AGENT DIRECTORY</span><h3>按组织与部门查找 Agent</h3><p>身份、规则、知识入口、上下文摘要与任务历史继续使用原有 Agent OS 记录。</p></header>${mobileAgentPriority(directory)}${directory.map((organization) => `<details class="mobile-agent-organization" data-agent-organization="${escapeHtml(organization.id || organization.name)}"${organization.open ? ' open' : ''}><summary><span>${escapeHtml(organization.name)}</span><strong>${organization.departments.reduce((total, department) => total + department.agents.length, 0)} Agents</strong></summary><div class="mobile-agent-departments">${organization.departments.map((department) => `<details class="mobile-agent-department" data-agent-department="${escapeHtml(department.id || `${organization.id || organization.name}::${department.name}`)}"${department.open ? ' open' : ''}><summary>${escapeHtml(department.name)}<small>${department.agents.length} Agents</small></summary>${mobileAgentRows(department.agents)}</details>`).join('')}</div></details>`).join('')}</section>`;
}

function bindRunPages(container, viewModel, board) {
  const panel = container.querySelector?.('#studio-runs');
  if (!panel) return;
  panel.addEventListener('click', (event) => {
    const next = event.target.closest?.('[data-run-page]');
    if (!next) return;
    const model = { ...viewModel, runTarget: null, runPage: Number(next.dataset.runPage) };
    panel.outerHTML = renderRunBoard(model, model.runFilter, board);
    bindRunPages(container, model, board);
    container.querySelector('#studio-runs')?.focus();
  });
}

function officePanel(viewModel, board) {
  const filter = viewModel.agentOsFilter || 'all';
  const seats = (viewModel.aiOffice?.organizations || [])
    .filter((organization) => filter === 'all' || filter === 'private-relations' || organization.id === filter)
    .flatMap((organization) => organization.departments || []).flatMap((department) => department.agents || [])
    .filter((agent) => filter === 'private-relations' ? agent.private : !agent.private);
  const rows = seats.slice(0, 24).map(agent => {
    const id = String(agent.agentId || '').toUpperCase();
    // A directory entry or an old task archive is not a current execution report.
    const report = board.items.find(item => item.agentId.toUpperCase() === id);
    const title = agent.private || id === 'REL-001' ? '私密任务' : report?.title || '暂无运行记录';
    return `<article data-office-agent="${escapeHtml(agent.agentId)}" data-office-state="${report?.status === 'active' ? 'running' : report?.status || 'unknown'}">
      <div><strong>${escapeHtml(runText(agent.name, id))}</strong>
        <small>${escapeHtml(id)} · ${report?.statusLabel || '待核验'}</small></div>
      <p>${escapeHtml(title)}</p><button class="v13-action" data-agent-details="${escapeHtml(agent.agentId)}">详情</button>
    </article>`;
  });
  return `<section class="ai-office-panel"><header><div><h3>AI Office 实时席位</h3><p>按身份卡匹配本地运行记录，优先列出需要确认的任务。</p></div><button class="v13-action" data-page="tasks">查看全部任务</button></header>
    <div class="ai-office-seats">${rows.join('') || renderState('empty', 'AI Office 席位')}</div>
  </section>`;
}

function capabilityPanel(items = []) {
  return `<section class="ai-office-capabilities"><header><div><span class="growth-kicker">TOOLS & PERMISSIONS</span><h3>能力与权限注册表</h3><p>显示真实可用边界；不会因为出现在这里就自动获得外部写入权限。</p></div></header><div>${items.length ? items.map((item) => `<article data-capability-id="${escapeHtml(item.id)}" data-capability-state="${escapeHtml(item.state)}"><span>${escapeHtml(item.level)}</span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(CAPABILITY_STATE_LABEL[item.state] || item.state)} · ${escapeHtml(item.boundary)}</small></article>`).join('') : renderState('empty', '能力注册表')}</div></section>`;
}

function ledgerPanel(items = [], board) {
  const kindLabel = { ai_command: 'AI 命令', agent_run: 'Agent 运行', agent_task: 'Agent 任务', approval: '变更确认' };
  const rows = items.slice(0, 30).map(item => {
    const record = item.kind === 'agent_run' ? board.items.find(run => run.id === item.id) : null;
    const name = item.agentId ? runText(item.agentId) : '';
    const sensitive = name.toUpperCase() === 'REL-001' || item.privacy === 'private';
    const text = sensitive ? '私密任务' : record?.title || runText(item.summary, '摘要待核验');
    const state = item.state === 'running' ? '执行时上报' : OFFICE_STATE_LABEL[item.state] || '待核验';
    return `<article data-ledger-kind="${escapeHtml(item.kind)}"><div><strong>${escapeHtml(text)}</strong><small>${kindLabel[item.kind] || '操作'}${name ? ' · ' + escapeHtml(name) : ''}</small></div><span>${escapeHtml(state)}</span><time>${escapeHtml(formatBeijingReadTime(item.at).replace('（北京时间）', ''))}</time></article>`;
  });
  return `<section class="ai-office-ledger"><header><div><h3>执行台账</h3><p>保留各次操作上报的历史状态，时间按北京时间显示。</p></div></header><div>${rows.join('') || renderState('empty', '执行台账')}</div></section>`;
}

function patrolPanel(viewModel) {
  const patrol = viewModel.agentOsPatrol;
  const overview = viewModel.agentOsOverview;
  const status = overview?.summary?.status || {};
  const changes = patrol ? [...(patrol.added || []), ...(patrol.modified || []), ...(patrol.missing || []), ...(patrol.deprecated || [])] : [];
  const risks = patrol?.risks || [];
  return `<section class="agent-os-patrol"><div><span class="growth-kicker">READ-ONLY PATROL</span><h3>Agent OS 巡检</h3><p>${escapeHtml(patrol?.message || '等待首次只读索引。')}</p></div>
    <div class="agent-os-patrol-stats"><span><b>${Number(overview?.summary?.total) || 0}</b>Agent</span><span><b>${Number(status.draft) || 0}</b>draft</span><span><b>${Number(status.pilot) || 0}</b>pilot</span><span><b>${Number(status.active) || 0}</b>active</span><span><b>${Number(status.deprecated) || 0}</b>deprecated</span><span><b>${Number(patrol?.risks?.length) || 0}</b>待补证据</span></div>
    ${changes.length ? `<p class="agent-os-change-list">结构变化：${changes.slice(0, 8).map(escapeHtml).join('、')}${changes.length > 8 ? '…' : ''}</p>` : ''}
    ${risks.length ? `<details class="agent-os-risk-list"><summary>需要朱帅确认：${risks.length} 个 Agent 缺少完整证据</summary><p>${risks.slice(0, 10).map((item) => `${escapeHtml(item.agentId)}（${item.missing.map(escapeHtml).join('、')}）`).join('；')}${risks.length > 10 ? '…' : ''}</p></details>` : ''}
  </section>`;
}

function detailsList(items, idKey) {
  if (!items?.length) return '<span class="agent-detail-empty">暂无关联记录</span>';
  return items.slice(0, 12).map((item) => `<span>${escapeHtml(item.name || item[idKey] || '未命名')}</span>`).join('');
}

function taskArchivePanel(detail, archives = [], candidates = []) {
  if (!detail) return '';
  const current = archives.filter((item) => item.agentId === detail.agentId).slice().sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || ''))).slice(0, 8);
  if (!current.length) return `<section class="agent-task-archives"><h4>本机任务记录</h4><p>从“派任务”保存后，这里会记录该 Agent 的任务目标、规则快照与待确认上下文；不参与云同步。</p></section>`;
  return `<section class="agent-task-archives"><header><div><span class="growth-kicker">LOCAL TASK MEMORY</span><h4>本机任务记录</h4></div><small>规则快照与候选上下文仅本机保存</small></header>${current.map((archive) => {
    const candidate = candidates.find((item) => item.id === archive.contextCandidateId || item.archiveId === archive.id);
    const canAnalyze = archive.phase === 'draft' && detail.agentId !== 'REL-001';
    const candidateActions = candidate?.status === 'pending_confirmation' ? `<div class="agent-task-row-actions"><button class="v13-action v13-action-primary" data-agent-context-confirm="${escapeHtml(candidate.id)}">确认写入上下文</button><button class="v13-action" data-agent-context-reject="${escapeHtml(candidate.id)}">忽略候选</button></div>` : candidate ? `<small>上下文：${escapeHtml(candidate.status === 'confirmed' ? '已确认' : '已忽略')}</small>` : '';
    return `<article class="agent-task-row"><div><strong>${escapeHtml(runText(archive.objective, '仅显示任务状态'))}</strong><small>${escapeHtml(archive.phase === 'draft' ? '草稿待分析' : archive.phase === 'result_ready' ? '只读分析已完成' : archive.phase)} · ${escapeHtml(String(archive.createdAt || '').replace('T', ' ').slice(0, 16))}</small>${candidate?.summary ? `<p>${escapeHtml(runText(candidate.summary, '请在原始任务核对摘要'))}</p>` : ''}</div><div class="agent-task-row-actions">${canAnalyze ? `<button class="v13-action" data-agent-task-analyze="${escapeHtml(archive.id)}">开始只读分析</button>` : ''}${candidateActions}</div></article>`;
  }).join('')}</section>`;
}

function detailsDrawer(detail, reminderDrafts = [], analysis = null, archives = [], candidates = []) {
  if (!detail) return '';
  const sections = detail.sections || {};
  const invocation = `请以 ${detail.name || detail.agentId}（${detail.agentId}）身份进行只读分析或起草。先区分事实、推断、建议、待确认，再给出下一步；不得自动写入、外发或执行。`;
  const relation = detail.agentId === 'REL-001' ? `<section class="agent-private-policy"><h4>私密关系 · 本地提醒草稿</h4><p>只使用明确提供的重要日期、已确认偏好、承诺、待关心事项和有效沟通方式；不读取私密聊天全文、性隐私、定位账号密码、猜测、私人财务或医疗细节。</p><div>${reminderDrafts.map((item) => `<span>${escapeHtml(item.title)}<small>本地草稿 · 不自动发送</small></span>`).join('')}</div></section>` : '';
  const directAnalysis = detail.agentId === 'REL-001' ? '' : `<section class="agent-direct-analysis"><div><span class="growth-kicker">OPENAI · READ ONLY</span><h4>直接调用 ${escapeHtml(detail.name || detail.agentId)}</h4><p>仅输出分析和草稿，不会写 Vault、飞书、日历或外发消息。</p></div><form data-agent-analysis-form="${escapeHtml(detail.agentId)}"><input name="question" value="${escapeHtml(analysis?.agentId === detail.agentId ? analysis.question || '' : '')}" placeholder="输入具体任务，例如：分析本周万嘉商家风险" required><button class="v13-action v13-action-primary" type="submit" ${analysis?.state === 'loading' ? 'disabled' : ''}>${analysis?.state === 'loading' ? '分析中…' : '开始分析'}</button></form>${analysis?.agentId === detail.agentId && analysis.answer ? `<div class="agent-direct-result" data-state="${escapeHtml(analysis.state)}"><strong>${analysis.state === 'answered' ? '分析结果' : '当前状态'}</strong><p>${escapeHtml(analysis.answer)}</p>${analysis.knowledgeState ? `<small>知识依据：${escapeHtml(analysis.knowledgeState === 'matched_approved_excerpt' ? '已匹配你授权的知识摘要' : '未匹配授权摘要，仅作通用分析')}</small>` : ''}</div>` : ''}</section>`;
  return `<aside class="agent-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="agentDetailTitle">
    <header><div><span class="growth-kicker">AGENT IDENTITY</span><h2 id="agentDetailTitle">${escapeHtml(detail.name || detail.agentId)}</h2><code>${escapeHtml(detail.agentId)}</code></div><button data-agent-details-close aria-label="关闭">×</button></header>
    <div class="agent-detail-grid">
      <section><h4>使命与职责</h4><p>${escapeHtml(sections.mission || '待身份卡补充')}</p></section>
      <section><h4>范围内</h4><p>${escapeHtml(sections.scopeIn || sections.allowedActions || '按身份卡与关联 Skill 执行')}</p></section>
      <section><h4>范围外 / 禁止动作</h4><p>${escapeHtml(sections.scopeOut || sections.forbiddenActions || '不自动执行任何外部动作')}</p></section>
      <section><h4>当前状态与 Pilot</h4><p>${escapeHtml(STATUS_LABEL[detail.status] || detail.status)} · 评估 ${detail.evaluations?.length || 0} · 日志 ${detail.logs?.length || 0}</p></section>
      <section><h4>最近变更</h4><p>${escapeHtml(String(detail.updatedAt || detail.mtime || '待更新').replace('T', ' ').slice(0, 16))}</p></section>
      <section><h4>关联 Skill</h4><div class="agent-detail-chips">${detailsList(detail.skills, 'skillId')}</div></section>
      <section><h4>关联 Workflow</h4><div class="agent-detail-chips">${detailsList(detail.workflows, 'workflowId')}</div></section>
      <section><h4>知识入口</h4><div class="agent-detail-chips">${detail.knowledgeEntries?.length ? detail.knowledgeEntries.slice(0, 12).map((item) => `<span>${escapeHtml(runText(item, '本机知识条目'))}</span>`).join('') : '<span class="agent-detail-empty">按身份卡授权范围读取</span>'}</div></section>
      <section><h4>评估 / 日志 / Runbook</h4><p>${detail.evaluations?.length || 0} 评估 · ${detail.logs?.length || 0} 日志 · ${detail.runbooks?.length || 0} 调用卡</p></section>
    </div>${taskArchivePanel(detail, archives, candidates)}${relation}${directAnalysis}
    <section class="agent-invocation-example"><h4>可复制的调用示例</h4><p>${escapeHtml(invocation)}</p></section>
    <footer><button class="v13-action" data-agent-details-close>关闭</button>${detail.agentId === 'REL-001' ? '' : `<button class="v13-action" data-agent-analyze="${escapeHtml(detail.agentId)}">直接分析</button>`}<button class="v13-action v13-action-primary" data-agent-invoke="${escapeHtml(detail.agentId)}">派任务</button></footer>
  </aside><div class="agent-detail-backdrop" data-agent-details-close></div>`;
}

export function render(container, viewModel = {}) {
  if (!container) return;
  const board = buildRunBoard(viewModel);
  const hasIndex = Boolean(viewModel.agentOsIndex);
  const agents = viewModel.agentOsAgents || [];
  const directory = viewModel.mobileAgentDirectory || [];
  const remotePanel = renderJarvisRemote(viewModel.jarvisRemote);
  const remoteOnly = Boolean(remotePanel) && !hasIndex;
  const live = viewModel.jarvisLive;
  const localHint = remotePanel && live?.state === 'idle' ? '' : live?.message;
  const localLabel = remotePanel ? '连接本机索引文件夹' : '连接 Mini 实时同步';
  const syncControl = live ? `<div class="agent-live"><small role="status">${escapeHtml(localHint)}</small>
    ${live.state === 'watching' ? '' : `<button class="v13-action v13-action-primary" data-jarvis-live="connect">${localLabel}</button>`}
    ${live.state === 'idle' ? '' : `<button class="v13-action" data-jarvis-live="disconnect">${remotePanel ? '断开本机文件夹' : '断开同步'}</button>`}</div>` : '';
  const sourceMessage = remoteOnly && viewModel.agentOsImportState === 'manual_required'
    ? '任务摘要由 Mini 提供，无需导入。' : viewModel.agentOsImportMessage || (hasIndex
      ? '按组织筛选身份卡，选择岗位查看详情或准备任务。'
      : '导入本机只读索引后可按组织查找 Agent。');
  const importControl = `<button class="v13-action" data-agent-index-import>${hasIndex ? '更新只读索引' : '导入只读索引'}</button>`;
  const localTools = remoteOnly
    ? `<p>任务进度以 Mini 为准，无需导入。</p><details><summary>本机 Agent 目录（可选）</summary>${syncControl}${importControl}</details>`
    : syncControl + importControl;
  const knowledge = viewModel.knowledgeContext || { state: 'unknown', count: 0 };
  const knowledgeLabel = knowledge.state === 'ready' ? `已授权 ${Number(knowledge.count) || 0} 条知识摘要` : knowledge.state === 'uploading' ? '知识摘要导入中…' : '导入知识摘要';
  container.innerHTML = `<section class="agent-hero"><div><h2 title="Agent OS 管理与调用中心">Agent 工作台</h2><p>不修改 Vault · 不写飞书 · 不自动外发</p></div></section>
  ${remotePanel}
  ${renderLivePanel(viewModel)}
  ${!viewModel.liveStatus || board.known ? renderRunBoard(viewModel, viewModel.runFilter, board) : ''}
  <section class="run-directory">
    <header><h3>Agent 目录</h3>
      ${remoteOnly ? '' : localTools}
      <button class="v13-action" data-knowledge-context-import ${knowledge.state === 'uploading' ? 'disabled' : ''}>${escapeHtml(knowledgeLabel)}</button>
    </header>
    ${remoteOnly ? localTools : ''}
    <div class="agent-os-source" data-state="${escapeHtml(viewModel.agentOsImportState || 'idle')}"><span>${escapeHtml(sourceMessage)}</span><small>${hasIndex ? `索引生成于 ${escapeHtml(formatBeijingReadTime(viewModel.agentOsIndex.generatedAt))}` : '身份卡索引仅保存在本机。'}</small></div>
    ${hasIndex ? `<nav class="agent-os-filters" aria-label="Agent 分类">${FILTERS.map(([value, label]) => `<button class="v13-action ${viewModel.agentOsFilter === value ? 'active' : ''}" data-agent-os-filter="${value}">${label}</button>`).join('')}</nav>
    ${mobileAgentDirectory(directory)}
    <div class="agent-catalog">${agents.map(agentCard).join('') || renderState('empty', '该分类暂无 Agent')}</div>` : ''}
  </section>
  <details class="run-extra"><summary>工作入口与权限</summary>
    <section class="v13-panel agent-entry-guide" aria-label="Agent 工作入口"><h3>工作入口</h3><dl>
      <dt>Agent OS</dt><dd>查询身份卡、生成分析和任务草稿。</dd>
      <dt>Codex 专用会话</dt><dd>在 Codex 中查看工作台开发、验收和排程记录。</dd>
      <dt>Hermes 岗位</dt><dd>按岗位处理业务。本会话的对应入口待核验。</dd>
      <dt>飞书机器人与数据源</dt><dd>机器人用于飞书交互。本会话的对应机器人待核验。ERP 读取状态可在数据健康页查看。</dd>
    </dl><button type="button" class="v13-action" data-page="health">查看数据健康</button></section>
    ${capabilityPanel(viewModel.capabilityRegistry || [])}
  </details>
  <details class="run-extra"><summary>岗位席位与索引巡检</summary>${officePanel(viewModel, board)}${hasIndex ? patrolPanel(viewModel) : ''}</details>
  <details class="run-extra"><summary>历史执行台账</summary>${ledgerPanel(viewModel.executionLedger || [], board)}</details>
  ${detailsDrawer(viewModel.agentOsDetails, viewModel.relationReminderDrafts, viewModel.agentAnalysis, viewModel.agentTaskArchives, viewModel.agentContextCandidates)}`;
  bindRunPages(container, viewModel, board);
}
