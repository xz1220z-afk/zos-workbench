import { homeSourcesUnverified } from './homepage-presence.mjs?v=2.15.2';
import { excludedHuahuoProject, evidenceSummary } from './source-evidence.mjs?v=2.15.2';
import { latestWanjiaSnapshot, wanjiaMatchScope } from './wanjia-ops-center.mjs?v=2.15.2';
import { dateKey } from './calendar-range.mjs?v=2.15.2';

export const COMPANIES = Object.freeze({
  wanjia: { name:'万嘉网络', page:'local-life', label:'支付 GMV', metric:'wanjia.paymentGmv' },
  huahuo: { name:'花火影像', page:'spark-media', label:'待回款', metric:'huahuo.outstandingAmount' },
  lingli: { name:'玲丽教育', page:'lingli', label:'本月实收', metric:'lingli.received' },
});
export const rowsOf = value => Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : [];
const finite = value => Number.isFinite(value) ? value : null;
export function isWork(item) {
  return Boolean(item) && typeof item==='object' && !Array.isArray(item) && !item?.private && !item?.deletedAt && !item?.deleted && !item?.archived && !item?.archivedAt
    && !item?.localOnly && !item?.agentContext?.localOnly && String(item?.agentContext?.agentId || '').toUpperCase()!=='REL-001'
    && !['private','life','personal','local_only'].includes(item?.privacy)
    && !['private','life','personal'].includes(item?.scope) && item?.company !== 'life'
    && item?.confidentiality !== 'private' && String(item?.agentId || '').toUpperCase() !== 'REL-001'
    && !['deleted','cancelled','canceled','archived','void'].includes(item?.status);
}

export function beijingDay(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{13}$/.test(s)) return Number(s) > 0 ? dateKey(Number(s)) : null;
  if (!/^\d{4}-\d{2}-\d{2}(?:[ T]\d\d:\d\d.*)?$/.test(s)) return null;
  const day = s.slice(0,10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day) return null;
  if (s === day) return day;
  const instant = /(?:Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : s.replace(' ','T') + '+08:00';
  return Number.isFinite(Date.parse(instant)) ? dateKey(instant) : null;
}
export function shiftDay(day,n) {
  return new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
}

export function usableSource(model,company) {
  const s=model.sources?.[company];
  return !homeSourcesUnverified(model,company) && !s?.safeCode && !['failed','error','offline','stale','cached'].includes(s?.state)
    && !['failed','error'].includes(s?.health?.state) && s?.dataStatus?.validation !== 'failed'
    && s?.dataStatus?.state !== 'validation_failed';
}

// The latest reconciled batch is often D-1. It is eligible for dated drill-down,
// never for treating yesterday's merchants as today's real-time activity.
export function companyRows(model, company) {
  const s=model.sources?.[company];
  if (!s || !usableSource(model,company)) return [];
  if (company==='wanjia' && (s.latestSnapshot || s.dataStatus?.latestRecordCount != null)) {
    const latest=latestWanjiaSnapshot(s);
    return latest && (!model.today || latest.dataDate<=model.today) ? s.latestSnapshot.records.filter(isWork) : [];
  }
  const records=rowsOf(Array.isArray(s.records)?s.records:s.records?.records).filter(isWork);
  if (company==='huahuo') return records.filter(r=>!excludedHuahuoProject(r));
  if (company==='wanjia' && s.dataStatus && s.dataStatus.state!=='realtime_validated') return [];
  return records;
}

export function operatingFigures(model={}) {
  return Object.entries(COMPANIES).map(([key,definition])=>{
    const source=model.sources?.[key];
    const summary=evidenceSummary(key,source);
    const finance=model.companyOperating?.[key]?.finance;
    const status=source?.dataStatus;
    const date=beijingDay(status?.dataDate ?? source?.dataDate);
    const unverified=!usableSource(model,key) || Boolean(date && model.today && date>model.today);
    const result={...definition,key,date,readAt:source?.fetchedAt,unverified,value:null,count:null,
      dateLabel:key==='lingli' && status?.dataDate ? '最近入账' : '数据截至'};
    let value;
    if (key==='wanjia') {
      const latest=latestWanjiaSnapshot(source);
      const current=!status || (status.state==='realtime_validated' && (!status.validation || status.validation==='passed')
        && (!model.today || status.dataDate===model.today) && status.latestRecordCount==null);
      value=latest ? latest.paymentGmv : !source?.latestSnapshot && current
        ? model.companyOperating?.wanjia?.businessVolume?.value ?? summary?.paymentGmv : null;
      result.count=!unverified && latest ? latest.totalMerchants : null;
      result.scope=latest && !unverified && source.latestSnapshot.records.every(r=>r.syncBatchId)
        ? wanjiaMatchScope(source,latest) : null;
      if (latest && model.today && beijingDay(model.today)===model.today && latest.dataDate===shiftDay(model.today,-1) && status?.singleDay===true)
        result.metric='wanjia.matchedPaymentGmv';
      result.caption=(result.scope?'匹配商户':latest?'最近批次':'')+'支付 GMV';
      result.rule='仅统计通过核验的支付金额。GMV 不计作公司收入，未匹配的商户不计入本批。';
    } else if (key==='huahuo') {
      value=summary && Object.hasOwn(summary,'outstandingAmount') ? summary.outstandingAmount : finance?.outstanding?.value;
      result.rule='取项目待回款汇总。未核实的收款凭证不能用于抵扣余额，拍摄日期不代表结算日期。';
    } else {
      value=summary && Object.hasOwn(summary,'received') ? summary.received : finance?.cashIn?.value;
      if (status?.currentMonthIncomeRows===0 || (model.today && date && date.slice(0,7)!==model.today.slice(0,7))) value=null;
      result.rule='只看本月有入账凭证的实收。历史账本不填入本月，缺少凭证时保留空值。';
    }
    result.value=unverified?null:finite(value);
    result.reason=unverified ? '本轮未核实' : summary?.unverifiedReceiptCount > 0 ? '收款凭证待核实'
      : status?.currentMonthIncomeRows===0 ? '本月暂无入账凭证' : '缺少核算依据';
    return result;
  });
}

const closed = /^(?:done|completed|complete|closed|delivered|cancelled|archived|已完成|完成|已结案|结案|已交付|已交片|已交付完成|已完工|已关闭|已取消|已归档|作废)$/i;
function isOpenProject(item) {
  return isWork(item) && !item.completedAt && !item.deliveredAt
    && ![item.status,item.stage,item.deliveryStatus].some(v=>closed.test(String(v || '').trim()));
}
function projectDue(item) {
  if (!isOpenProject(item) || item.statusUnverified || ![item.status,item.stage,item.deliveryStatus]
    .some(v=>v && v!=='未提供' && v!=='未知')) return null;
  return beijingDay(item.deliveryDueDate || item.deliveryDeadline || item.deliveryDueAt || item.deadline || item.dueDate || item.dueAt);
}

export function deliveryWatch(model={}) {
  const s=model.sources?.huahuo;
  if (!usableSource(model,'huahuo') || !Array.isArray(s?.records?.records ?? s?.records))
    return {total:null,covered:null,unresolved:null,complete:false};
  const records=companyRows(model,'huahuo').filter(isOpenProject);
  const ids=records.map(item=>String(item.id || item.sourceRecordId || '').trim());
  const covered=records.filter((item,n)=>projectDue(item) && ids[n] && ids.indexOf(ids[n])===ids.lastIndexOf(ids[n])).length;
  const raw=s.dataStatus?.deliveryCoverage?.unresolved;
  const unresolved=Number.isSafeInteger(raw) && raw>=0?raw:null;
  return {total:records.length,covered,unresolved,complete:records.length===covered && unresolved===0};
}

export function companyBatch(model,key) {
  const latest=model.sources?.wanjia?.latestSnapshot;
  return key==='wanjia' && latest ? JSON.stringify([latest.dataDate,latest.records?.[0]?.syncBatchId]) : '';
}
function overdueProject(item,today,source) {
  const deadline=projectDue(item);
  if (!deadline || deadline>=today) return null;
  const id=String(item.id || item.sourceRecordId || '').trim();
  if (!id) return null;
  const days=(Date.parse(today)-Date.parse(deadline))/86400000;
  const local=source==='projects';
  return { id:'late-'+source+'-'+id, source, recordId:id, category:'business', severity:'warning', days,
    page:local?'enterprise':'spark-media',action:'查看项目', title:'项目逾期 · '+(item.projectName || item.title || item.name || '未命名项目'),
    detail:`约定截止日 ${deadline}，已过 ${days} 天。请核实交付或改期记录。` };
}

function paymentTrails(source,snapshot,records) {
  const window=source?.paymentWindow;
  const invalid=()=>new Map();
  if (source?.dataStatus?.singleDay!==true || !['historical_snapshot','realtime_validated'].includes(source?.dataStatus?.state)
    || window?.version!==1 || window.day!==snapshot.dataDate || !Array.isArray(window.rows)
    || window.rows.length!==records.length || !records.length) return invalid();
  const trails=new Map();
  for(const item of window.rows) {
    if (!Array.isArray(item) || item.length!==2) return invalid();
    const [key,pattern]=item;
    if (typeof key!=='string' || !key || trails.has(key) || typeof pattern!=='string' || !/^[01]{1,4}$/.test(pattern)) return invalid();
    trails.set(key,pattern);
  }
  for(const row of records) {
    if (!row.syncBatchId || !Number.isFinite(row.paymentGmv) || row.paymentGmv<0 ||
      !trails.get(row.merchantId)?.endsWith(row.paymentGmv>0?'1':'0')) return invalid();
  }
  return trails;
}

export function activityWatch(model) {
  const source=model.sources?.wanjia, history=source?.history || source?.historical;
  const latest=latestWanjiaSnapshot(source);
  const result={covered:0,atRisk:[],flagged:[],labels:null,windowDays:0,date:latest?.dataDate || null};
  const today=beijingDay(model.today);
  if (!today || !latest || latest.dataDate<shiftDay(today,-1) || latest.dataDate>today
    || !usableSource(model,'wanjia')) return result;
  const matched=companyRows(model,'wanjia');
  const withLevel=matched.filter(row=>/^(?:高|高风险|high|中|中风险|medium|低|低风险|low)$/i.test(String(row.riskLevel || '').trim())
    && !(/^(?:高|高风险|high)$/i.test(String(row.riskLevel).trim()) && /^(?:无|0|否|false|正常|无异常)$/i.test(String(row.anomalyFlag || '').trim())));
  result.labels=withLevel.length || null;
  result.flagged=withLevel.filter(row=>/^(?:高|高风险|high)$/i.test(String(row.riskLevel).trim()));
  const trails=paymentTrails(source,latest,matched);
  const historical=history?.availability?.state==='validated'?rowsOf(history.rows || history.records):[];
  if (!trails.size && !historical.length) return result;
  // Four consecutive daily increments. Period snapshots, duplicates and blanks
  // cannot establish a break in activity. Only surface the risk for matched shops.
  const end=latest.dataDate, days=[-3,-2,-1,0].map(n=>shiftDay(end,n));
  const counts=new Map();
  for(const row of historical) {
    if ((row.sourceKind || row.source_kind)!=='daily_increment') continue;
    const id=String(row.merchantId ?? row.merchant_id ?? '').trim();
    const day=String(row.businessDate || row.business_date || row.dataDate || '');
    if (!id || !days.includes(day)) continue;
    if (!counts.has(id)) counts.set(id,new Map());
    const group=counts.get(id), value=finite(row.paymentGmv ?? row.payment_gmv);
    group.set(day,group.has(day)?null:value);
  }
  for(const row of matched) {
    const id=String(row.merchantId || '').trim(),values=counts.get(id);
    const trail=trails.get(id) || '';
    result.windowDays=Math.max(result.windowDays,trail.length);
    if (!id || !Number.isFinite(row.paymentGmv) || row.paymentGmv<0) continue;
    // If a daily history record exists, it must agree with any overlapping
    // cache evidence. A malformed or duplicate entry blocks the alert.
    const bits=days.map((day,i)=>{
      const cached=trail[i+trail.length-days.length];
      if (!values?.has(day)) return cached;
      const amount=values.get(day);
      if (!Number.isFinite(amount) || amount<0 || (day===end && amount!==row.paymentGmv)) return null;
      const fact=amount>0?'1':'0';
      return cached && cached!==fact?null:fact;
    });
    if (!bits.every(bit=>bit==='1' || bit==='0')) continue;
    result.covered++;
    if (bits.join('')==='1000') result.atRisk.push(row);
  }
  return result;
}

export function operatingRisks(model={}) {
  const today=beijingDay(model.today);
  if (!today) return [];
  const projects=homeSourcesUnverified(model,'sync')?[]:rowsOf(model.projects);
  const unique=new Map();
  for (const [key,records] of [['projects',projects],['huahuo',companyRows(model,'huahuo')]]) {
    const keys=new Map();
    const getId=row=>String(row.id || row.sourceRecordId || '').trim();
    for (const row of records) keys.set(getId(row),(keys.get(getId(row)) || 0)+1);
    for (const row of records) {
      if (keys.get(getId(row))!==1) continue;
      const item=overdueProject(row,today,key);
      if (item) unique.set(item.id,item);
    }
  }
  const watch=activityWatch(model);
  if (watch.atRisk.length) unique.set('activity',{
    id:'activity',category:'business',source:'wanjia',severity:'warning',page:'local-life',action:'核对商户',
    title:`动销中断 · ${watch.atRisk.length} 家商户`,
    detail:`截至 ${watch.date}，前一日有支付后连续 3 天支付为零。可核验 ${watch.covered} 家，建议回访，尚不能认定流失。`,
  });
  if (watch.flagged.length) unique.set('merchant-flags',{
    id:'merchant-flags',category:'business',source:'wanjia',severity:'waiting',page:'local-life',action:'查看标记',
    title:`ERP 高风险标记 · ${watch.flagged.length} 家商户`,
    detail:`${watch.date} 有 ${watch.labels} 家可读取风险等级。标记可能来自异常字段，需核对原因，不能据此判断商户流失。`,
  });
  return [...unique.values()];
}
// Source notes must travel with the measure. In particular the school's
// most recent transaction date cannot be relabelled as the enrolment date.
const MEASURES={
  huahuo:{
    projects:['进行中项目','projects.active','activeProjects','按项目表的在办状态汇总。下方列出已载入的关联项目，不能凭拍摄日推断交付日。'],
    pending:['待交付','projects.pendingDelivery','pendingDeliveries','取项目交付状态汇总，待交付不等于逾期。'],
    received:['已核实回款','finance.cashIn','receivedAmount','仅采用通过凭证核对的回款，台账原始合计不作为已收。'],
    outstanding:['待回款','finance.outstanding','outstandingAmount','以合同与已匹配的收款为准，缺凭证时不推算差额。'],
  },
  lingli:{
    leads:['招生线索','operations.leads','leads','取飞书 ERP 的招生线索汇总。线索和付费学员分别统计。'],
    students:['在读学员','operations.students','students','取学员主表的在读人数，不能据此推算本月实收。'],
    received:['本月实收','finance.cashIn','received','只统计本月可核实的入账凭证。'],
    cost:['本月成本','finance.cost','cost','取当月分类明确的成本记录。类别不确定的支出不计入此数。'],
    profit:['本月毛利','finance.grossProfit','grossProfit','本月实收减本月成本。任一项证据不足时不计算毛利。'],
    consumed:['课消完成','operations.consumed','consumed','取本期课时消耗汇总，课消金额与实收入账分别核算。'],
  },
};
export function companyMeasure(model,company,key) {
  const definition=Object.hasOwn(MEASURES,company) && Object.hasOwn(MEASURES[company],key) && MEASURES[company][key];
  if (!definition) return null;
  const [label,path,field,rule]=definition;
  const source=model.sources?.[company];
  const status=source?.dataStatus || {};
  const summary=evidenceSummary(company,source) || {};
  const stored=path.split('.').reduce((o,k)=>o?.[k],model.companyOperating?.[company]);
  const financial=path.startsWith('finance.');
  const date=company==='lingli' && !financial?beijingDay(status.periodEnd)
    :beijingDay(key==='cost'?status.costDate:status.dataDate ?? source?.dataDate);
  const period=model.today?.slice(0,7);
  const costDate=beijingDay(status.costDate);
  const staleIncome=company==='lingli' && ['received','profit'].includes(key)
    && (status.currentMonthIncomeRows===0 || (period && date && !date.startsWith(period)));
  const staleCost=company==='lingli' && ['cost','profit'].includes(key)
    && (status.currentMonthCostRows===0 || (period && costDate && !costDate.startsWith(period)));
  const unaudited=key==='profit' && (!Number.isFinite(summary.received) || !Number.isFinite(summary.cost));
  const raw=Object.hasOwn(summary,field)?summary[field]:stored?.value;
  const unverified=!usableSource(model,company) || Boolean(date && model.today && date>model.today);
  const value=unverified || staleIncome || staleCost || unaudited?null:finite(raw);
  const reason=unverified?'本轮未核实':staleIncome?'本月入账凭证待核验':staleCost?'本月成本待核验':'缺少核算依据';
  return {label,caption:label,rule,value,date,dateLabel:key==='cost'?'最近成本记录':financial && company==='lingli'?'最近入账':'数据截至',
    reason,unverified,metric:company+'.'+field,financial};
}
