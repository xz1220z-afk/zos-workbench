// Only an actual update timestamp can substantiate a stale-project warning.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectRisks } from '../src/risk-detector.mjs';
import { extractHuahuoRecord, summarizeHuahuoRecords } from '../src/huahuo-data.mjs';

const ASOF = '2026-07-31T00:00:00.000Z';

// All reason labels across a risk list (flattened) — used to assert no
// 'Infinity' leaked into any human-readable reason.
function allReasonLabels(risks) {
  return risks.flatMap((r) => r.reasons.map((x) => x.label));
}

test('有 updatedAt 时正常计算 daysSince（有限、精确）', () => {
  const fresh = extractHuahuoRecord({
    id: 'h-fresh', projectName: '近期更新', shootingDate: '2026-07-29',
    updatedAt: '2026-07-29', stage: '后期中',
    deliveryStatus: '已交付', revenueStatus: '已回款', profitStatus: '盈利',
  });
  const stale = extractHuahuoRecord({
    id: 'h-stale', projectName: '停滞', shootingDate: '2026-07-19',
    updatedAt: '2026-07-19', stage: '拍摄中',
    deliveryStatus: '待交付', revenueStatus: '待回款', profitStatus: '待核算',
  });
  const risks = detectRisks([fresh, stale], 'huahuo', { asOf: ASOF });
  const staleRisk = risks.find((r) => r.recordId === 'h-stale');
  assert.ok(staleRisk, '停滞记录应被标记');
  const staleReason = staleRisk.reasons.find((x) => x.code === 'stale');
  assert.ok(staleReason, '应产生 stale 原因');
  assert.match(staleReason.label, /已停滞 12 天/, 'daysSince 应为有限值 12，而非 Infinity');
  assert.ok(!staleReason.label.includes('Infinity'));
});

test('只有拍摄日期时不推断停滞天数，保留真实的待回款提示', () => {
  // 仅提供飞书拍摄日期，不提供更新时间 —— 模拟旧契约缺失字段的场景。
  const raw = {
    id: 'h-noupdate', projectName: '无更新时间',
    拍摄日期: '2026-07-21', // 10 天前
    stage: '后期中', deliveryStatus: '已交付', revenueStatus: '已回款', profitStatus: '盈利',
  };
  const rec = extractHuahuoRecord(raw);
  assert.equal(rec.updatedAt, null);
  assert.equal(rec.shootingDate, '2026-07-21');
  assert.deepEqual(detectRisks([rec], 'huahuo', { asOf: ASOF }), []);
  const risks = detectRisks([{ ...rec, revenueStatus: '待回款' }], 'huahuo', { asOf: ASOF });
  assert.deepEqual(risks[0].reasons.map(item => item.code), ['unfinished', 'revenue_pending']);
  assert.ok(allReasonLabels(risks).every(label => !label.includes('交付')));
  assert.ok(allReasonLabels(risks).every((l) => !l.includes('Infinity')));
});

test('时间与业务状态全部缺失时不填默认日期、不推断待交付或待回款', () => {
  const raw = { id: 'h-empty', projectName: '无日期' };
  const rec = extractHuahuoRecord(raw);
  assert.equal(rec.updatedAt, null);
  assert.equal(rec.shootingDate, null);
  assert.equal(rec.revenueStatus, '未提供');
  assert.equal(rec.deliveryStatus, '未提供');
  const epoch = { ...rec, id: 'legacy', updatedAt: '1970-01-01T00:00:00.000Z' };
  assert.deepEqual(detectRisks([rec, epoch], 'huahuo', { asOf: ASOF }), []);
});

test('不误判全部花火项目（近期且已交付/已回款的健康项目不报警）', () => {
  const healthy = extractHuahuoRecord({
    id: 'h-healthy', projectName: '健康项目', shootingDate: '2026-07-29',
    updatedAt: '2026-07-29', stage: '后期中',
    deliveryStatus: '已交付', revenueStatus: '已回款', profitStatus: '盈利',
  });
  const stale = extractHuahuoRecord({
    id: 'h-stale2', projectName: '停滞项目', shootingDate: '2026-07-18',
    updatedAt: '2026-07-18', stage: '拍摄中',
    deliveryStatus: '待交付', revenueStatus: '待回款', profitStatus: '待核算',
  });
  const noUpdate = extractHuahuoRecord({
    id: 'h-noupdate2', projectName: '无更新时间', 拍摄日期: '2026-07-20',
    stage: '后期中', deliveryStatus: '已交付', revenueStatus: '已回款', profitStatus: '盈利',
  });
  const risks = detectRisks([healthy, stale, noUpdate], 'huahuo', { asOf: ASOF });
  assert.deepEqual(risks.map(r => r.recordId), ['h-stale2']);
});

test('已关闭、明确标记测试和缺证据的旧状态不产生风险或经营计数', () => {
  const raw = { projectName: '日常拍摄', stage: '执行中', deliveryStatus: '待交付', revenueStatus: '待回款' };
  const records = [
    extractHuahuoRecord({ ...raw, id: 'closed', stage: '已关闭' }),
    extractHuahuoRecord({ ...raw, id: 'sandbox', projectName: 'TEST-内部验收' }),
    extractHuahuoRecord({ ...raw, id: 'flag', 是否测试: '是' }),
    { ...raw, id: 'old-defaults', statusUnverified: true },
    extractHuahuoRecord({ id: 'missing', projectName: '客户活动', 交付状态: '待核实', 收款状态: '不确定' }),
  ];
  assert.deepEqual(detectRisks(records, 'huahuo', { asOf: ASOF }), []);
  const counts = summarizeHuahuoRecords({ records });
  assert.deepEqual([counts.active, counts.pendingDelivery, counts.revenuePending, counts.atRisk], [2, 0, 0, 0]);
  const real = extractHuahuoRecord({ ...raw, id: 'real', stage: '已完成', statusEvidence: 'source', deliveryStatus: '已交付' });
  assert.equal(detectRisks([real], 'huahuo', { asOf: ASOF })[0].recordId, 'real');
});
