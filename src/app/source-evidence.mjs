import { dateKey } from './calendar-range.mjs?v=2.12.10';

const CLOSED = /^(已关闭|关闭|已取消|已作废|作废|已终止|已归档)$/;
const TEST = /(?:^|[^a-z])test(?:$|[^a-z])|^(?:【|\[)?测试(?:项目|单|数据|[-_\s】\]]|$)/i;

export function excludedHuahuoProject(row = {}) {
  return row.excludedFromOperations === true || /^(是|true|1)$/i.test(String(row.isTest ?? row.是否测试 ?? '').trim())
    || [row.stage, row.status, row.项目状态, row.当前阶段].some(value => CLOSED.test(String(value ?? '').trim()))
    || [row.projectName, row.projectId, row.项目名称, row.项目编号, row.id].some(value => TEST.test(String(value ?? '').trim()));
}

export function projectDate(value, dayOnly = false) {
  if (!value) return null;
  const text = String(value).trim();
  if (/^\d{13}$/.test(text)) {
    const stamp = Number(text);
    if (!stamp) return null;
    return dayOnly ? dateKey(stamp) : new Date(stamp).toISOString();
  }
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(text) || !Number.isFinite(Date.parse(text))) return null;
  const day = text.slice(0, 10);
  if (new Date(day).toISOString().slice(0, 10) !== day || Date.parse(text) === 0) return null;
  return text;
}

// Version 1.3 synthesized the capture time, two pending statuses and a
// last-update time. Preserve the source snapshot and never write these
// compatibility corrections back into the business table.
function huahuoRow(row, facts) {
  const item = { ...row, excludedFromOperations: excludedHuahuoProject(row) };
  const legacy = row.statusEvidence !== 'source' && (facts.contractVersion === '1.3' || row.contractVersion === '1.7');
  if (legacy) {
    if (row.updatedAt && row.updatedAt === row.shootingDate) item.updatedAt = null;
    const stamps = [facts.fetchedAt, facts.health?.lastSuccessAt, facts.records?.scannedAt];
    if (typeof row.shootingDate === 'string' && row.shootingDate.includes('T')
        && stamps.some(stamp => Math.abs(Date.parse(stamp) - Date.parse(row.shootingDate)) < 1000)) {
      item.shootingDate = null;
    }
    if (row.deliveryStatus === '待交付' && row.revenueStatus === '待回款') {
      item.statusUnverified = true;
      item.deliveryStatus = '未提供';
      item.revenueStatus = '未提供';
    }
  }
  for (const key of ['shootingDate', 'startAt', 'endAt']) {
    if (key in item) item[key] = projectDate(item[key], key === 'shootingDate');
  }
  if (/^\d{13}$/.test(String(item.updatedAt))) item.updatedAt = projectDate(item.updatedAt);
  return item;
}

export function evidenceSummary(source, facts) {
  const summary = facts?.summary;
  if (!summary) return summary;
  if (source === 'huahuo') {
    if (summary.unverifiedReceiptCount > 0) {
      // The ledger may contain other orders. Keep independently matched project balances.
      if (summary.amountBasis === 'project_matched') return { ...summary, receivedAmount: null };
      return { ...summary, receivedAmount: null, matchedReceivedAmount: null, outstandingAmount: null };
    }
    if (summary.amountBasis === 'unverified') return { ...summary, outstandingAmount: null };
    if (facts.contractVersion === '1.3' && !summary.amountBasis) {
      const old = { ...summary, outstandingAmount: null };
      if (old.contractAmount === 0) old.contractAmount = null;
      // Older caches aggregate the whole ledger without checking proof of payment.
      if (old.receivedAmount > 0) old.receiptLedgerAmount = old.receivedAmount;
      old.receivedAmount = null;
      return old;
    }
  }
  if (source === 'lingli') {
    const rows = facts.dataStatus?.currentMonthIncomeRows;
    if (rows === 0 || (facts.contractVersion === '1.6' && summary.received === 0 && !(Number.isInteger(rows) && rows > 0))) {
      return { ...summary, received: null, grossProfit: null };
    }
  }
  return summary;
}

export function huahuoOrderNote(source, visibleMonth) {
  if (!source) return '';
  const coverage = source.dataStatus?.orderCoverage;
  if (!coverage) return '订单与项目的排期覆盖情况待核验。';
  const { month, candidateOrders, rescheduledOrders } = coverage;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
    || ![candidateOrders, rescheduledOrders].every(n => Number.isSafeInteger(n) && n >= 0)) return '订单排期待核验。';
  if ((visibleMonth && month !== visibleMonth) || !candidateOrders && !rescheduledOrders) return '';
  const counts = [candidateOrders && `${candidateOrders} 笔待核对`, rescheduledOrders && `${rescheduledOrders} 笔已改期`].filter(Boolean);
  return `花火 ${Number(month.slice(-2))} 月有 ${counts.join('、')}，尚未关联项目，未计入日程。`;
}

export function normalizeSourceFacts(source, facts) {
  if (!facts || !['huahuo','lingli'].includes(source)) return facts;
  const safe = { ...facts };
  if (facts.summary) safe.summary = evidenceSummary(source, facts);
  if (source === 'huahuo') {
    const rows = Array.isArray(facts.records) ? facts.records : facts.records?.records;
    if (Array.isArray(rows)) {
      const clean = rows.map(row => huahuoRow(row, facts));
      safe.records = Array.isArray(facts.records) ? clean : { ...facts.records, records: clean };
    }
  }
  return safe;
}
