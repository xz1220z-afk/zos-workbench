import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOperatingBrief } from '../src/app/operating-relevance.mjs';
import { normalizeIntelligenceItem } from '../src/app/intelligence-center.mjs';

// Fixed samples keep this regression suite independent of live feeds, credentials and local time.
const now = '2026-12-16T07:30:00+08:00';
const hoursAgo = h => new Date(Date.parse(now) - h * 3600000).toISOString();
const brief = rows => buildOperatingBrief(rows, { now });
const selected = result => [...result.items, ...result.more];
const everySection = result => [...selected(result), ...result.watch, ...result.efficiency];
const news = (id, title, override = {}) => ({
  externalId: 'public:chinanews:' + id,
  sourceName: '中国新闻网 · 教育',
  sourceUrl: 'https://www.chinanews.com.cn/edu/2026/12-15/' + id + '.shtml',
  publishedAt: hoursAgo(12), capturedAt: now, title, factSummary: title,
  score: null, tags: ['公开行业资讯'], status: 'candidate', credibility: 'medium',
  relevantCompanies: ['ceo'], ...override,
});
const ai = (id, title, override = {}) => news(id, title, {
  externalId: 'aihot:' + id, sourceName: 'AI HOT', sourceUrl: 'https://aihot.news/items/' + id,
  score: 99, tags: ['AI HOT'], ...override,
});

// The three headlines and publication dates below mirror the 12/16 read-only check.
const certificate = news(10748768, '整治“包过”“代考” 让职业技能证书回归能力本义', {
  publishedAt:'2026-12-15T02:58:07Z', tags:['公开行业资讯','职业教育'],
});
const camera = news(10749342, '探访2026中国新媒体技术展：“智能拍摄机器人”吸睛', {
  sourceName:'中国新闻网 · 文化', sourceUrl:'https://www.chinanews.com.cn/cul/2026/12-15/10749342.shtml',
  publishedAt:'2026-12-15T13:51:39Z', tags:['公开行业资讯','拍摄技术'],
});
const merchant = news(3, '月均拦截超60万条恶意差评，美团联动各界打击职业黑灰产', {
  externalId:'public:meituan:NN261215173017392', sourceName:'美团 · 商家生态',
  sourceUrl:'https://www.meituan.com/news/NN261215173017392',
  publishedAt:'2026-12-14T00:00:00+08:00', tags:['公开行业资讯','商家生态','仅标日期'],
});

test('the unscored 12/16 source examples reach the right company and time window', () => {
  const rows = [certificate, camera, merchant];
  const result = brief(rows);
  assert.equal(result.total, 1);
  assert.ok(!everySection(result).some(x=>x.externalId===camera.externalId));
  assert.equal(result.total, selected(result).length);
  assert.deepEqual(selected(result).map(x=>x.relevantCompanies).sort(), [['lingli']]);
  assert.deepEqual(result.watch.map(x=>x.relevantCompanies), [['wanjia']]);
  assert.equal(result.efficiency.length, 0);
  for (const [original, company] of [[certificate,'lingli'],[merchant,'wanjia']]) {
    const card = everySection(result).find(x=>x.externalId===original.externalId);
    assert.ok(card, original.title);
    assert.deepEqual(card.relevantCompanies, [company]);
    assert.equal(card.sourceUrl, original.sourceUrl);
    assert.equal(original.score, null, 'never rewrite the original score');
  }
  for (const card of selected(result)) {
    assert.ok(Number.isFinite(card.score) && card.score >= 75 && card.score <= 100);
    const { relevance, evidence, actionability, freshness } = card.scoreParts;
    assert.ok([relevance,evidence,actionability,freshness].every(n=>Number.isFinite(n) && n>=0));
    assert.equal(relevance+evidence+actionability+freshness,card.score);
    for (const field of ['owner','topic','kind','impactAnalysis','suggestedAction']) {
      assert.equal(typeof card[field], 'string', field);
      assert.ok(card[field].trim().length, field);
    }
    assert.notEqual(card.impactAnalysis,card.suggestedAction);
  }
});

test('none of the five prior AI picks can fill a company slot or the efficiency section', () => {
  const oldPicks = [
    ai('assistant','千问随 Apple 智能在中国正式上线，用户可经 Siri 调用'),
    ai('chips','Nvidia 据报道暂停向中国出口部分 AI 芯片'),
    ai('voice','OpenAI 发布 Skydive 实时语音电脑操作模式，响应比旧方案快 17-26 倍'),
    ai('funding','Oracle 称其 AI 基建资金已落实至 2030 财年'),
    ai('exam','开发者 Riley Walz 让 AI 智能体替他完成 22 门课和视频口试并拿到大学文凭', {
      relevantCompanies:['ceo','huahuo','lingli'], factSummary:'学生使用 AI 完成大学课程和视频口试。',
    }),
  ];
  const result = brief(oldPicks);
  assert.equal(result.total, 0);
  assert.deepEqual(everySection(result), []);
  assert.deepEqual(selected(brief([...oldPicks, certificate])).map(x=>x.externalId),[certificate.externalId]);
});

test('company tags cannot promote broad life, video, school or beauty headlines', () => {
  const irrelevant = [
    '社区志愿者为独居老人提供日常生活服务',
    '学生在班会视频会议分享校园生活',
    '网红发布旅行视频记录朋友的婚礼祝福',
    '学生参加大学英语视频口试',
    '球星分享日常美容护肤心得',
  ].map((title,i)=>news(10010000+i,title,{
    relevantCompanies:['ceo','wanjia','huahuo','lingli'],score:100,
  }));
  assert.deepEqual(everySection(brief(irrelevant)),[]);
});

test('changing the upstream popularity score cannot rescue noise or suppress verified company signals', () => {
  for (const score of [0, 74, 100, '99.0', null]) {
    const valuable={...certificate,score};
    const generic=ai('gadget','AI 旗舰手机全球新品发布会公布日期',{score});
    const result=brief([generic,valuable]);
    assert.deepEqual(selected(result).map(row=>row.externalId),[certificate.externalId]);
    assert.equal(result.efficiency.length,0);
    assert.equal(valuable.score,score);
  }
});

test('specific merchant, wedding and beauty training signals can be selected without vendor scores', () => {
  for (const [id, title, company] of [
    [10110001,'抖音生活服务发布到店团购商家核销与退款新规','wanjia'],
    [10110002,'婚礼摄影摄像服务合同示范文本发布，明确婚礼跟拍交付期限','huahuo'],
    [10110003,'职业技能培训新规出台，规范美容师和化妆师培训招生收费','lingli'],
  ]) {
    const row=news(id,title);
    const result=brief([row]);
    assert.equal(result.total,1,title);
    assert.deepEqual(result.items[0].relevantCompanies,[company]);
  }
});

test('practical AI applications compete for one optional efficiency note, outside the company count', () => {
  const tools = [
    ai('post','AI 视频剪辑工具新增婚礼跟拍素材批量剪辑和自动调色'),
    ai('edit','AI 婚礼视频剪辑工具支持自动剪辑婚礼跟拍素材并批量生成字幕'),
  ];
  const result=brief(tools);
  assert.equal(result.total,0);
  assert.deepEqual(selected(result),[]);
  assert.equal(result.efficiency.length,1);
  assert.deepEqual(result.efficiency[0].relevantCompanies,['huahuo']);
  assert.ok(tools.some(t=>t.externalId===result.efficiency[0].externalId));
});

test('AI back-office notes require a concrete task, including merchant and training workflows', () => {
  for (const [company,title] of [
    ['wanjia','美团商家 AI 工具新增门店报表自动对账和差评预警'],
    ['lingli','职业培训机构上线 AI 自动排课与课时核对功能'],
  ]) {
    const result=brief([ai(company,title)]);
    assert.equal(result.total,0);
    assert.deepEqual(result.efficiency.map(x=>x.relevantCompanies),[[company]]);
  }
});

test('date precision, the exact day boundary and 168h expiry cannot be overridden by fresh capture', () => {
  const at = publishedAt => brief([{...certificate,publishedAt}]);
  assert.equal(at(now).total,1);
  assert.equal(at(hoursAgo(24)).total,0);
  assert.equal(at(hoursAgo(24)).watch.length,1);
  assert.equal(at(hoursAgo(50)).watch.length,1);
  assert.equal(at(hoursAgo(167)).watch.length,1);
  assert.deepEqual(everySection(at(hoursAgo(168))),[]);
  const dayOnly=brief([{...merchant,publishedAt:'2026-12-16T00:00:00+08:00'}]);
  assert.equal(dayOnly.total,0);
  assert.equal(dayOnly.watch.length,1);
});

test('hidden, deleted, private, unverified-time and future rows stay out of every section', () => {
  for (const patch of [{status:'ignored'},{deletedAt:now},{deleted_at:now},{privacy:'private'},
    {publishedAt:null},{publishedAt:'bad time'},{publishedAt:hoursAgo(-1)},{title:'  '}]) {
    assert.deepEqual(everySection(brief([{...certificate,...patch}])),[],JSON.stringify(patch));
  }
});

test('empty, anonymous, low-credibility and misleading sources cannot borrow a high score', () => {
  for (const patch of [
    {sourceName:'来源待核验'},{sourceName:'匿名投稿'},{credibility:'low'},
    {sourceUrl:''},{sourceUrl:'javascript:void(0)'},{sourceUrl:'https://www.chinanews.com.cn.fake.invalid/report'},
    {sourceUrl:certificate.sourceUrl+'?token=redacted'},
    {title:'扫码领券，职业技能证书包过，限时抢购'},
    {title:'限时开课，职业技能证书包过，零基础考试'},
  ]) {
    assert.deepEqual(everySection(brief([{...certificate,score:100,...patch}])),[],JSON.stringify(patch));
  }
});

test('projected public headlines require the explicit preview flag and survive browser normalization', () => {
  const sample={...certificate,externalId:'public:0123456789abcdef01',sourceUrl:'',publisherHost:'www.chinanews.com.cn'};
  assert.equal(brief([sample]).total,0);
  const projected=rows=>buildOperatingBrief(rows,{now,projected:true});
  assert.equal(projected([{...sample,publisherHost:''}]).total,0);
  const normalized=normalizeIntelligenceItem(sample);
  const result=projected([normalized]);
  assert.equal(result.total,1);
  assert.ok(!result.items[0].sourceUrl,'a preview must not invent a URL');
  assert.equal(result.items[0].score,brief([certificate]).items[0].score);
});

test('a timed report about the same dated original leads once and cites the older source', () => {
  const timed=news(10749001,'美团治理恶意差评，月均拦截超过60万条',{
    sourceName:'中国新闻网 · 财经',
    sourceUrl:'https://www.chinanews.com.cn/finance/2026/12-15/10749001.shtml',
  });
  const result=brief([merchant,timed]);
  assert.equal(result.total,1);
  assert.equal(result.items[0].externalId,timed.externalId);
  assert.deepEqual(result.watch,[]);
  assert.deepEqual(result.items[0].references.map(x=>x.sourceUrl), [merchant.sourceUrl]);
  assert.deepEqual(result,brief([timed,merchant]));
  assert.equal(brief([{...merchant,status:'ignored'},timed]).items[0].references.length,0);
});

test('a government date-only notice corroborates the current certificate story without creating another action', () => {
  const notice=news(315714,'七部门联合加强职业技能评价协同监管',{
    externalId:'public:chinajob:315714',sourceName:'中国就业网 · 人社部就业培训门户',
    sourceUrl:'https://chinajob.mohrss.gov.cn/c/2026-12-15/315714.shtml',
    tags:['职业教育','仅标日期'],publishedAt:'2026-12-15T00:00:00+08:00',
  });
  const result=brief([notice,certificate]);
  assert.equal(result.total,1);
  assert.equal(result.watch.length,0);
  assert.equal(result.items[0].externalId,certificate.externalId);
  assert.equal(result.items[0].references[0].externalId,notice.externalId);
  assert.equal(result.items[0].references[0].dateOnly,true);
});

test('database and browser inputs agree and repeated articles do not inflate selected counts', () => {
  const row={
    external_id:certificate.externalId, title:certificate.title, source_name:certificate.sourceName,
    source_url:certificate.sourceUrl, published_at:certificate.publishedAt, captured_at:certificate.capturedAt,
    credibility:'medium', score:null, relevant_companies:['ceo'], tags:certificate.tags,
    fact_summary:certificate.factSummary, status:'candidate',
  };
  const mapped=normalizeIntelligenceItem(row);
  const db=brief([row]);
  assert.equal(db.total,1);
  assert.deepEqual(selected(db),selected(brief([mapped])));
  const repost={...mapped,externalId:'public:chinanews:10990001',sourceUrl:mapped.sourceUrl+'?utm_source=feed'};
  assert.equal(brief([mapped,repost,row]).total,1);
  assert.equal(brief([repost,row,mapped]).total,1);
});
