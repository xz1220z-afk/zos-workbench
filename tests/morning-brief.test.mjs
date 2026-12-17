import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildMorningBrief} from '../src/app/morning-brief.mjs';
import {normalizeIntelligenceItem} from '../src/app/intelligence-center.mjs';

const now='2026-12-17T00:05:00+08:00';
const time=Date.parse(now);
const story=(id,patch={})=>({
  externalId:'feed:'+id, title:'模拟快讯 '+id, sourceName:'示例公开来源',
  sourceUrl:'https://demo.invalid/news/'+id, score:85, credibility:'medium',
  publishedAt:'2026-12-16T22:00:00+08:00', capturedAt:now, factSummary:'虚构摘要',
  relevantCompanies:['ceo'], ...patch,
});
const brief=items=>buildMorningBrief(items,{now});
const ids=result=>result.items.map(item=>item.externalId);

test('camelCase and snake_case yield the same bounded company cards, including a score of exactly 75',()=>{
  const external={external_id:'test',title:'示例',source_name:'示例来源',source_url:'https://demo.invalid/article',
    published_at:'2026-12-16T16:00:00.000Z',captured_at:now,score:'75',credibility:'high',
    relevant_companies:['ceo','wanjia'],fact_summary:'虚构摘要',suggested_action:'查阅政策原文',status:'candidate'};
  const result=brief([external]);
  assert.deepEqual(result,brief([normalizeIntelligenceItem(external)]));
  assert.equal(result.state,'ready');
  assert.equal(result.threshold,75);
  assert.equal(result.date,'2026-12-17');
  assert.equal(result.windowStart,'2026-12-15T16:05:00.000Z');
  assert.equal(result.windowEnd,'2026-12-16T16:05:00.000Z');
  assert.deepEqual(result.groups.map(({id,label,count})=>[id,label,count]),[
    ['ceo','CEO',1],['wanjia','万嘉',1],['huahuo','花火',0],['lingli','玲丽',0],
  ]);
  assert.equal(result.total,1);
  assert.equal(result.items[0].suggestedAction,'查阅政策原文');
});

test('uses the rolling Beijing interval, not midnight, capture time, import time, or local OS time',()=>{
  const rows=[
    story('at-start',{publishedAt:'2026-12-16 00:05:00'}),
    story('at-end',{publishedAt:'2026-12-17T00:05'}),
    story('before',{publishedAt:'2026-12-15T16:04:59.999Z'}),
    story('after',{publishedAt:'2026-12-16T16:05:00.001Z'}),
    story('seconds',{publishedAt:time/1000-10}),
    story('milliseconds',{publishedAt:String(time-1000)}),
    story('historic',{publishedAt:'2026-07-01T08:00:00+08:00',capturedAt:now,sourceUpdatedAt:now}),
  ];
  const result=brief(rows);
  assert.deepEqual(ids(result),['feed:at-end','feed:milliseconds','feed:seconds','feed:at-start']);
  for(const clock of [time,new Date(time),time/1000,'2026-12-17 00:05:00']) {
    assert.deepEqual(buildMorningBrief(rows,{now:clock}),result);
  }
});

test('bad and ambiguous publication times never turn into a fresh story',()=>{
  const inputs=[null,undefined,0,-10,Infinity,{},'', 'invalid','2026-12-16','2026-12-16T24:00:00Z',
    '2026-12-16T16:02:59+25:00','2026-12-16T12:01:60Z'];
  assert.equal(brief(inputs.map((publishedAt,i)=>story(i,{publishedAt,sourceUpdatedAt:now}))).total,0);
  const leap=buildMorningBrief([story('invalid',{publishedAt:'2026-02-29T10:00:00+08:00'})],
    {now:'2026-03-01T11:00:00+08:00'});
  assert.equal(leap.state,'empty');
  assert.match(leap.summary,/暂无/);
  for(const clock of [undefined,null,0,'','yesterday',NaN,Infinity,new Date(NaN)]) {
    const value=buildMorningBrief([story('not-today')],{now:clock});
    assert.equal(value.state,'unverified');
    assert.equal(value.date,null);
    assert.deepEqual(value.items,[]);
  }
  assert.equal(brief(null).state,'unverified');
  assert.equal(brief([]).state,'empty');
});

test('a lower score or invalid input does not fill an empty high-value list',()=>{
  const rows=[74.99,'74.99',null,undefined,'',101,-1,Infinity,true,[99],'9e1'].map((score,i)=>story(i,{score}));
  const result=brief(rows);
  assert.equal(result.recentCount,rows.length);
  assert.equal(result.total,0);
  assert.equal(result.state,'empty');
  assert.deepEqual(result.items,[]);
  assert.ok(result.groups.every(group=>group.count===0 && group.items.length===0));
  assert.match(result.summary,/暂无达到 75 分/);
});

test('source identity, normalized URL, and title collapse reposts transitively but retain unrelated reports from one platform',()=>{
  const rows=[
    story('primary',{title:'ＡＩ 课程！',sourceUrl:'https://example.invalid/p/?utm_source=demo',score:93,relevantCompanies:['ceo']}),
    story('other',{title:'另一篇报道',sourceUrl:'https://example.invalid/r?b=1&a=2',score:87,relevantCompanies:['huahuo']}),
    story('bridge',{title:'AI 课程',sourceUrl:'https://example.invalid/r?a=2&b=1#part',score:82,relevantCompanies:['lingli']}),
    story('link',{sourceUrl:'http://example.invalid/p?fbclid=x',score:79,relevantCompanies:['wanjia']}),
    story('primary',{title:'原标题已编辑',sourceUrl:'',score:80}),
    story('independent',{title:'同平台另一件事',score:90}),
  ];
  const result=brief(rows);
  assert.equal(result.recentCount,2);
  assert.deepEqual(ids(result),['feed:primary','feed:independent']);
  assert.equal(result.items[0].sourceUrl,'https://example.invalid/p/');
  assert.deepEqual(result.items[0].relevantCompanies,['ceo','wanjia','huahuo','lingli']);
  assert.deepEqual(brief(rows.toReversed()),result);
});

test('score, credibility, publication time and a stable ID select the lead item independently of input order',()=>{
  const rows=[
    story('third',{score:91,credibility:'medium'}),
    story('second',{score:91,credibility:'high'}),
    story('first',{score:91,credibility:'high',publishedAt:now}),
    story('top',{score:92,credibility:'low'}),
  ];
  assert.deepEqual(ids(brief(rows)),['feed:top','feed:first','feed:second','feed:third']);
});

test('all valid stories are counted, each displayed list is short and history remains untouched',()=>{
  const items=Object.freeze(Array.from({length:12},(_,i)=>Object.freeze(story(i,{
    relevantCompanies:Object.freeze(i<6?['wanjia','万嘉','CEO']:['玲丽','花火']),status:i%2?'read':'candidate',
  }))));
  const before=JSON.stringify(items);
  const result=brief(items);
  assert.equal(result.total,12);
  assert.equal(result.items.length,6);
  assert.deepEqual(result.groups.map(group=>[group.count,group.items.length]),[[6,3],[6,3],[6,3],[6,3]]);
  result.items[0].relevantCompanies.push('demo');
  assert.equal(JSON.stringify(items),before);
  assert.ok(!result.groups[0].items[0].relevantCompanies.includes('demo'));
});

test('only public, bounded, plain display fields leave the brief; no raw HTML or secret URL parameters',()=>{
  const rows=[
    null,{},story('ignored',{status:'ignored'}),story('private',{privacy:'private'}),
    story('deleted',{deleted_at:now}),story('empty',{title:'   '}),
    story('clean',{title:'<script>private-content</script> 标题'+'🗞'.repeat(200),
      factSummary:'<b>示例</b>'+'摘'.repeat(5000),suggestedAction:'议'.repeat(120),
      sourceName:'名'.repeat(100),sourceUrl:'https://demo.invalid/path?access_token=private-content',
      raw:'private-content',impactAnalysis:'private-content',tags:['private-content'],payload:{body:'private-content'}}),
    story('no-link',{sourceUrl:'javascript:alert(1)',suggestedAction:'虚构摘要'}),
    story('password',{sourceUrl:'https://owner:private-content@demo.invalid/path'}),
  ];
  const result=brief(rows);
  assert.equal(result.total,3);
  const item=result.items[0];
  assert.equal(Array.from(item.title).length,56);
  assert.equal(item.sourceName.length,24);
  assert.equal(item.factSummary.length,72);
  assert.equal(item.suggestedAction.length,48);
  assert.equal(result.items[1].suggestedAction,'');
  assert.ok(result.items.every(item=>item.sourceUrl===''));
  assert.doesNotMatch(JSON.stringify(result),/private-content|script>|<b>|javascript:|access_token|\.invalid/);
  assert.deepEqual(Object.keys(item).sort(),['credibility','externalId','factSummary','publishedAt','relevantCompanies','score','sourceName','sourceUrl','suggestedAction','title']);
});
