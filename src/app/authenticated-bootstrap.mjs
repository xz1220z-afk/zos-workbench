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

export function createAuthenticatedBootstrap({
  gate,
  appRoot,
  loginRoot,
  renderLogin,
  createApplication,
  document = appRoot?.ownerDocument || globalThis.document,
  browser = document?.defaultView || globalThis,
} = {}) {
  if (!gate || !appRoot || !loginRoot || typeof renderLogin !== 'function' || typeof createApplication !== 'function') {
    throw new Error('authenticated_bootstrap_configuration_invalid');
  }
  let application = null;
  let watching = false;
  let retrying = false;
  let lifecycle = 0;

  function watch(enabled) {
    if (watching === enabled) return;
    watching = enabled;
    const method = enabled ? 'addEventListener' : 'removeEventListener';
    browser?.[method]?.('online', recheck);
    browser?.[method]?.('pageshow', recheck);
    browser?.[method]?.('focus', recheck);
    document?.[method]?.('visibilitychange', recheck);
  }

  async function recheck() {
    if (!watching || retrying || application || document?.visibilityState === 'hidden') return;
    if (!gate.canRecheck?.()) { watch(false); return; }
    retrying = true;
    const attempt = lifecycle;
    try {
      const next = await gate.bootstrap();
      if (attempt === lifecycle && !application) await show(next);
    } catch {
      if (attempt === lifecycle && !application) watch(Boolean(gate.canRecheck?.()));
    } finally {
      retrying = false;
    }
  }

  function cancelRecovery() {
    lifecycle += 1;
    watch(false);
  }

  async function show(state) {
    watch(state?.status === 'blocked' && Boolean(gate.canRecheck?.()));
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
    renderLogin(loginRoot, state || { status: 'signed_out' }, {
      onPassword: async ({ email, password, rememberEmail }) => show(
        await gate.signInWithPassword(email, password, rememberEmail),
      ),
      onRequestOtp: async ({ email }) => show(await gate.requestOtp(email)),
      onVerifyOtp: async ({ email, token, rememberEmail }) => show(
        await gate.verifyOtp(email, token, rememberEmail),
      ),
      onRemoveDevice: async () => show(await gate.removeDevice()),
    });
    return state;
  }

  gate.subscribe?.((state) => {
    if (state.status === 'authenticating' || state.status === 'signed_out') cancelRecovery();
    if (application && state.status !== 'authorized') void show(state);
  });

  return {
    async start() {
      lockWorkspace(appRoot);
      loginRoot.hidden = false;
      renderLogin(loginRoot, { status: 'checking', reason: 'startup' }, {});
      return show(await gate.bootstrap());
    },

    async signOut() {
      cancelRecovery();
      lockWorkspace(appRoot);
      application?.stop?.();
      application = null;
      return show(await gate.signOut());
    },

    async removeDevice() {
      cancelRecovery();
      lockWorkspace(appRoot);
      application?.stop?.();
      application = null;
      return show(await gate.removeDevice());
    },

    getAccessToken: () => gate.getAccessToken(),
    get application() { return application; },
  };
}
