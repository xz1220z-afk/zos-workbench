function required(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function createRealtimeSyncSignal({
  userId,
  getAccessToken,
  channelFactory,
  onSignal,
  onStatus = () => {},
  BroadcastChannelImpl,
  clock = globalThis,
  debounceMs = 120,
  instanceId = globalThis.crypto?.randomUUID?.() || `tab-${Date.now().toString(36)}`,
} = {}) {
  required(userId, 'userId');
  required(getAccessToken, 'getAccessToken');
  required(channelFactory, 'channelFactory');
  required(onSignal, 'onSignal');
  let channel = null;
  let broadcast = null;
  let timer = null;
  let started = false;
  let generation = 0;
  let currentToken = '';
  let subscriptionWarning = null;
  let status = { phase: 'idle', safeCode: null };
  const listeners = new Set();

  function publish(next) {
    status = { ...status, ...next };
    onStatus({ ...status });
    for (const listener of listeners) listener({ ...status });
  }

  function schedule(reason) {
    if (!started) return;
    if (timer != null) clock.clearTimeout?.(timer);
    const expectedGeneration = generation;
    timer = clock.setTimeout?.(async () => {
      timer = null;
      if (!started || expectedGeneration !== generation) return;
      try {
        await onSignal(reason);
        if (started && expectedGeneration === generation && status.safeCode === 'realtime_sync_failed') {
          publish({ safeCode: subscriptionWarning });
        }
      } catch {
        if (started && expectedGeneration === generation) publish({ safeCode: 'realtime_sync_failed' });
      }
    }, debounceMs);
  }

  function dropBroadcast() {
    const old = broadcast;
    broadcast = null;
    try { if (old) old.onmessage = null; } catch { /* Optional cross-tab signal. */ }
    try { old?.close?.(); } catch { /* Restricted browser context. */ }
  }

  function databaseChange() {
    if (!started) return;
    schedule('realtime-signal');
    try { broadcast?.postMessage?.({ type: 'zos-records-changed', source: instanceId }); }
    catch { dropBroadcast(); }
  }

  function stop() {
    if (!started && !channel && !broadcast) return;
    started = false;
    generation += 1;
    if (timer != null) clock.clearTimeout?.(timer);
    timer = null;
    channel?.stop?.();
    channel = null;
    dropBroadcast();
    currentToken = '';
    subscriptionWarning = null;
    publish({ phase: 'stopped', safeCode: null });
  }

  return {
    async start() {
      if (started) return;
      const attempt = ++generation;
      started = true;
      const isCurrent = () => started && attempt === generation;
      try {
        const token = await getAccessToken();
        if (!isCurrent()) return;
        if (!token) throw new Error('authentication_required');
        currentToken = token;
        try {
          const TabChannel = BroadcastChannelImpl === undefined ? globalThis.BroadcastChannel : BroadcastChannelImpl;
          if (typeof TabChannel === 'function') {
            const tab = new TabChannel(`zos-records:${userId}`);
            broadcast = tab;
            tab.onmessage = (event) => {
              const message = event?.data;
              if (!isCurrent() || broadcast !== tab || message?.type !== 'zos-records-changed' || message.source === instanceId) return;
              schedule('realtime-tab-signal');
            };
          }
        } catch { dropBroadcast(); }
        let catchUp = false;
        channel = channelFactory({
          userId,
          filter: `user_id=eq.${userId}`,
          accessToken: token,
          onChange: () => { if (isCurrent()) databaseChange(); },
          onStatus: (next) => {
            if (!isCurrent()) return;
            if (next?.phase === 'reconnecting') catchUp = true;
            if (next?.phase === 'connected') subscriptionWarning = next.safeCode || null;
            if (catchUp && next?.phase === 'connected') {
              catchUp = false;
              // Events during a lost socket are not replayed by the channel.
              // Reconcile this tab only, without waking every connected tab.
              schedule('realtime-reconnected');
            }
            publish(next || {});
          },
        });
        await channel?.start?.();
      } catch (error) {
        if (isCurrent()) {
          stop();
          throw error;
        }
      }
    },

    async setAccessToken(token) {
      if (!token) throw new Error('authentication_required');
      if (token === currentToken) return;
      currentToken = token;
      await channel?.setAccessToken?.(token);
    },

    stop,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getStatus() { return { ...status }; },
  };
}
