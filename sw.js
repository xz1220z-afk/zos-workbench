const CACHE_NAME = 'zos-workbench-v2.15.2';
// Generated from the complete shell and this worker. Refresh with
// node scripts/build-pwa.mjs --write after editing a browser asset.
const SHELL_SHA256 = '6d4629df3b59d9fbfdfc4513b098429c61665614efb7f12633ae4920109658ad';
const BUILD_ID = '051b52d2e11f135ebab3733bebecaac86f2b8d1dc97efa339b5a1f5f1da17ad5';
const RELEASE_CACHE = CACHE_NAME + '-' + BUILD_ID;
// Resolve from the service worker scope so the PWA works both at a domain root
// and from a GitHub Pages project path such as /zos-workbench/.
const SHELL_PATHS = [
  './',
  'index.html',
  'manifest.json',
  'assets/app.css?v=2.15.2',
  'assets/sections.css?v=2.15.2',
  'assets/midnight.css?v=2.15.2',
  'assets/phosphor.css?v=2.15.2',
  'assets/midnight.png',
  'src/midnight.mjs',
  'assets/studio.css?v=2.15.2',
  'assets/studio-alerts.css?v=2.15.2',
  'assets/studio-runs.css?v=2.15.2',
  'assets/executive.css?v=2.15.2',
  'assets/daylight.css?v=2.15.2',
  'src/app/appearance.mjs',
  'src/app/executive-facts.mjs',
  'src/app/executive-report.mjs',
  'src/app/executive-trends.mjs',
  'src/app/executive-view.mjs',
  'src/app/executive-panel.mjs',
  'src/app/studio-layout.mjs',
  'src/app/studio-home.mjs',
  'src/app/studio-brief.mjs',
  'src/app/studio-runs.mjs',
  'src/app/live-panel.mjs',
  'src/app/live-monitor.mjs',
  'src/app/remote-status-client.mjs',
  'assets/live-panel.css?v=2.15.2',
  'assets/live-summary.css?v=2.15.2',
  'src/app/studio-alerts.mjs',

  'src/data-model.mjs',
  'src/legacy-app.mjs',
  'src/app.mjs',
  'src/business-data-client.mjs',
  'src/supabase-auth.mjs',
  'src/supabase-transport.mjs',
  'src/sync-engine.mjs',
  'src/risk-detector.mjs',
  'src/wanjia-data.mjs',
  'src/huahuo-data.mjs',
  'src/app/router.mjs',
  'src/app/browser-runtime.mjs',
  'src/app/business-data-cache.mjs',
  'src/app/ai-assistant-client.mjs',
  'src/app/ai-error-messages.mjs',
  'src/app/weather-center.mjs',
  'src/app/homepage-presence.mjs',
  'src/knowledge-context-index.mjs',
  'src/app/state-store.mjs',
  'src/app/settings-sync-bridge.mjs',
  'src/app/sync-controller.mjs',
  'src/app/auto-refresh-controller.mjs',
  'src/app/company-operating-contract.mjs',
  'src/app/company-cockpit.mjs',
  'src/app/priority-engine.mjs',
  'src/app/reminder-center.mjs',
  'src/app/daily-digest.mjs',
  'src/app/push-notifications.mjs',
  'src/app/reliability-center.mjs',
  'src/app/data-durability.mjs',
  'src/app/snapshot-repository.mjs',
  'src/app/sensitive-fields.mjs',
  'src/app/company-agent-hub.mjs',
  'src/app/content-growth.mjs',
  'src/app/knowledge-workspace.mjs',
  'src/app/social-insight-center.mjs',
  'src/app/agent-workbench.mjs',
  'src/app/jarvis-live.mjs',
  'src/app/jarvis-remote.mjs',
  'src/app/jarvis-remote-view.mjs',
  'src/app/mobile-agent-directory.mjs',
  'src/app/agent-os-center.mjs',
  'src/app/agent-os-index-contract.mjs',
  'src/app/agent-task-context.mjs',
  'src/app/ai-command-center.mjs',
  'src/app/ai-office.mjs',
  'src/app/execution-ledger.mjs',
  'src/app/continuity-engine.mjs',
  'src/app/intent-router.mjs',
  'src/app/controlled-execution.mjs',
  'src/app/voice-input.mjs',
  'src/app/voice-turn.mjs',
  'src/app/realtime-voice.mjs',
  'src/app/auth-gate.mjs',
  'src/app/authenticated-bootstrap.mjs',
  'src/app/owner-session-client.mjs',
  'src/app/realtime-sync-signal.mjs',
  'src/app/supabase-realtime-channel.mjs',
  'src/app/ics-calendar.mjs',
  'src/app/source-evidence.mjs',
  'src/app/operating-loop.mjs',
  'src/app/decision-center.mjs',
  'src/app/targets.mjs',
  'src/app/source-health.mjs',
  'src/app/daily-brief.mjs',
  'src/app/feishu-approvals.mjs',
  'src/app/monitoring.mjs',
  'src/app/intelligence-center.mjs',
  'src/app/morning-brief.mjs',
  'src/app/operating-relevance.mjs',
  'src/app/industry-digest.mjs',
  'src/app/intelligence-explainer.mjs',
  'src/app/navigation-preferences.mjs',
  'src/app/mobile-navigation.mjs',
  'src/app/calendar-center.mjs',
  'src/app/calendar-range.mjs',
  'src/app/calendar-event.mjs',
  'src/app/calendar-selection.mjs',
  'src/app/calendar-recurrence.mjs',
  'src/app/important-dates.mjs',
  'src/app/task-center.mjs',
  'src/app/focus-center.mjs',
  'src/app/countdown-center.mjs',
  'src/app/availability-center.mjs',
  'src/app/merchant-center.mjs',
  'src/app/wanjia-ops-center.mjs',
  'src/app/wanjia-ops-navigation.mjs',
  'src/app/wanjia-history.mjs',
  'src/app/search-center.mjs',
  'src/app/life-os.mjs',
  'src/app/ritual-calendar.mjs',
  'src/app/private-date-import.mjs',
  'src/app/relation-center.mjs',
  'src/app/review-center.mjs',
  'src/app/value-utils.mjs',
  'src/app/views/view-utils.mjs',
  'src/app/views/dashboard-view.mjs',
  'src/app/views/decision-view.mjs',
  'src/app/views/targets-view.mjs',
  'src/app/views/health-view.mjs',
  'src/app/views/business-view.mjs',
  'src/app/mobile-dashboard.mjs',
  'src/app/views/mobile-view.mjs',
  'src/app/views/intelligence-view.mjs',
  'src/app/views/calendar-view.mjs',
  'src/app/views/life-view.mjs',
  'src/app/views/search-view.mjs',
  'src/app/views/lingli-view.mjs',
  'src/app/views/company-cockpit-view.mjs',
  'src/app/views/relation-view.mjs',
  'src/app/views/review-view.mjs',
  'src/app/views/task-view.mjs',
  'src/app/views/focus-view.mjs',
  'src/app/views/today-execution-view.mjs',
  'src/app/views/availability-view.mjs',
  'src/app/views/merchant-view.mjs',
  'src/app/views/wanjia-ops-view.mjs',
  'src/app/views/content-growth-view.mjs',
  'src/app/views/knowledge-workspace-view.mjs',
  'src/app/views/social-insights-view.mjs',
  'src/app/views/agent-workbench-view.mjs',
  'src/app/views/ai-command-view.mjs',
  'src/app/views/mobile-command-sheet.mjs',
  'src/app/views/login-view.mjs',
  'icons/icon-192x192.png',
  'icons/icon-512x512.png',
  'icons/icon-maskable-512x512.png',
  'icons/apple-touch-icon.png'
].map(function(asset) {
  return asset.endsWith('.mjs') ? `${asset}?v=2.15.2` : asset;
});
const ASSETS_TO_CACHE = SHELL_PATHS.map(path => new URL(path, self.registration.scope).href);

const HOME_URL = new URL('./', self.registration.scope).href;
const INDEX_URL = new URL('index.html', self.registration.scope).href;
const SHELL_VERSION = CACHE_NAME.slice('zos-workbench-v'.length);

// During a rolling deployment the network may already serve the next release.
// Only the exact installed release can become the offline shell.
async function validShell(response, allowNewer = false) {
  if (!response || response.status !== 200 || response.redirected ||
      !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') || '')) return false;
  const html = await response.clone().text();
  const version = html.match(/src="src\/app\.mjs\?v=(\d+\.\d+\.\d+)"/)?.[1];
  if (!version || !html.includes('id="zosAppRoot"') || !html.includes('id="zosLoginRoot"') ||
      !html.includes('src="src/legacy-app.mjs?v=' + version + '"') ||
      !html.includes('href="assets/app.css?v=' + version + '"')) return false;
  if (version === SHELL_VERSION) return true;
  if (!allowNewer) return false;
  const current = SHELL_VERSION.split('.').map(Number);
  const difference = version.split('.').map((part, i) => Number(part) - current[i]);
  return difference.find(value => value !== 0) > 0;
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function installShell() {
  // An interrupted deployment can still return 200 for an older module.
  // Verify the ordered shell before changing anything in Cache Storage.
  const entries = await Promise.all(ASSETS_TO_CACHE.map(async (assetUrl, i) => {
    const response = await fetch(assetUrl, { cache: 'reload' });
    if (!response.ok || response.redirected) throw new Error(`Failed to refresh ${assetUrl}: ${response.status}`);
    const page = assetUrl === HOME_URL || assetUrl === INDEX_URL;
    if (page ? !(await validShell(response)) : /^text\/html/i.test(response.headers.get('content-type') || '')) {
      throw new Error('Invalid app shell asset: ' + assetUrl);
    }
    const hash = await sha256(await response.clone().arrayBuffer());
    return { assetUrl, response, fingerprint: [SHELL_PATHS[i], hash] };
  }));
  const manifest = JSON.stringify(entries.map(entry => entry.fingerprint));
  if (await sha256(new TextEncoder().encode(manifest)) !== SHELL_SHA256) {
    throw new Error('PWA shell fingerprint mismatch');
  }
  const existed = await caches.has(RELEASE_CACHE);
  const cache = await caches.open(RELEASE_CACHE);
  try {
    const results = await Promise.allSettled(entries.map(({assetUrl, response}) => cache.put(assetUrl, response)));
    const failed = results.find(entry => entry.status === 'rejected');
    if (failed) throw failed.reason;
    await self.skipWaiting();
  } catch (error) {
    if (!existed) await caches.delete(RELEASE_CACHE).catch(() => {});
    throw error;
  }
}

self.addEventListener('install', event => event.waitUntil(installShell()));

// Activate: clean old caches
self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys()
      .then(function(cacheNames) {
        return Promise.all(
          cacheNames.filter(function(name) {
            return /^zos-workbench-v\d+\.\d+\.\d+(?:-[a-f0-9]{64})?$/.test(name) && name !== RELEASE_CACHE;
          }).map(function(name) {
            return caches.delete(name);
          })
        );
      })
      .then(function() {
        return self.clients.claim();
      })
  );
});

// Only installation writes public assets. In particular, never store a
// navigation URL containing a login code, or an arbitrary same-origin response.
async function loadPage(request) {
  try {
    const options = { cache: 'no-store' };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) options.signal = AbortSignal.timeout(8000);
    const response = await fetch(request, options);
    if (await validShell(response, true)) return response;
  } catch { /* Offline or the network timed out. */ }
  try {
    const cache = await caches.open(RELEASE_CACHE);
    for (const entry of [INDEX_URL, HOME_URL]) {
      const cached = await cache.match(entry);
      if (await validShell(cached)) return cached;
    }
  } catch { /* Browser storage can be unavailable in private mode. */ }
  return offlineResponse();
}

async function loadAsset(request) {
  try {
    const cache = await caches.open(RELEASE_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
  } catch { /* Fall through to the network. */ }
  return fetch(request, { cache: 'no-store' });
}

self.addEventListener('fetch', function(event) {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      request.headers.has('authorization') || request.headers.has('range')) return;
  const entry = url.origin + url.pathname;
  if (entry === HOME_URL || entry === INDEX_URL) {
    event.respondWith(loadPage(request));
  } else if (ASSETS_TO_CACHE.includes(url.href)) {
    event.respondWith(loadAsset(request));
  }
});

// Message handling for skip-waiting
self.addEventListener('message', function(event) {
  if (event.data?.type === 'zos-check-version') {
    event.source?.postMessage({ type: 'zos-shell-version', version: SHELL_VERSION });
    return;
  }
  if (event.data && event.data.type === 'skip-waiting') {
    self.skipWaiting();
  }
});

self.addEventListener('push', function(event) {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  const title = typeof payload.title === 'string' ? payload.title.slice(0, 80) : 'ZOS 提醒';
  const body = typeof payload.body === 'string' ? payload.body.slice(0, 160) : '有一项安排需要处理';
  const tag = typeof payload.tag === 'string' ? payload.tag.slice(0, 200) : 'zos-reminder';
  const url = typeof payload.url === 'string' ? payload.url : './#today';
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, renotify: false, icon: 'icons/icon-192x192.png', badge: 'icons/icon-192x192.png', data: { url },
  }));
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const requestedUrl = event.notification?.data?.url || './#today';
  const scopeUrl = new URL(self.registration.scope);
  const targetUrl = new URL(requestedUrl, self.registration.scope);
  const safeUrl = targetUrl.origin === scopeUrl.origin ? targetUrl.href : new URL('./#today', self.registration.scope).href;
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(windows) {
    const existing = windows.find(function(client) { return new URL(client.url).origin === scopeUrl.origin; });
    if (existing) return existing.navigate(safeUrl).then(function() { return existing.focus(); });
    return clients.openWindow(safeUrl);
  }));
});

function offlineResponse() {
  return new Response(
    `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>离线 · ZOS 工作台</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif; background:#07101d; color:#eef4ff; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; text-align:center; }
  .box { background:#0b1626; border:1px solid rgba(255,255,255,.08); border-radius:16px; padding:40px 32px; box-shadow:0 18px 50px rgba(0,0,0,.32); max-width:360px; width:100%; }
  .icon { width:72px; height:72px; margin:0 auto 20px; border-radius:50%; background:#14243a; display:flex; align-items:center; justify-content:center; font-size:32px; }
  h1 { font-size:18px; margin-bottom:8px; }
  p { font-size:14px; color:#9eabc0; line-height:1.6; margin-bottom:24px; }
  button { min-height:44px; padding:10px 24px; border:none; border-radius:8px; background:#c89b50; color:#07101d; font-size:14px; font-weight:700; cursor:pointer; }
</style>
</head>
<body>
<div class="box">
  <div class="icon">📡</div>
  <h1>当前处于离线状态</h1>
  <p>请检查网络连接后重试。ZOS 工作台需要联网才能获取最新数据。</p>
  <button onclick="location.reload()">刷新重试</button>
</div>
</body>
</html>`,
    {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control':'no-store' }
    }
  );
}
