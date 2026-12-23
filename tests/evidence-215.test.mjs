import {test} from 'node:test';
import assert from 'node:assert/strict';
import {liveEvidence} from '../src/app/live-monitor.mjs';
import {renderRunBoard} from '../src/app/studio-runs.mjs';
import {renderAlerts} from '../src/app/studio-alerts.mjs';
const now=Date.parse('2026-12-23T10:00:00Z');
const iso=n=>new Date(n).toISOString();
const day=86400000;
test('rolling periods count dated automation results only, excluding dispatch, heartbeat and conversations',()=>{
 const {next,periods}=liveEvidence([
  {status:'scheduled',nextAt:now+2000,reason:'heartbeat_report',heartbeatAt:now-30},
  {status:'paused',nextAt:now+500,lastResult:'delivery_failed',lastAt:now-day},
  {turn:true,status:'completed',lastResult:'completed',lastAt:now-20},
  {status:'scheduled',nextAt:now-1,lastResult:'completed',lastAt:now-12},
  {lastResult:'failed',lastAt:now-7*day},{lastResult:'failed',lastAt:now+1},
  {status:'scheduled',at:now-200,lastResult:'unknown',nextAt:now+1000}],now);
 assert.equal(next.nextAt,now+1000);
 assert.deepEqual(periods.map(p=>[p.completed,p.failed,p.delivery]),[[1,0,0],[1,0,1]]);
});
test('run reports deduplicate, ignore private or approved drafts, and measure only known durations',()=>{
 const result={id:'r',status:'completed',updatedAt:iso(now),startedAt:iso(now-3000),completedAt:iso(now)};
 const html=renderRunBoard({runNow:now,agentRuns:[result,result,
  {...result,id:'p',private:true},{...result,id:'draft',approval:{scope:'draft_only'}},
  {id:'f',status:'failed',updatedAt:iso(now-1000)},{id:'n',status:'completed',createdAt:iso(now)}]});
 assert.match(html,/记录成功率 50.0% · 平均耗时 3.0 秒（1 条）/);
 assert.match(renderRunBoard({runNow:now,agentRuns:[{id:'m',status:'failed'}]}),/成功率待核验 · 耗时待核验/);
});
test('health requires finished evidence and never reports a previous round during refresh',()=>{
 const autoRefresh={phase:'partial',lastAttemptAt:iso(now-5000),lastCompletedAt:iso(now),succeeded:['wanjia','wanjia','lingli'],failed:[{source:'lingli'}]};
 const render=()=>renderAlerts({runNow:now,autoRefresh},'sync');
 assert.match(render(),/本轮读取 1 \/ 2 成功/);
 assert.match(render(),/本轮耗时 5.0 秒/);
 autoRefresh.phase='refreshing';
 assert.doesNotMatch(render(),/本轮读取|5.0 秒/);
});
