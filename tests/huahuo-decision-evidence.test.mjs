import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDecisionAction, partitionDecisions, projectDecisionEvidence } from '../src/app/decision-center.mjs';
import { createOperatingLoop } from '../src/app/operating-loop.mjs';
import { render } from '../src/app/views/decision-view.mjs';

const now = '2026-12-15T16:15:00.000Z';
function previous(id, overrides = {}) {
  return {
    id: `huahuo:${id}:unfinished`, source: 'huahuo', category: 'unfinished', sourceRecordId: id,
    status: 'open', revision: 2, recommendedAction: '请核对负责人、下一步和完成时间',
    factSummary: `项目 ${id}：存在未完成动作 / 交付 / 任务；回款 / 收款待处理`,
    ...overrides,
  };
}
function project(id, overrides = {}) {
  return {
    id: `business-${id}`, sourceRecordId: id, projectName: `项目 ${id}`, stage: '执行中',
    deliveryStatus: '待交付', revenueStatus: '待回款', shootingDate: '1793721600000', updatedAt: '1793721600000',
    ...overrides,
  };
}
function fixture(decisions, records) {
  const facts = {
    source: 'huahuo', contractVersion: '1.3', records: { records },
    health: { coverageComplete: true, lastSuccessAt: now, recordCount: records.length },
  };
  return createOperatingLoop({
    userId: 'owner', deviceId: 'device', now: () => now, approvalClient: {},
    initialState: { decisions, sources: { huahuo: facts } },
    refreshBusiness: async () => facts,
  });
}

test('旧版缺证据决策保留为待复核，刷新、简报、详情和撤销均不冒用旧状态', async () => {
  const decisions = ['a', 'b', 'c', 'd', 'e'].map(id => previous(id));
  decisions.push(previous('h', { status: 'pending_resolution' }));
  const snapshot = structuredClone(decisions);
  const loop = fixture(decisions, [project('a'), project('b'), project('c'), project('d', { stage: '已关闭' })]);
  for (let cycle = 0; cycle < 3; cycle++) {
    if (cycle) await loop.refresh('huahuo');
    const raw = loop.getState();
    assert.deepEqual(raw.decisions, snapshot);
    const projected = projectDecisionEvidence(raw.decisions, raw.sources.huahuo);
    const queues = partitionDecisions(projected);
    assert.deepEqual([queues.ceo.length, queues.followUp.length, queues.history.length], [0, 5, 1]);
    assert.equal(queues.followUp.filter(d => d.verificationReason.includes('旧版')).length, 3);
    assert.match(queues.followUp[3].verificationReason, /已关闭/);
    assert.match(queues.followUp[4].verificationReason, /未匹配/);
    assert.deepEqual(structuredClone(projected), snapshot);
    assert.deepEqual(JSON.parse(JSON.stringify(projected)), snapshot);
    assert.deepEqual(raw.decisions, snapshot);
    const container = {};
    render(container, { decisions: projected, decisionUi: { action: { decisionId: projected[0].id, action: 'source' } } });
    assert.match(container.innerHTML, /其中 5 条待复核/);
    assert.doesNotMatch(container.innerHTML, /回款 \/ 收款待处理|data-preview-decision|decision-card-ceo/);
    const section = loop.ensureDailyBrief().sections;
    assert.deepEqual(section.decisions, []);
    assert.deepEqual(section.risks, []);
    assert.deepEqual(section.todayTop3, []);
    const escalated = applyDecisionAction(projected[0], 'escalate', '本人确认', { now });
    assert.equal('verificationReason' in escalated, false);
    assert.equal(partitionDecisions(projectDecisionEvidence([escalated], raw.sources.huahuo)).ceo.length, 1);
  }
});

test('明确本人决策、手工记录和有来源的待回款保留，已委派与历史保持原状态', async () => {
  const manual = previous('manual', { id: 'custom', recommendedAction: '核定付款安排' });
  const ceo = previous('ceo', { decisionScope: 'ceo', decisionNote: '本人处理' });
  const owner = previous('owner', { requiresCeoDecision: false });
  const historical = previous('history', { status: 'approved' });
  const confirmed = project('real', { updatedAt: now, statusEvidence: 'source' });
  const loop = fixture([manual, ceo, owner, historical], [confirmed, { ...confirmed, id: 'm', sourceRecordId: 'manual' }]);
  await loop.refresh('huahuo');
  const raw = loop.getState();
  for (const old of [manual, ceo, owner, historical]) assert.deepEqual(raw.decisions.find(x => x.id === old.id), old);
  const queues = partitionDecisions(projectDecisionEvidence(raw.decisions, raw.sources.huahuo));
  assert.deepEqual(queues.ceo.map(d => d.sourceRecordId).sort(), ['ceo', 'manual', 'real']);
  assert.deepEqual(queues.followUp, [owner]);
  assert.deepEqual(queues.history, [historical]);
});

test('缺失花火来源时保留待核对入口，重获有效依据后可重新判断', () => {
  const open = previous('p');
  const [pending] = projectDecisionEvidence([open], null);
  assert.match(pending.verificationReason, /尚未读取/);
  const verified = projectDecisionEvidence([pending], { records: [project('p', { statusEvidence: 'source' })] });
  assert.equal(partitionDecisions(verified).ceo.length, 1);
  assert.equal(verified[0].verificationReason, undefined);
  const settled = project('p', { statusEvidence: 'source', deliveryStatus: '已交付', revenueStatus: '已回款' });
  const [again] = projectDecisionEvidence(verified, { records: [settled] });
  assert.match(again.verificationReason, /没有待回款依据/);
});
