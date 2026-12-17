function lockWorkspace(appRoot) {
  appRoot.hidden = true;
  appRoot.inert = true;
  appRoot.setAttribute?.('aria-hidden', 'true');
}

function unlockWorkspace(appRoot) {
  appRoot.hidden = false;
  appRoot.inert = false;
  appRoot.removeAttribute?.('aria-hidden');
}

function callbackBase(browser) {
  if (!browser?.location?.href) return undefined;
  const base = new URL('.', browser.location.href);
  return base.protocol === 'https:' ? base.href : undefined;
}

// Business routes are ordinary fragments. Only a complete email sign-in
// response may reach the exchange. Remove credentials before any async work.
function takeEmailCallback(browser) {
  const hash = browser?.location?.hash;
  if (!hash || !hash.includes('=')) return null;
  const params = new URLSearchParams(hash.slice(1));
  if (!params.has('access_token') && !params.has('refresh_token') && !params.has('error')) return null;
  try {
    browser.history.replaceState(null, '', browser.location.pathname + (browser.location.search || ''));
  } catch { return false; }
  const allowed = ['access_token','refresh_token','token_type','type','expires_at','expires_in'];
  if (!callbackBase(browser) || params.get('type') !== 'magiclink' || params.get('token_type') !== 'bearer'
    || !params.get('access_token') || !params.get('refresh_token')
    || [...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1)) return false;
  return hash;
}

const FOREGROUND_RECHECK_DELAYS = [5_000, 15_000, 45_000];

export function createAuthenticatedBootstrap({
  gate,
  appRoot,
  loginRoot,
  renderLogin,
  createApplication,
  document = appRoot?.ownerDocument || globalThis.document,
  browser = document?.defaultView || globalThis,
  eventTarget = browser,
  visibility = document,
} = {}) {
  if (!gate || !appRoot || !loginRoot || typeof renderLogin !== 'function' || typeof createApplication !== 'function') {
    throw new Error('authenticated_bootstrap_configuration_invalid');
  }
  let application = null;
  let recoveryAttempt = 0;
  let recoveryTimer = null;
  let recoveryPending = null;
  let timerRetries = 0;

  function cancelTimer() {
    if (recoveryTimer !== null) browser.clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }

  // Retry a temporary owner verification failure without requiring a focus
  // event. Neither a UI message nor an old stored lease authorizes a retry.
  function scheduleRecovery(reason) {
    if (timerRetries >= FOREGROUND_RECHECK_DELAYS.length || visibility?.visibilityState !== 'visible'
      || !['offline_verification_required', 'session_recheck_required'].includes(reason)
      || !gate.canRecheck?.() || !browser?.setTimeout || !browser?.clearTimeout) return;
    const attempt = recoveryAttempt;
    recoveryTimer = browser.setTimeout(() => {
      if (attempt !== recoveryAttempt || visibility.visibilityState !== 'visible') return;
      recoveryTimer = null;
      timerRetries++;
      void recover();
    }, FOREGROUND_RECHECK_DELAYS[timerRetries]);
  }

  function stopRecovery() {
    recoveryAttempt++;
    recoveryPending = null;
    cancelTimer();
    loginRoot.removeEventListener?.('input', stopRecovery);
    for (const event of ['online', 'focus', 'pageshow']) eventTarget?.removeEventListener?.(event, recover);
    visibility?.removeEventListener?.('visibilitychange', recover);
  }

  async function recover() {
    if (application || visibility?.visibilityState === 'hidden') return cancelTimer();
    stopRecovery();
    if (gate.canRecheck && !gate.canRecheck()) return;
    const attempt = recoveryAttempt;
    let state;
    try {
      recoveryPending = gate.bootstrap();
      state = await recoveryPending;
    } catch { state = { status: 'blocked', reason: 'session_recheck_required' }; }
    if (attempt === recoveryAttempt) await show(state);
  }

  async function submit(action, form) {
    stopRecovery();
    const attempt = recoveryAttempt;
    const state = await action();
    return attempt === recoveryAttempt ? show(state, form) : state;
  }

  async function show(state, form) {
    stopRecovery();
    if (state?.status !== 'blocked') timerRetries = 0;
    if (state?.status === 'authorized') {
      loginRoot.hidden = true;
      loginRoot.setAttribute?.('aria-hidden', 'true');
      unlockWorkspace(appRoot);
      if (!application) {
        application = createApplication({ offlineReadOnly: Boolean(state.offlineReadOnly) });
        await application?.start?.();
      }
      return state;
    }

    lockWorkspace(appRoot);
    application?.stop?.();
    application = null;
    loginRoot.hidden = false;
    loginRoot.removeAttribute?.('aria-hidden');
    if (state?.status === 'blocked' && (gate.canRecheck?.()
      ?? ['offline_verification_required', 'session_recheck_required'].includes(state.reason))) {
      for (const event of ['online', 'focus', 'pageshow']) eventTarget?.addEventListener?.(event, recover);
      visibility?.addEventListener?.('visibilitychange', recover);
      loginRoot.addEventListener?.('input', stopRecovery);
      scheduleRecovery(state.reason);
    }
    renderLogin(loginRoot, { ...(state || { status: 'signed_out' }), ...form }, {
      onPassword: ({ email, password, rememberEmail, keepLogin }) => submit(
        () => gate.signInWithPassword(email, password, rememberEmail, keepLogin), { inputEmail: email, rememberEmail, keepLogin }),
      onRequestOtp: ({ email, rememberEmail }) => submit(
        () => gate.requestOtp(email, callbackBase(eventTarget)), { inputEmail: email, rememberEmail, otpOpen: true }),
      onVerifyOtp: ({ email, token, rememberEmail }) => submit(
        () => gate.verifyOtp(email, token, rememberEmail), { inputEmail: email, rememberEmail, otpOpen: true }),
      onRecheck: () => recoveryPending || submit(() => gate.bootstrap()),
      onRemoveDevice: () => submit(() => gate.removeDevice()),
    });
    return state;
  }

  gate.subscribe?.((state) => {
    if (application && state.status !== 'authorized') void show(state);
  });

  function recheckVisibleSession() {
    if (!application || visibility?.visibilityState === 'hidden') return;
    // The gate coalesces requests and publishes any lockout to the subscriber.
    gate.getAccessToken?.().catch(() => {});
  }
  for (const event of ['pageshow', 'focus']) eventTarget?.addEventListener?.(event, recheckVisibleSession);
  visibility?.addEventListener?.('visibilitychange', recheckVisibleSession);

  return {
    async start() {
      lockWorkspace(appRoot);
      loginRoot.hidden = false;
      renderLogin(loginRoot, { status: 'checking', reason: 'startup' }, {});
      const fragment = takeEmailCallback(eventTarget);
      if (fragment === false) return show({ status: 'blocked', reason: 'invalid_email_link' });
      if (fragment) return submit(() => gate.consumeMagicLink(fragment));
      return submit(() => gate.bootstrap());
    },

    async signOut() {
      lockWorkspace(appRoot);
      application?.stop?.();
      application = null;
      return submit(() => gate.signOut());
    },

    async removeDevice() {
      lockWorkspace(appRoot);
      application?.stop?.();
      application = null;
      return submit(() => gate.removeDevice());
    },

    getAccessToken: () => gate.getAccessToken(),
    get application() { return application; },
  };
}
