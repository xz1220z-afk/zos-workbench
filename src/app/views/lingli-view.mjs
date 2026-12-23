import { companyMeasure } from '../executive-facts.mjs?v=2.15.0';
import { formatCurrency } from '../value-utils.mjs?v=2.15.0';

const measures = {leads:'招生管理',students:'学员主表',received:'收入管理',cost:'成本管理',profit:'实收减成本',consumed:'课时消耗管理'};

export function render(container,viewModel={}) {
  if (!container) return;
  const cards=Object.entries(measures).map(([key,hint])=>{
    const m=companyMeasure(viewModel,'lingli',key);
    const value=m.financial?formatCurrency(m.value,'待核验'):m.value?.toLocaleString('zh-CN') ?? '待核验';
    return `<article><button type="button" class="exec-measure" data-exec-company="lingli" data-exec-measure="${key}" aria-haspopup="dialog"><span>${m.label}</span><strong>${value}</strong><small>${hint} · 来源</small></button></article>`;
  }).join('');
  container.innerHTML=`<div class="company-cockpit" data-company="lingli">${cards}</div>${viewModel.sources?.lingli?'':'<p class="truth-note">玲丽教育数据待核验。</p>'}`;
}
