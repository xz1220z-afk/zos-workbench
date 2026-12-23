import {validSummary} from '../_shared/summary-shape.mjs';
import {summaryModel} from '../_shared/summary-model.mjs';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { AuthError, requireOwnerUser } from '../_shared/auth.ts';
import { buildAssistantInstructions, normalizeAssistantRequest, selectKnowledgeContext, isOperatingSummary } from '../_shared/ai-assistant-contract.mjs';
import { safeOpenAiUpstreamCode } from '../_shared/openai-upstream-errors.mjs';

const HEADERS = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Content-Type': 'application/json; charset=utf-8' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });

async function safetyIdentifier(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function outputText(body: any) {
  if (typeof body?.output_text === 'string' && body.output_text.trim()) return body.output_text.trim();
  const text = (body?.output || []).flatMap((item: any) => item?.content || []).find((part: any) => typeof part?.text === 'string')?.text;
  return typeof text === 'string' ? text.trim() : '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: HEADERS });
  if (req.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
  const deadline=AbortSignal.any([req.signal,AbortSignal.timeout(40000)]);
  let identity;
  try { identity = await requireOwnerUser(req); }
  catch (error) { return reply({ error: error instanceof AuthError ? error.code : 'authentication_invalid' }, error instanceof AuthError ? error.status : 401); }
  let request;
  try { request = normalizeAssistantRequest(await req.json()); } catch (error) { return reply({ error: error instanceof Error ? error.message : 'assistant_request_invalid' }, 400); }
  const url = Deno.env.get('SUPABASE_URL');
  const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const openAiKey = Deno.env.get('OPENAI_API_KEY');
  if (!url || !serviceRole) return reply({ error: 'service_not_configured' }, 503);
  if (!openAiKey) return reply({ error: 'ai_not_configured' }, 503);
  const supabase = createClient(url, serviceRole);
  const summary = isOperatingSummary(request);
  if (summary && !validSummary(request.question)) return reply({error:'assistant_summary_invalid'},400);
  const { data, error } = summary ? { data: [], error: null } : await supabase.from('zos_knowledge_context').select('title,source_ref,scope,tags,excerpt,updated_at').eq('user_id', identity.user.id).eq('enabled', true).limit(200);
  if (error) return reply({ error: 'knowledge_context_read_failed' }, 502);
  const knowledge = summary ? [] : selectKnowledgeContext(request.question, data || []);
  const configured = Deno.env.get('ZOS_OPENAI_MODEL')?.trim() || 'gpt-5-mini';
  try {
    const selection = summary ? await summaryModel(configured, openAiKey, deadline) : {model:configured};
    if (!selection.model) {
      const code = 'error' in selection ? selection.error : 'ai_model_unavailable';
      console.error('zos_summary_preflight', { code });
      return reply({error:code},502);
    }
    const identifier = await safetyIdentifier(identity.user.id);
    if(summary) deadline.throwIfAborted();
    const response = await fetch('https://api.openai.com/v1/responses', {
      ...(summary ? {signal:deadline} : {}),
      redirect: 'error', credentials: 'omit',
      method: 'POST',
      headers: { Authorization: `Bearer ${openAiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: selection.model,
        ...(summary ? {store:false, ...(selection.model.startsWith('gpt-5-') ? {reasoning:{effort:'minimal'}} : {})} : {}),
        instructions: buildAssistantInstructions(request, knowledge), input: request.question,
        max_output_tokens: 1200, safety_identifier: identifier,
      }),
    });
    if (!response.ok) {
      const safeCode = await safeOpenAiUpstreamCode(response);
      console.error('openai_upstream_error', { status: response.status, code: safeCode });
      return reply({ error: safeCode }, 502);
    }
    const result = await response.json();
    let answer: string;
    if (summary) {
      const invalid = () => reply({ error: 'ai_response_invalid' }, 502);
      if (result?.status !== 'completed' || result.error != null || result.incomplete_details != null ||
          !Array.isArray(result.output)) return invalid();
      const chunks: string[] = [];
      for (const item of result.output) {
        if (item?.type === 'reasoning') continue;
        if (item?.type !== 'message' || item.role !== 'assistant' ||
            (item.status !== undefined && item.status !== 'completed') ||
            !Array.isArray(item.content) || !item.content.length) return invalid();
        for (const part of item.content) {
          if (part?.type !== 'output_text' || typeof part.text !== 'string') return invalid();
          if (part.text.trim()) chunks.push(part.text.trim());
        }
      }
      answer = chunks.join('\n');
    } else {
      answer = outputText(result);
    }
    if (!answer) return reply({ error: 'ai_response_invalid' }, 502);
    return reply({ state: 'answered', answer, knowledgeState: summary ? 'aggregate_only' : knowledge.length ? 'matched_approved_excerpt' : 'general_only', sources: knowledge.map((item) => ({ title: item.title, sourceRef: item.sourceRef, scope: item.scope })) });
  } catch {
    return reply({error:'ai_upstream_failed'},502);
  }
});
