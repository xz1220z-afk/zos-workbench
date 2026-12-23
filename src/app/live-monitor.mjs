// The local preview and the authenticated owner each supply a read-only transport.
// No run data is kept in browser storage, the sync engine or the offline cache.
const TYPES = new Set(['active','scheduled','paused','waiting','completed','failed','unknown']);
const PROVIDERS = ['codex','hermes'];
const TTL = 45000;
const down = () => ({state:'unavailable',items:[]});
const clock = n => Number.isSafeInteger(n) && n > 0 && n < 8640000000000000 ? n : null;
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;

const PAUSES = new Set(['manual','batch','policy','approval','plan_hold','rollout_hold','stop_automation','routing_change','migration_hold','handover_archive']);
function evidence(entry, id, at, now) {
  if (entry.kind!=='automation') return {};
  if (id==='codex') {
    const scheduleKind=['heartbeat','cron'].includes(entry.scheduleKind) ? entry.scheduleKind : null;
    const finished=clock(entry.heartbeatAt);
    if (entry.reason==='heartbeat_report') {
      if (scheduleKind==='heartbeat' && at && finished && finished>=at && finished<=now+2000
        && ['notify','silent'].includes(entry.heartbeatDecision)) {
        return {scheduleKind,heartbeatDecision:entry.heartbeatDecision,heartbeatAt:finished};
      }
      return {scheduleKind,reason:'no_result'};
    }
    return {scheduleKind};
  }
  if (entry.status!=='paused') return {};
  const scheduleKind=['once','recurring'].includes(entry.scheduleKind) ? entry.scheduleKind : null;
  const plannedAt=scheduleKind==='once' ? clock(entry.plannedAt) : null;
  return {scheduleKind,plannedAt,expired:Boolean(plannedAt && plannedAt<=now),
    pauseCode:at && at<=now+2000 && PAUSES.has(entry.pauseCode) ? entry.pauseCode : 'unknown'};
}

export function safeLabel(item, turn) {
  const fallback = turn ? '会话' : '定时任务';
  const label = typeof item.label === 'string' ? item.label.trim() : '';
  // Render only a reader-supplied display alias. Never fall back to an ID, log or error.
  if (!label || label.length > 64 || /[\/\\%<>\r\n@]|(?:secret|token|bearer|password|api[_-]?key)/i.test(label)) return fallback;
  return label.replace(/^活跃会话/, '会话');
}

function provider(raw, id, now, readAt) {
  if (!['connected','partial'].includes(raw?.state) || !Array.isArray(raw.items)) return down();
  const items = [], seen = new Set();
  const result = {state:raw.state,items};
  for (const entry of raw.items) {
    if (!entry || typeof entry.key !== 'string' || !entry.key.startsWith(id+'-') || !/^[a-z0-9_-]{4,72}$/i.test(entry.key)
      || seen.has(entry.key) || !['turn','automation'].includes(entry.kind) || !TYPES.has(entry.status)
      || typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 60) {
      result.state = 'partial';
      continue;
    }
    seen.add(entry.key);
    const at = clock(entry.at);
    const stale = entry.status === 'active' && (!at || readAt - at > 300000 || at > now + 2000);
    if (entry.kind === 'turn' && (stale || entry.status === 'unknown')) result.state = 'partial';
    const lastAt = clock(entry.lastAt);
    const related = clock(entry.relatedTurnAt);
    const relatedTurnAt = id==='codex' && entry.kind==='automation' && entry.reason==='no_result'
      && at && related && related>=at-1000 && related<=now+2000 ? related : null;
    const hasResult = lastAt && lastAt <= now + 2000 && ['failed','delivery_failed','completed'].includes(entry.lastResult);
    items.push({key:entry.key,kind:entry.kind,label:safeLabel(entry,entry.kind==='turn'),status:stale ? 'unknown' : entry.status,
      reason:stale ? 'stale' : /^[a-z_]{1,32}$/.test(entry.reason || '') ? entry.reason : '',
      at:at && at <= now + 2000 ? at : null, nextAt:clock(entry.nextAt), relatedTurnAt,
      ...evidence(entry,id,at,now),
      lastResult:hasResult ? entry.lastResult : 'unknown',lastAt:hasResult ? lastAt : null});
  }
  if (id === 'hermes') {
    const g = raw.gateway, s = raw.scheduler;
    const state = g?.state==='offline' ? 'offline' : g?.state==='online' && clock(g.at) && g.at<=now+2000 && readAt-g.at<=122000 ? 'online' : 'unknown';
    const degraded = g?.degraded===true && state==='online';
    if (degraded || state!=='online') result.state='partial';
    result.gateway = {state, degraded, at:clock(g?.at), activeAgents:state==='online' ? count(g.activeAgents) : null};
    result.scheduler = {sources:count(s?.sources),healthy:count(s?.healthy)};
  }
  return result;
}

export function parseLiveStatus(raw, now = Date.now()) {
  const fetchedAt = clock(raw?.fetchedAt);
  const invalid = !fetchedAt || fetchedAt > now + 2000 || raw?.version !== 1 || raw?.state !== 'ready';
  if (invalid || now - fetchedAt >= TTL) {
    return {state:invalid ? 'unavailable' : 'stale',fetchedAt:invalid ? null : fetchedAt,sources:{}};
  }
  const sources = Object.fromEntries(PROVIDERS.map(id => [id,provider(raw.sources?.[id],id,fetchedAt,Math.max(now,fetchedAt))]));
  return {state:PROVIDERS.every(id=>sources[id].state==='unavailable') ? 'unavailable' : 'ready',fetchedAt,sources};
}

export const REMOTE_MESSAGES = Object.freeze({
  setup:'跨设备状态服务尚未接通',
  pending:'等待 Mac 首次传回状态',
  access:'需要重新核验本人身份',
  stale:'Mac 上次传回的状态已过期',
  unavailable:'暂时无法读取 Mac 状态',
});
export function parseRemoteStatus(raw, now=Date.now()) {
  const local=parseLiveStatus(raw,now);
  if (local.state==='ready') return {...local,remote:true};
  const remoteIssue=local.state==='stale' ? 'stale' : Object.hasOwn(REMOTE_MESSAGES,raw?.remoteIssue) ? raw.remoteIssue : 'unavailable';
  return {...local,state:remoteIssue==='stale'?'stale':'unavailable',remoteIssue,remote:true};
}
export function createLiveMonitor({load, document, onUpdate, remote=false, now=Date.now, timers=globalThis}) {
  const parse=remote ? parseRemoteStatus : parseLiveStatus;
  let current = null, scheduled = null, stopped = true, last = null;
  const hidden = () => document?.visibilityState === 'hidden';
  function publish(next) {
    last = next;
    onUpdate(next);
  }
  function cancelPoll() {
    if (scheduled != null) timers.clearTimeout(scheduled);
    scheduled = null;
  }
  function expireSnapshot(rechecking=false) {
    if (last?.state === 'ready' && now()-last.fetchedAt >= TTL) {
      // On resume, invalidate local data immediately. Only the new read can
      // establish whether the remote snapshot itself is stale.
      if (remote && rechecking) return publish({state:'loading',remote:true,sources:{},fetchedAt:null});
      publish({state:'stale',sources:{},fetchedAt:last.fetchedAt,...(remote?{remote:true,remoteIssue:'stale'}:{})});
    }
  }
  function refresh() {
    if (stopped || hidden()) return Promise.resolve();
    if (current) return current.done;
    cancelPoll();
    const request = {abort:new AbortController()};
    current = request;
    let deadline, expiry;
    // A slow manual refresh must not extend the lifetime of a previous snapshot.
    if (last?.state==='ready') {
      const remaining=last.fetchedAt+TTL-now();
      if (remaining<=0) expireSnapshot(true);
      else if (remaining<6000) expiry=timers.setTimeout(()=>{
        if (!stopped && current===request) expireSnapshot();
      },remaining);
    }
    const timeout = new Promise((_,reject)=>{
      request.abort.signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true});
      deadline = timers.setTimeout(()=>request.abort.abort(),6000);
    });
    request.done = Promise.race([Promise.resolve().then(()=>request.abort.signal.aborted ? null : load(request.abort.signal)),timeout])
      .then(payload=>parse(payload,now()),()=>parse(null,now()))
      .then(next=>{ if (!stopped && current===request) publish(next); })
      .finally(()=>{
        timers.clearTimeout(deadline);
        if (expiry!=null) timers.clearTimeout(expiry);
        if (current !== request) return;
        current = null;
        if (!stopped && !hidden()) {
          const delay=last?.remoteIssue==='setup' ? 300000 : last?.remoteIssue==='access' ? 60000 : 15000;
          const expires=last?.state==='ready' ? last.fetchedAt+TTL-now() : delay;
          scheduled = timers.setTimeout(visibility,Math.max(0,Math.min(delay,expires)));
        }
      });
    return request.done;
  }
  function visibility() {
    cancelPoll();
    if (hidden() || stopped) return;
    expireSnapshot(!current);
    return refresh();
  }
  return {
    start(){
      if (!stopped) return current?.done;
      stopped=false;
      document?.addEventListener?.('visibilitychange',visibility);
      document?.defaultView?.addEventListener?.('pageshow',visibility);
      return visibility();
    },
    refresh,
    stop(){
      stopped=true;
      cancelPoll();
      document?.removeEventListener?.('visibilitychange',visibility);
      document?.defaultView?.removeEventListener?.('pageshow',visibility);
      current?.abort.abort();
      current=null;
      last=null;
    },
  };
}

const PROVIDER_LABEL = {codex:'Codex',hermes:'Hermes'};
export function liveSummary(snapshot) {
  const empty = {active:null,turns:null,agents:null,paused:null,scheduled:null,history:[],issues:[],reported:0,related:0,receipts:0,notify:0,silent:0,hermesPaused:0,recurring:0,expired:0,complete:false};
  if (!snapshot || snapshot.state==='loading') return empty;
  const summary = {...empty,complete:true};
  function add(id, title, detail, severity, liveProvider='all', item=null) {
    summary.issues.push({category:'automation',id:'live-'+id,title,detail,severity,liveProvider,
      page:'agent-workbench',action:'查看状态',liveItem:item?.key || '',liveFilter:item?.status || 'all'});
  }
  if (snapshot.state!=='ready') {
    if (snapshot.remote) {
      const issue=snapshot.remoteIssue;
      const warning=issue==='stale'||issue==='unavailable';
      add('reader',REMOTE_MESSAGES[issue] || REMOTE_MESSAGES.unavailable,
        issue==='access'?'请重新登录后查看。':'当前没有可核验的跨设备运行数据。',warning?'warning':'waiting');
    } else add('reader',snapshot.state==='stale'?'本机状态已过期':'本机监测未连接','请检查本机只读服务并刷新。','warning');
    summary.complete=false;
    return summary;
  }
  for (const id of PROVIDERS) {
    const src = snapshot.sources?.[id];
    const name = PROVIDER_LABEL[id];
    const coverageAlert = id==='hermes' && src?.state==='partial' && (src.gateway?.degraded || src.gateway?.state!=='online'
      || src.scheduler?.healthy < src.scheduler?.sources);
    if (src?.state !== 'connected' && !coverageAlert) {
      summary.complete=false;
      add(id,name+(src?.state==='partial'?' · 部分记录未核实':' · 未连接'),snapshot.remote?'请检查 Mac 上的来源和读取权限。':'检查本机来源与读取权限。','warning',id);
      if(src?.state!=='partial')continue;
    }
    const rows=src.items;
    if (id==='codex') {
      const count=rows.filter(i=>i.kind==='turn'&&i.status==='active').length;
      summary.turns=count || (src.state==='connected'?0:null);
    }
    else {
      const {gateway:g,scheduler:s} = src;
      if (g?.degraded) {
        summary.complete=false;
        add('gateway-degraded','Hermes 网关部分服务不可用','网关仍在运行，请检查平台连接。','warning',id);
      }
      if (g?.state==='online') summary.agents=g.activeAgents;
      else {
        summary.complete=false;
        add('gateway',g?.state==='offline'?'Hermes 网关离线':'Hermes 网关待核验','当前活动数量无法确认。','warning',id);
      }
      if (!s?.sources || s.healthy==null || s.healthy>s.sources) {
        add('scheduler','Hermes 调度心跳待核验','无法确认调度器状态。','warning',id);
        summary.complete=false;
      } else if (s.healthy<s.sources) {
        add('scheduler','Hermes 调度心跳不完整',`近期有心跳的目录 ${s.healthy} / ${s.sources}。`,'warning',id);
        summary.complete=false;
      }
    }
    for (const field of ['active','scheduled','paused']) {
      summary[field]=(summary[field]??0)+rows.filter(i=>i.kind==='automation'&&i.status===field).length;
    }
    for(const item of rows) {
      if (item.kind!=='automation') continue;
      const label = safeLabel(item,false);
      const nameTag=label.startsWith(name+' · ')?label:name+' · '+label;
      if(item.status==='failed') {
        const failure = item.reason==='delivery_failed' ? '投递失败' : item.reason==='dispatch_failed' ? '调度失败' : '执行失败';
        add(item.key,nameTag,failure+'，请核对最近回报。','critical',id,item);
      } else if (item.status==='waiting') {
        add(item.key,nameTag,'等待人工确认。','waiting',id,item);
      } else if (item.status==='unknown' && ['missed','delayed','overdue','stale'].includes(item.reason)) {
        add(item.key,nameTag,item.reason==='stale'?'上次状态已过期。':'已过计划时间，执行情况待核验。','waiting',id,item);
      }
      if (item.status!=='failed' && ['failed','delivery_failed'].includes(item.lastResult)) {
        summary.history.push({...item,label,provider:id});
      }
      if (id==='codex' && item.reason==='heartbeat_report' && item.heartbeatAt) {
        summary.receipts++;
        if (item.heartbeatDecision==='notify') summary.notify++;
        if (item.heartbeatDecision==='silent') summary.silent++;
      }
      if (id==='hermes' && item.status==='paused') {
        summary.hermesPaused++;
        if (item.scheduleKind==='recurring') summary.recurring++;
        if (item.expired) summary.expired++;
      }
      if(id==='codex' && item.reason==='no_result') {
        summary.reported++;
        if (item.relatedTurnAt) summary.related++;
      }
    }
  }
  if (!summary.complete) {
    for (const field of ['active','scheduled','paused']) if (!summary[field]) summary[field]=null;
  }
  summary.history.sort((a,b)=>b.lastAt-a.lastAt);
  return summary;
}

// The relay retains one result per automation. Never expand the latest
// snapshot into a history of runs, including when its heartbeat is current.
export function resultPeriods(records, now) {
  return [1,7].map(days => {
    const selected = records.filter(record => clock(record.at) && clock(now)
      && record.at <= now && now-record.at < days * 86400000
      && ['completed','failed','delivery_failed'].includes(record.result));
    const completed = selected.filter(r => r.result === 'completed').length;
    const delivery = selected.filter(r => r.result === 'delivery_failed').length;
    const failed = selected.length - completed - delivery;
    const durations = selected.map(r => r.durationMs).filter(n => count(n) != null);
    return {label:days===1?'近 24 小时':'近 7 天', total:selected.length, completed, failed, delivery,
      durationCount:durations.length, meanMs:durations.length ? Math.round(durations.reduce((a,b)=>a+b,0)/durations.length) : null};
  });
}

export function liveEvidence(items, now) {
  const jobs = items.filter(item => !item.turn);
  const next = jobs.filter(job => job.status === 'scheduled' && clock(job.nextAt) && job.nextAt > now)
    .sort((a,b) => a.nextAt-b.nextAt)[0];
  const results = jobs.map(job => ({result:job.lastResult,at:job.lastAt}));
  return {next, periods:resultPeriods(results,now)};
}
