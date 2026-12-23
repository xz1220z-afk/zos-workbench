import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderAlerts} from '../src/app/studio-alerts.mjs';
import {renderLivePanel} from '../src/app/live-panel.mjs';

const fetchedAt = Date.parse('2026-12-22T02:00:00Z');
const day = '2026-12-21';
const proof = {day,matchingBatch:true,verifiedTotal:357,scopeVerified:true,screenIndex:true,fileVerified:true,excluded:7};
function render(syncProof, age = 0) {
  return renderAlerts({today:'2026-12-22',runNow:fetchedAt+age,autoRefresh:{phase:'idle',succeeded:['wanjia'],lastSuccessAt:fetchedAt},
    sources:{wanjia:{fetchedAt,dataStatus:{dataDate:day,latestRecordCount:357},syncProof}}},'sync');
}
test('A read does not establish upstream proof or certify an old batch',()=>{
  assert.match(render(),/同批次待核验/);
  assert.match(render(proof),/同批次已核验/);
  for (const change of [{matchingBatch:false},{day:'2026-12-20'},{verifiedTotal:356},{fileVerified:false},{screenIndex:false}]) {
    assert.match(render({...proof,...change}),/同批次待核验/);
  }
  assert.match(render(proof,1800000),/同批次待核验/);
  assert.doesNotMatch(render({...proof,excluded:'<script>'}),/<script>/);
});
test('Agent center separates a missing result from a failed task under partial coverage',()=>{
  const html = renderLivePanel({liveStatus:{state:'ready',fetchedAt,sources:{codex:{state:'connected',items:[
    {key:'c001',kind:'automation',label:'定时任务 · C001',status:'scheduled',reason:'no_result',at:fetchedAt-60000}]}}}});
  assert.match(html,/当前失败<\/span><b>—/);
  assert.match(html,/缺少回报<\/span><b>1/);
});
