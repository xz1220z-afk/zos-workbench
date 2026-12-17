function required(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function socketUrl(baseUrl, anonKey) {
  const url = new URL('/realtime/v1/websocket', `${String(baseUrl).replace(/\/$/, '')}/`);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('apikey', anonKey);
  url.searchParams.set('vsn', '1.0.0');
  return url.toString();
}

export function createSupabaseRealtimeChannelFactory({
  url,
  anonKey,
  WebSocketImpl = globalThis.WebSocket,
  clock = globalThis,
  onJarvisChange,
  reconnectDelays = [1_000, 3_000, 10_000, 30_000],
} = {}) {
  required(url, 'url');
  required(anonKey, 'anonKey');
  required(WebSocketImpl, 'WebSocketImpl');

  return ({ userId, filter, accessToken, onChange = () => {}, onStatus = () => {} } = {}) => {
    required(userId, 'userId');
    required(filter, 'filter');
    required(accessToken, 'accessToken');
    let socket = null;
    let token = accessToken;
    let stopped = true;
    let heartbeat = null;
    let reconnect = null;
    let reconnectAttempt = 0;
    let reference = 0;
    let reconnectActive = null;
    let combinedFailures = 0;
    let recordsOnly = false;
    const topic = 'realtime:public:zos_records';

    function nextRef() { reference += 1; return String(reference); }
    function send(event, payload = {}, targetTopic = topic) {
      if (!socket || socket.readyState !== 1) return false;
      const ref = nextRef();
      try { socket.send(JSON.stringify({ topic: targetTopic, event, payload, ref })); }
      catch { return false; }
      return ref;
    }
    function clearTimers() {
      if (heartbeat != null) clock.clearInterval?.(heartbeat);
      if (reconnect != null) clock.clearTimeout?.(reconnect);
      heartbeat = null;
      reconnect = null;
    }
    function scheduleReconnect() {
      if (stopped || reconnect != null) return;
      const delay = reconnectDelays[Math.min(reconnectAttempt, reconnectDelays.length - 1)];
      reconnectAttempt += 1;
      onStatus({ phase: 'reconnecting', safeCode: null });
      if (stopped) return;
      const attempt = clock.setTimeout?.(() => {
        if (stopped || reconnect !== attempt) return;
        reconnect = null;
        connect();
      }, delay);
      reconnect = attempt;
    }
    function connect() {
      if (stopped) return;
      onStatus({ phase: 'connecting', safeCode: null });
      if (stopped) return;
      const current = new WebSocketImpl(socketUrl(url, anonKey));
      socket = current;
      let joinRef = null;
      let joined = false;
      const requestJarvis = Boolean(onJarvisChange) && !recordsOnly;
      let jarvisJoined = false;
      let heartbeatRef = null;
      function reconnectChannel(safeCode, detail) {
        if (stopped || socket !== current) return;
        if (requestJarvis && safeCode === 'realtime_subscription_failed') {
          const reason = [detail?.response?.reason, detail?.message, detail?.reason, detail?.table];
          if (++combinedFailures >= 2 || reason.some(value =>
            typeof value === 'string' && value.includes('zos_jarvis_live'))) recordsOnly = true;
        }
        socket = null;
        reconnectActive = null;
        clearTimers();
        if (safeCode) {
          onStatus({ phase: 'attention', safeCode });
          try { current.close(1000, 'resubscribe'); } catch { /* Already closed. */ }
        }
        scheduleReconnect();
      }
      reconnectActive = reconnectChannel;
      current.addEventListener('open', () => {
        if (stopped || socket !== current) return;
        joinRef = send('phx_join', {
          config: {
            broadcast: { ack: false, self: false },
            presence: { enabled: false },
            postgres_changes: [
              { event: '*', schema: 'public', table: 'zos_records', filter },
              ...(requestJarvis ? [{ event:'*',schema:'public',table:'zos_jarvis_live',filter }] : []),
            ],
          },
          access_token: token,
        });
        if (!joinRef) reconnectChannel('realtime_subscription_failed');
      });
      // Reuse the one heartbeat to bound handshake, subscription and half-open socket waits.
      heartbeat = clock.setInterval?.(() => {
        if (stopped || socket !== current) return;
        if (current.readyState !== 1 || heartbeatRef !== null) {
          reconnectChannel('realtime_connection_failed');
          return;
        }
        if (!joined) {
          reconnectChannel('realtime_subscription_failed');
          return;
        }
        heartbeatRef = send('heartbeat', {}, 'phoenix');
        if (!heartbeatRef) reconnectChannel('realtime_connection_failed');
      }, 25_000);
      current.addEventListener('message', (event) => {
        if (stopped || socket !== current) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message?.topic === 'phoenix' && message.event === 'phx_reply'
            && heartbeatRef !== null && String(message.ref) === heartbeatRef) {
          if (message.payload?.status === 'ok') {
            heartbeatRef = null;
            if (joined && jarvisJoined) combinedFailures = 0;
          }
          else reconnectChannel('realtime_connection_failed');
          return;
        }
        if (message?.topic !== topic) return;
        if (message.event === 'phx_error' || message.event === 'phx_close'
            || (message.event === 'system' && message.payload?.status === 'error')) {
          reconnectChannel('realtime_subscription_failed', message.payload);
          return;
        }
        if (!joined && joinRef && message.event === 'phx_reply' && String(message.ref) === joinRef) {
          if (message.payload?.status === 'ok') {
            // Older replies omit the list. When supplied, the owner filter
            // and required table must match before we accept a subscription.
            const ack = message.payload.response?.postgres_changes;
            const accepted = table => ack === undefined || (Array.isArray(ack) && ack.some(row =>
              row?.table === table && row.schema === 'public' && row.filter === filter && row.event === '*'));
            if (!accepted('zos_records')) {
              reconnectChannel('realtime_subscription_failed', message.payload);
              return;
            }
            joined = true;
            jarvisJoined = requestJarvis && accepted('zos_jarvis_live');
            const limited = Boolean(onJarvisChange) && !jarvisJoined;
            // Stay on this records-only connection. Try the optional table
            // again at the next real reconnect, without bouncing the socket.
            if (limited) {
              recordsOnly = false;
              combinedFailures = 1;
            }
            reconnectAttempt = 0;
            onStatus({ phase: 'connected', safeCode: limited ? 'jarvis_realtime_unavailable' : null });
            if (jarvisJoined && !stopped && socket === current) onJarvisChange();
          } else {
            reconnectChannel('realtime_subscription_failed', message.payload);
          }
          return;
        }
        if (!joined || message.event !== 'postgres_changes') return;
        const table = message.payload?.data?.table || message.payload?.table;
        if (table === 'zos_jarvis_live') {
          if (jarvisJoined) onJarvisChange();
          return;
        }
        if (table && table !== 'zos_records') return;
        const eventType = String(message?.payload?.data?.type || message?.payload?.type || 'CHANGE').toUpperCase();
        onChange({ eventType });
      });
      current.addEventListener('error', () => reconnectChannel('realtime_connection_failed'));
      current.addEventListener('close', () => reconnectChannel());
    }

    return {
      start() {
        if (!stopped) return;
        stopped = false;
        recordsOnly = false;
        combinedFailures = 0;
        reconnectAttempt = 0;
        connect();
      },
      async setAccessToken(nextToken) {
        required(nextToken, 'accessToken');
        if (nextToken === token) return;
        token = nextToken;
        if (socket?.readyState === 1 && !send('access_token', { access_token: token })) {
          reconnectActive?.('realtime_connection_failed');
        }
      },
      stop() {
        if (stopped) return;
        stopped = true;
        clearTimers();
        const current = socket;
        socket = null;
        reconnectActive = null;
        try { current?.close?.(1000, 'client stop'); } catch { /* Socket is already closed. */ }
        onStatus({ phase: 'stopped', safeCode: null });
      },
    };
  };
}
