// The same policy runs before persistence and in the private preview.
// Tags and upstream popularity are intentionally not ranking evidence.
import { candidate, card, deduplicate, instant, plain } from './morning-brief.mjs?v=2.12.10';

const HOUR = 3600000, DAY = 24 * HOUR;
const THRESHOLD = 75;
const LABELS = {wanjia:'万嘉',huahuo:'花火',lingli:'玲丽'};
const OFFICIAL = /(?:^|\.)(?:gov\.cn|meituan\.com|dianping\.com|douyin\.com)$/;
const NEWS = /(?:^|\.)(?:chinanews\.com\.cn|chinanews\.cn|news\.cn|people\.com\.cn|xinhuanet\.com)$/;
const TRADE = /(?:^|\.)(?:ebrun\.com|canyin88\.com|fengniao\.com)$/;

// Each rule requires a specific business object and a change, risk or usable practice.
// Suggested follow-ups are editorial templates, never commitments or assigned tasks.
function rule(company, topic, kind, owner, relevance, actionability, anchors, impactAnalysis, suggestedAction) {
  return {company, topic, kind, owner, relevance, actionability, anchors, impactAnalysis, suggestedAction};
}
const RULES = [
  rule('wanjia','评价申诉','风险','商户运营',40,25,
    [/美团|大众点评|抖音生活服务|到店商家|外卖商家/,/恶意差评|职业差评|评价申诉|虚假评价|商家举报|刷评/],
    '商户处理可疑评价时，订单记录和沟通证据会影响申诉准备。','抽查一家门店的评价申诉流程，核对订单号、评价截图和沟通记录是否齐全。'),
  rule('wanjia','团购与结算','风险','平台运营',40,25,
    [/美团|大众点评|抖音(?:生活服务|团购)|快手本地生活|到店团购|团购商家/,/核销|结算|退款|退券|佣金|抽佣|费率|保证金/,/调整|规则|新规|政策|变更|下线|通知|更新|生效|优化|上线/],
    '券的使用条件和退款口径会影响门店对账及售后解释。','对照平台原文抽查一个在售套餐，核对核销、退款和结算条件。'),
  rule('wanjia','本地生活运营','机会','商户运营',36,21,
    [/抖音生活服务|美团|大众点评|到店团购|本地生活平台|餐饮商家/,/门店|火锅店|商家|到店|餐饮|团购|商户/,/到店消费|扶持|补贴|新规|规则|流量分配|团购活动|核销量|消费券|交易额|带动.{0,8}消费/],
    '同类门店的活动可供套餐设计参考，平台公布的消费额不能直接当作商户收入。','选一家同品类商户，对比活动让利、实际核销和毛利，再判断是否适合参与。'),
  rule('wanjia','直播与探店','风险','内容运营',37,23,
    [/直播带货|本地生活直播|探店达人|达人探店/,/虚假宣传|违规|新规|处罚|规则|广告标识|佣金|治理/],
    '探店或直播的宣传口径可能影响商家账号与履约。','抽查一条探店脚本，对照活动条件核实价格、使用限制和宣传用语。'),
  rule('huahuo','婚礼交付','风险','交付负责人',40,25,
    [/婚礼(?:摄影|摄像|跟拍|影像|视频)|婚庆摄影|婚纱摄影|婚纱照/,/交付|合同|纠纷|投诉|退费|延期|赔偿|原片|底片|侵权|隐私/],
    '拍摄范围、原片保存和成片交期是客户验收时容易产生分歧的地方。','抽查一份跟拍报价和交付单，确认拍摄时长、成片数量、备份期限和交付日期一致。'),
  rule('huahuo','婚庆需求','机会','婚礼销售',36,20,
    [/婚庆市场|婚礼市场|婚礼消费|婚宴预订|婚礼摄影|婚礼跟拍|婚纱旅拍|集体婚礼|结婚登记|婚姻登记/,/预订|增长|下降|同比|数据|预约|旺季|档期|登记量|登记数|跨省通办|便利化|新政/],
    '登记与预订变化可作为档期需求的线索，需用本地询单验证。','对比近四周同档期询单和已订场次，检查热门日期的人手缺口。'),
  rule('huahuo','后期交付','机会','后期负责人',36,21,
    [/婚礼后期|婚纱精修|婚礼素材|婚礼剪辑|婚礼影像/,/批量|自动调色|备份|素材管理|审片|交付提速|剪辑效率/],
    '后期工具可能缩短素材整理和返修时间。','用一组已获准测试的素材对比工时和返修次数，保留人工复核。'),
  rule('lingli','技能证书宣传','风险','招生与教务',40,25,
    [/职业技能(?:证书|等级|评价|鉴定)|技能等级证书|职业资格证书|职业技能培训/,/包过|代考|免考|整治|监管|治理|规范发证|严查|违规发证|证书乱象/],
    '若招生材料涉及考证，结果承诺和发证主体的表述需要重点核对。','检查招生海报和咨询话术中的“包过”“免考”等表述，核实发证主体与收费明细。'),
  rule('lingli','培训与收费','风险','教务负责人',39,24,
    [/职业技能培训|民办培训机构|职业培训机构|美业培训|(?:化妆|美容|美发|美甲|美妆)师?(?:培训|学校|课程|教学)/,/招生|学费|收费|退费|许可|资质|监管|处罚|整治|新规|规范|合同/],
    '培训资质、费用和退费条件直接影响招生承诺与学员预期。','比对一门在招课程的宣传页和报名协议，确认课时、费用与退费条件一致。'),
  rule('lingli','美业课程','机会','教学负责人',38,22,
    [/美业|美容师|美发师|美甲师|化妆师|美妆培训|形象设计师/,/技能标准|技能大赛|职业标准|实训|人才需求|培训补贴|课程改革|就业需求|技能培训/],
    '岗位技能要求可用于核对课程实操与就业准备。','对照现有课程找出一项未覆盖的实操技能，请教研组评估是否需要试课。'),
];
const TOOLS = [
  rule('huahuo','影像后期工具','机会','后期负责人',38,23,
    [/婚礼|婚纱|婚庆|跟拍|人像精修/,/批量剪辑|自动调色|自动剪辑|批量生成字幕|批量精修|自动选片|多机位同步/],
    '工具可能节省婚礼素材的粗剪或修图时间。','用同一组非客户测试素材对照人工耗时和返工量，再评估是否采用。'),
  rule('wanjia','商户运营工具','机会','平台运营',38,23,
    [/本地生活|抖音团购|美团商家|餐饮门店|团购商家/,/自动对账|核销对账|批量上架|自动生成团购|评价分类|差评预警|门店报表/],
    '可减少重复整理商户数据的时间。','用脱敏样表对照人工结果，记录误差和节省时间。'),
  rule('lingli','教务工具','机会','教务负责人',38,23,
    [/美业培训|职业培训|职业学校|培训机构|化妆培训/,/自动排课|课时核对|实训点评|学员回访|实操作业批改/],
    '可用于减少排课或学员跟进中的重复工作。','用虚拟班级试跑一次，核对漏排、重复和老师冲突。'),
];

// Trust only domain-bound, parsed public summaries. Neither vendor tags nor popularity are proof.
const YJ='www.yangjiang.gov.cn', TENDER='www.yfbzb.com', SCHOOL='www.gdbmhxx.com';
const DESKS = new Map([['chaoshihuoke.com',17],[YJ,25],[TENDER,17],[SCHOOL,17],['gzdaily.dayoo.com',21],['www.prnasia.com',16]]);
function signal(host,area,company,topic,owner,relevance,actionability,anchors,impact,action,priceType=''){
  return {...rule(company,topic,'机会',owner,relevance,actionability,anchors,impact,action),host,area,priceType};
}
const MARKET=[
  signal('chaoshihuoke.com','外地服务商 · 覆盖阳西','wanjia','同行获客','商户运营',37,23,[/商超|商家|超市/,/远程覆盖阳西/,/领课件/],
    '同行用选品内容吸引店主咨询。服务范围包含阳西，当地客户数和转化率仍未知。','准备一张适合本地商超的选品清单，把上架、拍摄、剪辑及投流逐项列清，再比较咨询和预约。'),
  signal(YJ,'阳江','huahuo','领证跟拍获客','婚礼销售',40,25,[/婚姻登记处/,/领证新人|领证情侣|结婚登记/],
    '可考察登记处周边的拍摄动线。商户客流不能换算成登记人数或跟拍询单。','比较阳西和报道地点的交通、光线与等候空间，先设计一条半小时领证跟拍路线，再用实际询单验证。'),
  signal(YJ,'阳江','huahuo','婚庆渠道','婚礼销售',39,22,[/婚庆服务|婚庆及领证|婚礼跟拍|集体婚礼/,/阳江|阳西|阳东|阳春/],
    '当地婚庆活动可提供场地和合作方线索。','先核对活动时间、影像服务范围和拍摄许可，再评估档期。'),
  signal('gzdaily.dayoo.com','广东异地','huahuo','婚礼场景','策划负责人',35,20,[/婚礼|婚宴/,/新人|婚俗|预订|婚礼秀|婚宴套餐/],
    '本地婚俗可以变成样片选题。报道中的婚礼人数不能用来预测阳西订单。','从已有获准展示的作品中，挑一组能看清仪式流程的片段，测试新人对不同场景的咨询意愿。'),
  signal('www.prnasia.com','异地案例','huahuo','同行与婚宴渠道','婚礼销售',36,21,[/婚礼秀|婚博会|婚礼市集/,/摄影合作方|婚礼摄影|摄像团队/],
    '酒店与婚礼策划方联办活动时，影像团队也能展示作品。婚宴餐标与跟拍费用需分开。','为本地婚宴渠道准备一页样片清单，标明机位、拍摄时长、交片时间和转介绍来源。'),
  signal(YJ,'阳江','wanjia','赛事获客','商户运营',40,25,[/马拉松/,/赛事规模|赛事配套促销|起终点/],
    '起终点附近餐饮和酒店可评估短期套餐。赛事人数和促销价都不能代表门店核销量。','先查比赛日可售库存和接待上限，再核算限量套餐的毛利、可用时段和核销条件。','活动促销'),
  signal(YJ,'阳江','wanjia','演出获客','商户运营',36,21,[/演唱会/,/预计现场观众/,/住宿|餐饮/],
    '演出信息可提前用于安排周边门店活动，预计人数仍需验证。','先看演出日前后的酒店空房和餐饮接待量，标出适合预售的时段。'),
  signal(YJ,'阳江','wanjia','本地直播案例','直播运营',36,21,[/县域直播电商中心/,/直播间|基地/],
    '本地直播间可供选品与内容策划参考，案例入选不代表销售额。','选一个本地品类，对照直播脚本、履约范围和售后成本，判断是否值得试播。'),
  signal(YJ,'阳江','wanjia','消费券获客','商户运营',38,23,[/消费券/,/核销|商户/],
    '适用范围和补贴条件会影响门店活动。','比对门店资质、活动时段与核销条件。'),
  signal(TENDER,'阳江','wanjia','本地供方动态','商务负责人',38,22,[/阳江/,/宣传推广/,/供应商库/,/中标名单/],
    '可了解本地宣传服务供方。仅凭名单无法判断代运营能力、订单份额或月费。','按包组核对服务范围，区分宣传物料、视频制作和账号代运营，标记真正重叠的供方。'),
  signal(TENDER,'广州南沙','wanjia','代运营计价','商务负责人',38,23,[/抖音代运营/,/前置费用[\d,]+元/,/佣金分成/],
    '可参考固定服务与销售佣金分列的方式，项目规模和结算口径与本地门店不同。','把一个现有报价拆成内容交付、票务或团购转化、退款冲回三项，检查是否写清结算依据。','项目条件'),
  signal(TENDER,'阳江','wanjia','本地采购','商务负责人',37,22,[/阳江公开招采/,/短视频|抖音|直播运营|新媒体运营|账号代运营|达人探店|团购运营/],
    '公开采购信息可用于判断当地需求。','核实公告是否仍有效，检查资质、交付范围与结算要求。'),
  signal(TENDER,'广州南沙','wanjia','文旅获客','商务负责人',35,21,[/南沙旅游发展/,/代运营|直播推广|团购运营|短视频运营|达人探店/],
    '省内项目可供了解文旅商户的推广需求。','核验采购状态，拆分内容制作与销售转化要求。'),
  signal(SCHOOL,'广州','lingli','同行招生与试听','招生负责人',39,24,[/百美汇/,/化妆|美业|新娘跟妆/,/小班|预约|试听|春季班/],
    '同一学校的多篇招生内容只算一个案例。课程展示和试听安排可用于比较招生流程。','选一门课，把总课时、实操内容、耗材和费用列在试听说明里，分别记录预约、到校和报名人数。'),
  signal(YJ,'阳江','lingli','本地课程与岗位','招生与教务',39,23,[/美容师|化妆师|美发师|美甲师|美业培训|形象设计师/,/报名|开班|培训|招聘|岗位/],
    '本地培训与岗位信息可用于调整课程重点。','核对工种、课时、开班日期及报名条件，确认哪些与现有课程可比。'),
];

function publisher(row,allowProjection){
  return row.sourceUrl.startsWith('https://') ? new URL(row.sourceUrl).hostname
    : allowProjection && !row.sourceUrl && /^(?:public|aihot):[a-f0-9]{18}$/.test(row.id)
      ? String(row.input.publisherHost || '') : '';
}


function classify(row,projected) {
  const title = row.title.normalize('NFKC');
  const ai = row.id.startsWith('aihot:') || /(?:^|[^a-z])AI(?:[^a-z]|$)|人工智能|大模型|智能体/i.test(title);
  const summary = ai ? plain(row.input.factSummary ?? row.input.fact_summary).slice(0,240) : '';
  const text = ai ? title+' '+summary : title;
  if (/代写论文|替考软件|视频口试|代做作业|一键刷课|炒股推荐|限时抢购|限时开课|报名即送|加群领取|私信报名|立即抢购|包过班|咨询热线|加微信|扫码领券/.test(title)) return null;
  if (/包过|代考|免考/.test(title) && !/整治|监管|治理|打击|严禁|严查|查处|处罚|曝光|调查|警示/.test(title)) return null;
  if (/拍摄机器人|自动跟拍系统|自动跟焦系统|跟拍设备|机身发布|镜头发布/.test(title)) return null;
  const host=publisher(row,projected);
  if(row.id.startsWith('public:') && DESKS.has(host) && row.input.tags?.includes?.('经营采样')){
    const facts=plain(row.input.factSummary ?? row.input.fact_summary).slice(0,150);
    const match=MARKET.find(m=>m.host===host && m.anchors.every(re=>re.test(title+' '+facts)));
    if (!facts || !match) return null;
    return {match,ai:false,facts};
  }
  if (ai && !/上线|发布|支持|实测|推出|新增|更新|试用/.test(text)) return null;
  const match = (ai?TOOLS:RULES).find(r=>r.anchors.every(re=>re.test(text)) && r.anchors.some(re=>re.test(title)));
  return match ? {match,ai} : null;
}

function evidence(row, allowProjection) {
  const name = plain(row.input.sourceName ?? row.input.source_name);
  if (!name || /待核|未知|匿名/.test(name) || row.credibility==='low') return 0;
  // Local samples omit links and only retain the verified publisher host.
  const host=publisher(row,allowProjection);
  if(DESKS.has(host) && row.input.tags?.includes?.('经营采样')) return DESKS.get(host);
  if (!host) return 0;
  if (OFFICIAL.test(host)) return 25;
  if (NEWS.test(host)) return 21;
  if (TRADE.test(host)) return 18;
  if (host==='aihot.news' && row.id.startsWith('aihot:')) return 12;
  return 0;
}

function eventKey(row,topic) {
  if(topic==='同行招生与试听')return 'bmh-admissions-'+new Date(row.at+8*HOUR).toISOString().slice(0,10);
  // Multiple outlets often reproduce a single platform bulletin or government circular.
  if (topic==='评价申诉' && /恶意差评/.test(row.title)) {
    const platform=row.title.match(/美团|抖音|大众点评/)?.[0];
    const volume=row.title.match(/\d+(?:\.\d+)?[万亿]条/)?.[0];
    if(platform && volume) return 'reviews-'+platform+'-'+volume;
  }
  if (topic==='技能证书宣传' && /职业技能(?:评价|证书)/.test(row.title)
    && /协同监管|七部门|整治.{0,10}包过.{0,6}代考/.test(row.title)) return 'skills-joint-enforcement';
  return '';
}

function pick(row,end,projected) {
  const matched=classify(row,projected);
  if (!matched) return null;
  const {match,ai}=matched;
  const proof=evidence(row,projected);
  if (!proof) return null;
  const tags=Array.isArray(row.input.tags)?row.input.tags:[];
  const dateOnly=tags.includes('仅标日期');
  const age=end-row.at;
  const watch=dateOnly || age>=DAY;
  if (ai && watch) return null;
  const freshness=dateOnly ? 2 : age<12*HOUR ? 10 : age<DAY ? 8 : age<2*DAY ? 5 : 3;
  const scoreParts={relevance:match.relevance,evidence:proof,actionability:match.actionability,freshness};
  const score=Object.values(scoreParts).reduce((sum,n)=>sum+n,0);
  if (score<THRESHOLD) return null;
  const event=eventKey(row,match.topic);
  return {...row,score,scoreParts,match,ai,facts:matched.facts,watch,dateOnly,event,companies:[match.company]};
}

// A shared wedding setting is not evidence of a specific photo or video offer.
export function weddingService(value) {
  const s=String(value||'');
  if(/婚纱摄影|婚纱照/.test(s)&&!/婚礼(?:跟拍)?[摄录]/.test(s))return '婚纱摄影';
  if(/领证摄影|领证照/.test(s)&&!/婚礼(?:跟拍)?[摄录]/.test(s))return '领证摄影';
  const still=/婚礼(?:跟拍)?摄影|静态摄影|精修照片|摄影摄像/.test(s);
  const video=/婚礼(?:跟拍)?摄像|婚礼电影|婚礼视频|婚礼快剪|婚礼录像|摄影摄像|仪式长片/.test(s);
  return still&&video?'摄影与摄像组合':video?'婚礼摄像':still?'婚礼摄影':'共同获客场景';
}
function operatingCard(row) {
  const {company,topic,owner,kind,impactAnalysis,suggestedAction}=row.match;
  const result=card({...row,groups:new Set([company])});
  return {...result, topic, owner, kind, impactAnalysis, suggestedAction, scoreParts:row.scoreParts,
    ...(company==='huahuo'?{service:weddingService(row.title+' '+(row.facts||''))}:{}),
    ...(row.match.area?{area:row.match.area,priceType:row.match.priceType==='活动促销'&&!/元/.test(row.facts)?'':row.match.priceType}:{}),
    tags:row.dateOnly?['仅标日期']:[], factSummary:row.facts || result.title, relevantCompanies:[company]};
}

export function buildOperatingBrief(items,{now,projected=false}={}) {
  const end=instant(now);
  const verified=Number.isFinite(end) && end>7*DAY && Array.isArray(items);
  const rows=verified?items.map(item=>candidate(item,end,true,7*DAY)).filter(Boolean):[];
  const candidates=rows.map(r=>pick(r,end,projected)).filter(Boolean);
  // Never allow an unrelated repost with a higher vendor score to displace a verified original.
  const distinct=deduplicate(candidates);
  const events=new Map();
  const ranked=[];
  for (const row of distinct){
    if (!row.event) {ranked.push(row);continue;}
    if (!events.has(row.event)) events.set(row.event,[]);
    events.get(row.event).push(row);
  }
  for (const cluster of events.values()){
    // Prefer a timed article for this issue. Keep the dated original as secondary evidence.
    const lead=cluster.find(r=>!r.watch) || cluster[0];
    if(lead.match.topic==='同行招生与试听' && cluster.length>1){
      const combined=cluster.map(r=>r.facts).join(' ');
      const elements=['新娘跟妆','影楼写真','小班实操','预约到校试听'].filter(v=>combined.includes(v));
      if(elements.length)lead.facts='广州百美汇同日发布'+cluster.length+'篇招生内容，涉及'+elements.join('、')+'。'
        +(combined.includes('2027春季班')?'引导预约2027春季班。':'')+(combined.includes('学费需另行咨询')?'学费需另行咨询。':'');
    }
    lead.references=cluster.filter(r=>r!==lead).slice(0,2).map(other=>({
      externalId:other.id,sourceName:card(other).sourceName,sourceUrl:other.sourceUrl,
      publishedAt:new Date(other.at).toISOString(),dateOnly:other.dateOnly}));
    ranked.push(lead);
  }
  ranked.sort((a,b)=>Number(b.match.area==='阳江')-Number(a.match.area==='阳江') || b.score-a.score || b.at-a.at || a.id.localeCompare(b.id));
  const mapped=ranked.map(row=>({...operatingCard(row),references:row.references||[]}));
  const fresh=mapped.filter((_,i)=>!ranked[i].ai&&!ranked[i].watch);
  const watch=mapped.filter((_,i)=>ranked[i].watch);
  const efficiency=mapped.filter((_,i)=>ranked[i].ai).slice(0,1);
  const groups=Object.entries(LABELS).map(([id,label])=>{
    const list=fresh.filter(row=>row.relevantCompanies.includes(id));
    return {id,label,count:list.length,items:list.slice(0,3)};
  });
  const recentCount=deduplicate(rows.filter(r=>r.at>end-DAY && !r.input.tags?.includes?.('仅标日期'))).length;
  return {operating:true, state:!verified?'unverified':fresh.length?'ready':'empty',
    threshold:THRESHOLD,recentCount,total:fresh.length,items:fresh.slice(0,6),more:fresh.slice(6),
    watch,efficiency,groups,windowEnd:verified?new Date(end).toISOString():null};
}
