import test from 'node:test';
import assert from 'node:assert/strict';
import {render as desktop} from '../src/app/views/dashboard-view.mjs';
import {render as mobile} from '../src/app/views/mobile-view.mjs';
import {homeSourcesUnverified} from '../src/app/homepage-presence.mjs';

const today = '2026-12-01';
const lastSuccessAt = '2026-12-01T00:25:00Z';
const success = ['sync','calendar','huahuo','wanjia','lingli','intelligence','projects'];
const verified = { phase: 'idle', lastSuccessAt, succeeded: success };
const review = {status:'open', id:'old', source:'huahuo',verificationReason:'未确认',category:'revenue_pending'};
for(const [name,render] of [['desktop',desktop],['mobile',mobile]]) {
  const paint = data => {
    const el = {};
    render(el,{today,autoRefresh:verified,...data});
    return el.innerHTML;
  };
  test(name+' · review-only work cannot leak into the decision queue or key actions',()=>{
    const s=paint({decisions:[review],todayTop3:[{sourceId:'old',sourceType:'decision',title:'误作本人决策'}]});
    assert.doesNotMatch(s,/误作本人决策/);
    assert.match(s,/data-home-queue="ceo"[^>]*>待我决策 <b>0<\/b>/);
    assert.match(s,/data-home-queue="owner"/);
    assert.match(s,/1 条花火提醒待核验/);
  });
  test(name+' · a different month or a cached calendar cannot imply the day is free',()=>{
    for(const input of [{externalCalendarState:'synced',externalCalendarRange:'2026-11-01/2026-12-01'},{externalCalendarState:'owner_unverified'},{calendarSyncState:'loading'}]){
      const s=paint(input);
      assert.doesNotMatch(s,/今天暂无安排/);
      assert.match(s,/今日日程待核验/);
    }
    assert.match(paint({externalCalendarRange:'2026-12-01/2026-12-02', externalCalendarState:'synced'}),/今天暂无安排/);
  });
  test(name+' · failed sources come first, known good sources retain their values',()=>{
    const html=paint({autoRefresh:{phase:'partial',lastSuccessAt,succeeded:success,failed:[{source:'projects',safeCode:'source_timeout'}]}});
    assert.match(html,/data-home-queue="ceo"[^>]*>待我决策 <b>待核验<\/b>/);
    assert.ok(html.indexOf('项目</b> 连接超时')>=0 && html.indexOf('项目</b> 连接超时') < html.indexOf('万嘉</b> 已更新'));
    assert.match(html,/最近完整刷新 2026-12-01 08:25/);
    assert.doesNotMatch(html,/data-sync-phase="partial" data-verified="true"/);
  });
  test(name+' · stale, offline or signed-out snapshots never label sources updated',()=>{
    for(const phase of ['offline','stale','authentication_required']){
      const s=paint({autoRefresh:{...verified,phase}});
      assert.doesNotMatch(s,/is-synced|> 已更新|data-home-queue="ceo"[^>]*>待我决策 <b>0/);
    }
  });
  test(name+' · idle timestamps expire at 30 minutes without another successful poll',()=>{
    const datum = {decisions:[], calendar:[], health:[{source:'sync',state:'synced'}],
      syncStatus:'自动更新已开启',companyOperating:{huahuo:{finance:{outstanding:{value:360}}}}};
    const fresh=paint({...datum,runNow:'2026-12-01T00:54:59.999Z'});
    assert.match(fresh,/待我决策 <b>0<\/b>/);
    assert.match(fresh,/今天暂无安排/);
    for (const runNow of ['2026-12-01T00:55:00Z', '2026-12-01T02:25:00Z']) {
      const html=paint({...datum,runNow});
      assert.match(html,/data-sync-phase="stale" data-verified="false"/);
      assert.match(html,/待我决策 <b>待核验<\/b>/);
      assert.match(html,/今日日程待核验/);
      assert.match(html,/数据已过期/);
      assert.doesNotMatch(html,/已更新|自动更新已开启|今天暂无安排|数据健康<\/span><strong>1\/1|data-value-state="available"/);
    }
    assert.equal(verified.phase,'idle');
  });
  test(name+' · future or invalid read times, fresh partial reads and retries have distinct states',()=>{
    const runNow='2026-12-01T02:25:00Z';
    for (const read of ['2026-12-01T02:25:01Z','invalid']) {
      const html=paint({runNow,autoRefresh:{...verified,lastSuccessAt:read}});
      assert.match(html,/刷新时间待核验/);
      assert.doesNotMatch(html,/已更新|自动更新已开启|今天暂无安排|待我决策 <b>0/);
    }
    const partial={...verified,phase:'partial',lastAttemptAt:runNow,
      succeeded:success.filter(source=>source!=='intelligence'),failed:[{source:'intelligence',safeCode:'source_timeout'}]};
    assert.match(paint({runNow,autoRefresh:partial}),/待我决策 <b>0<\/b>/);
    assert.match(paint({runNow,autoRefresh:{...partial,lastAttemptAt:lastSuccessAt}}),/待我决策 <b>待核验/);
    const retry={...partial,phase:'refreshing'};
    const refreshing=paint({runNow,autoRefresh:retry});
    assert.match(refreshing,/data-refresh-all disabled/);
    assert.match(refreshing,/待我决策 <b>待核验/);
    assert.doesNotMatch(refreshing,/已更新|今天暂无安排/);
    assert.match(paint({runNow,autoRefresh:{...retry,previousReadAt:runNow}}),/待我决策 <b>0<\/b>/);
  });
}
test('a pending retry must not reinstate failed data from an older successful round',()=>{
  const autoRefresh={...verified,phase:'refreshing',failed:[{source:'wanjia',safeCode:'source_timeout'}]};
  assert.equal(homeSourcesUnverified({autoRefresh},'wanjia'),true);
  assert.equal(homeSourcesUnverified({autoRefresh},'huahuo'),false);
});

import {render as tasks} from '../src/app/views/task-view.mjs';
import {editSubtaskLines} from '../src/app/task-center.mjs';

test('editing task text preserves completed steps, including duplicate labels and reordering', () => {
  const old=[{id:'a',title:'核对',completed:true},{id:'b',title:'发送',completed:true},{id:'c',title:'核对',completed:false}];
  const changed=editSubtaskLines('发送\n新增\n核对\n核对',old);
  assert.deepEqual([changed[0],changed[2],changed[3]],[old[1],old[0],old[2]]);
  assert.equal(changed[1].completed,false);
  assert.equal(new Set(changed.map(i=>i.id)).size,4);
});
test('task list, day filters and edit form share Beijing time and readable labels',()=>{
  const el={};
  const row={id:'t',title:'示例任务',company:'wanjia',dueAt:'2026-11-30T17:10:00Z',status:'todo'};
  tasks(el,{today,tasks:[row],taskQuickFilter:'today',taskDrawerOpen:true,taskDraft:row});
  assert.match(el.innerHTML,/万嘉网络<\/span><time>2026-12-01 01:10/);
  assert.match(el.innerHTML,/name="dueAt"[^>]*value="2026-12-01T01:10"/);
  tasks(el,{today,tasks:[row],taskQuickFilter:'overdue'});
  assert.doesNotMatch(el.innerHTML,/示例任务/);
  tasks(el,{today,tasks:[{...row,dueAt:'2026-12-01T15:30'}],taskQuickFilter:'today'});
  assert.match(el.innerHTML,/2026-12-01 15:30/);
});
