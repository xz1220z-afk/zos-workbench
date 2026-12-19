import { displayValue } from './view-utils.mjs?v=2.12.10';
import { formatCurrency } from '../value-utils.mjs?v=2.12.10';

export function render(container, viewModel = {}) {
  if (!container) return;
  const source = viewModel.sources?.lingli;
  const company = viewModel.companyOperating?.lingli;
  container.innerHTML = `<div class="company-cockpit" data-company="lingli">
    <article><span>招生线索</span><strong>${displayValue(company?.operations?.leads?.value, '待核验')}</strong><small>飞书 ERP</small></article>
    <article><span>在读学员</span><strong>${displayValue(company?.operations?.students?.value, '待核验')}</strong><small>学员主表</small></article>
    <article><span>本月实收</span><strong>${formatCurrency(company?.finance?.cashIn?.value, '待核验')}</strong><small>收入管理</small></article>
    <article><span>本月成本</span><strong>${formatCurrency(company?.finance?.cost?.value, '待核验')}</strong><small>成本管理</small></article>
    <article><span>本月毛利</span><strong>${formatCurrency(company?.finance?.grossProfit?.value, '待核验')}</strong><small>实收减成本</small></article>
    <article><span>课消完成</span><strong>${displayValue(company?.operations?.consumed?.value, '待核验')}</strong><small>课时消耗管理</small></article>
  </div>${source ? '' : '<p class="truth-note">玲丽教育数据待核验。</p>'}`;
}
