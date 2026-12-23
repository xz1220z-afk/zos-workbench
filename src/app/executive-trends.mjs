import { METRIC_CATALOG } from './targets.mjs?v=2.15.0';
import { latestWanjiaSnapshot } from './wanjia-ops-center.mjs?v=2.15.0';
import { beijingDay, rowsOf, shiftDay, isWork } from './executive-facts.mjs?v=2.15.0';

// Capture dates are observation dates, not the underlying transaction dates.
// These charts deliberately do not sum snapshots or mix in a later ERP batch.
const MATCHED = Object.freeze({
  'wanjia.matchedPaymentGmv': {source:'wanjia',label:'匹配支付 GMV',unit:'currency',priorDay:true},
  'wanjia.matchedRedeemedGmv': {source:'wanjia',label:'匹配核销 GMV',unit:'currency',priorDay:true},
  'wanjia.matchedActiveMerchants': {source:'wanjia',label:'匹配动销商户',unit:'count',priorDay:true},
});
export const TREND_CATALOG=Object.freeze({...METRIC_CATALOG,...MATCHED});
export const TREND_KEYS = Object.freeze([
  ...Object.keys(MATCHED),
  'wanjia.paymentGmv','wanjia.redeemedGmv','wanjia.activeMerchants',
  'huahuo.activeProjects','huahuo.pendingDeliveries','huahuo.outstandingAmount',
  'lingli.students','lingli.leads','lingli.received',
]);

// Only the independently verified previous-day cohort qualifies. Its aggregates
// have dedicated keys, so neither a current-day target nor its legacy samples
// can silently inherit yesterday's results. Never include row-level identifiers.
export function priorDaySnapshots(facts,{userId,date}={}) {
  if (!userId || !date || beijingDay(date)!==date || facts?.dataStatus?.singleDay!==true
      || facts.dataStatus.state!=='historical_snapshot' || beijingDay(facts.fetchedAt)!==date) return [];
  const summary=latestWanjiaSnapshot(facts);
  if (!summary || summary.dataDate!==shiftDay(date,-1)) return [];
  const rows=facts.latestSnapshot.records;
  if (!rows.every(r=>isWork(r) && String(r.merchantId || '').trim() && String(r.syncBatchId || '').trim()
      && [r.paymentGmv,r.redeemedGmv].every(value=>Number.isFinite(value) && value>=0))) return [];
  const total=field=>rows.reduce((sum,r)=>sum+Math.round((r[field]+Number.EPSILON)*100),0);
  const paid=total('paymentGmv'),redeemed=total('redeemedGmv');
  if (![paid,redeemed].every(Number.isSafeInteger) || paid!==Math.round(summary.paymentGmv*100)) return [];
  return Object.entries({
    'wanjia.matchedPaymentGmv':paid/100,'wanjia.matchedRedeemedGmv':redeemed/100,
    'wanjia.matchedActiveMerchants':summary.activeMerchants,
  }).map(([metricKey,value])=>({id:`${userId}:${metricKey}:${date}`,source:'wanjia',metricKey,value,
    capturedOn:date,sourceUpdatedAt:facts.fetchedAt,contractVersion:'matched-d1.v1'}));
}

export function trendWindow(today,period='day',extended=false) {
  if (typeof today!=='string' || beijingDay(today)!==today) return [];
  const end = new Date(today);
  const first = shiftDay(today,-((end.getUTCDay()+6)%7));
  const month = offset=>new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+offset,1)).toISOString().slice(0,10);
  const count=period==='month'?6:period==='week'?8:extended?14:7;
  return Array.from({length:count},(_,i)=>{
    const n=i-count+1;
    const start=period==='month'?month(n):period==='week'?shiftDay(first,n*7):shiftDay(today,n);
    const to=period==='month'?shiftDay(month(n+1),-1):period==='week'?shiftDay(start,6):start;
    return {start,end:to>today?today:to,partial:to>today,
      label:period==='month'?String(Number(start.slice(5,7)))+'月':start.slice(5).replace('-','/'),
      date:null,value:null,count:0};
  });
}

export function buildTrend({today,period='day',metric,rows}={}) {
  const meta=TREND_KEYS.includes(metric)?TREND_CATALOG[metric]:null;
  const end=meta?.priorDay && today && beijingDay(today)===today?shiftDay(today,-1):today;
  const points=trendWindow(end,period,meta?.priorDay);
  const daily=new Map(),versions=new Map(),observations=new Map();
  let suppressed=0;
  for (const r of rowsOf(rows)) {
    if (!meta || r.source!==meta.source || r.metric_key!==metric) continue;
    const capture=beijingDay(r.captured_on);
    if (!capture || capture!==r.captured_on || capture>today) continue;
    const detail=meta.priorDay && r.contract_version==='matched-detail.v1';
    if (meta.priorDay && !detail && r.contract_version!=='matched-d1.v1') continue;
    const day=detail?r.business_date:meta.priorDay?shiftDay(capture,-1):capture;
    if (!day || beijingDay(day)!==day || day>capture || day>end) continue;
    if (meta.priorDay && r.business_date!=null && day!==r.business_date) continue;
    observations.set(day,capture);
    // Matched detail and verified D-1 totals share the same merchant scope.
    versions.set(day,detail?'matched-d1.v1':typeof r.contract_version==='string'?r.contract_version.trim():'');
    const input=r.metric_value;
    const amount=typeof input==='string' && /^-?\d{1,14}(?:\.\d{1,9})?$/.test(input)?Number(input):input;
    // v1.3 had no per-project receipt proof and could cache an empty
    // merchant response as a zero. Retain gaps rather than inferred balances.
    if (r.contract_version==='1.3' && (metric==='huahuo.outstandingAmount' || (meta.source==='wanjia' && amount===0))) {
      if (points.some(p=>p.start<=day && day<=p.end)) suppressed++;
      daily.set(day,null);continue;
    }
    const valid=Number.isFinite(amount) && (meta.unit==='currency' || (Number.isSafeInteger(amount) && amount>=0));
    daily.set(day,daily.has(day) || !valid ? null : amount);
  }
  for (const [day,value] of daily) {
    if (value==null) continue;
    const p=points.find(x=>x.start<=day && day<=x.end);
    if (!p) continue;
    p.count++;
    if (!p.date || day>p.date) {p.date=day;p.value=value;p.captured=observations.get(day);}
  }
  for (const point of points) {
    if (point.date) {
      point.version=versions.get(point.date);
      point.comparisons=compareObservation(point,metric,daily,versions);
    }
  }
  const last=points.at(-1), prior=points.at(-2);
  const change=last?.value!=null && prior?.value!=null && prior.version===last.version && metric!=='lingli.received'
    ? Math.round((last.value-prior.value)*100)/100 : null;
  return {points,change,meta,period,metric,suppressed,available:points.filter(p=>p.value!=null).length};
}

// Compare observations, never totals. No substitute dates, including leap day.
function compareObservation(point,metric,daily,versions) {
  const {date,value,version}=point;
  const lastYear=String(Number(date.slice(0,4))-1)+date.slice(4);
  const dates=[['前一日',shiftDay(date,-1)],['上周同日',shiftDay(date,-7)]];
  if (beijingDay(lastYear)===lastYear && daily.get(lastYear)!=null) dates.push(['去年同日',lastYear]);
  return dates.map(([label,baseline])=>{
    const previous=daily.get(baseline);
    const missing=reason=>({label,baseline,reason,delta:null,percent:null});
    if (metric==='lingli.received') return missing('月内累计，缺少同口径入账明细');
    if (previous==null) return missing('缺少有效快照');
    if (!version || version!==versions.get(baseline)) return missing('统计口径不一致或未标明');
    const delta=Math.round((value-previous)*100)/100;
    return {label,baseline,previous,delta,percent:previous>0?Math.round(delta/previous*1000)/10:null};
  });
}

export async function readTrend({base,owner,anonKey,token,today,metric,request}) {
  const end=TREND_KEYS.includes(metric) && TREND_CATALOG[metric].priorDay && today && beijingDay(today)===today?shiftDay(today,-1):today;
  const first=trendWindow(end,'month')[0]?.start;
  const since=first && shiftDay(first,-366);
  if (!owner || !token || !anonKey || !since || !TREND_KEYS.includes(metric)) throw new Error('trend_unavailable');
  const matched=TREND_CATALOG[metric].priorDay;
  const dateField=matched?'business_date':'captured_on';
  const url=new URL(matched?'/rest/v1/zos_wanjia_daily_trends':'/rest/v1/zos_business_snapshots',base);
  url.search=new URLSearchParams({
    select:'source,metric_key,metric_value,captured_on,contract_version'+(matched?',business_date':''),user_id:'eq.'+owner,metric_key:'eq.'+metric,
    source:'eq.'+TREND_CATALOG[metric].source,[dateField]:'gte.'+since,order:dateField+'.desc',limit:'560',
  });
  url.searchParams.append(dateField,'lte.'+end);
  const rows=await request(url,{method:'GET',headers:{apikey:anonKey,Authorization:'Bearer '+token},cache:'no-store'});
  if (!Array.isArray(rows)) throw new Error('trend_unavailable');
  return rows;
}
