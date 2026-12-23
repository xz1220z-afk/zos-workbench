import { beijingDay, shiftDay, rowsOf, isWork, operatingFigures, activityWatch, companyRows, companyMeasure, deliveryWatch } from './executive-facts.mjs?v=2.15.1';
import { buildAlerts } from './studio-alerts.mjs?v=2.15.1';
import { buildMorningBrief } from './studio-brief.mjs?v=2.15.1';
import { partitionDecisions } from './decision-center.mjs?v=2.15.1';
import { homeSourcesUnverified, homeAppearsOffline, DECISION_SOURCES } from './homepage-presence.mjs?v=2.15.1';
import { formatCurrency, humanText } from './value-utils.mjs?v=2.15.1';

export function executiveSummary(model={}) {
  const today=beijingDay(model.today);
  const yesterday=today?shiftDay(today,-1):null;
  const syncPending=homeSourcesUnverified(model,'sync');
  const tasks=rowsOf(model.tasks).filter(isWork), decisions=rowsOf(model.decisions).filter(isWork);
  const done=[];
  for (const [source,rows] of [['任务',tasks],['Agent',rowsOf(model.agentRuns).filter(isWork)]]) {
    for(const row of rows) {
      if (!yesterday || row.approval?.scope==='draft_only' || !['done','completed','succeeded'].includes(row.status)
        || beijingDay(row.completedAt || row.doneAt || row.finishedAt)!==yesterday) continue;
      done.push({source,title:humanText(row.title || row.objective,'未命名'),id:row.id});
    }
  }
  const priorities=buildMorningBrief({...model,tasks,decisions});
  const queue=partitionDecisions(decisions).ceo;
  const pending=homeSourcesUnverified(model,...DECISION_SOURCES);
  const alerts=buildAlerts(model);
  const figures=operatingFigures(model);
  return {today,yesterday,done,syncPending,priorities,queue,pending,alerts,figures};
}

export function analyzeOperating(model,report=executiveSummary(model)) {
  const [w,h,l]=report.figures;
  const watch=activityWatch(model);
  const merchants=companyRows(model,'wanjia');
  const refunds=watch.flagged.filter(r=>/高退款/.test(String(r.anomalyFlag || ''))).length;
  const paid=merchants.filter(r=>r.paymentGmv>0).length;
  const full=w.count && merchants.length===w.count && merchants.every(r=>Number.isFinite(r.paymentGmv));
  const active=companyMeasure(model,'huahuo','projects')?.value;
  const students=companyMeasure(model,'lingli','students')?.value;
  const deadlines=deliveryWatch(model);
  const notice=deadlines.total && deadlines.covered<deadlines.total?`${deadlines.total-deadlines.covered} 个项目缺少可核实的交付期限。`:'';
  const late=report.alerts.items.filter(i=>i.source==='huahuo' && i.category==='business').length;
  return [
    { ...w, comparisonMetric:w.metric, fact:w.value==null?w.reason:full?`${w.count} 家中 ${paid} 家有支付，动销占比 ${(paid*100/w.count).toFixed(1)}%。`:'支付金额已读取，动销占比待核验。',
      advice:w.value==null?'先确认最近完整批次及匹配范围。':refunds?
        `本批 ${refunds} 家标记高退款，先核对退款订单及核销时间，再判断是否调整活动。` :watch.atRisk.length
        ?`有 ${watch.atRisk.length} 家商户连续三天无支付，优先核对是否停业或活动结束。`
        :full && paid===w.count?'本批匹配商户均有支付，结合后续核销和退款再判断经营表现。'
        :watch.covered?`${watch.covered} 家有连续日数据，未触发动销中断提醒。`:'连续日数据不足，先核对未动销商户，暂不判断流失。' },
    { ...h,comparisonMetric:h.value==null?'huahuo.activeProjects':h.metric,fact:(active==null?'':`在办 ${active} 项。`)+(h.value==null?h.reason+'。':h.value>0?`项目仍有 ${formatCurrency(h.value)} 待收。`:'项目待回款余额为零。')+notice,
      advice:late?`${late} 个项目超过明确的交付日，先核实交付与回款节点。`
        :h.value==null?'先核对合同与收款匹配，再安排催收。':h.value>0?'按合同收款节点核查，未到期的款项不计逾期。':'继续核对交付是否完成，结清不代表已交付。' },
    { ...l,comparisonMetric:'lingli.students',fact:(students==null?'':`在读 ${students} 人。`)+(l.value==null?l.reason+'。':`本月已核实入账 ${formatCurrency(l.value)}。`),
      advice:l.value==null?'核对本月收入表与凭证，暂缓判断收入变化。':'对照本月招生与缴费凭证，区分新生缴费和续费。' },
  ];
}

// No titles, row identifiers, names, addresses, free text, or raw financial entries.
export function analysisRequest(model,report=executiveSummary(model)) {
  const active=companyMeasure(model,'huahuo','projects')?.value;
  const students=companyMeasure(model,'lingli','students')?.value;
  if (homeAppearsOffline(model) || !report.today || model.autoRefresh?.phase==='authentication_required'
    || (active==null && students==null && report.figures.every(f=>f.value==null))) return null;
  const evidence=report.figures.map(f=>`${f.name} ${f.label} ${f.value==null?'待核验':f.value+' 元'}，日期 ${f.date || '未提供'}${f.count!=null?'，匹配 '+f.count+' 家':''}`);
  const coverage=activityWatch(model);
  const question=[
    '请给负责人写一份简短经营判断，仅依据下列汇总，按公司分列事实、待确认和第一步建议，最多 240 字。禁止猜测增长、延期或客户流失。万嘉 GMV 非收入，花火待收不等于逾期。缺数据时先说明核对方法。无需执行任务。',
    '观察日 '+report.today, ...evidence,
    '花火在办项目 '+(active??'待核验')+'，玲丽在读人数 '+(students??'待核验'),
    '待决策 '+(report.pending?'待核验':report.queue.length)+'，已发现需处理项 '+(report.alerts.critical+report.alerts.warning),
    coverage.covered?`连续日核验 ${coverage.covered} 家，动销中断 ${coverage.atRisk.length} 家`:'无足够连续日数据',
  ].join('\n');
  return {mode:'command',interactionMode:'text',command:{scope:'auto',intent:'business_summary',riskLevel:'L0'},
    page:{route:'dashboard',title:'经营分析'},question};
}
