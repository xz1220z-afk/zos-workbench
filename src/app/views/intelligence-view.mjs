import { escapeHtml, renderState } from './view-utils.mjs?v=2.15.2';
import { sixSections, digestHeadline, latestFeishuCapture } from '../industry-digest.mjs?v=2.15.2';
import { inIntelligenceWindow } from '../intelligence-center.mjs?v=2.15.2';

const COMPANY_LABELS = { wanjia: '万嘉', huahuo: '花火', lingli: '玲丽', ceo: 'CEO' };
const SOURCE_LABELS = {
  intelligence_feishu: '飞书候选池',
  intelligence_aihot: 'AI HOT',
  intelligence_public: '行业公开来源',
  intelligence_cache: '私有缓存',
};

function displayTime(value) {
  const date = new Date(value || '');
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return '尚未记录';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

const DESK_NAMES = {
  chinanews_culture:'中新网文化',chinanews_society:'中新网社会',edu_yjjy:'阳江就业问答',
  edu_bmh30:'百美汇校园新闻',edu_bmh31:'百美汇行业资讯',wj_lantern:'灯会采购公告',
  meituan:'美团商家',chinanews_finance:'中新网财经',chinanews_edu:'中新网教育',chinajob:'中国就业网',
  ebrun:'亿邦动力',canyin88:'红餐网',mca:'民政部',fengniao:'蜂鸟网',yj_bmzx:'阳江部门资讯',
  yj_xqdt:'阳江县区动态',wj_local:'本地采购',wed_lokfu:'婚礼服务',wed_dayoo:'大洋网',wed_prn:'婚礼行业资讯',
  wj_remote_terms:'异地服务条款',wj_remote_shop:'异地服务商',wj_promotion:'推广采购公告',wj_travel:'文旅采购',
};

function providerDetails(history,now) {
  if (!Array.isArray(history)) return '';
  const entries=history.filter(r=>r && /^[a-z][a-z0-9_-]{0,39}$/.test(r.provider) &&
    Number.isSafeInteger(r.failure_count) && r.failure_count>=0 && Number.isFinite(Date.parse(r.observed_at))).slice(0,64);
  if(!entries.length)return '<p class="industry-hold">渠道巡检记录待核验</p>';
  const elapsed=r=>new Date(now).getTime()-Date.parse(r.observed_at);
  const stale=r=>!(elapsed(r)>=0 && elapsed(r)<1800000);
  const pending=entries.filter(r=>r.failure_count || stale(r)).length;
  return '<details class="market-more"><summary>公开渠道巡检 · '+entries.length+' 个渠道，'+pending+' 个待核验</summary>'+
    entries.map(r=>{
      const label=Object.hasOwn(DESK_NAMES,r.provider)?DESK_NAMES[r.provider]:r.provider;
      const status=stale(r)?'巡检已过期':r.failure_count?'连续 '+r.failure_count+' 次未完整读取':'读取正常';
      return '<p><strong>'+escapeHtml(label)+'</strong> · '+status+' · 最近成功 '+escapeHtml(displayTime(r.last_success_at))+'</p>';
    }).join('')+'</details>';
}

function publication(item) {
  const time=displayTime(item.publishedAt || item.capturedAt);
  return item.tags?.includes('仅标日期') ? time.split(' ')[0] : time;
}

function industryWatch(items,now,sources,preview) {
  if(!sources.intelligence_public) return '';
  const verified=['sampled','synced'].includes(sources.intelligence_public.state);
  const relevant=items.filter(x=>x.externalId?.startsWith('public:')&&x.status!=='ignored'&&x.publishedAt
    &&inIntelligenceWindow(x,now,3)).sort((x,y)=>Date.parse(y.publishedAt)-Date.parse(x.publishedAt));
  return `<section class="industry-watch" aria-label="行业跟踪">
    <h3>行业跟踪 <small>近 72 小时 · 各公司最新一条</small></h3>
    <div>${['wanjia','huahuo','lingli'].map(id=>{
      const item=relevant.find(x=>x.relevantCompanies?.includes(id));
      const title=item?item.title:(verified?'未发现匹配的公开报道':'来源待核验');
      return `<div><span>${COMPANY_LABELS[id]}</span><strong>${escapeHtml(title)}</strong>
        ${item?`<small>${escapeHtml(item.sourceName)} · ${escapeHtml(publication(item))}</small>${preview?'':sourceLink(item.sourceUrl,'查看原文')}`:''}</div>`;
    }).join('')}</div>
  </section>`;
}

function statusText(value = {}) {
  if (value.state === 'sampled') return '本地读取 ' + value.count + ' 条';
  if (value.safeCode === 'public_industry_read_failed') return '公开来源暂不可用';
  if (value.safeCode === 'public_industry_partial') return '部分可用 · ' + value.count + ' 条';
  if (value.state === 'synced' && Number.isInteger(value.changedCount)) return '处理 ' + value.count + ' 条 · 新增或变化 ' + value.changedCount + ' 条';
  if (value.state === 'failed' && value.safeCode === 'aihot_read_failed') return '正式读取失败';
  if (value.state === 'cached' && value.latestCapturedAt) return `读回 ${value.count} 条 · 最近采集 ${displayTime(value.latestCapturedAt)}`;
  if (value.state === 'cached' && value.latestInsertedAt) return `${value.count} 条 · 最近入库 ${displayTime(value.latestInsertedAt)}`;
  if (value.state === 'synced') return `已同步 ${Number(value.count) || 0} 条`;
  if (value.state === 'partial') return `部分更新 ${Number(value.count) || 0} 条`;
  if (value.safeCode === 'pending_configuration') return '待配置';
  if (value.state === 'failed') return `更新失败 · ${value.safeCode || '待重试'}`;
  return value.state === 'cached' ? '使用缓存' : '尚未核验';
}

const BUSINESS_IDS = ['wanjia','huahuo','lingli'];
const SCORE_WEIGHTS = [
  ['relevance','经营相关性',40], ['evidence','来源证据',25],
  ['actionability','可执行性',25], ['freshness','时效',10],
];

function operatingScore(item) {
  if (!Number.isFinite(item.score)) return '';
  const score = escapeHtml(item.score);
  const parts = item.scoreParts;
  const label = `经营分 <b aria-label="评分 ${score}">${score}</b>`;
  if (!parts || SCORE_WEIGHTS.some(([key,,max])=>!Number.isFinite(parts[key]) || parts[key]<0 || parts[key]>max)) {
    return `<span class="business-grade">${label}</span>`;
  }
  return `<details class="business-grade"><summary>${label}</summary>
    <dl>${SCORE_WEIGHTS.map(([key,name,max])=>`<div><dt>${name}</dt><dd>${escapeHtml(parts[key])}/${max}</dd></div>`).join('')}</dl></details>`;
}

function businessOwner(item) {
  return item.owner ? `<strong>建议由${escapeHtml(item.owner)}跟进</strong>` : '';
}

function linkedSources(item, readOnly) {
  if (!Array.isArray(item.references)) return '';
  const seen = new Set([item.externalId]);
  const entries = item.references.filter(source=>{
    if (!source?.sourceName || !source.externalId || seen.has(source.externalId)) return false;
    seen.add(source.externalId);
    return true;
  });
  if (!entries.length) return '';
  const content = entries.map(source=>{
    const when = source.dateOnly ? publication({...source,tags:['仅标日期']}) : displayTime(source.publishedAt);
    const link = readOnly ? '' : sourceLink(source.sourceUrl,source.sourceName);
    return `<li>${link || `<span>${escapeHtml(source.sourceName)}</span>`}<span>${escapeHtml(when)}</span></li>`;
  }).join('');
  return `<div class="business-references"><small>关联来源</small><ul>${content}</ul></div>`;
}

function operatingStory(item, channel, readOnly) {
  const company = BUSINESS_IDS.find(id=>item.relevantCompanies?.includes(id));
  const dateOnly = item.tags?.includes('仅标日期');
  const stage = channel==='watch' ? (dateOnly?'7 日跟踪 · 仅标日期':'7 日跟踪')
    : channel==='efficiency' ? COMPANY_LABELS[company] || '效率工具' : '精选 · 24 小时';
  const source = escapeHtml(item.sourceName || '来源待核实');
  const kind = ['风险','机会'].includes(item.kind) ? item.kind : '经营影响';
  const topic = [item.area,item.service,item.topic,item.priceType].filter(Boolean).map(v=>' · '+escapeHtml(v)).join('');
  const fact = typeof item.factSummary==='string' && item.factSummary!==item.title && !item.factSummary.startsWith('本地只读')
    && !item.factSummary.includes('详情见原文') ? item.factSummary : '';
  const action = channel!=='today' && item.suggestedAction ?
    `<p class="business-followup">${businessOwner(item)}${escapeHtml(item.suggestedAction)}</p>` : '';
  return `<article class="business-story">
    <small class="business-stage">${stage}${topic}</small>
    <h4>${escapeHtml(item.title)}</h4>
    ${fact?`<p>${escapeHtml(fact)}</p>`:''}
    ${item.impactAnalysis?`<p class="business-impact"><strong>${kind}</strong>${escapeHtml(item.impactAnalysis)}</p>`:''}
    ${action}
    <small>${source} · ${escapeHtml(publication(item))}</small>
    ${linkedSources(item,readOnly)}
    <div class="business-evidence">${operatingScore(item)}${readOnly?'':sourceLink(item.sourceUrl,'查看原文')}</div>
  </article>`;
}

function priceNotes(id,source) {
  if (!Array.isArray(source?.quotes)) return '';
  const list=source.quotes.filter(q=>q?.company===id && typeof q.fact==='string');
  const refs=Array.isArray(source.peerNotes)?source.peerNotes.filter(r=>r?.company===id):[];
  const parts=[];
  function details(title,rows,render,tip=''){
    if(!rows.length)return;
    parts.push(`<details class="market-quotes"><summary>${escapeHtml(title)} · ${rows.length} 条</summary>
      ${tip?`<p>${escapeHtml(tip)}</p>`:''}${rows.map(render).join('')}</details>`);
  }
  function quote(q){return `<div><strong>${escapeHtml(q.title)}</strong>
      <p>${escapeHtml(q.fact)}</p><small>${escapeHtml(q.source)}</small></div>`;}
  function evidence(r){
    const stamp=r.publishedAt?displayTime(r.publishedAt).split(' ')[0]:'';
    return `<div><small>${escapeHtml([r.area,r.bucket,stamp].filter(Boolean).join(' · '))}</small>
      <strong>${escapeHtml(r.name)}</strong><p>${escapeHtml(r.fact)}</p>
      <small>${escapeHtml(r.note||'')}</small></div>`;
  }
  // Only the checked local snapshot carries this appendix. It has no bearing on news counts.
  const order=id==='huahuo'?['婚礼摄影','婚礼摄像','领证摄影','婚纱摄影','婚庆渠道']:
    id==='wanjia'?['商户获客线索','本地服务商','外地收费方式']:['招生渠道','学徒招聘'];
  for(const channel of order){
    const group=refs.filter(r=>r.channel===channel);
    details(channel+(channel.startsWith('婚礼')?' · 渠道与样片':''),group,evidence);
  }
  const caveat='未标发布日期，单独列示。当前在售情况待核实。';
  if(id==='lingli'){
    details('阳江江城 · 课程挂牌价',list.filter(q=>q.area==='阳江江城'),quote,caveat);
    details('外地课程参考',list.filter(q=>q.area!=='阳江江城'),quote,caveat);
  }else if(id==='huahuo')details('静态摄影挂牌价',list,quote,caveat+' 常驻湛江等地，不作阳西婚礼摄像报价。');
  const gap={wanjia:'近 7 日未核到阳江门店月费或佣金比例',huahuo:'近 7 日未核到阳江婚礼摄影或摄像单项报价',lingli:'近 7 日未核到阳西实收学费、优惠或招生人数'}[id];
  return `<div class="market-sources"><small>${gap}${source.quotesPartial||source.peersPartial?' · 部分来源待核验':''}</small>
    ${parts.join('')}</div>`;
}

function operatingEdition(digest, preview, priceSource, decisions) {
  const m=sixSections(digest,decisions);
  const when=digest.generatedAt?'后台生成于 '+displayTime(digest.generatedAt):'预览';
  const company=x=>COMPANY_LABELS[BUSINESS_IDS.find(k=>x.relevantCompanies?.includes(k))]||'经营';
  const empty=msg=>'<p class="six-empty">'+(digest.incomplete?'部分来源待核验，待补齐后再确认。':msg)+'</p>';
  const group=(n,title,count,body)=>`<section class="six-section" data-brief-section="${n}">
    <h3><i>${n}</i>${title}<small>${count}</small></h3>${body}</section>`;
  const heading=x=>x.urgent?(x.days===0?'活动在今天':'距活动 '+x.days+' 天'):x.topic;
  const story=x=>`<div class="six-card" aria-label="${escapeHtml(company(x))}">
    <div class="six-brand">${escapeHtml(company(x))}${x.urgent?' · '+escapeHtml(heading(x)):''}</div>
    ${operatingStory(x,x.tracked?'watch':'today',preview)}
    ${!x.tracked&&x.suggestedAction?'<p class="business-followup">'+businessOwner(x)+escapeHtml(x.suggestedAction)+'</p>':''}</div>`;
  const grid=(list,msg)=>list.length?'<div class="six-grid">'+list.map(story).join('')+'</div>':empty(msg);
  const must=m.must.map(x=>`<div class="six-lead">
    <small>${escapeHtml(company(x))} · ${x.tracked?'临期提醒':'24 小时精选'} · ${escapeHtml(heading(x))} · <span class="brief-value">${escapeHtml(x.score)} 分</span></small>
    <h4>${escapeHtml(x.title)}</h4><p>${escapeHtml(x.suggestedAction||x.impactAnalysis||'')}</p></div>`).join('');
  const counts=BUSINESS_IDS.map(id=>`<span aria-label="${COMPANY_LABELS[id]}">${COMPANY_LABELS[id]} ${m.all.filter(x=>x.relevantCompanies?.includes(id)).length}</span>`).join('');
  const leads=new Set(m.must.map(x=>x.externalId));
  const otherFresh=m.other.filter(x=>!x.tracked && !leads.has(x.externalId));
  const reminderCount=m.must.filter(x=>x.urgent && x.tracked).length;
  const editionNote=!digest.incomplete && !digest.total && reminderCount
    ? (digest.preview?'预览暂无新增精选':'本期无新增精选')+'，提醒来自七日跟踪'
    : '近 24 小时精选与跟踪提醒分列，今日必看最多 3 条';
  const extra=m.other.filter(x=>x.tracked);
  const index=m.watch.map(x=>`<li>${escapeHtml(company(x))} · ${escapeHtml(x.title)} <b>${escapeHtml(x.score)} 分</b></li>`).join('');
  const follow=m.watch.length?`<details class="market-more"><summary>展开七日索引${extra.length?'及另外 '+extra.length+' 条跟踪':''}</summary>
    ${extra.length?grid(extra):''}<ol>${index}</ol></details>`:empty('暂无七日跟踪');
  const tools=`<details class="market-more" aria-label="AI 与效率"><summary>业务工具参考</summary>${digest.efficiency?.length?digest.efficiency.map(x=>operatingStory(x,'efficiency',preview)).join(''):empty('暂无可直接用于三家公司业务的工具更新')}</details>`;
  const appendix=priceSource?BUSINESS_IDS.map(id=>priceNotes(id,priceSource)).join(''):'';
  const decisionsHtml=m.approval.map(d=>`<div class="six-card"><h4>${escapeHtml(d.question)}</h4><p>${escapeHtml(d.options.filter(o=>typeof o==='string').join(' / '))}</p><button class="v13-action" data-page="decisions">查看待决策</button></div>`).join('');
  return `<section class="operating-edition six-edition" aria-label="行业晨报">
    <header><div><small>${escapeHtml(digest.day)} · 北京时间 · 07:30 截稿 <span class="brief-time">${escapeHtml(when)}</span>${preview?' · 本地只读':''}</small>
    <h2>${escapeHtml(digestHeadline(digest))}</h2><div class="six-counts">${counts}</div></div>
    <p>近 7 日跟踪 ${m.watch.length} 条 · 精选门槛 75 分<br>${editionNote}</p></header>
    ${group('01','今日必看',m.must.length+' 条',(must||empty('暂无高优先级事项'))+(otherFresh.length?'<details class="market-more"><summary>全部其他精选 · '+otherFresh.length+'</summary>'+grid(otherFresh)+'</details>':''))}
    ${group('02','同行动态',m.peer.length+' 条',grid(m.peer,'暂无已核实的同行动态'))}
    ${group('03','本地商机',m.local.length+' 条',grid(m.local,'暂无日期明确的本地商机'))}
    ${group('04','经营风险',m.risk.length+' 条',grid(m.risk,'暂未筛出经营风险'))}
    ${group('05','七日跟踪',m.watch.length+' 条',follow+tools+appendix)}
    ${group('06','老板决策',m.approval.length+' 项',decisionsHtml||'<p class="six-empty">本期没有关联到需要拍板的方案。</p>')}
  </section>`;
}

function digestBlock(digest, readOnly = false, priceSource, decisions) {
  if (!digest) return '';
  if (digest.awaiting) return `<p class="industry-hold">${escapeHtml(digestHeadline(digest))}。下方可查看已读取的情报。</p>`;
  if (digest.historical) return '<p class="industry-hold">最新来源待核验。过往情报可在下方查阅。</p>';
  if (digest.operating) return operatingEdition(digest, readOnly || digest.local, priceSource, decisions);
  const items = digest.items || [];
  const note = digest.generatedAt ? '07:30 截稿 · 后台生成于 '+escapeHtml(displayTime(digest.generatedAt))
    : digest.preview ? '07:30 前预览' : '07:30 截稿';
  const details = digest.more || [];
  const storyList = rows => `<ol>${rows.map(item=>`<li><div>
    <strong>${escapeHtml(item.title)}</strong>
    <small>${escapeHtml(item.sourceName)} · ${escapeHtml(displayTime(item.publishedAt))} · ${escapeHtml(item.relevantCompanies.map(key=>COMPANY_LABELS[key]).filter(Boolean).join(' / ') || '待分类')}</small>
    ${readOnly || digest.local?'':sourceLink(item.sourceUrl, '查看原文')}
    </div><b aria-label="评分 ${escapeHtml(item.score)}">${escapeHtml(item.score)}</b></li>`).join('')}</ol>`;
  const body = items.length ? storyList(items) : '<p>已读来源中暂无达到 75 分的候选。</p>';
  const more = details.length ? `<details class="industry-more"><summary>其余 ${details.length} 条精选</summary>${storyList(details)}</details>` : '';
  return `<section class="industry-edition" aria-label="行业晨报">
    <header><div><small>${escapeHtml(digest.day)} · 北京时间 · ${note}</small><h3>${escapeHtml(digestHeadline(digest))}</h3></div>
    <small>近 24 小时 · 去重后 ${digest.recentCount} 条 · 75 分入选</small></header>
    ${body}${more}
    <small>未评分的公开报道保留在行业跟踪与下方列表中。</small>
  </section>`;
}

function statusFor(key, value, last, now) {
  if (key!=='intelligence_feishu' || !last || !['synced','cached'].includes(value?.state)) return statusText(value);
  const stale=Date.parse(now)-Date.parse(last)>72*3600000;
  return [Number.isInteger(value.count) ? value.count+' 条' : '',stale?'历史数据':'','最近采集 '+displayTime(last)].filter(Boolean).join(' · ');
}

function briefing(items, fetchedAt, sources, now, preview, unknown, digest, decisions) {
  const last=latestFeishuCapture(items,sources);
  const native=preview && Boolean(sources.intelligence_public);
  const complete=!unknown && (!digest || (!digest.historical && !digest.incomplete));
  const sourceRows=Object.entries(SOURCE_LABELS).filter(([key])=>key!=='intelligence_public' || sources[key]);
  const sourceHealth = `<div class="intelligence-source-health">${sourceRows.map(([key, label]) => `<span><strong>${escapeHtml(label)}</strong><small>${escapeHtml(statusFor(key,sources[key],last,now))}</small></span>`).join('')}<span><strong>${preview ? '本地快照' : '本次读取'}</strong><small>读取于 ${escapeHtml(displayTime(fetchedAt))}</small></span></div>`;
  if (digest?.operating) {
    return `<section class="intelligence-daily-brief">
      ${digestBlock(digest,preview,preview?sources.intelligence_public:null,decisions)}
      ${sourceHealth}${providerDetails(sources.intelligence_public?.providerHistory,now)}
    </section>`;
  }
  const recent = items.filter(item => item.status !== 'ignored' && inIntelligenceWindow(item, now, preview && !native ? 1 : 3));
  const coverage = Object.entries(COMPANY_LABELS).map(([key, label]) => ({
    key, label, count: unknown ? '—' : recent.filter((item) => (item.relevantCompanies || []).includes(key)).length || (complete ? 0 : '—'),
  }));
  const summary = unknown ? '尚未取得可核验的情报，覆盖数待确认。' : native
    ? `本地只读 · 近 72 小时 ${recent.length} 条公开情报。飞书历史单独保留。`
    : preview
    ? `本地只读 · AI HOT 近 24 小时 ${recent.length} 条，未写入正式缓存。正式缓存近 72 小时 ${sources.intelligence_cache?.recent72h ?? '待核验'} 条。`
    : `已载入的情报中，近 72 小时共 ${recent.length} 条。下方可按时间筛选历史记录。`;
  return `<section class="intelligence-daily-brief">
    <div><span class="v13-eyebrow">DAILY INTELLIGENCE</span><h2>每日行业情报</h2><p>${escapeHtml(summary)}</p></div>
    <div class="intelligence-coverage">${coverage.map((item) => `<span><strong>${escapeHtml(item.label)} ${item.count}</strong><small>${item.count==='—' ? '待核验' : '条相关'}</small></span>`).join('')}</div>
    ${industryWatch(items,now,sources,preview)}
    ${digestBlock(digest,preview,preview?sources.intelligence_public:null,decisions)}
    ${sourceHealth}${providerDetails(sources.intelligence_public?.providerHistory,now)}
  </section>`;
}

function sourceLink(value, label = '查看来源') {
  try {
    const url = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return `<a class="v13-action" href="${escapeHtml(url.toString())}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
  } catch { return ''; }
}

function card(item, preview) {
  const intelligenceId = item.externalId || item.id || '';
  const status = item.status || 'candidate';
  const companies = (item.relevantCompanies || []).map((company) => COMPANY_LABELS[company] || company).join(' · ') || '待判断';
  const date = publication(item);
  if (preview) return `<article class="intelligence-card" data-intelligence-id="${escapeHtml(intelligenceId)}">
    <div class="intelligence-card-head"><span class="source-pill">${escapeHtml(item.sourceName)}</span><span class="v13-chip">${escapeHtml(companies)}</span></div>
    <h3>${escapeHtml(item.title)}</h3>
    <footer><span>${item.score!=null ? '来源分 '+escapeHtml(item.score) : '来源未评分'}</span><span>${escapeHtml(date)} 发布</span></footer></article>`;
  const workflowActions = (() => {
    if (status === 'ignored') return `<button class="v13-action" data-intelligence-status="read" data-intelligence-read="${escapeHtml(intelligenceId)}" data-intelligence-id="${escapeHtml(intelligenceId)}">恢复</button>`;
    if (status === 'actioned' || status === 'knowledge_pending') return '';
    return `${status === 'candidate' ? `<button class="v13-action" data-intelligence-status="read" data-intelligence-read="${escapeHtml(intelligenceId)}" data-intelligence-id="${escapeHtml(intelligenceId)}">标记已读</button>` : ''}<button class="v13-action v13-action-quiet" data-intelligence-status="ignored" data-intelligence-id="${escapeHtml(intelligenceId)}">忽略</button><button class="v13-action v13-action-primary" data-intelligence-status="actioned" data-intelligence-task-draft="${escapeHtml(intelligenceId)}" data-intelligence-id="${escapeHtml(intelligenceId)}">转为行动</button>`;
  })();
  return `<article class="intelligence-card ${status === 'candidate' ? 'is-unread' : ''}" data-intelligence-id="${escapeHtml(intelligenceId)}" data-intelligence-open="${escapeHtml(intelligenceId)}" role="button" tabindex="0" aria-label="打开情报：${escapeHtml(item.title)}">
    <div class="intelligence-card-head"><span class="source-pill">${escapeHtml(item.sourceName)}</span><span class="v13-chip">${escapeHtml(companies)}</span></div>
    <h3>${escapeHtml(item.title)}</h3>
    <p class="intelligence-fact"><strong>事实</strong>${escapeHtml(item.factSummary)}</p>
    <p><strong>影响</strong>${escapeHtml(item.impactAnalysis || '待人工判断')}</p>
    <p><strong>建议</strong>${escapeHtml(item.suggestedAction || '暂无建议动作')}</p>
    <footer><span>可信度 ${escapeHtml(item.credibility)} · 来源分 ${escapeHtml(item.score ?? '—')}</span><span>${escapeHtml(date)}</span></footer>
    <div class="intelligence-actions"><button class="v13-action intelligence-ask-action" data-intelligence-ask="${escapeHtml(intelligenceId)}" data-intelligence-question="${escapeHtml(intelligenceId)}">问这条情报</button>${sourceLink(item.sourceUrl)}${workflowActions}</div>
  </article>`;
}

function questionDrawer(viewModel, allItems) {
  const context = viewModel.intelligenceQuestion;
  if (!context?.externalId) return '';
  const selected = allItems.find((item) => item.externalId === context.externalId);
  if (!selected) return '';
  const answer = viewModel.intelligenceAnswer;
  const facts = (answer?.knownFacts || []).map((fact) => `<li>${escapeHtml(fact)}</li>`).join('');
  const related = (answer?.relatedEvidence || []).map((item) => `<li><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.factSummary)}</span></li>`).join('');
  const sources = (answer?.sources || []).map((source) => sourceLink(source.url, source.name)).join('');
  const sourceRefs = (answer?.sources || []).map((source) => source.sourceRef ? `<span class="v13-chip">${escapeHtml(source.title || source.sourceRef)}</span>` : sourceLink(source.url, source.name)).join('');
  const answerMarkup = answer ? `<section class="intelligence-question-answer" data-answer-state="${escapeHtml(answer.state)}">
      <span class="v13-eyebrow">${answer.localFallback ? '本机证据预览' : 'OPENAI · 只读分析'}</span>
      <h3>${answer.state === 'loading' ? '正在分析' : answer.state === 'error' ? '本轮未完成' : answer.state === 'insufficient' ? '现有证据不足' : '当前解答'}</h3>
      <p class="intelligence-direct-answer">${escapeHtml(answer.directAnswer)}</p>
      ${facts ? `<div><strong>已知事实</strong><ul>${facts}</ul></div>` : ''}
      ${related ? `<div><strong>相关情报证据</strong><ul class="intelligence-related-evidence">${related}</ul></div>` : ''}
      <div class="intelligence-answer-boundary"><strong>仍待确认</strong><p>${escapeHtml(answer.uncertainty)}</p></div>
      <div><strong>建议下一步</strong><p>${escapeHtml(answer.nextStep)}</p></div>
      ${sources || sourceRefs ? `<div class="intelligence-answer-sources">${sources}${sourceRefs}</div>` : ''}
    </section>` : `<div class="intelligence-question-prompt"><strong>你可以直接问</strong><p>例如：“Astra 是什么？”、“为什么延期？”或“这件事对万嘉有什么影响？”</p></div>`;
  return `<aside class="intelligence-question-drawer" role="dialog" aria-modal="true" aria-labelledby="intelligenceQuestionTitle">
    <header><div><span class="v13-eyebrow">ASK THIS INTELLIGENCE</span><h2 id="intelligenceQuestionTitle">问这条情报</h2></div><button class="v13-icon-action" data-intelligence-question-close aria-label="关闭">×</button></header>
    <section class="intelligence-question-context"><span>${escapeHtml(selected.sourceName)}</span><h3>${escapeHtml(selected.title)}</h3><p>${escapeHtml(selected.factSummary)}</p></section>
    <form data-intelligence-question-form><label for="intelligenceQuestionInput">你想弄懂什么？</label><div><input id="intelligenceQuestionInput" data-intelligence-question name="question" value="${escapeHtml(context.question || '')}" placeholder="输入概念或问题，例如：Astra 模型是什么？" autocomplete="off" required><button class="v13-action v13-action-primary" type="submit">回答</button></div></form>
    ${answerMarkup}
    <footer><small>AI 只收到当前情报卡、你的问题和你明确授权的知识摘要；不会读取整库正文，也不会执行外部动作。</small>${sourceLink(selected.sourceUrl)}</footer>
  </aside><div class="task-drawer-backdrop" data-intelligence-question-close></div>`;
}

export function render(container, viewModel = {}) {
  if (!container) return;
  const items = viewModel.intelligence || viewModel.items || [];
  const filters = { company: viewModel.intelligenceCompany || 'all', source: 'all', credibility: 'all', status: 'all', age: 'all', search: '', sortBy: 'newest', ...(viewModel.intelligenceFilters || {}) };
  const option = (value, label, current) => `<option value="${escapeHtml(value)}" ${current === value ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  const allItems = viewModel.intelligenceAll || items;
  const sources = viewModel.intelligenceSources || {};
  const preview = Boolean(viewModel.dailyIndustry?.local) || Number.isInteger(sources.intelligence_aihot?.sampleCount);
  const aihotLabel = viewModel.dailyIndustry?.operating ? 'AI HOT 资讯' : 'AI HOT 公开精选';
  const unknown = !allItems.length && !preview && viewModel.intelligenceState !== 'empty';
  const channels = [
    ['rec', 'channel:feishu', '飞书候选池'],
    ['aihot:', 'channel:aihot', aihotLabel],
    ['public:', 'channel:public', '行业公开来源'],
  ].filter(([prefix]) => allItems.some(item => item.externalId?.startsWith(prefix)));
  const channelOptions = channels.map(([, value, label]) => option(value, label, filters.source)).join('');
  const now = viewModel.intelligenceClock || viewModel.runNow || viewModel.intelligenceFetchedAt || Date.now();
  const sourceNames = [...new Set(allItems.map((item) => item.sourceName).filter(Boolean))];
  const filtersOpen = !viewModel.isMobile || viewModel.intelligenceFiltersDisclosureOpen === true;
  container.innerHTML = `${briefing(allItems, viewModel.intelligenceFetchedAt, sources, now, preview, unknown, viewModel.dailyIndustry,viewModel.decisionQueues?.ceo)}
    ${viewModel.dailyIndustry?.operating ? '<div class="business-archive"><h3>情报资料库</h3><p>资料库含未入选的 AI 资讯，下方筛选不影响晨报。</p></div>' : ''}
    <details class="mobile-intelligence-filters" data-intelligence-filters ${filtersOpen ? 'open' : ''}><summary>筛选与排序</summary><div class="intelligence-toolbar intelligence-workbench-toolbar">
      <input type="search" data-intelligence-search value="${escapeHtml(filters.search)}" placeholder="${preview ? '搜索公开标题' : '搜索标题、事实、标签或建议'}">
      <select data-intelligence-filter="company" aria-label="所属公司">${option('all', '全部公司', filters.company)}${option('wanjia', '万嘉', filters.company)}${option('huahuo', '花火', filters.company)}${option('lingli', '玲丽', filters.company)}${option('ceo', 'CEO', filters.company)}</select>
      <select data-intelligence-filter="source" aria-label="情报来源">${option('all', '全部来源', filters.source)}${channelOptions}${sourceNames.map((name) => option(name, name, filters.source)).join('')}</select>
      <select data-intelligence-filter="credibility">${option('all', '全部可信度', filters.credibility)}${option('high', '高可信', filters.credibility)}${option('medium', '中可信', filters.credibility)}${option('low', '低可信', filters.credibility)}</select>
      <select data-intelligence-filter="status">${option('all', '全部状态', filters.status)}${option('candidate', '未读', filters.status)}${option('read', '已读', filters.status)}${option('actioned', '已行动', filters.status)}${option('ignored', '已忽略', filters.status)}</select>
      <select data-intelligence-filter="age">${option('all', '全部时间', filters.age)}${option('1d', '24 小时', filters.age)}${option('3d', '3 天', filters.age)}${option('7d', '7 天', filters.age)}${option('30d', '30 天', filters.age)}</select>
      <select data-intelligence-sort>${option('newest', '最新优先', filters.sortBy)}${option('score', '来源分优先', filters.sortBy)}${option('credibility', '可信度优先', filters.sortBy)}</select>
      <button class="v13-action" data-intelligence-reset>重置</button><button class="v13-action" data-refresh-intelligence>${preview ? '重读快照' : '↻ 刷新'}</button>
    </div></details><div class="intelligence-result-count">${unknown ? '数量待核验' : `${items.length} / ${viewModel.intelligenceTotal ?? items.length} 条`}</div>
    <div class="intelligence-source-note">${preview ? '下方为本地只读样本，飞书和缓存统计来自正式站核验。' : `飞书 ZOS 情报候选池、${aihotLabel}与行业公开来源 · 筛选后最多展示 100 条。`}</div>
    ${items.length ? `<div class="intelligence-grid">${items.map(item => card(item, preview)).join('')}</div>` : allItems.length ? '<div class="intelligence-empty-action">没有符合筛选条件的情报。<button class="v13-action" data-intelligence-reset>重置筛选</button></div>' : `<div class="intelligence-empty-action">${renderState(viewModel.intelligenceState || 'empty', '每日行业情报')}<button class="v13-action v13-action-primary" data-refresh-intelligence>重新读取情报</button></div>`}
    ${questionDrawer(viewModel, allItems)}`;
}
