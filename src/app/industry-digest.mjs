import { buildOperatingBrief as rankBrief } from './operating-relevance.mjs?v=2.12.8';
import { morningWindow } from './morning-brief.mjs?v=2.12.8';

const visible = source => source?.state === 'synced' || source?.state === 'sampled';
const tick = value => value ? Date.parse(value) : NaN;

// Viewing an edition never creates it. Only a saved issue confirms automatic generation.
export function industryDigest({items=[],sources={},now,fetchedAt,state,edition}={}) {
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
  return {...brief, day, end:new Date(end).toISOString(), preview:at<cutoff || awaiting, awaiting, unavailable:awaiting && edition?.state!=='pending', local,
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
  if (digest.unavailable) return '行业晨报生成状态待核验';
  if (digest.awaiting) return '07:30 行业晨报待生成';
  if (digest.historical) return '行业晨报待核验';
  const prefix=digest.preview ? '行业晨报预览' : '07:30 行业晨报';
  if (!digest.total && digest.incomplete) return prefix+' · 部分来源待核验';
  const count=digest.total ? digest.total+' 条精选' : '暂无达标情报';
  return prefix+' · '+count + (digest.incomplete?' · 部分来源':'');
}
