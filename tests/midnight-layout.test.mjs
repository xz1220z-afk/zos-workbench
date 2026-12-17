import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { render, renderCompanyOverviewHtml } from '../src/app/views/dashboard-view.mjs';
import { render as renderMobile } from '../src/app/views/mobile-view.mjs';

const today = '2026-12-11';
const fetchedAt = '2026-12-11T01:12:00Z';
const sample = {
  today,
  decisions: [{
    id:'d1', source:'huahuo', sourceRecordId:'demo-1', status:'open', category:'revenue_pending',
    severity:'high', factSummary:'核对回款', recommendedAction:'查看记录',
  }],
  calendar:[
    { id:'e1', title:'运营周会', startAt:'2026-12-11T02:00:00Z', endAt:'2026-12-11T03:00:00Z' },
    { id:'e2', title:'个人事项详情不展示', privacy:'private', startAt:'2026-12-11T07:30:00Z', endAt:'2026-12-11T08:30:00Z' },
  ],
  sources:{
    wanjia:{ summary:{paymentGmv:86560}, fetchedAt, dataDate:'2026-12-10' },
    huahuo:{ summary:{outstandingAmount:0}, fetchedAt, dataDate:today },
    lingli:{ summary:{received:48600}, fetchedAt, dataDate:today },
  },
  autoRefresh:{ phase:'idle', lastSuccessAt:fetchedAt, succeeded:['wanjia','huahuo','lingli','calendar','sync','projects'] },
};
for (const [device, paint] of [['desktop',render],['mobile',renderMobile]]) {
  test(device + ' dashboard preserves source links, day, work privacy and escaped titles without duplicated focus rows', () => {
    const target = {};
    paint(target, {...sample,todayTop3:[
      {sourceType:'decision',sourceId:'d1',title:'核对回款'},
      {sourceType:'task',sourceId:'t2',title:'<出纳> & 财务'},
      {sourceType:'task',sourceId:'t3',title:'复核日程'},
    ]});
    const html=target.innerHTML;
    assert.match(html,/12月11日 星期五/);
    assert.equal(html.match(/class="desk-item"/g)?.length,3);
    assert.equal(html.match(/data-focus-key="decision:d1"/g)?.length,1);
    assert.match(html,/data-open-source="d1"/);
    assert.match(html,/&lt;出纳&gt; &amp; 财务/);
    assert.match(html,/10:00<\/time><span>运营周会/);
    assert.match(html,/15:30<\/time><span>个人安排/);
    assert.doesNotMatch(html,/个人事项详情不展示/);
    assert.match(html,/data-task-capture/);
    assert.match(html,/data-quick-capture/);
    assert.match(html,/aria-label="更多操作"/);
  });
  test(device + ' never gives an unverified first read a successful indicator or a verified zero', () => {
    const target={};
    paint(target,{today, autoRefresh:{phase:'idle'}});
    assert.match(target.innerHTML,/data-verified="false"/);
    assert.match(target.innerHTML,/等待首次完整刷新/);
    assert.match(target.innerHTML,/今日行动待核验/);
    assert.doesNotMatch(target.innerHTML,/¥0\.00|今天暂无安排/);
  });
}
test('company rows keep reporting dates and read times distinct and hide only unverified values',()=>{
  const verified=renderCompanyOverviewHtml(sample);
  assert.match(verified,/数据截至 2026-12-10/);
  assert.match(verified,/最近读取 2026-12-11 09:12/);
  assert.match(verified,/¥0\.00/);
  const partial = renderCompanyOverviewHtml({...sample,autoRefresh:{
    phase:'partial',succeeded:['huahuo','lingli'],failed:[{source:'wanjia'}],
  }});
  assert.match(partial,/万嘉网络<\/span><strong>待核验/);
  assert.doesNotMatch(partial,/86,560/);
  assert.match(partial,/¥0\.00/);
  assert.match(partial,/¥48,600\.00/);
  const offline = renderCompanyOverviewHtml({...sample,autoRefresh:{phase:'offline'}});
  assert.doesNotMatch(offline,/¥/);
});
test('shared theme is cached for offline use, and the quick menu and primary hover styles remain independent', async()=>{
  const read = name=>readFile(new URL('../'+name,import.meta.url),'utf8');
  const [page,worker,theme,base]=await Promise.all(['index.html','sw.js','assets/midnight.css','assets/app.css'].map(read));
  for (const file of ['assets/midnight.css','assets/phosphor.css','assets/sections.css','src/midnight.mjs','assets/midnight.png']) {
    assert.ok(worker.includes(file),file);
    assert.ok(file.endsWith('.png') ? theme.includes('midnight.png') : page.includes(file),file);
  }
  assert.match(theme,/\.desk-head\s*\{[^}]*overflow:\s*visible/);
  assert.match(theme,/\.v14-quick-menu>div,\.desk-popover\s*\{[^}]*max-height:[^}]*overflow:auto/);
  assert.match(theme,/\[data-sync-phase=idle\]\[data-verified=true\]/);
  assert.match(base,/\.v13-action:where\(:not\(\.primary, \.v13-action-primary\)\):hover/);
  assert.doesNotMatch(page,/maximum-scale=1|user-scalable=no/);
});
