import { createClient } from 'npm:@supabase/supabase-js@2';
import { AuthError, requireOwnerUser } from '../_shared/auth.ts';
import { FeishuRequestError, safeFeishuCode } from '../_shared/feishu.ts';
import { IntelligenceConfigurationError, readIntelligenceSource } from '../_shared/intelligence-data.ts';
import { ExternalIntelligenceError, readAihotSource } from '../_shared/external-intelligence.mjs';
import { persistIntelligenceSource } from '../_shared/intelligence-cache.mjs';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json; charset=utf-8',
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'GET') return response({ error: 'method_not_allowed' }, 405);

  let identity;
  try { identity = await requireOwnerUser(req); }
  catch (error) {
    if (error instanceof AuthError) return response({ error: error.code }, error.status);
    return response({ error: 'authentication_invalid' }, 401);
  }

  const url = Deno.env.get('SUPABASE_URL');
  const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRole) return response({ error: 'service_not_configured' }, 503);
  const supabase = createClient(url, serviceRole);
  let refreshState = 'cached';
  const sourceHealth: Record<string, { state: string; count: number; safeCode: string | null }> = {
    intelligence_feishu: { state: 'cached', count: 0, safeCode: null },
    intelligence_aihot: { state: 'cached', count: 0, safeCode: null },
    intelligence_cache: { state: 'cached', count: 0, safeCode: null },
  };

  if (new URL(req.url).searchParams.get('refresh')) {
    const sourceBatches: Record<string, Record<string, unknown>[]> = {
      intelligence_feishu: [],
      intelligence_aihot: [],
    };
    const sourceFailures: string[] = [];
    try {
      const sourceRows = await readIntelligenceSource();
      sourceBatches.intelligence_feishu = sourceRows;
      sourceHealth.intelligence_feishu = { state: 'synced', count: sourceRows.length, safeCode: null };
    }
    catch (error) {
      const safeCode = error instanceof IntelligenceConfigurationError
        ? error.code
        : (error instanceof FeishuRequestError ? safeFeishuCode(error) : 'intelligence_refresh_failed');
      sourceFailures.push(safeCode);
      sourceHealth.intelligence_feishu = { state: 'failed', count: 0, safeCode };
    }
    try {
      const sourceRows = await readAihotSource({ now: new Date().toISOString(), limit: 50 });
      sourceBatches.intelligence_aihot = sourceRows;
      sourceHealth.intelligence_aihot = { state: 'synced', count: sourceRows.length, safeCode: null };
    }
    catch (error) {
      const safeCode = error instanceof ExternalIntelligenceError ? error.code : 'external_intelligence_failed';
      sourceFailures.push(safeCode);
      sourceHealth.intelligence_aihot = { state: 'failed', count: 0, safeCode };
    }
    let cacheCount = 0;
    let cacheError: string | null = null;
    for (const [source, sourceRows] of Object.entries(sourceBatches)) {
      if (sourceHealth[source].state !== 'synced') continue;
      const { count, safeCode } = await persistIntelligenceSource(identity.user.id, sourceRows, {
        readStatuses: (ids) => supabase.from('zos_intelligence_items')
          .select('external_id,status').eq('user_id', identity.user.id).in('external_id', ids),
        writeRows: (rows) => supabase.from('zos_intelligence_items').upsert(rows, { onConflict: 'user_id,external_id' }),
      });
      cacheCount += count;
      if (safeCode) {
        cacheError = safeCode;
        sourceFailures.push(safeCode);
        sourceHealth[source] = { state: count ? 'partial' : 'failed', count, safeCode };
      }
    }
    sourceHealth.intelligence_cache = {
      state: cacheError ? (cacheCount ? 'partial' : 'failed') : 'synced',
      count: cacheCount,
      safeCode: cacheError,
    };
    const hasSuccessfulSource = [sourceHealth.intelligence_feishu, sourceHealth.intelligence_aihot]
      .some((source) => source.state === 'synced' || source.state === 'partial');
    refreshState = sourceFailures.length ? (hasSuccessfulSource ? 'partial' : sourceFailures[0]) : 'synced';
  }

  const { data, error } = await supabase.from('zos_intelligence_items')
    .select('external_id,title,source_name,source_url,published_at,captured_at,credibility,score,relevant_companies,tags,fact_summary,impact_analysis,suggested_action,status,source_updated_at')
    .eq('user_id', identity.user.id).neq('status', 'ignored')
    .order('published_at', { ascending: false, nullsFirst: false }).order('captured_at', { ascending: false }).limit(100);
  if (error) return response({ error: 'intelligence_read_failed' }, 502);
  return response({
    items: data || [], state: refreshState, sources: sourceHealth,
    mode: 'private_summary_cache', fetchedAt: new Date().toISOString(),
  });
});
