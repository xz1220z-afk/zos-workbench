const DEFAULT_INTERVAL_MS = 15 * 60_000;
const DEFAULT_FOREGROUND_STALE_MS = 5 * 60_000;
const DEFAULT_STALE_MS = 30 * 60_000;

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function normalizedResult(result = {}) {
  return {
    succeeded: Array.isArray(result.succeeded) ? result.succeeded.slice() : [],
    failed: Array.isArray(result.failed) ? result.failed.map((item) => ({
      source: String(item?.source || 'unknown'),
      safeCode: String(item?.safeCode || 'refresh_failed'),
    })) : [],
  };
}

export function createAutoRefreshController({
  refreshAll,
  eventTarget = globalThis,
  visibility = globalThis.document,
  clock = globalThis,
  intervalMs = DEFAULT_INTERVAL_MS,
  foregroundStaleMs = DEFAULT_FOREGROUND_STALE_MS,
  staleMs = DEFAULT_STALE_MS,
  jitterMs = 30_000,
  random = Math.random,
  now = () => Date.now(),
  isOnline = () => globalThis.navigator?.onLine !== false,
  checkConnection,
  onStatus = () => {},
} = {}) {
  if (typeof refreshAll !== 'function') throw new Error('refreshAll is required');

  let started = false;
  let timer = null;
  let active = null;
  let lastSuccessMs = null;
  let connectionChanged = false;
  let offlineSignal = 0;
  let generation = 0;
  let status = {
    phase: 'idle', reason: null, lastAttemptAt: null, lastSuccessAt: null,
    succeeded: [], failed: [],
  };

  function publish(patch) {
    status = { ...status, ...patch };
    onStatus(clone(status));
  }

  function intervalDelay() {
    const jitter = Math.max(0, Number(jitterMs) || 0);
    return Math.max(0, intervalMs + (jitter ? Math.floor(random() * jitter) : 0));
  }

  function scheduleNext() {
    if (!started) return;
    if (timer != null) clock.clearTimeout(timer);
    const scheduledGeneration = generation;
    timer = clock.setTimeout(async () => {
      if (scheduledGeneration !== generation) return;
      timer = null;
      if (visibility?.visibilityState !== 'hidden') {
        try { await refresh('interval'); } catch { /* status already contains the safe failure */ }
      }
      if (scheduledGeneration === generation) scheduleNext();
    }, intervalDelay());
  }

  function refresh(reason = 'manual') {
    if (active) return active;
    const requestedGeneration = generation;
    let confirmed = false;
    let checkedSignal;
    async function recheckOfflineSignal() {
      // An offline event during an in-flight read must neither disappear nor
      // supersede a working endpoint solely on the browser's network hint.
      checkedSignal = offlineSignal;
      if (visibility?.visibilityState === 'hidden') return false;
      try { return Boolean(await checkConnection()); } catch { return false; }
    }
    active = Promise.resolve()
      .then(async () => {
        if (requestedGeneration !== generation) return clone(status);
        connectionChanged = false;
        checkedSignal = offlineSignal;
        const reachable = checkConnection ? await checkConnection() : isOnline();
        if (requestedGeneration !== generation) return clone(status);
        if (!reachable) {
          publish({ phase: 'offline', reason, succeeded: [], failed: [] });
          return clone(status);
        }
        confirmed = Boolean(checkConnection);
        publish({ phase: 'refreshing', reason, lastAttemptAt: new Date(now()).toISOString() });
        const raw = await refreshAll(reason);
        if (requestedGeneration !== generation) return clone(status);
        if (checkConnection && checkedSignal !== offlineSignal) {
          confirmed = await recheckOfflineSignal();
          if (requestedGeneration !== generation) return clone(status);
        }
        if (checkConnection ? !confirmed : !isOnline()) {
          publish({ phase: 'offline', reason, succeeded: [], failed: [] });
          return clone(status);
        }
        const result = normalizedResult(raw || {});
        if (!result.succeeded.length && !result.failed.length) {
          result.failed.push({ source: 'all', safeCode: 'refresh_failed' });
        }
        if (result.succeeded.length && !result.failed.length) {
          lastSuccessMs = now();
        }
        publish({
          phase: result.failed.length ? 'partial' : 'idle', lastCompletedAt: new Date(now()).toISOString(),
          reason,
          lastSuccessAt: lastSuccessMs != null ? new Date(lastSuccessMs).toISOString() : status.lastSuccessAt,
          succeeded: result.succeeded,
          failed: result.failed,
        });
        return clone(status);
      })
      .catch(async () => {
        if (requestedGeneration !== generation) return clone(status);
        let reachable = confirmed || isOnline();
        if (checkConnection && checkedSignal !== offlineSignal) {
          reachable = await recheckOfflineSignal();
          if (requestedGeneration !== generation) return clone(status);
        }
        publish({
          phase: reachable ? 'partial' : 'offline', reason, succeeded: [], lastCompletedAt: new Date(now()).toISOString(),
          failed: [{ source: 'all', safeCode: 'refresh_failed' }],
        });
        throw new Error('refresh_failed');
      })
      .finally(() => {
        if (requestedGeneration !== generation) return;
        active = null;
        // An online event can race a probe that was already failing.
        if (started && connectionChanged && visibility?.visibilityState !== 'hidden') {
          connectionChanged = false;
          if (status.phase !== 'idle') refresh('online').catch(() => {});
        }
      });
    return active;
  }

  const offlineHandler = () => {
    offlineSignal += 1;
    if (visibility?.visibilityState === 'hidden') connectionChanged = true;
    if (checkConnection && visibility?.visibilityState !== 'hidden') {
      refresh('offline-signal').catch(() => {});
    } else if (!checkConnection) {
      publish({ phase: 'offline', reason: 'offline' });
    }
  };
  const onlineHandler = () => {
    connectionChanged = true;
    if (visibility?.visibilityState !== 'hidden') refresh('online').catch(() => {});
  };
  const visibilityHandler = () => {
    if (visibility?.visibilityState !== 'visible') return;
    if (connectionChanged || status.phase === 'offline' || lastSuccessMs == null || now() - lastSuccessMs >= foregroundStaleMs) {
      refresh('visibility').catch(() => {});
    }
  };

  const pageRestored = (event) => {
    if (event.persisted) visibilityHandler();
  };

  function start() {
    if (started) return;
    started = true;
    eventTarget?.addEventListener?.('online', onlineHandler);
    eventTarget?.addEventListener?.('offline', offlineHandler);
    eventTarget?.addEventListener?.('pageshow', pageRestored);
    visibility?.addEventListener?.('visibilitychange', visibilityHandler);
    scheduleNext();
  }

  function stop() {
    if (!started && !active) return;
    started = false;
    generation += 1;
    active = null;
    connectionChanged = false;
    if (status.phase === 'refreshing') status = { ...status, phase: 'idle', reason: null };
    eventTarget?.removeEventListener?.('online', onlineHandler);
    eventTarget?.removeEventListener?.('offline', offlineHandler);
    eventTarget?.removeEventListener?.('pageshow', pageRestored);
    visibility?.removeEventListener?.('visibilitychange', visibilityHandler);
    if (timer != null) clock.clearTimeout(timer);
    timer = null;
  }

  function getStatus() {
    if (status.phase === 'idle' && lastSuccessMs != null && now() - lastSuccessMs >= staleMs) {
      return clone({ ...status, phase: 'stale' });
    }
    return clone(status);
  }

  return { start, stop, refresh, getStatus };
}
