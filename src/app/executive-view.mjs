import { escapeHtml as esc } from './views/view-utils.mjs?v=2.15.2';
import { formatCurrency, formatBeijingReadTime, humanText } from './value-utils.mjs?v=2.15.2';
import { studioIcon as icon } from './studio-layout.mjs?v=2.15.2';
import { COMPANIES, companyRows, activityWatch, deliveryWatch, companyBatch, beijingDay, operatingFigures, companyMeasure } from './executive-facts.mjs?v=2.15.2';
import { analysisRequest, executiveSummary, analyzeOperating } from './executive-report.mjs?v=2.15.2';
import { TREND_KEYS, TREND_CATALOG, buildTrend } from './executive-trends.mjs?v=2.15.2';
import { buildRunBoard } from './studio-runs.mjs?v=2.15.2';
import { providerInfo } from './live-panel.mjs?v=2.15.2';

export const PANES=Object.freeze({report:'每日简报',analysis:'经营分析',history:'历史趋势',people:'Agent 管理'});
const formatTime=value=>formatBeijingReadTime(Number.isSafeInteger(value) && value>0 && value<8640000000000000?new Date(value).toISOString():value).replace('（北京时间）','');
const date=value=>beijingDay(value) || '待核验';
const amount=value=>formatCurrency(value,'待核验');
const next=icon('arrow');
const row=(text,detail,control,tag='')=>`<button type="button" class="exec-row" ${control}><span><b>${esc(text)}</b>${detail?`<small>${esc(detail)}</small>`:''}</span>${tag?`<em>${esc(tag)}</em>`:''}${next}</button>`;
const quiet=message=>`<p class="exec-note">${esc(message)}</p>`;
const heading=(text,caption='')=>`<div class="exec-sub"><h3>${text}</h3>${caption?`<span>${esc(caption)}</span>`:''}</div>`;
const jump=(page,label,params='')=>`<button type="button" class="exec-link" data-page="${page}" ${params}>${esc(label)}${next}</button>`;
const fact=(label,value)=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
const safeId=id=>esc(String(id ?? ''));
const linkToItem=item=>item.sourceType==='task'?`data-alert-task="${safeId(item.sourceId)}"`
  :item.sourceType==='decision'?`data-page="decisions" data-home-queue="ceo" data-home-decision="${safeId(item.sourceId)}"`
  :`data-page="${esc(item.page)}"`;
const more=(rows,limit=3)=>rows.slice(0,limit).join('')+(rows.length>limit?
  `<details><summary>其余 ${rows.length-limit} 项</summary>${rows.slice(limit).join('')}</details>`:'');
export function executiveActions(active) {
  return `<div class="exec-actions" role="group" aria-label="经营工具">${Object.entries(PANES).map(([key,label])=>
    `<button type="button" data-exec-pane="${key}" ${active?`aria-pressed="${active===key}"`:'aria-haspopup="dialog"'}>${icon(key)}<span>${label}</span></button>`).join('')}</div>`;
}

function renderReport(model) {
  const r=executiveSummary(model);
  const done=r.done.map(i=>row(i.title,i.source,i.source==='任务'?`data-alert-task="${safeId(i.id)}"`:
    `data-page="agent-workbench" data-studio-jump="studio-runs" data-studio-filter="completed" data-alert-run="${safeId(i.id)}"`));
  const top=r.priorities.items.map(i=>row(i.title,i.reason,linkToItem(i)));
  const alerts=r.alerts.items.map(i=>row(i.title,i.detail,`data-page="health" data-studio-jump="studio-alerts" data-studio-filter="${esc(i.category)}"`,
    i.severity==='waiting'?'待核验':i.severity==='critical'?'优先':'关注'));
  const queue=r.queue.map(i=>row(humanText(i.factSummary || i.title,'待确认事项'),humanText(i.recommendedAction),
    `data-page="decisions" data-home-queue="ceo" data-home-decision="${safeId(i.id)}"`));
  const pending=r.pending||r.syncPending;
  return `<p class="exec-intro">${esc(r.today)} · 北京时间，随工作台数据更新</p>
    <section>${heading('昨日成果',r.yesterday)}${r.syncPending?quiet('同步待核验，以下仅为已有记录。'):''}${done.length?more(done):quiet('还没有带昨日完成时间的工作记录。')}</section>
    <section>${heading('今日重点',r.priorities.summary)}${top.length?top.join(''):quiet(r.priorities.state==='unverified'?'来源待核验。':'尚无明确的优先事项。')}</section>
    <section>${heading('异常与预警',r.alerts.known?`${r.alerts.critical+r.alerts.warning} 项需处理 · ${r.alerts.waiting} 项待核验`:'待核验')}
      ${alerts.length?more(alerts):quiet(r.alerts.known?'已核验范围内未发现异常。':'当前覆盖不足，暂不能排除异常。')}
      ${jump('health','查看异常中心','data-studio-jump="studio-alerts" data-studio-filter="all"')}</section>
    <section>${heading('待我决策',pending?'待核验':r.queue.length+' 项')}
      ${pending?quiet('部分决策来源尚未核实，请先检查数据状态。'):queue.length?more(queue):quiet('当前没有需要你决定的事项。')}
      ${jump('decisions','查看决策队列','data-home-queue="ceo"')}</section>`;
}

function renderAnalysis(model,state) {
  const r=executiveSummary(model);
  const request=analysisRequest(model,r);
  const ai=request && state.ai?.question===request.question && state.ai.batch===companyBatch(model,'wanjia')?state.ai:null;
  const busy=ai?.state==='loading';
  const ready=Boolean(request && state.canAsk);
  return `<p class="exec-intro">按已核验数据计算。点公司名称可核对口径与来源。</p>
    ${analyzeOperating(model,r).map(f=>`<section class="exec-evidence">
      ${row(f.name,`${f.label} · ${f.date || '日期待核验'}`,`data-exec-company="${f.key}"`,amount(f.value))}
      <p>${esc(f.fact)}</p><p class="exec-advice">${esc(f.advice)}</p>
      <button type="button" class="exec-link" data-exec-trend="${f.comparisonMetric}">${esc(TREND_CATALOG[f.comparisonMetric].label)} · 查看同期对比${next}</button></section>`).join('')}
    <section class="exec-ai">${heading('AI 经营建议','按需生成')}
      ${ready?quiet('点击后仅将日期、汇总金额与数量交给 ZOS AI 分析。不附客户姓名、订单原文或知识库内容。')
        :quiet(request?'AI 服务尚未连接，以上为本地规则分析。':'暂无可核验的经营指标，请先检查来源。')}
      ${ready?`<button class="exec-primary" type="button" data-exec-ai ${busy?'disabled':''}>${icon('analysis')}${busy?'正在分析…':ai?.state==='answered'?'重新分析':'生成经营建议'}</button>`:''}
      <div class="exec-answer" aria-live="polite">${ai?.answer?esc(ai.answer):state.ai && !ai?'数据已更新，请重新生成。':''}</div>
    </section>`;
}

function renderTeam(model) {
  const b=buildRunBoard(model);
  const snapshot=model.liveStatus || {};
  const runLink=status=>`data-page="agent-workbench" data-studio-jump="studio-runs" data-studio-filter="${status}"`;
  const providerLink=(id,status)=>`data-page="agent-workbench" data-studio-jump="live-panel" data-live-source="${id}" data-studio-filter="${status}"`;
  const live=['codex','hermes'].map(id=>{
    const info=providerInfo(id,snapshot);
    const name=id==='codex'?'Codex':'Hermes';
    const groups=[['active','活跃'],['completed',id==='codex'?'已完成记录':'有完成回报'],['failed','失败'],['waiting','等确认'],['paused','已暂停'],['unreported','缺少回报']];
    const buttons=groups.map(([filter,title])=>{
      const n=info.items.filter(i=>filter==='unreported'?id==='codex' && i.reason==='no_result':i.status===filter).length;
      return n?`<button type="button" ${providerLink(id,filter)}>${title} ${n}</button>`:'';
    }).join('');
    return `<section>${row(name,info.lines.join(' · '),providerLink(id,'all'),info.state)}
      ${buttons?`<div class="exec-filters">${buttons}</div>`:''}</section>`;
  });
  const phases=[['active','正在执行'],['waiting','等待确认'],['failed','未完成'],['completed','已完成'],['unknown','状态待核验'],['draft','草稿']];
  return `${heading('Mac 运行状态',snapshot.state==='ready'?formatTime(snapshot.fetchedAt):'待核验')}
    ${model.liveStatus?live.join(''):quiet('本次会话未接入 Mac 运行状态。')}
    ${quiet('Codex 完成记录含会话结束。排期、会话结束和心跳均不能证明定时任务已成功。已暂停任务保持原状。')}
    <section>${heading('工作台任务记录',b.known?b.total+' 条':'待核验')}
      ${b.known?phases.filter(([s])=>b[s]).map(([s,label])=>`<div class="exec-run"><button type="button" class="exec-link" ${runLink(s)}>${label} · ${b[s]}${next}</button>
        ${b.items.filter(i=>i.status===s).slice(0,3).map(i=>row(i.title,`${i.agentName} · ${i.detail} · ${i.timeLabel}`,
          `${runLink(s)} data-alert-run="${safeId(i.id)}"`,i.statusLabel)).join('')}</div>`).join(''):quiet('尚无工作台任务回报。')}
      ${jump('agent-workbench','打开 Agent 工作台')}</section>`;
}

function trendValue(v,meta) {
  return v==null?'缺记录':meta?.unit==='currency'?amount(v):v.toLocaleString('zh-CN');
}
function renderTrend(model,state) {
  const {metric,period}=state;
  const trend=buildTrend({today:model.today,metric,period,rows:state.rows});
  const fmt=value=>trendValue(value,trend.meta);
  const points=trend.points;
  const max=Math.max(1,...points.map(p=>Math.abs(p.value || 0)));
  const point=points.find(p=>p.start===state.selected) || [...points].reverse().find(p=>p.value!=null);
  const company=trend.meta.source;
  const priorDay=trend.meta.priorDay;
  const pointNote=point?.date?(priorDay?`业务日 ${point.date} · 读取于 ${point.captured}`:'观察于 '+point.date)
    :point?'这段时间没有观察值':'所选区间内没有有效记录';
  const isCurrency=trend.meta.unit==='currency';
  const current=operatingFigures(model).find(f=>f.key===company);
  const currentNote=current.metric===metric && current.value!=null
    ? `${current.label} · ${current.date || '业务日期待核验'} · 单独列示，不计入图表`
    : '查看当前来源及最新核验口径';
  const options=Object.entries(COMPANIES).map(([id,def])=>`<optgroup label="${def.name}">${TREND_KEYS.filter(key=>key.startsWith(id+'.')).map(key=>
    `<option value="${key}" ${key===metric?'selected':''}>${def.name.slice(0,2)} · ${id==='wanjia' && !TREND_CATALOG[key].priorDay?'当日':''}${TREND_CATALOG[key].label.replace(/^玲丽/,'')}</option>`).join('')}</optgroup>`).join('');
  const periodNames={day:'日',week:'周',month:'月'};
  const bars=points.map(p=>{
    const title=`${p.start}${p.end===p.start?'':' 至 '+p.end}，${fmt(p.value)}`;
    const h=Math.max(2,Math.round(Math.abs(p.value || 0)/max*100));
    return `<button type="button" data-exec-point="${p.start}" aria-label="${title}" title="${title}" aria-pressed="${point===p}" data-empty="${p.value==null}" data-negative="${p.value<0}"><span><i style="height:${h}%"></i></span><small>${p.label}</small></button>`;
  }).join('');
  const previous=points[points.indexOf(point)-1];
  const difference=point?.value!=null && previous?.value!=null && point.version===previous.version && metric!=='lingli.received'
    ?Math.round((point.value-previous.value)*100)/100:null;
  const delta=difference==null?'':`${point.label}较${previous.label}，末次观察相差 ${difference>0?'+':''}${fmt(difference)}`;
  const comparison=point?.comparisons?.length ? `<div class="z15-comparison">
    <strong>${point.date} · 同期对比</strong>
    ${point.comparisons.map(c=>{
      const rate=c.percent==null?'基数不为正，未计算增幅':(c.percent>0?'+':'')+c.percent+'%';
      const detail=c.reason || `${fmt(c.previous)} · ${c.delta>0?'+':''}${fmt(c.delta)}（${rate}）`;
      return `<p>${c.label} ${c.baseline} · ${esc(detail)}</p>`;
    }).join('')}
    ${company==='wanjia'?quiet('比较各批汇总，匹配商户范围可能变化。'):''}</div>`:'';
  const unavailable=state.trendState==='error';
  return `<div class="exec-tools"><select data-exec-metric aria-label="趋势指标">${options}</select>
    <div class="exec-segment" role="group" aria-label="趋势时间范围">${Object.entries(periodNames).map(([k,label])=>
      `<button type="button" data-exec-period="${k}" aria-pressed="${k===period}">${label}</button>`).join('')}</div></div>
    <p class="exec-intro">${period==='day'?(priorDay?'最近 14 天':'最近 7 天'):period==='week'?'最近 8 周，周一开始':'最近 6 个月'} · ${priorDay?'按业务日汇总匹配明细，缺明细时取已核验次日快照。周、月显示期末最后一笔':'每期最后一次观察，按北京时间分组'}</p>
    ${state.trendState==='loading'?quiet('正在读取本人历史快照…'):unavailable?
      `${quiet('未能读取历史快照，请检查网络或登录状态。')}<button type="button" data-exec-retry class="exec-primary">重试</button>`:
      `<section aria-live="polite"><div class="exec-trend-now">
        <strong>${point?fmt(point.value):'尚无快照'}</strong><small>${pointNote}</small></div>
        <div class="exec-bars${priorDay && period==='day'?' exec-fortnight':''}" role="group" aria-label="各期末次观察值">${bars}</div>
        ${point?quiet(`${point.start} 至 ${point.end} · ${point.count} 天有记录${point.partial?' · 本期未完':''}`):''}
        ${delta && period!=='day'?quiet(delta):''}${comparison}</section>
        <details class="exec-table"><summary>逐期核对 · ${trend.available} / ${points.length} 期有记录</summary>
          <table><thead><tr><th>起始日</th><th>${priorDay?'末次业务日':'末次观察'}</th><th>观察值</th></tr></thead><tbody>${points.map(p=>`<tr><td>${p.start}</td><td>${p.date || '—'}</td><td>${fmt(p.value)}</td></tr>`).join('')}</tbody></table></details>`}
    ${trend.suppressed?quiet(`旧版有 ${trend.suppressed} 条观察缺少核算依据，已从图中排除。`):''}
    ${priorDay?quiet('来源为已核验的前一业务日匹配批次。遗漏日期保留空白，未匹配商户不计入。支付与核销 GMV 均非收入，周、月不累计。'):quiet('来源为本人工作台的历史快照。日期指观察日，空白不补零。周、月不叠加每日金额。'+(isCurrency?'历史金额仅供回看，旧快照无法核验原始凭证。':'')+(company==='wanjia'?'万嘉 GMV 非收入，历史商户范围可能不同。':''))}
    ${row(COMPANIES[company].name,currentNote,`data-exec-company="${company}"`,current.metric===metric && current.value!=null?amount(current.value):'')}`;
}
const field=(row,key)=>humanText(row?.[key],'未提供');
const titleOf=r=>humanText(r.merchantName || r.projectName || r.name || r.title,'未命名记录');
export function identityOf(r,key) {
  return String((key==='wanjia' && r.merchantId) || r.id || r.sourceRecordId || '');
}

function renderRecords(key,records,state) {
  const q=String(state.filter || '').trim().normalize('NFKC').toLowerCase();
  const rows=q?records.filter(r=>[titleOf(r),r.clientName,r.merchantId].some(v=>
    String(v || '').normalize('NFKC').toLowerCase().includes(q))):records;
  const count=Math.min(state.limit || 20,rows.length);
  return `<div class="exec-records">
    <label>${icon('find')}<input type="search" data-exec-query aria-label="在明细中查找" placeholder="搜索名称、客户或商户编号" value="${esc(state.filter)}" maxlength="80" autocomplete="off"/></label>
    <p class="exec-note" role="status">${rows.length?`已显示 ${count} / ${rows.length} 条`:'没有匹配的明细'}</p>
    ${rows.slice(0,count).map(r=>{
      const id=identityOf(r,key);
      const text=key==='wanjia'?date(r.dataDate)+' · '+field(r,'merchantId'):key==='huahuo'?field(r,'clientName')+' · '+field(r,'stage'):field(r,'stage');
      const tag=key==='wanjia'?amount(r.paymentGmv):key==='huahuo'?field(r,'deliveryStatus'):'';
      return id?row(titleOf(r),text,`data-exec-record="${key}" data-exec-id="${safeId(id)}"`,tag):quiet(titleOf(r)+' · 缺少记录编号');
    }).join('')}
    ${count<rows.length?`<button class="exec-link" type="button" data-exec-more>再显示 ${Math.min(20,rows.length-count)} 条</button>`:''}</div>`;
}

function renderCompany(model,state) {
  const key=state.company;
  const main=operatingFigures(model).find(item=>item.key===key);
  const measure=companyMeasure(model,key,state.measure);
  const f=measure?{...main,...measure}:main;
  const records=companyRows(model,key);
  if (!f) return quiet('来源不可用。');
  if (state.record) {
    if (state.batch!==undefined && state.batch!==companyBatch(model,key))
      return quiet('业务批次已更新，请返回明细列表，重新选择要查看的商户。');
    const matches=records.filter(r=>identityOf(r,key)===state.record);
    if (matches.length!==1) return quiet('来源已变化或记录编号不唯一，请返回重新核对。');
    const r=matches[0];
    let fields='';
    if (key==='wanjia') {
      fields=fact('商户编号',field(r,'merchantId'))+fact('业务日',date(r.dataDate))+fact('支付 GMV',amount(r.paymentGmv))
        +fact('核销 GMV',amount(r.redeemedGmv))+fact('退款 GMV',amount(r.refundGmv))+fact('行业',field(r,'industry'))
        +fact('ERP 风险等级',field(r,'riskLevel'))+fact('异常标记',field(r,'anomalyFlag'));
    } else if (key==='huahuo') {
      fields=fact('客户',field(r,'clientName'))+fact('项目类型',field(r,'projectType'))+fact('拍摄时间',date(r.shootingDate || r.startAt))
        +fact('约定交付日',date(r.deliveryDueDate || r.deliveryDeadline || r.deliveryDueAt || r.deadline || r.dueDate || r.dueAt))
        +fact('日期来源',r.deliveryDueEvidence==='delivery_table'?'交付管理 · 最早待交付日期':r.deliveryDueDate?'项目约定':'待核验')
        +fact('交付进度',r.statusUnverified?'待核验':field(r,'deliveryStatus'))+fact('收款状态',r.statusUnverified?'待核验':field(r,'revenueStatus'));
    } else fields=fact('业务日期',date(r.dataDate));
    return `<section>${heading(esc(titleOf(r)))}<dl class="exec-facts">${fields}${fact('当前阶段',field(r,'stage'))}
      ${fact('最近读取',formatTime(f.readAt))}</dl>${quiet(f.rule)}${jump(f.page,'打开'+f.name)}</section>`;
  }
  if (state.watch) {
    const watch=activityWatch(model);
    const byFlag=state.watch==='flags';
    const note=byFlag?'只显示该批次带高风险标记的商户。标记可能来自 ERP 的异常字段，不能直接认定为流失。':
      '前一天有支付，此后三个连续业务日均为零才能触发。缺失记录、期间快照和不同商户的数据均不参与判断。';
    const list=byFlag?watch.flagged:watch.atRisk;
    const empty=byFlag?(watch.labels?'可读到风险等级的商户中没有高风险标记。':'本批风险等级待核验。'):
      (watch.covered?'已核验商户中暂未触发提醒。':watch.windowDays?`最长已积累 ${watch.windowDays} / 4 天连续记录，暂不判断流失。`:'连续日数据不足，无法判定流失风险。');
    return `<section>${heading(byFlag?'ERP 高风险标记':'商户回访提醒',watch.date || '日期待核验')}
      ${quiet(note)}
      <dl class="exec-facts">${fact('匹配批次',f.count==null?'待核验':f.count+' 家')}
      ${fact('ERP 高风险标记',watch.labels?watch.flagged.length+' / '+watch.labels+' 家':'待核验')}
      ${fact('连续日数据完整',watch.covered?watch.covered+' 家':'待核验')}${fact('建议回访',watch.covered?watch.atRisk.length+' 家':'待核验')}</dl>
      <button type="button" class="exec-link" data-exec-watch="${byFlag?'activity':'flags'}">${byFlag?'查看动销中断':'查看 ERP 标记'}${next}</button>
      ${list.length?renderRecords(key,list,state):quiet(empty)}
      ${jump(f.page,'打开万嘉经营页')}</section>`;
  }
  const deadlines=key==='huahuo'?deliveryWatch(model):null;
  const dueNote=deadlines?.total!=null?quiet(`未关闭项目中 ${deadlines.covered} / ${deadlines.total} 个有可核对的交付期限。`
    +(deadlines.unresolved==null?'交付表关联覆盖待核验。':deadlines.unresolved?`另有 ${deadlines.unresolved} 条交付记录需核对。`:'')):'';
  const match=f.scope?fact('本批匹配',f.scope.matched+' 家'+(f.scope.total==null?' · 导出总数待核实':' / '+f.scope.total+' 家')):'';
  const extra=key==='wanjia'?'<button type="button" class="exec-link" data-exec-watch>商户风险覆盖'+next+'</button>':'';
  return `<section>${heading(f.caption || f.label,'飞书 ERP · '+f.name)}
    <div class="exec-trend-now"><strong>${measure && !measure.financial?f.value?.toLocaleString('zh-CN') ?? '待核验':amount(f.value)}</strong><small>${f.value==null?f.reason:''}</small></div>
    <dl class="exec-facts">${fact(f.dateLabel,f.date || '待核验')}${fact('最近读取',formatTime(f.readAt))}${match}</dl>
    ${quiet(f.rule)}${dueNote}
    <div class="exec-links">${jump(f.page,'公司经营页')}${TREND_KEYS.includes(f.metric)?`<button type="button" class="exec-link" data-exec-trend="${f.metric}">历史观察${next}</button>`:''}${extra}</div>
    </section><section>${heading(key==='wanjia'?'商户支付明细':key==='huahuo'?'关联项目':'已读取记录')}
    ${key==='huahuo'?quiet('项目独立列示，项目数不代表已核对的收款凭证数。'):''}
    ${records.length?renderRecords(key,records,state):quiet(f.unverified?'本轮读取待核验，未展示缓存明细。':'此来源没有可核对的逐条明细。')}
    ${jump('health','查看来源健康','data-studio-jump="studio-alerts" data-studio-filter="data"')}</section>`;
}

export function renderExecutive(model,state) {
  const pane=state.pane;
  const isCompany=pane==='company';
  const title=isCompany?COMPANIES[state.company].name:PANES[pane];
  const content=({report:renderReport,analysis:renderAnalysis,history:renderTrend,people:renderTeam,company:renderCompany})[pane](model,state);
  return `<div class="exec-inner"><header>${state.back?`<button type="button" aria-label="返回上一层" data-exec-back>${icon('back')}</button>`:''}
    <h2 id="execTitle" tabindex="-1">${title}</h2><button type="button" aria-label="关闭" data-exec-close>${icon('close')}</button></header>
    ${isCompany?'':executiveActions(pane)}<div class="exec-body" tabindex="-1">${content}</div></div>`;
}
