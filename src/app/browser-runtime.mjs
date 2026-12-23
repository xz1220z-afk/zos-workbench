import { readTrend } from './executive-trends.mjs?v=2.14.0';
import { createJarvisRemote } from './jarvis-remote.mjs?v=2.14.0';
import { fetchBusinessData, fetchWanjiaSchema } from '../business-data-client.mjs?v=2.14.0';
import { createSupabaseTransport } from '../supabase-transport.mjs?v=2.14.0';
import { createFeishuApprovalClient } from './feishu-approvals.mjs?v=2.14.0';
import { createOperatingLoop } from './operating-loop.mjs?v=2.14.0';
import { createSyncController } from './sync-controller.mjs?v=2.14.0';
import { createPushClient } from './push-notifications.mjs?v=2.14.0';
import { createAiAssistantClient } from './ai-assistant-client.mjs?v=2.14.0';
import { createRealtimeSyncSignal } from './realtime-sync-signal.mjs?v=2.14.0';
import { createSupabaseRealtimeChannelFactory } from './supabase-realtime-channel.mjs?v=2.14.0';
import { createRealtimeSessionExchange } from './realtime-voice.mjs?v=2.14.0';
import { buildLocalSyncInput, LOCAL_ONLY_ENTITY_TYPES } from '../sync-engine.mjs?v=2.14.0';

export const BROWSER_SUPABASE_CONFIG = Object.freeze({
  url: 'https://dtwvyramgbwtlyhmkhkd.supabase.co',
  anonKey: 'sb_publishable_a9d0ekZtcMn6oce51UdV0g_j7_BmVjg',
});

export function createSupabaseReachability({
  url, anonKey, fetchImpl = globalThis.fetch,
  browserOnline = () => globalThis.navigator?.onLine !== false,
} = {}) {
  let lastProbeReachedServer = false;
  let pending;
  const isOnline = () => browserOnline() || lastProbeReachedServer;
  async function checkConnection() {
    if (browserOnline()) return true;
    if (!pending) {
      pending = Promise.resolve().then(async () => {
        try {
          await fetchImpl(new URL('/auth/v1/health', url), {
            headers: { apikey: anonKey }, cache: 'no-store', signal: AbortSignal.timeout(4_000),
          });
          // An HTTP response proves reachability. Auth and source requests still validate their own status.
          lastProbeReachedServer = true;
          return true;
        } catch {
          lastProbeReachedServer = false;
          return false;
        }
      }).finally(() => { pending = null; });
    }
    return pending;
  }
  return { isOnline, checkConnection };
}

function readJson(storage, key, fallback = {}) {
  try { return JSON.parse(storage.getItem(key) || '') || fallback; } catch { return fallback; }
}

function sourceTimeout() {
  return Object.assign(new Error('source_timeout'), { safeCode: 'source_timeout' });
}

async function requestPrivate(fetchImpl, endpoint, { readJson = true, ...options }) {
  options.signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(30_000);
  const signal = options.signal && AbortSignal.any ? AbortSignal.any([deadline,options.signal]) : deadline;
  try {
    const response = await fetchImpl(endpoint, {
      ...options, signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
    });
    if (response.status === 408 || response.status === 504) throw sourceTimeout();
    let payload = {};
    if (readJson) {
      try { payload = await response.json(); }
      catch (error) {
        if (signal.aborted || error?.name === 'TimeoutError') throw sourceTimeout();
        if (response.ok) throw new Error('source_response_invalid');
      }
    }
    if (!response.ok && payload?.error === 'source_timeout') throw sourceTimeout();
    return { ok: response.ok, payload };
  } catch (error) {
    if (signal.aborted || error?.name === 'TimeoutError') throw sourceTimeout();
    throw error;
  }
}

async function upsert(fetchImpl, url, anonKey, token, table, conflict, rows) {
  if (!rows.length) return;
  const endpoint = new URL(`/rest/v1/${table}`, `${url.replace(/\/$/, '')}/`);
  endpoint.searchParams.set('on_conflict', conflict);
  const response = await requestPrivate(fetchImpl, endpoint, {
    method: 'POST', readJson: false,
    headers: {
      apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (!response.ok) throw new Error(`${table}_persist_failed`);
}

async function loadIntelligenceRows(fetchImpl, config, token, { refresh = false } = {}) {
  const endpoint = new URL('/functions/v1/zos-intelligence-data', `${config.url.replace(/\/$/, '')}/`);
  if (refresh) endpoint.searchParams.set('refresh', 'feishu');
  const response = await requestPrivate(fetchImpl, endpoint, { headers: { apikey: config.anonKey, Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error('intelligence_read_failed');
  const { payload } = response;
  if (!Array.isArray(payload?.items)) throw new Error('intelligence_contract_invalid');
  return {
    items: payload.items,
    state: payload.state || 'cached',
    sources: payload.sources || {},
    edition: payload.edition ?? null,
    fetchedAt: payload.fetchedAt || null,
  };
}

async function loadExternalCalendar(fetchImpl, config, token, { start, end } = {}) {
  const endpoint = new URL('/functions/v1/zos-calendar-data', `${config.url.replace(/\/$/, '')}/`);
  if (start) endpoint.searchParams.set('start', start);
  if (end) endpoint.searchParams.set('end', end);
  const response = await requestPrivate(fetchImpl, endpoint, { headers: { apikey: config.anonKey, Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const allowed = new Set([
      'calendar_feishu_auth_failed', 'calendar_feishu_permission_denied',
      'calendar_feishu_failed_stage', 'calendar_configuration_invalid',
      'calendar_read_failed', 'calendar_too_large', 'range_invalid',
    ]);
    const code = response.payload?.error;
    throw new Error(allowed.has(code) ? code : 'calendar_read_failed');
  }
  const { payload } = response;
  if (!Array.isArray(payload?.items)) throw new Error('calendar_contract_invalid');
  const unverified = payload.source === 'feishu' && payload.scope !== 'owner_primary';
  const state = unverified && (!payload.state || payload.state === 'synced')
    ? 'owner_unverified' : (payload.state || 'owner_unverified');
  return {
    items: state === 'synced' ? payload.items : [],
    state,
    fetchedAt: payload.fetchedAt || null,
    range: payload.range || null,
  };
}

async function loadKnowledgeContextStatus(fetchImpl, config, token) {
  const endpoint = new URL('/functions/v1/zos-knowledge-context', `${config.url.replace(/\/$/, '')}/`);
  const response = await requestPrivate(fetchImpl, endpoint, { headers: { apikey: config.anonKey, Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error('knowledge_context_status_failed');
  return response.payload;
}

async function saveKnowledgeContext(fetchImpl, config, token, index) {
  const endpoint = new URL('/functions/v1/zos-knowledge-context', `${config.url.replace(/\/$/, '')}/`);
  const response = await requestPrivate(fetchImpl, endpoint, {
    method: 'POST', headers: { apikey: config.anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(index),
  });
  if (!response.ok) throw new Error('knowledge_context_write_failed');
  return response.payload;
}

export async function createBrowserOperatingRuntime({
  storage, store, deviceId, now = () => new Date().toISOString(), fetchImpl = globalThis.fetch,
  eventTarget = globalThis, document = globalThis.document, ownerAccessToken, ownerUserId, isOnline, onJarvisFeed, onSyncedDecisions = () => {}, onSyncStatus = () => {}, onSyncConflict = () => {},
} = {}) {
  if (!storage || !store || typeof fetchImpl !== 'function') return null;
  const config = { ...BROWSER_SUPABASE_CONFIG, ...readJson(storage, 'zos_supabase_config') };
  const session = ownerUserId ? { userId: ownerUserId } : readJson(storage, 'zos_supabase_session');
  if (!session.userId || (!ownerAccessToken && !session.accessToken)) return null;

  let realtimeSignal;
  let lastToken;
  const getAccessToken = async () => {
    const token = ownerAccessToken ? await ownerAccessToken() : session.accessToken;
    if (token !== lastToken) {
      lastToken = token;
      await realtimeSignal?.setAccessToken(token);
    }
    return token;
  };
  const transport = createSupabaseTransport({ ...config, getAccessToken, fetchImpl });
  const snapshot = store.load();
  const initialBriefs = (snapshot.collections.inbox || []).filter((item) => item.kind === 'daily_brief');

  const operatingLoop = createOperatingLoop({
    userId: session.userId, deviceId, now,
    refreshBusiness: async (source) => fetchBusinessData({
      ...config, accessToken: await getAccessToken(), source, history: source === 'wanjia', fetchImpl,
    }),
    approvalClient: createFeishuApprovalClient({ ...config, getAccessToken, fetchImpl }),
    initialState: {
      decisions: snapshot.collections.decisions || [],
      targets: snapshot.collections.targets || [],
      briefs: initialBriefs,
    },
    getTasks: () => store.load().collections.tasks || [],
    saveSnapshots: async (rows) => upsert(fetchImpl, config.url, config.anonKey, await getAccessToken(),
      'zos_business_snapshots', 'user_id,source,metric_key,captured_on', rows.map((row) => ({
        user_id: session.userId, source: row.source, metric_key: row.metricKey,
        metric_value: row.value, source_updated_at: row.sourceUpdatedAt,
        captured_on: row.capturedOn, contract_version: row.contractVersion,
      }))),
    saveHealth: async (row) => upsert(fetchImpl, config.url, config.anonKey, await getAccessToken(),
      'zos_source_health', 'user_id,source', [{
        user_id: session.userId, source: row.source, state: row.state,
        last_success_at: row.lastSuccessAt, last_attempt_at: row.checkedAt,
        record_count: row.recordCount, duration_ms: row.durationMs, safe_code: row.safeCode, contract_version: row.contractVersion,
      }]),
  });

  const syncController = createSyncController({
    userId: session.userId, deviceId, transport,
    readState: () => store.load().collections,
    readSyncState: () => buildLocalSyncInput(store.load()),
    writeState: (next) => {
      const current = store.load();
      const remoteCollections = Object.fromEntries(Object.entries(next).filter(([key]) => key !== 'tombstones'));
      for (const entityType of LOCAL_ONLY_ENTITY_TYPES) {
        remoteCollections[entityType] = current.collections[entityType] || [];
      }
      store.replaceSnapshot({
        ...current,
        collections: remoteCollections,
        tombstones: Array.isArray(next.tombstones)
          ? [...next.tombstones.filter(row => !LOCAL_ONLY_ENTITY_TYPES.has(row.entity)),
              ...(current.tombstones || []).filter(row => LOCAL_ONLY_ENTITY_TYPES.has(row.entity))]
          : current.tombstones,
      });
      // Refresh the live queue before a parallel ERP response can save its
      // previous copy over decisions submitted on another device.
      if (Array.isArray(remoteCollections.decisions)) {
        onSyncedDecisions(operatingLoop.replaceSyncedDecisions(remoteCollections.decisions));
      }
    },
    loadBaseRevisions: () => store.loadBaseRevisions(),
    saveBaseRevisions: (revisions) => store.saveBaseRevisions(revisions),
    eventTarget, visibility: document, isOnline,
    onStatus: onSyncStatus,
    onConflict: onSyncConflict,
  });
  const browserWindow = document?.defaultView || eventTarget || globalThis;
  const WebSocketImpl = browserWindow?.WebSocket || globalThis.WebSocket;
  let tabs = null;
  try { tabs = browserWindow?.BroadcastChannel || globalThis.BroadcastChannel || null; }
  catch { /* Cross-tab hints are optional in restricted browser contexts. */ }
  const jarvisRemote = ownerAccessToken && config.url?.replace(/\/+$/, '') === BROWSER_SUPABASE_CONFIG.url
    ? createJarvisRemote({ owner: ownerUserId, url: config.url, anonKey: config.anonKey, token: getAccessToken,
        fetchImpl, browser: browserWindow, document, onFeed: onJarvisFeed }) : null;
  realtimeSignal = typeof WebSocketImpl === 'function'
    ? createRealtimeSyncSignal({
      userId: session.userId,
      getAccessToken,
      channelFactory: createSupabaseRealtimeChannelFactory({
        ...config,
        WebSocketImpl,
        onJarvisChange: jarvisRemote?.resume,
        clock: browserWindow,
      }),
      onSignal: (reason) => syncController.signal(reason),
      BroadcastChannelImpl: tabs,
      clock: browserWindow,
    })
    : null;

  return {
    operatingLoop, syncController, realtimeSignal, jarvisRemote, session,
    loadExecutiveTrend: async ({today,metric,signal}) => readTrend({
      base:config.url,owner:session.userId,anonKey:config.anonKey,token:await getAccessToken(),today,metric,
      request:async (endpoint,options)=>{
        const {ok,payload}=await requestPrivate(fetchImpl,endpoint,{...options,signal});
        if (!ok) throw new Error('trend_unavailable');
        return payload;
      },
    }),
    pushClient: createPushClient({ ...config, getAccessToken, fetchImpl }),
    loadIntelligence: async (options) => loadIntelligenceRows(fetchImpl, config, await getAccessToken(), options),
    loadExternalCalendar: async (options) => loadExternalCalendar(fetchImpl, config, await getAccessToken(), options),
    loadKnowledgeContextStatus: async () => loadKnowledgeContextStatus(fetchImpl, config, await getAccessToken()),
    saveKnowledgeContext: async (index) => saveKnowledgeContext(fetchImpl, config, await getAccessToken(), index),
    aiAssistant: createAiAssistantClient({ ...config, getAccessToken, fetchImpl }),
    exchangeRealtimeSdp: createRealtimeSessionExchange({ ...config, getAccessToken, fetchImpl }),
    diagnoseWanjiaSchema: async () => fetchWanjiaSchema({ ...config, accessToken: await getAccessToken(), fetchImpl }),
  };
}
