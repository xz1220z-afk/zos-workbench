import { huahuoOrderNote, evidenceSummary } from '../source-evidence.mjs?v=2.12.10';
import { escapeHtml, renderState } from './view-utils.mjs?v=2.12.10';
import { formatBeijingReadTime, formatBusinessDate, formatCurrency } from '../value-utils.mjs?v=2.12.10';

function valueOf(item) {
  if (!item.available) return '待核验';
  return item.format === 'currency' ? formatCurrency(item.value) : new Intl.NumberFormat('zh-CN').format(item.value);
}

function sourceText(source = {}, summary) {
  if (source.state === 'synced' && source.recordCount === 0 && Object.keys(summary || {}).length) return '已读取 · 仅有汇总数据';
  if (source.state === 'synced') return `已连接 · ${source.recordCount ?? '—'} 条记录`;
  if (source.state === 'failed') return `读取失败 · ${source.safeCode || '待检查'}`;
  return '等待真实数据连接';
}

function evidenceNote(company, source) {
  if (!source) return '';
  if (company === 'huahuo') {
    const summary = evidenceSummary(company, source) || {};
    const lines = [];
    if (summary.receivedAmount == null && Number.isFinite(summary.receiptLedgerAmount)) {
      const count = summary.unverifiedReceiptCount;
      const pending = Number.isSafeInteger(count) && count > 0 ? `${count} 笔收款待核验` : '到账凭据待核验';
      lines.push(`收款台账合计 ${formatCurrency(summary.receiptLedgerAmount)}，${pending}。`);
    }
    if (summary.outstandingAmount == null) lines.push('待回款需逐项目核对合同和实收。');
    lines.push(huahuoOrderNote(source));
    return lines.filter(Boolean).join(' ');
  }
  if (company === 'lingli') {
    const status = source.dataStatus || {};
    const lines = [];
    if (status.currentMonthIncomeRows === 0) lines.push('本月暂无有效入账记录，实收待核验。');
    if (status.costDate) lines.push(`成本记录截至 ${formatBusinessDate(status.costDate)}。`);
    if (Number.isSafeInteger(status.excludedCostRows) && status.excludedCostRows > 0) {
      lines.push(`${status.excludedCostRows} 条成本记录的类别待核对，未计入汇总。`);
    }
    return lines.join(' ');
  }
  return '';
}

export function render(container, viewModel = {}, company) {
  if (!container) return;
  const cockpit = viewModel.companyCockpits?.[company];
  if (!cockpit) { container.innerHTML = renderState('empty', '公司经营驾驶舱'); return; }
  const source = viewModel.sources?.[company];
  const note = evidenceNote(company, source);
  const businessDate = formatBusinessDate(source?.dataStatus?.dataDate ?? source?.dataDate);
  const readTime = formatBeijingReadTime(source?.fetchedAt);
  container.innerHTML = `<div class="company-operating-stack" data-company-cockpit="${escapeHtml(company)}">
    <section class="company-tier company-tier-summary"><header><div><span class="v13-eyebrow">CEO OVERVIEW</span><h2>CEO 总览</h2></div><span class="source-pill">${escapeHtml(sourceText(cockpit.source, source?.summary))}</span></header><div class="company-summary-grid">${cockpit.summary.map((item) => `<article><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(valueOf(item))}</strong><small>${item.available ? '飞书 ERP' : '字段待核验'}</small></article>`).join('')}</div>${note ? `<p class="company-proof-note">${escapeHtml(note)}</p>` : ''}</section>
    <section class="company-tier"><header><div><span class="v13-eyebrow">OPERATING ANALYSIS</span><h2>经营分析</h2></div></header><div class="company-analysis-grid">${cockpit.analysis.map((item) => `<article><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p><small>${cockpit.source.state === 'synced' ? '基于当前事实源分析' : '连接后自动生成经营判断'}</small></article>`).join('')}</div></section>
    <section class="company-tier company-risk-intel-grid"><div><header><h2>当前风险</h2><span>${cockpit.risks.length} 条</span></header>${cockpit.risks.length ? `<div class="v13-list">${cockpit.risks.map((item) => `<div class="v13-row"><strong>${escapeHtml(item.factSummary || item.title || '待核对事项')}</strong></div>`).join('')}</div>` : renderState('empty', '当前风险')}</div><div><header><h2>相关情报</h2><span>${cockpit.intelligence.length} 条</span></header>${cockpit.intelligence.length ? `<div class="v13-list">${cockpit.intelligence.map((item) => `<div class="v13-row"><strong>${escapeHtml(item.title)}</strong></div>`).join('')}</div>` : renderState('empty', '相关情报')}</div></section>
    <section class="company-tier company-tier-evidence"><header><div><span class="v13-eyebrow">SOURCE EVIDENCE</span><h2>原始明细与专业工具</h2><p>${company === 'lingli' ? '最近入账' : '数据截至'} ${businessDate} · 最近读取 ${readTime}</p></div><button class="v13-action v13-action-primary" data-company-specialist="${escapeHtml(cockpit.specialistAction.targetId)}">${escapeHtml(cockpit.specialistAction.label)}</button></header></section>
  </div>`;
}
