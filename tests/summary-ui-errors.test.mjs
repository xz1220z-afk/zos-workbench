import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createExecutivePanel} from '../src/app/executive-panel.mjs'
import {safeAiErrorMessage} from '../src/app/ai-error-messages.mjs'
const today='2026-12-20', runNow=today+'T09:01:00+08:00'
const model={today,runNow,online:true,projects:[],tasks:[],decisions:[],agentRuns:[],sources:{huahuo:{fetchedAt:runNow,summary:{activeProjects:2},records:{records:[]}}}}
for(const [code,expected] of [['ai_model_unavailable','模型不可用'],['ai_quota_exhausted','额度不足'],['authentication_required','重新登录'],['ai_rate_limited','过于频繁'],['ai_upstream_failed','暂时不可用'],['unknown sensitive string','暂时不可用'],['constructor','暂时不可用'],['__proto__','暂时不可用']]){
 test('safe advice error: '+code, async()=>{
 const host={open:false,querySelectorAll(){return []},contains(el){return !!el},querySelector(q){return q==='.exec-body'?{scrollTop:0}:null},showModal(){this.open=true}}
 let sent=0
 const ui=createExecutivePanel({document:{getElementById:()=>host},read:()=>model,getAI:()=>async()=>{sent++;throw Error(code)}})
 const press=dataset=>ui.handle({target:{closest:()=>({dataset})}})
 press({execPane:'analysis'});press({execAi:''});press({execAi:''})
 await new Promise(r=>setImmediate(r))
 assert.equal(sent,1)
 assert.equal(typeof safeAiErrorMessage(Error(code)),'string')
 assert.ok(host.innerHTML.includes(expected))
 assert.ok(host.innerHTML.includes('上方经营判断仍可查看'))
 assert.ok(!host.innerHTML.includes('unknown sensitive string'))
 })
}
