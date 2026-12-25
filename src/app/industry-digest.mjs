import { buildOperatingBrief as rankBrief } from './operating-relevance.mjs?v=2.15.2';
import { morningWindow } from './morning-brief.mjs?v=2.15.2';

const visible = source => source?.state === 'synced' || source?.state === 'sampled';
const tick = value => value ? Date.parse(value) : NaN;

// Viewing an edition never creates it. Only a saved issue confirms automatic generation.
export function industryDigest({items=[],sources={},now,fetchedAt,state,edition,refreshing=false}={}) {
  const at = tick(now);
  const slot = morningWindow(at);
  if (!slot) return null;
  const {day,cutoff} = slot;
  const end = Math.min(at,cutoff);
  const local = sources.intelligence_aihot?.sampleCount != null;
  if (slot.due && edition?.state==='generated' && edition.operating===true && edition.day===day && edition.end===slot.end
      && Array.isArray(edition.cards) && Number.isSafeInteger(edition.recentCount)
      && tick(edition.generatedAt)>=cutoff && tick(edition.generatedAt)<=at+120000
      && state!=='authentication_required') {
    const allowed = new Set(items.filter(row=>row.status!=='ignored' && row.privacy!=='private' && !row.deletedAt)
      .map(row=>row.externalId ?? row.external_id));
    const visibleCards = list => (Array.isArray(list)?list:[]).filter(row=>allowed.has(row.externalId))
      .map(item=>({...item,references:(item.references || []).filter(ref=>allowed.has(ref.externalId))}));
    const cards = visibleCards(edition.cards);
    return {operating:true,watch:visibleCards(edition.watch),efficiency:visibleCards(edition.efficiency),day, end:slot.end, generatedAt:edition.generatedAt, preview:false, historical:false, local,
      state:cards.length?'ready':'empty', total:cards.length, recentCount:edition.recentCount,
      items:cards.slice(0,6), more:cards.slice(6), any:items.length>0, incomplete:edition.incomplete===true};
  }
  const awaiting = slot.due && edition!==undefined;
  const channels = [sources.intelligence_aihot,sources.intelligence_public].filter(Boolean);
  const failed = channels.some(s=>s.state==='failed'||s.state==='partial');
  const main=sources.intelligence_public;
  const ok = visible(main) || (main?.state==='partial' && main.count>0);
  const read = tick(fetchedAt);
  const actionable = Number.isFinite(read) && read <= at+120000 && at-read<1800000 && (!slot.due || read>=cutoff) && ok
    && !['authentication_required','loading','cached','source_cached'].includes(state);
  // No date fallback for older imports or future stories.
  const brief = rankBrief(items, { now:new Date(end).toISOString(), projected:local });
  const historical = !actionable || !brief || brief.state==='unverified';
  return {...brief, day, end:new Date(end).toISOString(), preview:at<cutoff || awaiting, awaiting, refreshing, unavailable:awaiting && edition?.state!=='pending', local,
    historical, incomplete:failed || channels.length<2, any:items.length>0};
}

export function latestFeishuCapture(items=[],sources={}) {
  const fromSource=tick(sources.intelligence_feishu?.latestCapturedAt);
  const latest=items.reduce((prev,row)=>{
    if (!String(row.externalId || row.external_id || '').startsWith('rec')) return prev;
    const ms=tick(row.capturedAt || row.captured_at);
    return Number.isFinite(ms)&&ms>prev?ms:prev;
  },Number.isFinite(fromSource)?fromSource:0);
  return latest>0 ? new Date(latest).toISOString() : null;
}

export function digestHeadline(digest) {
  if (!digest) return '';
  if (digest.awaiting && digest.refreshing) return '正在核对今日晨报';
  if (digest.unavailable) return '行业晨报生成状态待核验';
  if (digest.awaiting) return '07:30 行业晨报待生成';
  if (digest.historical) return '行业晨报待核验';
  const prefix=digest.preview ? '行业晨报预览' : '07:30 行业晨报';
  if (!digest.total && digest.incomplete) return prefix+' · 部分来源待核验';
  const groups=digest.operating ? sixSections(digest) : null;
  const must=groups?.must.length || 0;
  const reminders=groups?.must.filter(x=>x.tracked && x.urgent).length || 0;
  if (!digest.total) {
    if (reminders) return prefix+' · 临期提醒 '+reminders+' 条';
    if (groups?.watch.length) return prefix+' · 七日跟踪 '+groups.watch.length+' 条';
    return prefix+' · 暂无新增精选';
  }
  return prefix+' · '+digest.total+' 条精选'+(must?' · 必看 '+must+' 条':'')+(digest.incomplete?' · 部分来源待核验':'');
}

// Pure projection of the owner's visible edition. Dates are Beijing calendar days.
function localEvent(item,day) {
  if (!['阳江','阳西'].includes(item.area)||!['赛事获客','演出获客'].includes(item.topic)) return null;
  const text=[item.title,item.factSummary].filter(Boolean).join(' ');
  if (/取消|延期|推迟|已结束|落幕|收官/.test(text)) return null;
  const published=Date.parse(item.publishedAt);
  if (!Number.isFinite(published)) return null;
  const year=new Date(published+28800000).getUTCFullYear();
  const dates=new Set();
  for(const m of text.matchAll(/(?:(20\d{2})年|(明年|今年))?(\d{1,2})月(\d{1,2})日/g)){
    const y=m[1]?+m[1]:year+Number(m[2]==='明年');
    const iso=[y,m[3].padStart(2,'0'),m[4].padStart(2,'0')].join('-');
    const stamp=Date.parse(iso);
    if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==iso)return null;
    dates.add(stamp);
  }
  if(dates.size!==1)return null;
  const days=([...dates][0]-Date.parse(day))/86400000;
  return Number.isInteger(days)?days:null;
}

export function sixSections(digest={},decisions=[]){
  const result={must:[],peer:[],local:[],risk:[],other:[],watch:[],approval:[],all:[]};
  if(!digest || digest.awaiting || digest.historical || digest.unavailable)return result;
  const fresh=[...(digest.items||[]),...(digest.more||[])];
  const seen=new Set();
  for(const item of [...fresh,...(digest.watch||[])]){
    if(!item?.externalId||seen.has(item.externalId)||item.status==='ignored'||item.privacy==='private'||item.deletedAt)continue;
    seen.add(item.externalId);
    const days=localEvent(item,digest.day);
    const tracked=!fresh.includes(item);
    const dated=['赛事获客','演出获客'].includes(item.topic);
    const urgent=days!==null&&days>=0&&days<=3;
    const x={...item,tracked,days,urgent};
    result.all.push(x);
    if(tracked)result.watch.push(x);
    if(urgent || (!tracked && item.score>=85 && (!dated || (days!==null&&days>=0))))result.must.push(x);
    const group=x.kind==='风险'?'risk':/^(同行|本地供方动态)/.test(x.topic)?'peer':
      days!==null&&days>=0?'local':'other';
    result[group].push(x);
  }
  result.must.sort((a,b)=>(a.urgent?a.days:99)-(b.urgent?b.days:99)||b.score-a.score);
  result.must=result.must.slice(0,3);
  result.approval=(Array.isArray(decisions)?decisions:[]).filter(d=>d?.status==='open'
    && d.requiresCeoDecision!==false && d.decisionScope!=='owner'
    && (d.requiresCeoDecision===true || d.decisionScope==='ceo')
    && seen.has(d.externalId)&&!d.deletedAt&&!d.deleted_at&&d.privacy!=='private'&&!d.verificationReason
    &&typeof d.question==='string'&&d.question.trim()&&Array.isArray(d.options)
    &&new Set(d.options.filter(o=>typeof o==='string'&&o.trim()).map(o=>o.trim())).size>=2);
  return result;
}
