// A private, read-only snapshot. Keep it out of backups, edits and the normal merge path.
export function createJarvisRemote({ owner, url, anonKey, token, fetchImpl, browser, document, onFeed }) {
  if (!owner || !url || !anonKey || !onFeed || !token) return null;
  const endpoint = new URL('/rest/v1/zos_jarvis_live', url);
  endpoint.searchParams.set('user_id', 'eq.' + owner);
  endpoint.searchParams.set('select', 'revision,generated_at,items');
  endpoint.searchParams.set('limit', '1');
  let active = false, generation = 0, prior = null, request = null, dirty = false;
  let offline = false, requestStarted = 0;
  function invalidateRequest() {
    generation++; request=null; dirty=false;
  }
  function wentOffline() {
    if (!active || offline) return;
    offline = true;
    invalidateRequest();
    if (prior && prior.state !== 'offline') {
      prior = { ...prior, state: 'offline' };
      onFeed(prior);
    }
  }
  function resume() {
    if (!active || document?.visibilityState === 'hidden') return;
    // Network flags can remain stale after a phone resumes. A real authenticated GET is authoritative.
    offline = false;
    if (request && Date.now()-requestStarted > 15000) invalidateRequest();
    return refresh();
  }
  function visibilityChanged() {
    if (document?.visibilityState === 'hidden') invalidateRequest();
    else resume();
  }
  function refresh() {
    if (!active || offline || document?.visibilityState === 'hidden') return;
    if (request) { dirty = true; return request; }
    const id = generation;
    requestStarted = Date.now();
    request = (async () => {
      try {
        const bearer = await token();
        if (!active || id !== generation) return;
        if (!bearer) { prior=null; onFeed(null); return; }
        const result = await fetchImpl(endpoint, {
          method:'GET', cache:'no-store', signal:globalThis.AbortSignal?.timeout?.(15000),
          headers:{ apikey: anonKey, Authorization:'Bearer '+bearer },
        });
        if (!active || id !== generation) return;
        if ([401,403].includes(result.status)) {
          prior = null; onFeed(null); return;
        }
        if (!result.ok) throw new Error('offline');
        const data = await result.json();
        if (!active || id !== generation) return;
        if (!Array.isArray(data)) throw new Error('wrong_response');
        if (!data.length) { prior = null; onFeed(null); return; }
        const row=data[0];
        if (!Number.isSafeInteger(row.revision) || row.revision < 1 || !Number.isFinite(Date.parse(row.generated_at))
            || !Array.isArray(row.items) || row.items.some(t=>!/^t_[0-9a-f]{8,24}$/.test(t?.id)
              || !Number.isInteger(t.version) || !Array.isArray(t.roles))) throw new Error('invalid_summary');
        if (prior && row.revision < prior.revision) return;
        if (prior?.revision === row.revision && prior.state === 'synced') return;
        prior = { state:'synced', revision:row.revision, generatedAt:row.generated_at, rows:row.items };
        onFeed(prior);
      } catch {
        if (active && id === generation) {
          if (prior) { prior = {...prior,state:'offline'}; onFeed(prior); }
          else onFeed({state:'unavailable', rows:[]});
        }
      } finally {
        if (generation === id) {
          request = null;
          if (dirty) { dirty=false; void refresh(); }
        }
      }
    })();
    return request;
  }
  function listen(method) {
    browser?.[method]?.('offline',wentOffline);
    for (const event of ['online','pageshow','focus']) browser?.[method]?.(event,resume);
    document?.[method]?.('visibilitychange',visibilityChanged);
  }
  return {
    start(){ if (!active) {active=true;offline=false;listen('addEventListener');return refresh();} },
    refresh, resume,
    stop(){ active=false;generation++;listen('removeEventListener');prior=request=null;dirty=false;onFeed(null); }
  };
}
