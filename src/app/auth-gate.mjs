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

function refused(error) {
  return ['authorization_forbidden', 'authentication_required', 'authentication_invalid', 'owner_session_contract_invalid'].includes(error?.code)
    || ['session_revoked', 'session_refresh_invalid'].includes(error?.message)
    || [400, 401, 403].includes(error?.status);
}

export function createAuthGate({
  auth,
  verifyOwner,
  storage,
  deviceId,
  eventTarget = globalThis,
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
  let generation = 0;
  let persisted = false;
  let retryOwner = null;
  let pendingVerification = null;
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

  function canRecheck() {
    if (state.status !== 'blocked' || !retryOwner) return false;
    const saved = parseStored(storage, AUTH_STORAGE_KEYS.session);
    return Boolean(validSession(saved) && saved.userId === retryOwner);
  }

  async function probeConnection() {
    try { return Boolean(await checkConnection?.()); } catch { return false; }
  }

  function forgetTabSession({ preserveRotation = false } = {}) {
    retryOwner = null;
    if (!preserveRotation) pendingVerification = null;
    generation += 1;
    renewal = null;
    currentSession = null;
    persisted = false;
  }

  // If a refresh token rotated just before a transient verification
  // failure, retry that candidate in memory only. Never persist or expose it
  // to the workspace until its owner has been verified.
  function pendingFor(saved) {
    const pending = pendingVerification;
    if (!pending || pending.previous !== saved?.refreshToken || pending.candidate.userId !== saved?.userId) return null;
    return pending.candidate;
  }

  function detachTab() {
    forgetTabSession();
    return publish('signed_out', { reason: 'session_expired' });
  }

  function storageChanged(event) {
    if (!currentSession || !persisted || (event.storageArea && event.storageArea !== storage)) return;
    if (event.key != null && event.key !== AUTH_STORAGE_KEYS.session) return;
    const stored = parseStored(storage, AUTH_STORAGE_KEYS.session);
    if (!validSession(stored) || stored.userId !== currentSession.userId) detachTab();
  }

  function clearVerifiedSession() {
    forgetTabSession();
    safeRemove(storage, AUTH_STORAGE_KEYS.session);
    safeRemove(storage, AUTH_STORAGE_KEYS.lease);
  }

  async function authorize(session, expectedStorage, { email, rememberEmail = false, keepLogin = true, saved = null } = {}) {
    const expectedGeneration = generation;
    try {
      if (!validSession(session)) throw new Error('session_refresh_invalid');
      const result = await verifyOwner(session.accessToken);
      if (!result || result.state !== 'authorized') throw new Error('session_revoked');
    } catch (error) {
      if (generation !== expectedGeneration) return { ...state };
      if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) return detachTab();
      if (refused(error)) {
        clearVerifiedSession();
        return publish('blocked', { reason: errorCode(error) });
      }
      // A transient owner-service failure must not erase the previous verified
      // session. The unverified response is never adopted or stored.
      if (saved && temporaryNetworkFailure(error)) {
        retryOwner = saved.userId;
        pendingVerification = { previous: saved.refreshToken, candidate: session };
      }
      return publish('blocked', { reason: errorCode(error, saved ? 'session_recheck_required' : 'login_unavailable') });
    }

    if (generation !== expectedGeneration) return { ...state };
    if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) return detachTab();
    pendingVerification = retryOwner = null;
    currentSession = { ...session };
    if (!keepLogin) {
      persisted = false;
      safeRemove(storage, AUTH_STORAGE_KEYS.session);
      safeRemove(storage, AUTH_STORAGE_KEYS.lease);
    } else {
      const raw = JSON.stringify(currentSession);
      safeWrite(storage, AUTH_STORAGE_KEYS.session, raw);
      persisted = readStored(storage, AUTH_STORAGE_KEYS.session) === raw;
      safeWrite(storage, AUTH_STORAGE_KEYS.lease, JSON.stringify({
        userId: session.userId,
        deviceId,
        verifiedAt: now().toISOString(),
      }));
    }
    if (email) {
      if (rememberEmail) safeWrite(storage, AUTH_STORAGE_KEYS.email, email);
      else safeRemove(storage, AUTH_STORAGE_KEYS.email);
    }
    return publish('authorized', { userId: session.userId });
  }

  async function signIn(exchange, email, rememberEmail, keepLogin = true) {
    forgetTabSession();
    const attempt = generation;
    const expectedStorage = readStored(storage, AUTH_STORAGE_KEYS.session);
    publish('authenticating');
    try {
      const session = await exchange();
      if (attempt !== generation) return { ...state };
      if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) return detachTab();
      return await authorize(session, expectedStorage, { email, rememberEmail, keepLogin });
    } catch (error) {
      if (attempt !== generation) return { ...state };
      if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) return detachTab();
      if (refused(error)) clearVerifiedSession();
      return publish('blocked', { reason: errorCode(error, refused(error) ? 'authentication_invalid' : 'login_unavailable') });
    }
  }

  function withSessionLock(userId, action) {
    const locks = globalThis.navigator?.locks;
    return locks?.request ? locks.request(`zos-session-renew:${userId}`, action) : action();
  }

  async function getAccessToken() {
    if (!currentSession) throw new Error('authentication_required');
    const stored = parseStored(storage, AUTH_STORAGE_KEYS.session);
    if (persisted && (!validSession(stored) || stored.userId !== currentSession.userId)) {
      detachTab();
      throw new Error('authentication_required');
    }
    if (renewal) return renewal;
    const previous = currentSession;
    const expiresAt = tokenExpiresAt(previous.accessToken);
    const changedInAnotherTab = persisted && validSession(stored) && stored.userId === previous.userId
      && stored.refreshToken !== previous.refreshToken;
    if (!changedInAnotherTab && (expiresAt == null || expiresAt - now().getTime() > 60_000)) return previous.accessToken;
    const expectedGeneration = generation;
    const reachable = isOnline() || await probeConnection();
    if (generation !== expectedGeneration) throw new Error('authentication_required');
    if (!reachable) {
      const latest = parseStored(storage, AUTH_STORAGE_KEYS.session);
      if (persisted && (!validSession(latest) || latest.userId !== previous.userId)) {
        detachTab();
        throw new Error('authentication_required');
      }
      if (expiresAt != null && expiresAt <= now().getTime()) {
        const savedOwner = persisted ? previous.userId : null;
        forgetTabSession({ preserveRotation: true });
        retryOwner = savedOwner;
        publish('blocked', { reason: 'offline_verification_required' });
        throw new Error('offline_verification_required');
      }
      return previous.accessToken;
    }
    if (renewal) return renewal;
    let expectedStorage = readStored(storage, AUTH_STORAGE_KEYS.session);
    async function renew() {
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      const latest = parseStored(storage, AUTH_STORAGE_KEYS.session);
      if (persisted && (!validSession(latest) || latest.userId !== previous.userId)) {
        detachTab();
        throw new Error('session_revoked');
      }
      expectedStorage = readStored(storage, AUTH_STORAGE_KEYS.session);
      const adopted = persisted && validSession(latest) && latest.userId === previous.userId
        && latest.refreshToken !== previous.refreshToken;
      const saved = adopted ? latest : previous;
      const candidate = pendingFor(saved) || (adopted ? saved : null);
      const next = candidate && (tokenExpiresAt(candidate.accessToken) ?? Infinity) > now().getTime() + 60_000
        ? candidate : await auth.refreshSession(candidate?.refreshToken || saved.refreshToken);
      if (!validSession(next) || next.userId !== previous.userId) throw new Error('session_revoked');
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      let result;
      try { result = await verifyOwner(next.accessToken); }
      catch (error) {
        if (generation === expectedGeneration && temporaryNetworkFailure(error)) {
          pendingVerification = { previous: saved.refreshToken, candidate: next };
        }
        throw error;
      }
      if (result?.state !== 'authorized') throw new Error('session_revoked');
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) {
        throw new Error('session_revoked');
      }
      pendingVerification = null;
      currentSession = { ...next };
      if (persisted) {
        const raw = JSON.stringify(currentSession);
        safeWrite(storage, AUTH_STORAGE_KEYS.session, raw);
        persisted = readStored(storage, AUTH_STORAGE_KEYS.session) === raw;
      }
      return next.accessToken;
    }

    const work = Promise.resolve().then(() => withSessionLock(previous.userId, renew)).catch((error) => {
      if (generation !== expectedGeneration) throw new Error('authentication_required');
      if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) {
        detachTab();
        throw new Error('authentication_required');
      }
      const rejected = refused(error);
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
      if (!listeners.size) eventTarget?.addEventListener?.('storage', storageChanged);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) eventTarget?.removeEventListener?.('storage', storageChanged);
      };
    },

    canRecheck,
    getAccessToken,
    getState() { return { ...state }; },
    getSession() { return currentSession ? { ...currentSession } : null; },

    async bootstrap() {
      forgetTabSession({ preserveRotation: true });
      publish('checking', { reason: 'startup' });
      const saved = parseStored(storage, AUTH_STORAGE_KEYS.session);
      if (!validSession(saved)) {
        clearVerifiedSession();
        return publish('signed_out', { reason: 'session_missing' });
      }

      const expectedGeneration = generation;
      const reachable = isOnline() || await probeConnection();
      if (generation !== expectedGeneration) return { ...state };
      if (!reachable) {
        retryOwner = saved.userId;
        return publish('blocked', { reason: 'offline_verification_required' });
      }

      let expectedStorage = readStored(storage, AUTH_STORAGE_KEYS.session);
      try {
        return await withSessionLock(saved.userId, async () => {
          if (generation !== expectedGeneration) return { ...state };
          const latest = parseStored(storage, AUTH_STORAGE_KEYS.session);
          if (!validSession(latest) || latest.userId !== saved.userId) {
            return publish('signed_out', { reason: 'session_expired' });
          }
          expectedStorage = readStored(storage, AUTH_STORAGE_KEYS.session);
          const candidate = pendingFor(latest);
          if (!candidate) pendingVerification = null;
          const refreshed = candidate && (tokenExpiresAt(candidate.accessToken) ?? Infinity) > now().getTime()
            ? candidate : latest.refreshToken !== saved.refreshToken && (tokenExpiresAt(latest.accessToken) ?? Infinity) > now().getTime()
              ? latest : await auth.refreshSession(candidate?.refreshToken || latest.refreshToken);
          if (generation !== expectedGeneration) return { ...state };
          if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) return detachTab();
          if (!validSession(refreshed) || refreshed.userId !== saved.userId) throw new Error('session_refresh_invalid');
          return authorize(refreshed, expectedStorage, { saved: latest });
        });
      } catch (error) {
        if (generation !== expectedGeneration) return { ...state };
        if (readStored(storage, AUTH_STORAGE_KEYS.session) !== expectedStorage) return detachTab();
        if (refused(error)) {
          clearVerifiedSession();
          return publish('signed_out', { reason: 'session_expired' });
        }
        if (temporaryNetworkFailure(error)) retryOwner = saved.userId;
        return publish('blocked', { reason: 'session_recheck_required' });
      }
    },

    async signInWithPassword(email, password, rememberEmail = false, keepLogin = true) {
      return signIn(() => auth.signInWithPassword(email, password), email, rememberEmail, keepLogin);
    },

    async requestOtp(email, redirectTo) {
      forgetTabSession();
      const attempt = generation;
      publish('authenticating');
      try {
        await auth.requestOtp(email, redirectTo);
        if (attempt !== generation) return { ...state };
        return publish('signed_out', { reason: 'otp_sent' });
      } catch (error) {
        if (attempt !== generation) return { ...state };
        return publish('blocked', { reason: error?.status === 429 ? 'otp_rate_limited'
          : refused(error) ? 'authentication_invalid' : 'login_unavailable' });
      }
    },

    async verifyOtp(email, token, rememberEmail = false) {
      return signIn(() => auth.verifyOtp(email, token), email, rememberEmail);
    },

    async consumeMagicLink(fragment, email = '', rememberEmail = false) {
      return signIn(() => auth.consumeMagicLink(fragment), email, rememberEmail);
    },

    async signOut() {
      clearVerifiedSession();
      publish('signed_out', { reason: 'signed_out' });
      await onSignOut();
      return { ...state };
    },

    async removeDevice() {
      clearVerifiedSession();
      safeRemove(storage, AUTH_STORAGE_KEYS.email);
      publish('signed_out', { reason: 'device_removed' });
      await onRemoveDevice();
      return { ...state };
    },
  };
}
