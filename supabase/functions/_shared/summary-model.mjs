// Dashboard summary only. Model discovery is read-only and contains no business
// content. A successful lookup is required before sending one analysis request.
import { safeOpenAiUpstreamCode } from './openai-upstream-errors.mjs'
const cap={
  'gpt-5-mini':['gpt-5-mini','gpt-5-nano','gpt-4.1-nano'],
  'gpt-5-nano':['gpt-5-nano'],
  'gpt-4.1-nano':['gpt-4.1-nano','gpt-5-nano'],
  'gpt-4o-mini':['gpt-4o-mini','gpt-5-nano','gpt-4.1-nano']
}
export async function summaryModel(configured,key,signal,send=fetch){
 const choices=Object.hasOwn(cap,configured)?cap[configured]:['gpt-5-nano','gpt-4.1-nano']
 try{
   signal.throwIfAborted()
   const response=await send('https://api.openai.com/v1/models',{
     method:'GET',headers:{Authorization:'Bearer '+key},credentials:'omit',
     redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])
   })
   if(!response.ok)return {error:await safeOpenAiUpstreamCode(response)}
   const {data}=await response.json()
   if(!Array.isArray(data))return {error:'ai_upstream_failed'}
   const available=new Set(data.map(item=>item?.id))
   const model=choices.find(id=>available.has(id))
   return model?{model}:{error:'ai_model_unavailable'}
 }catch{return {error:'ai_upstream_failed'}}
}
