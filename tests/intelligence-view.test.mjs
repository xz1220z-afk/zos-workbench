import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/app/views/intelligence-view.mjs';

test('daily intelligence shows source channels and a safe readable link', () => {
  const container = { innerHTML: '' };
  render(container, {
    intelligenceCompany: 'all',
    intelligence: [{
      externalId: 'aihot:1', title: 'AI 视频产品更新', sourceName: 'AI HOT',
      sourceUrl: 'https://aihot.virxact.com/items/1', factSummary: '真实摘要',
      impactAnalysis: '', suggestedAction: '', credibility: 'medium', score: 80,
      relevantCompanies: ['ceo', 'huahuo'], capturedAt: '2026-08-03T08:00:00.000Z',
    }],
  });

  assert.match(container.innerHTML, /飞书 ZOS 情报候选池/);
  assert.match(container.innerHTML, /AI HOT 公开精选/);
  assert.match(container.innerHTML, /href="https:\/\/aihot\.virxact\.com\/items\/1"/);
  assert.match(container.innerHTML, /target="_blank"/);
  assert.match(container.innerHTML, /rel="noopener noreferrer"/);
  assert.match(container.innerHTML, /查看来源/);
});

test('daily coverage uses all recent candidates, independently from archive filters', () => {
  const container = {};
  const candidate = { externalId:'1', title:'历史标题', sourceName:'AI HOT', relevantCompanies:['lingli'], publishedAt:'2026-10-31T00:12:00Z' };
  render(container, {runNow:'2026-12-16T00:00:00Z', intelligenceFetchedAt:'2026-10-31T02:00:00Z',
    intelligence:[candidate], intelligenceAll:[candidate,
      {...candidate, relevantCompanies:['wanjia'], publishedAt:'2026-12-15T00:12:00Z'},
      {...candidate, publishedAt:'2026-12-18T00:12:00Z'},
      {...candidate, publishedAt:'2026-12-15T00:12:00Z', status:'ignored'}]});
  assert.match(container.innerHTML,/万嘉 1/);
  assert.match(container.innerHTML,/玲丽 0/);
  assert.match(container.innerHTML,/历史标题/);
  assert.doesNotMatch(container.innerHTML,/只展示最近 72 小时/);
});

test('local metadata and the formal cache are explicitly separate, with no write actions', () => {
  const container = {};
  render(container, {runNow:'2026-12-16T03:00:00+08:00',intelligenceFetchedAt:'2026-12-16T02:15:00+08:00',
    intelligenceSources:{
      intelligence_aihot:{state:'failed', safeCode:'aihot_read_failed',sampleCount:1},
      intelligence_cache:{state:'cached',count:1623,latestInsertedAt:'2026-10-31T04:00:00Z',recent72h:0},
      intelligence_feishu:{state:'cached',count:128,latestCapturedAt:'2026-08-10T23:33:08Z'}
    },intelligence:[{externalId:'local-a',title:'本地公开标题',sourceName:'AI HOT',publishedAt:'2026-12-15T18:00:00Z',relevantCompanies:['ceo']}]});
  assert.match(container.innerHTML,/正式缓存/);
  assert.match(container.innerHTML,/本地只读/);
  assert.match(container.innerHTML,/正式读取失败/);
  assert.match(container.innerHTML,/近 72 小时 0 条/);
  assert.match(container.innerHTML,/12\/16 02:00/);
  assert.doesNotMatch(container.innerHTML,/转为行动|标记已读|问这条|aihot_read_failed/);
});

test('unsafe source protocols are never rendered as links', () => {
  const container = { innerHTML: '' };
  render(container, {
    intelligence: [{
      externalId: 'x', title: '候选', sourceName: '待核对', sourceUrl: 'javascript:alert(1)',
      factSummary: '摘要', credibility: 'low', relevantCompanies: [], capturedAt: '2026-08-03T08:00:00.000Z',
    }],
  });
  assert.doesNotMatch(container.innerHTML, /javascript:/i);
  assert.doesNotMatch(container.innerHTML, /查看来源/);
});

test('unreadable intelligence never looks like a verified empty day', () => {
  const container = {};
  render(container,{intelligence:[], intelligenceState:'authentication_required'});
  assert.match(container.innerHTML,/数量待核验/);
  assert.doesNotMatch(container.innerHTML,/花火 0|0 \/ 0 条|已同步 0 条/);
  render(container,{intelligence:[], intelligenceState:'empty'});
  assert.match(container.innerHTML,/花火 0/);
  assert.match(container.innerHTML,/0 \/ 0 条/);
});

test('channel filters are derived from the entire authorized cache, not the visible page', () => {
  const container = {};
  const top = {externalId:'aihot:abc', sourceName:'公开平台', title:'Example'};
  render(container,{intelligence:[top],intelligenceAll:[top,{externalId:'rec456',sourceName:'公开平台'}]});
  assert.match(container.innerHTML,/option value="channel:feishu"\s*>飞书候选池/);
  assert.match(container.innerHTML,/option value="channel:aihot"\s*>AI HOT 公开精选/);
});

test('daily briefing makes company coverage and source freshness visible', () => {
  const container = { innerHTML: '' };
  render(container, {
    intelligenceCompany: 'all',
    intelligenceFetchedAt: '2026-08-03T08:00:00.000Z',
    intelligenceSources: {
      intelligence_feishu: { state: 'synced', count: 8 },
      intelligence_aihot: { state: 'synced', count: 4 },
      intelligence_cache: { state: 'synced', count: 12 },
    },
    intelligence: [{
      externalId: 'aihot:daily', title: '本地生活平台规则更新', sourceName: 'AI HOT',
      sourceUrl: 'https://aihot.virxact.com/items/daily', factSummary: '规则发生变化。',
      impactAnalysis: '万嘉需核对在投门店素材。', suggestedAction: '今天完成素材检查。',
      credibility: 'medium', score: 88, relevantCompanies: ['wanjia', 'ceo'],
      capturedAt: '2026-08-03T07:30:00.000Z', publishedAt: '2026-08-03T07:00:00.000Z',
    }],
  });

  assert.match(container.innerHTML, /每日行业情报/);
  assert.match(container.innerHTML, /万嘉 1/);
  assert.match(container.innerHTML, /花火 0/);
  assert.match(container.innerHTML, /玲丽 0/);
  assert.match(container.innerHTML, /飞书候选池/);
  assert.match(container.innerHTML, /AI HOT/);
  assert.match(container.innerHTML, /已同步 4 条/);
  assert.match(container.innerHTML, /读取于/);
});

test('intelligence workbench renders combined filters, sort, result count and ignore action', () => {
  const container = { innerHTML: '' };
  render(container, {
    intelligenceFilters: { company: 'all', source: 'all', credibility: 'all', status: 'all', age: 'all', search: '', sortBy: 'newest' },
    intelligenceTotal: 12,
    intelligence: [{
      externalId: 'new-1', title: '最新平台规则', sourceName: '平台公告', sourceUrl: '',
      factSummary: '规则更新', credibility: 'high', status: 'candidate', relevantCompanies: ['wanjia'],
      capturedAt: '2026-08-07T08:00:00Z',
    }],
  });
  assert.match(container.innerHTML, /data-intelligence-search/);
  assert.match(container.innerHTML, /data-intelligence-filter="source"/);
  assert.match(container.innerHTML, /data-intelligence-filter="credibility"/);
  assert.match(container.innerHTML, /data-intelligence-filter="status"/);
  assert.match(container.innerHTML, /data-intelligence-filter="age"/);
  assert.match(container.innerHTML, /data-intelligence-sort/);
  assert.match(container.innerHTML, /最新优先/);
  assert.match(container.innerHTML, /1 \/ 12 条/);
  assert.match(container.innerHTML, /data-intelligence-reset/);
  assert.match(container.innerHTML, /data-intelligence-status="ignored"/);
  assert.match(container.innerHTML, /data-intelligence-open="new-1"/);
});

const businessSample = {
  externalId:'public:feed:1',title:'门店活动新规则',topic:'活动审核',kind:'风险',score:87,
  scoreParts:{relevance:39,evidence:23,actionability:17,freshness:8},
  sourceName:'门店平台',sourceUrl:'https://example.test/announcement',
  relevantCompanies:['wanjia'],factSummary:'平台公布适用门店范围。',impactAnalysis:'已报名门店可能需要更新材料。',
  owner:'平台运营',suggestedAction:'核对已报名门店清单。',publishedAt:'2026-12-16T06:50:00+08:00',
};
function showBusiness(overrides={}, config={}) {
  const root={};
  render(root,{
    intelligence:[{...businessSample,score:91}],
    dailyIndustry:{operating:true,day:'2026-12-16',items:[businessSample],total:1,watch:[],efficiency:[],
      recentCount:12,generatedAt:'2026-12-16T07:30:05+08:00',...overrides},
    ...config,
  });
  return root.innerHTML;
}

test('business briefing keeps tracked items and tools out of the current action list',()=>{
  const html=showBusiness({
    watch:[{...businessSample,externalId:'public:feed:2',title:'影像器材动态',kind:'机会',tags:['仅标日期'],
      publishedAt:'2026-12-15T00:00:00+08:00',owner:'拍摄主管',topic:'器材',relevantCompanies:['huahuo'],suggestedAction:'先租用验证。'}],
    efficiency:[{...businessSample,externalId:'aihot:3',title:'培训排课助手',topic:'排课',
      relevantCompanies:['lingli'],owner:'教务主管',suggestedAction:'用假数据测试排课。'}],
  });
  const [edition,archive]=html.split('情报资料库');
  const news=edition;
  const actions=edition.split('data-brief-section="01"')[1].split('data-brief-section="02"')[0];
  assert.match(news,/aria-label="万嘉"[\s\S]*精选 · 24 小时[\s\S]*门店活动新规则/);
  assert.match(news,/平台公布适用门店范围。/);
  assert.match(news,/风险<\/strong>已报名门店可能需要更新材料。/);
  assert.match(news,/aria-label="花火"[\s\S]*7 日跟踪 · 仅标日期[\s\S]*影像器材动态[\s\S]*先租用验证。/);
  assert.doesNotMatch(news,/12\/15 00:00/);
  assert.match(news,/aria-label="玲丽"/);
  assert.match(news,/aria-label="AI 与效率"[\s\S]*培训排课助手[\s\S]*教务主管/);
  assert.match(news,/经营相关性<\/dt><dd>39\/40/);
  assert.match(news,/时效<\/dt><dd>8\/10/);
  assert.match(news,/评分 87/);
  assert.match(news,/查看原文/);
  assert.match(actions,/万嘉 · 24 小时精选 · 活动审核[\s\S]*核对已报名门店清单/);
  assert.match(news,/平台运营[\s\S]*核对已报名门店清单/);
  assert.doesNotMatch(actions,/教务主管|拍摄主管/);
  assert.match(archive,/来源分优先/);
  assert.match(archive,/来源分 91/);
});

test('operating preview stays read-only and complete for all selected items',()=>{
  const html=showBusiness({local:true,preview:true,total:2,generatedAt:null,
    more:[{...businessSample,title:'另一条规则',externalId:'public:feed:2',suggestedAction:'复核退款政策。'}],
    watch:[{...businessSample,title:'旧规跟踪',externalId:'public:feed:3',publishedAt:'2026-12-14T18:50:00+08:00'}]});
  assert.match(html,/本地只读/);
  assert.match(html,/另一条规则/);
  assert.match(html,/复核退款政策。/);
  assert.match(html,/7 日跟踪/);
  assert.doesNotMatch(html,/<a |data-intelligence-status|data-intelligence-task-draft|data-intelligence-ask/);
});

test('general AI news remains in the archive without filling an empty edition or a partial result',()=>{
  const model={intelligence:[{...businessSample,externalId:'aihot:only',title:'无关技术快讯',score:100,relevantCompanies:['ceo']}]};
  const [edition,archive]=showBusiness({items:[],total:0},model).split('情报资料库');
  assert.doesNotMatch(edition,/无关技术快讯/);
  assert.match(edition,/暂无可直接用于三家公司业务的工具更新/);
  assert.match(archive,/无关技术快讯/);
  const partial=showBusiness({items:[],total:0,incomplete:true},model);
  assert.match(partial,/部分来源待核验/);
  assert.doesNotMatch(partial,/暂无直接相关|暂无可直接用于|本期没有需要/);
  for (const state of [{historical:true},{awaiting:true}]) {
    const [hidden]=showBusiness(state,model).split('情报资料库');
    assert.doesNotMatch(hidden,/门店活动新规则|核对已报名门店清单|经营分 87/);
  }
});

test('edition text and archive options escape publisher input',()=>{
  const unsafe={...businessSample,title:'<svg onload=alert(1)>',sourceName:'"><script>alert(1)</script>',
    owner:'<b>x</b>',topic:'<iframe>',sourceUrl:'https://user:pw@example.test/private'};
  const html=showBusiness({items:[unsafe]},{intelligence:[unsafe]});
  assert.doesNotMatch(html,/<svg|<script|<iframe|user:pw|<b>x<\/b>/);
  assert.match(html,/&lt;svg/);
});

test('linked coverage preserves attribution and day precision without leaking local URLs',()=>{
  const references=[
    {externalId:'public:feed:a',sourceName:'平台原公告',publishedAt:'2026-12-15T00:00:00+08:00',dateOnly:true,sourceUrl:'https://example.test/related'},
    {externalId:'public:feed:b',sourceName:'配套细则',publishedAt:'2026-12-15T10:25:00+08:00',dateOnly:false,sourceUrl:'javascript:alert(1)'},
    {...businessSample},
  ];
  const stories={items:[{...businessSample,references}]};
  const local=showBusiness({...stories,local:true});
  assert.match(local,/关联来源[\s\S]*平台原公告[\s\S]*12\/15[\s\S]*配套细则[\s\S]*12\/15 10:25/);
  assert.doesNotMatch(local,/<a |example\.test|12\/15 00:00|javascript:/);
  const signedIn=showBusiness(stories);
  assert.match(signedIn,/href="https:\/\/example.test\/related" target="_blank" rel="noopener noreferrer">平台原公告/);
  assert.doesNotMatch(signedIn,/javascript:|12\/15 00:00/);
  const list=signedIn.match(/class="business-references"(.*?)<\/ul>/s)?.[1];
  assert.equal(list.match(/<li>/g).length,2);
});



test('an unavailable feed offers a retry and never presents a failed check as zero items',()=>{
  for(const state of ['source_timeout','source_refresh_failed','feishu_auth_failed','cached','partial']){
    const container={};
    render(container,{intelligence:[], intelligenceState:state});
    assert.match(container.innerHTML,/重新读取情报/);
    assert.doesNotMatch(container.innerHTML,/每日行业情报暂无可展示内容/);
    assert.ok(container.innerHTML.includes('data-state="'+state+'"'));
  }
});
