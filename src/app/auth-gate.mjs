export const AUTH_STORAGE_KEYS = Object.freeze({
  session: 'zos_supabase_session',
  email: 'zos_login_email',
  lease: 'zos_owner_device_lease',
});

const SAFE_BLOCK_CODES = new Set([
  'authorization_forbidden',
  'authentication_invalid',
  'authentication_required',
  'service_not_configured',
]);

function readStored(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}

function parseStored(storage, key) {
  try {
    const value = readStored(storage, key);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function validSession(value) {
  return value
    && typeof value.accessToken === 'string' && value.accessToken.length > 0
    && typeof value.refreshToken === 'string' && value.refreshToken.length > 0
    && typeof value.userId === 'string' && value.userId.length > 0;
}

function tokenExpiresAt(token) {
  try {
    const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const { exp } = JSON.parse(atob(payload));
    return Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

function safeRemove(storage, key) {
  try { storage.removeItem(key); } catch { /* Local storage can be unavailable. */ }
}

function safeWrite(storage, key, value) {
  try { storage.setItem(key, value); } catch { /* Auth still works for this tab. */ }
}

function errorCode(error, fallback = 'authentication_invalid') {
  return SAFE_BLOCK_CODES.has(error?.code) ? error.code : fallback;
}

function temporaryNetworkFailure(error) {
  if (SAFE_BLOCK_CODES.has(error?.code) || error?.code === 'owner_session_contract_invalid') return false;
  if (error?.status) return [408, 429].includes(error.status) || error.status >= 500;
  return ['NetworkError', 'TimeoutError', 'AbortError'].includes(error?.name)
    || /^(?:network(?: error|error| failure| request failed)?|offline|failed to fetch|fetch failed|load failed|internet connection appears to be offline)\b/i.test(error?.message || '');
}

export function createAuthGate({
  auth,
  verifyOwner,
  storage,
  deviceId,
  now = () => new Date(),
  isOnline = () => true,
  checkConnection,
  onSignOut = async () => {},
  onRemoveDevice = async () => {},
} = {}) {
  if (!auth || typeof verifyOwner !== 'function' || !storage || !deviceId) {
    throw new Error('auth_gate_configuration_invalid');
  }

  const listeners = new Set();
  let currentSession = null;
  let renewal = null;
  let retryOwner = null;
  let pendingVerification = null;

  function canRecheck() {
    if (state.status !== 'blocked' || !retryOwner) return false;
    const saved = parseStored(storage, AUTH_STORAGE_KEYS.session);
    return Boolean(validSession(saved) && saved.userId === retryOwner);
  }

  function deferVerification(saved, reason, candidate = null) {
    currentSession = null;
    retryOwner = saved.userId;
    // Refresh tokens rotate. Avoid reusing the old token after a network error
    // between refresh and owner verification. Never persist an unverified result.
    if (candidate) pendingVerification = { previous: saved.refreshToken, candidate };
    return publish('blocked', { reason });
  }

  let generation = 0;
  let persisted = false;
  let state = {
    status: 'checking',
    reason: 'startup',
    rememberedEmail: readStored(storage, AUTH_STORAGE_KEYS.email) || '',
    userId: null,
    offlineReadOnly: false,
  };

  function publish(status, details = {}) {
    state = {
      status,
      reason: details.reason || '',
      rememberedEmail: readStored(storage, AUTH_STORAGE_KEYS.email) || '',
      userId: details.userId || null,
      offlineReadOnly: Boolean(details.offlineReadOnly),
    };
    for (const listener of listeners) listener({ ...state });
    return { ...state };
  }

  function beginAuthentication() {
    generation += 1;
    retryOwner = pendingVerification = null;
    publish('authenticating');
  }

  function clearVerifiedSession() {
    retryOwner = pendingVerification = null;
    generation += 1;
    renewal = null;
    currentSession = null;
    persisted = false;
    safeRemove(storage, AUTH_STORAGE_KEYS.session);
    safeRemove(storage, AUTH_STORAGE_KEYS.lease);
  }

  async function authorize(session, { email, rememberEmail = false, saved } = {}) {
    const expectedGeneration = generation;
    try {
      const result = await verifyOwner(session.accessToken);
      if (!result || result.state !== 'authorized') throw new Error('owner_session_contract_invalid');
    } catch (error) {
      if (generation !== expectedGeneration) return { ...state };
      if (saved && temporaryNetworkFailure(error)) {
        return deferVerification(saved, 'session_recheck_required', session);
      }
      clearVerifiedSession();
      return publish('blocked', { reason: errorCode(error) });
    }

    if (generation !== expectedGeneration) return { ...state };
    if (saved) {
      const latest = parseStored(storage, AUTH_STORAGE_KEYS.session);
      if (!validSession(latest) || latest.userId !== saved.userId || latest.refreshToken !== saved.refreshToken) {
        pendingVerification = retryOwner = currentSession = null;
        return publish('signed_out', { reason: 'session_expired' });
      }
    }
    pendingVerification = retryOwner = null;
    currentSession = { ...session };
    safeWrite(storage, AUTH_STORAGE_KEYS.session, JSON.stringify(currentSession));
    persisted = readStored(storage, AUTH_STORAGE_KEYS.session) != null;
    safeWrite(storage, AUTH_STORAGE_KEYS.lease, JSON.stringify({
      userId: session.userId,
      deviceId,
      verifiedAt: now().toISOString(),
    }));
    if (email) {
      if (rememberEmail) safeWrite(storage, AUTH_STORAGE_KEYS.email, email);
      else safeRemove(storage, AUTH_STORAGE_KEYS.email);
    }
    return publish('authorized', { userId: session.userId });
  }

  function withSessionLock(userId, action) {
    const locks = globalThis.navigator?.locks;
    return locks?.request ? locks.request(`zos-session-renew:${userId}`, action) : action();
  }

  async function getAccessToken() {
    if (!currentSession) throw new Error('authentication_required');
    const stored = parseStored(storage, AUTH_STORAGE_KEYS.session);
    if (persisted && (!validSession(stored) || stored.userId !== currentSession.userId)) {
      generation += 1;
      renewal = null;
      currentSession = null;
      publish('signed_out', { reason: 'session_expired' });
      throw new Error('authentication_required');
    }
    if (renewal) return renewal;
    const previous = currentSession;
    const expiresAt = tokenExpiresAt(previous.accessToken);
    const changedInAnotherTab = validSession(stored) && stored.userId === previous.userId
      && stored.refreshToken !== previous.refreshToken;
    if (!changedInAnotherTab && (!expiresAt || expiresAt - now().getTime() > 60_000)) return previous.accessToken;
    const expectedGeneration = generation;
    if (!isOnline() && !(checkConnection && await checkConnection())) {
      if (expiresAt && expiresAt <= now().getTime()) throw new Error('offline_verification_required');
      return previous.accessToken;
    }
    if (generation !== expectedGeneration) throw new Error('authentication_required');
    if (renewal) return renewal;
    async function renew() {
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      const latest = parseStored(storage, AUTH_STORAGE_KEYS.session);
      if (persisted && (!validSession(latest) || latest.userId !== previous.userId)) {
        throw new Error('session_revoked');
      }
      const adopted = validSession(latest) && latest.userId === previous.userId
        && latest.refreshToken !== previous.refreshToken;
      const candidate = pendingVerification?.previous === previous.refreshToken
        && pendingVerification?.candidate?.userId === previous.userId ? pendingVerification.candidate : null;
      const next = adopted && tokenExpiresAt(latest.accessToken) > now().getTime() + 60_000
        ? latest : !adopted && candidate ? candidate
          : await auth.refreshSession(adopted ? latest.refreshToken : previous.refreshToken);
      if (!validSession(next) || next.userId !== previous.userId) throw new Error('session_revoked');
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      let result;
      try { result = await verifyOwner(next.accessToken); }
      catch (error) {
        if (persisted && generation === expectedGeneration && temporaryNetworkFailure(error)) {
          pendingVerification = { previous: latest.refreshToken, candidate: next };
        }
        throw error;
      }
      if (result?.state !== 'authorized') throw new Error('session_revoked');
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      const stillStored = parseStored(storage, AUTH_STORAGE_KEYS.session);
      if (persisted && (!validSession(stillStored) || stillStored.userId !== previous.userId)) {
        throw new Error('session_revoked');
      }
      pendingVerification = null;
      currentSession = { ...next };
      safeWrite(storage, AUTH_STORAGE_KEYS.session, JSON.stringify(currentSession));
      return next.accessToken;
    }

    const work = Promise.resolve().then(() => withSessionLock(previous.userId, renew)).catch((error) => {
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      const rejected = error?.code === 'authorization_forbidden' || error?.code === 'authentication_required'
        || error?.code === 'authentication_invalid' || error?.message === 'session_revoked'
        || [400, 401, 403].includes(error?.status);
      if (!rejected && expiresAt > now().getTime()) return previous.accessToken;
      if (rejected) clearVerifiedSession();
      else {
        currentSession = null;
        generation += 1;
        retryOwner = persisted && temporaryNetworkFailure(error) ? previous.userId : null;
      }
      publish(rejected ? 'signed_out' : 'blocked', { reason: rejected ? 'session_expired' : 'session_recheck_required' });
      throw new Error('authentication_required');
    }).finally(() => {
      if (renewal === work) renewal = null;
    });
    renewal = work;
    return work;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    canRecheck,
    getAccessToken,
    getState() { return { ...state }; },
    getSession() { return currentSession ? { ...currentSession } : null; },

    async bootstrap() {
      publish('checking', { reason: 'startup' });
      const saved = parseStored(storage, AUTH_STORAGE_KEYS.session);
      if (!validSession(saved)) {
        clearVerifiedSession();
        return publish('signed_out', { reason: 'session_missing' });
      }

      const expectedGeneration = generation;
      retryOwner = null;
      let reachable = isOnline();
      if (!reachable && checkConnection) {
        try { reachable = await checkConnection(); } catch { reachable = false; }
      }
      if (generation !== expectedGeneration) return { ...state };
      if (!reachable) {
        return deferVerification(saved, 'offline_verification_required');
      }

      try {
        return await withSessionLock(saved.userId, async () => {
          if (generation !== expectedGeneration) return { ...state };
          const latest = parseStored(storage, AUTH_STORAGE_KEYS.session);
          if (!validSession(latest) || latest.userId !== saved.userId) {
            return publish('signed_out', { reason: 'session_expired' });
          }
          const pending = pendingVerification;
          if (pending && pending.previous === latest.refreshToken && pending.candidate.userId === latest.userId
              && (tokenExpiresAt(pending.candidate.accessToken) ?? Infinity) > now().getTime()) {
            return authorize(pending.candidate, { saved: latest });
          }
          pendingVerification = null;
          const refreshed = latest.refreshToken === saved.refreshToken
            ? await auth.refreshSession(saved.refreshToken) : latest;
          if (generation !== expectedGeneration) return { ...state };
          if (!validSession(refreshed) || refreshed.userId !== saved.userId) throw new Error('session_refresh_invalid');
          return authorize(refreshed, { saved: latest });
        });
      } catch (error) {
        if (generation !== expectedGeneration) return { ...state };
        if ([400, 401, 403].includes(error?.status) || error?.message === 'session_refresh_invalid') {
          clearVerifiedSession();
          return publish('signed_out', { reason: 'session_expired' });
        }
        if (temporaryNetworkFailure(error)) return deferVerification(saved, 'session_recheck_required');
        return publish('blocked', { reason: 'session_recheck_required' });
      }
    },

    async signInWithPassword(email, password, rememberEmail = false) {
      beginAuthentication();
      try {
        const session = await auth.signInWithPassword(email, password);
        return await authorize(session, { email, rememberEmail });
      } catch (error) {
        clearVerifiedSession();
        return publish('blocked', { reason: errorCode(error) });
      }
    },

    async requestOtp(email) {
      beginAuthentication();
      try {
        await auth.requestOtp(email);
        return publish('signed_out', { reason: 'otp_sent' });
      } catch {
        return publish('blocked', { reason: 'authentication_invalid' });
      }
    },

    async verifyOtp(email, token, rememberEmail = false) {
      beginAuthentication();
      try {
        const session = await auth.verifyOtp(email, token);
        return await authorize(session, { email, rememberEmail });
      } catch (error) {
        clearVerifiedSession();
        return publish('blocked', { reason: errorCode(error) });
      }
    },

    async consumeMagicLink(fragment, email = '', rememberEmail = false) {
      beginAuthentication();
      try {
        const session = await auth.consumeMagicLink(fragment);
        return await authorize(session, { email, rememberEmail });
      } catch (error) {
        clearVerifiedSession();
        return publish('blocked', { reason: errorCode(error) });
      }
    },

    async signOut() {
      clearVerifiedSession();
      await onSignOut();
      return publish('signed_out', { reason: 'signed_out' });
    },

    async removeDevice() {
      clearVerifiedSession();
      safeRemove(storage, AUTH_STORAGE_KEYS.email);
      await onRemoveDevice();
      return publish('signed_out', { reason: 'device_removed' });
    },
  };
}
