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
    const topic = 'realtime:public:zos_records';

    function nextRef() { reference += 1; return String(reference); }
    function send(event, payload = {}, targetTopic = topic) {
      if (!socket || socket.readyState !== 1) return false;
      const ref = nextRef();
      try { socket.send(JSON.stringify({ topic: targetTopic, event, payload, ref })); }
      catch (error) { if (event === 'access_token') throw error; return false; }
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
      let heartbeatRef = null;
      function reconnectChannel(safeCode) {
        if (stopped || socket !== current) return;
        socket = null;
        clearTimers();
        if (safeCode) {
          onStatus({ phase: 'attention', safeCode });
          try { current.close(1000, 'resubscribe'); } catch { /* Already closed. */ }
        }
        scheduleReconnect();
      }
      current.addEventListener('open', () => {
        if (stopped || socket !== current) return;
        joinRef = send('phx_join', {
          config: {
            broadcast: { ack: false, self: false },
            presence: { enabled: false },
            postgres_changes: [
              { event: '*', schema: 'public', table: 'zos_records', filter },
              ...(onJarvisChange ? [{ event:'*',schema:'public',table:'zos_jarvis_live',filter }] : []),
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
          if (message.payload?.status === 'ok') heartbeatRef = null;
          else reconnectChannel('realtime_connection_failed');
          return;
        }
        if (message?.topic !== topic) return;
        if (message.event === 'phx_error' || message.event === 'phx_close'
            || (message.event === 'system' && message.payload?.status === 'error')) {
          reconnectChannel('realtime_subscription_failed');
          return;
        }
        if (!joined && joinRef && message.event === 'phx_reply' && String(message.ref) === joinRef) {
          if (message.payload?.status === 'ok') {
            joined = true;
            reconnectAttempt = 0;
            onStatus({ phase: 'connected', safeCode: null });
            if (!stopped && socket === current) onJarvisChange?.();
          } else {
            reconnectChannel('realtime_subscription_failed');
          }
          return;
        }
        if (message.event !== 'postgres_changes') return;
        if (message.payload?.data?.table === 'zos_jarvis_live') { onJarvisChange?.(); return; }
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
        reconnectAttempt = 0;
        connect();
      },
      async setAccessToken(nextToken) {
        required(nextToken, 'accessToken');
        if (nextToken === token) return;
        token = nextToken;
        send('access_token', { access_token: token });
      },
      stop() {
        if (stopped) return;
        stopped = true;
        clearTimers();
        const current = socket;
        socket = null;
        try { current?.close?.(1000, 'client stop'); } catch { /* Socket is already closed. */ }
        onStatus({ phase: 'stopped', safeCode: null });
      },
    };
  };
}
