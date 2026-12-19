// Keep four daily paid/unpaid flags alongside an existing verified batch.
// Repeated refreshes on the same business day replace the last flag.
function day(value) {
  return typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0,10)===value;
}
export function isSingleDay(date,periods) {
  return day(date) && Array.isArray(periods) && periods.length>0 && periods.every(value=>value===date+'~'+date);
}
function previousRows(window,date) {
  if (window?.version!==1 || !Array.isArray(window.rows) || !day(window.day)) return new Map();
  const gap=(Date.parse(date)-Date.parse(window.day))/86400000;
  if (gap!==0 && gap!==1) return new Map();
  const valid=new Map();
  for (const item of window.rows) {
    if (!Array.isArray(item) || item.length!==2) return new Map();
    const [id,bits]=item;
    if (typeof id!=='string' || !id || valid.has(id) || typeof bits!=='string' || !/^[01]{1,4}$/.test(bits)) return new Map();
    valid.set(id,gap===0?bits.slice(0,-1):bits);
  }
  return valid;
}

export function buildActivityWindow(payload,previous=null) {
  const s=payload?.dataStatus,snapshot=payload?.latestSnapshot,records=snapshot?.records;
  if (s?.validation!=='passed' || s.singleDay!==true || !['realtime_validated','historical_snapshot'].includes(s.state)
    || !day(s.dataDate) || snapshot?.dataDate!==s.dataDate || !Array.isArray(records)
    || !records.length || records.length!==s.latestRecordCount) return null;
  const batch=records[0]?.syncBatchId, seen=new Set(), rows=[];
  if (typeof batch!=='string' || !batch.trim()) return null;
  const history=previousRows(previous,s.dataDate);
  for(const record of records) {
    const id=record?.merchantId;
    if (typeof id!=='string' || !id || id.trim()!==id || seen.has(id) || record.dataDate!==s.dataDate
      || record.syncBatchId!==batch || !Number.isFinite(record.paymentGmv) || record.paymentGmv<0) return null;
    seen.add(id);
    rows.push([id,((history.get(id) || '')+(record.paymentGmv>0?'1':'0')).slice(-4)]);
  }
  return {version:1,day:s.dataDate,rows};
}

// No new writer or schedule. The caller persists its normal owner-scoped cache
// row. A failed continuity read must not block a fresh, valid ERP response.
export async function attachActivityWindow(row,db) {
  if (row?.source!=='wanjia' || !row.user_id || !row.payload) return;
  const payload=row.payload;
  delete payload.paymentWindow;
  const current=buildActivityWindow(payload);
  if (!current) return;
  payload.paymentWindow=current;
  try {
    const {data,error}=await db.from('zos_business_cache').select('window:payload->paymentWindow')
      .eq('user_id',row.user_id).eq('source','wanjia').abortSignal(AbortSignal.timeout(1800)).maybeSingle();
    if (!error && data?.window) payload.paymentWindow=buildActivityWindow(payload,data.window);
  } catch { /* Preserve today's evidence, without implying a successful prior read. */ }
}
