import { safeAiErrorMessage } from './ai-error-messages.mjs?v=2.15.0';
import { COMPANIES, companyBatch } from './executive-facts.mjs?v=2.15.0';
import { analysisRequest } from './executive-report.mjs?v=2.15.0';
import { PANES, renderExecutive } from './executive-view.mjs?v=2.15.0';
import { TREND_KEYS } from './executive-trends.mjs?v=2.15.0';

const empty=()=>({pane:'report',period:'day',metric:'huahuo.activeProjects',filter:'',limit:20,rows:[]});
const elementKey=el=>el && [...el.attributes].filter(a=>a.name.startsWith('data-')).map(a=>a.name+'='+a.value).join('|');
const controls='button,select,input,summary';
export function createExecutivePanel({document,read,getTrend,getAI,navigate}) {
  const dialog=()=>document?.getElementById?.('executiveDialog');
  let state=empty(), stack=[], sequence=0, opener, timeout, pending;
  function cancelRead() {
    sequence++;
    clearTimeout(timeout);
    pending?.abort();
    pending=null;
  }
  function newRead() {
    cancelRead();
    pending=new AbortController();
    return {seq:sequence,signal:pending.signal};
  }
  function clear() {
    cancelRead();state=empty();stack=[];
    const host=dialog();
    if (host) {host.replaceChildren?.();delete host.__content;}
    if (opener?.isConnected) opener.focus?.({preventScroll:true});
    opener=null;
  }
  function close() {
    const host=dialog();
    if (host?.open) host.close();
    clear();
  }
  function paint({reset=false,focus='',position}={}) {
    const host=dialog();
    if (!host) return;
    const old=host.querySelector('.exec-body');
    const previous=host.contains(document.activeElement)?document.activeElement:null;
    const key=!reset && elementKey(previous);
    const selection=previous?.matches('input')?[previous.selectionStart,previous.selectionEnd]:null;
    const y=position ?? (reset?0:old?.scrollTop || 0);
    const expanded=reset?[]:[...host.querySelectorAll('details')].map(d=>d.open);
    const current=read();
    if (state.ai?.state==='loading' && (state.ai.batch!==companyBatch(current,'wanjia')
      || state.ai.question!==analysisRequest(current)?.question)) {
      cancelRead();state.ai={state:'changed'};
    }
    const html=renderExecutive(current,{...state,back:stack.length>0,canAsk:typeof getAI()==='function'});
    if (!reset && host.__content===html && host.open && !focus) return;
    host.innerHTML=html;
    host.__content=html;
    if (!host.open) host.showModal();
    for (const [i,d] of [...host.querySelectorAll('details')].entries()) d.open=Boolean(expanded[i]);
    const next=(focus && host.querySelector(focus)) || (key && [...host.querySelectorAll(controls)].find(el=>elementKey(el)===key && !el.disabled));
    const target=next || host.querySelector('#execTitle');
    target?.focus({preventScroll:true});
    if (selection && target?.matches('input')) target.setSelectionRange(...selection);
    host.querySelector('.exec-body').scrollTop=y;
  }
  function present(changes,push=false) {
    const host=dialog();
    if (!host) return false;
    if (!host.open) {
      state=empty();stack=[];opener=document.activeElement;
    } else if (push) {
      stack.push({...state,position:host.querySelector('.exec-body')?.scrollTop || 0});
      if (stack.length>10) stack.shift();
    } else stack=[];
    // A view change invalidates pending results, including those returning after logout.
    cancelRead();
    state={...empty(),...changes};
    if (state.pane==='history') void loadTrend(true);
    else paint({reset:true});
    return true;
  }
  function showRecord(company,id) {
    if (!Object.hasOwn(COMPANIES,company) || !id || !dialog()) return false;
    if (!dialog().open) {
      opener=document.activeElement;
      stack=[{...empty(),pane:'company',company}];
      state={...stack[0],record:String(id),batch:companyBatch(read(),company)};
      cancelRead();paint({reset:true});return true;
    }
    return present({pane:'company',company,record:String(id),batch:companyBatch(read(),company)},true);
  }
  async function loadTrend(reset=false) {
    const {seq,signal}=newRead();
    const {today}=read();
    const load=getTrend();
    const metric=state.metric;
    Object.assign(state,{rows:[],trendState:'loading',selected:null,readDay:today});
    paint({reset});
    try {
      if (typeof load!=='function') throw new Error('no_reader');
      const rows=await load({metric,today,signal});
      if (seq!==sequence || !dialog()?.open) return;
      if (!Array.isArray(rows)) throw new Error('no_rows');
      state.rows=rows;
      state.trendState='ready';
    } catch {
      if (seq!==sequence || !dialog()?.open) return;
      state.trendState='error';
    }
    pending=null;
    paint();
  }
  async function analyze() {
    const model=read(),ask=getAI(),payload=analysisRequest(model);
    const batch=companyBatch(model,'wanjia');
    if (!payload || typeof ask!=='function' || state.ai?.state==='loading') return;
    const {seq,signal}=newRead();
    const question=payload.question;
    state.ai={state:'loading',question,batch};paint({focus:'.exec-answer'});
    timeout=setTimeout(()=>{
      if (seq!==sequence) return;
      cancelRead();
      state.ai={state:'error',question,batch,answer:'本次分析超时，请稍后重试。'};
      paint();
    },45000);
    try {
      const response=await ask(payload,{signal});
      if (seq!==sequence || !dialog()?.open) return;
      const answer=response?.answer;
      if (typeof answer!=='string' || !answer.trim()) throw new Error('empty');
      state.ai={state:'answered',question,batch,answer:answer.trim().slice(0,4000)};
    } catch (error) {
      if (seq!==sequence || !dialog()?.open) return;
      state.ai={state:'error',question,batch,answer:safeAiErrorMessage(error)+'上方经营判断仍可查看。'};
    } finally {
      if (seq===sequence) {
        pending=null;
        clearTimeout(timeout);
        paint();
        dialog()?.querySelector('.exec-answer')?.scrollIntoView({block:'nearest'});
      }
    }
  }
  function search() {
    if (dialog()?.open) close();
    navigate('search',{focusPage:true});
    const field=document?.getElementById?.('globalSearchInput');
    field?.focus?.();field?.select?.();
  }
  function handle(event) {
    const host=dialog();
    const el=event.target?.closest?.('button');
    if (event.target===host && host?.open) {close();return true;}
    if (!el?.dataset || !host) return false;
    const d=el.dataset;
    if (d.execSearch!==undefined) {search();return true;}
    if (d.execPane && Object.hasOwn(PANES,d.execPane)) return present({pane:d.execPane});
    if (d.execCompany && Object.hasOwn(COMPANIES,d.execCompany)) return present({pane:'company',company:d.execCompany,measure:d.execMeasure},true);
    if (d.execRecord) return showRecord(d.execRecord,d.execId);
    if (d.execWatch!==undefined) return present({pane:'company',company:'wanjia',watch:d.execWatch==='flags'?'flags':'activity'},true);
    if (d.execProject) {
      navigate('enterprise',{focusPage:true});
      document.defaultView?.focusLocalProject?.(d.execProject);
      return true;
    }
    if (!host.open || !host.contains(el)) return false;
    if (d.execClose!==undefined) close();
    else if (d.execBack!==undefined) {
      const old=stack.pop();
      if (!old) close();
      else {
        cancelRead();state=old;
        if (state.ai?.state==='loading') state.ai=null;
        if (state.pane==='history' && state.trendState==='loading') void loadTrend(true);
        else paint({reset:true,position:old.position});
      }
    } else if (d.execTrend && TREND_KEYS.includes(d.execTrend)) {
      present({pane:'history',metric:d.execTrend},true);
    } else if (d.execMore!==undefined) {state.limit+=20;paint();}
    else if (d.execAi!==undefined) void analyze();
    else if (d.execRetry!==undefined) void loadTrend();
    else if (['day','week','month'].includes(d.execPeriod)) {
      state.period=d.execPeriod;state.selected=null;paint();
    } else if (d.execPoint) {state.selected=d.execPoint;paint();}
    else {
      if (d.page || d.alertTask) close();
      return false;
    }
    return true;
  }
  function bind(options) {
    const host=dialog();
    if (!host?.addEventListener) return;
    host.addEventListener('close',()=>{if (!host.open) clear();},options);
    host.addEventListener('change',e=>{
      if (e.target.matches('[data-exec-metric]') && TREND_KEYS.includes(e.target.value)) {
        state.metric=e.target.value;void loadTrend();
      }
    },options);
    const filter=e=>{
      if (!e.target.matches('[data-exec-query]') || e.isComposing) return;
      state.filter=e.target.value;state.limit=20;paint();
    };
    host.addEventListener('input',filter,options);
    host.addEventListener('compositionend',filter,options);
    document.addEventListener('keydown',e=>{
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key?.toLowerCase()!=='k' || e.isComposing
        || e.defaultPrevented || document.querySelector('dialog[open]:not(#executiveDialog), [role="dialog"][aria-modal="true"]:not([hidden])')) return;
      e.preventDefault();search();
    },options);
  }
  function refresh(liveOnly=false) {
    if (!dialog()?.open || (liveOnly && !['report','people'].includes(state.pane))) return;
    if (state.pane==='history' && read().today!==state.readDay) {void loadTrend();return;}
    paint();
  }
  return {bind,handle,refresh,showRecord,close,search};
}
