import test from 'node:test'
import assert from 'node:assert/strict'
import { summaryModel } from '../supabase/functions/_shared/summary-model.mjs'

async function select(configured, models) {
  const calls = []
  const selection = await summaryModel(configured, 'synthetic', new AbortController().signal,
    async (url, init) => {
      calls.push([url, init.method, init.body])
      return Response.json({data:models.map(id=>({id}))})
    })
  assert.deepEqual(calls,[['https://api.openai.com/v1/models','GET',undefined]])
  return selection
}

test('retain a configured 4o mini when it is the only visible model', async () => {
  assert.deepEqual(await select('gpt-4o-mini',['gpt-4o-mini']),{model:'gpt-4o-mini'})
})

test('use the original lower-cost fallback list when 4o mini is unavailable', async () => {
  assert.deepEqual(await select('gpt-4o-mini',['gpt-4.1-nano','gpt-5-mini']),{model:'gpt-4.1-nano'})
})

test('never widen nano or unknown configuration to 4o mini', async () => {
  for (const configured of ['gpt-5-nano','gpt-4.1-nano','unrecognized']) {
    assert.deepEqual(await select(configured,['gpt-4o-mini']),{error:'ai_model_unavailable'})
  }
})
