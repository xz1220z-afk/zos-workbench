function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function safeMessage(state) {
  if (state.status === 'checking') return '正在核验这台设备…';
  if (state.status === 'authenticating') return '正在安全登录…';
  if (state.reason === 'otp_sent') return '验证码或登录链接已发送，请检查邮箱。';
  if (state.reason === 'session_expired') return '登录已过期，请重新登录。';
  if (state.reason === 'session_recheck_required') return '暂时无法续期，工作台已锁定。请检查网络后重新核验。';
  if (state.reason === 'offline_verification_required') return '当前离线，联网后会自动重新核验。';
  if (state.reason === 'login_unavailable') return '登录服务暂时不可用，请稍后再试。';
  if (state.reason === 'otp_rate_limited') return '发送过于频繁，请稍后再试，或输入收到的验证码。';
  if (state.reason === 'invalid_email_link') return '登录链接无效或已过期，请重新申请。';
  if (state.reason === 'service_not_configured') return '登录服务待配置，请联系工作台维护人。';
  if (state.reason === 'authentication_invalid') return '登录未成功，请核对邮箱、密码或验证码后重试。';
  if (state.status === 'blocked') return '仅限朱帅本人账号。请使用已授权邮箱登录，或移除此设备后重试。';
  return '登录后才会启动工作台、业务读取、Agent 与跨端同步。';
}

function bind(root, selector, event, handler) {
  const element = root.querySelector?.(selector);
  if (element && typeof handler === 'function') element.addEventListener(event, handler);
}

export function renderLogin(root, state = {}, actions = {}) {
  if (!root) return;
  const email = escapeHtml(state.inputEmail ?? state.rememberedEmail ?? '');
  const busy = ['checking', 'authenticating'].includes(state.status);
  const retry = ['session_recheck_required', 'offline_verification_required'].includes(state.reason);
  const disabled = busy ? 'disabled' : '';
  const mobile = 'style="font-size:16px;min-width:0" autocapitalize="none" spellcheck="false"';
  root.innerHTML = `
    <div class="zos-login-screen" data-login-state="${escapeHtml(state.status || 'signed_out')}">
      <div class="zos-login-ambient" aria-hidden="true"></div>
      <main class="zos-login-card" aria-labelledby="zosLoginTitle">
        <div class="zos-login-brand"><span>ZOS</span><small>CEO Operating System</small></div>
        <div class="zos-login-heading">
          <p class="zos-login-kicker">OWNER ACCESS · PRIVATE WORKSPACE</p>
          <h1 id="zosLoginTitle">欢迎回来，朱帅</h1>
          <p role="status" data-login-message>${safeMessage(state)}</p>
        </div>
        ${retry ? '<button class="zos-login-device" type="button" data-login-recheck>重新核验登录</button>' : ''}
        <form method="post" data-login-password-form>
          <label>登录邮箱
            <input name="email" type="email" value="${email}" autocomplete="username" inputmode="email" enterkeyhint="next" required ${mobile} ${disabled}>
          </label>
          <label>登录密码
            <input name="password" type="password" autocomplete="current-password" enterkeyhint="go" required ${mobile} ${disabled}>
          </label>
          <label class="zos-login-check"><input type="checkbox" data-login-remember ${state.rememberEmail ? 'checked' : ''} ${disabled}> <span>记住邮箱</span></label>
          <label class="zos-login-check"><input type="checkbox" data-keep-login ${state.keepLogin === false ? '' : 'checked'} ${disabled}> <span>在此浏览器保持登录（仅限本人设备）</span></label>
          <button class="zos-login-primary" type="submit" ${disabled}>进入工作台</button>
        </form>
        <details class="zos-login-otp" ${state.otpOpen || state.reason === 'otp_sent' ? 'open' : ''}>
          <summary>使用邮箱验证码</summary>
          <form class="zos-login-otp-grid" data-login-otp-form>
            <label>邮箱<input data-login-otp-email type="email" value="${email}" autocomplete="username" inputmode="email" required ${mobile} ${disabled}></label>
            <button type="button" data-login-request-otp ${disabled}>发送验证码</button>
            <label>验证码<input data-login-otp-token type="text" autocomplete="one-time-code" inputmode="numeric" enterkeyhint="go" maxlength="12" required ${mobile} ${disabled}></label>
            <button type="submit" data-login-verify-otp ${disabled}>验证并进入</button>
          </form>
        </details>
        ${state.status === 'blocked' ? '<button class="zos-login-device" type="button" data-login-remove-device>移除此设备的登录记录</button>' : ''}
        <p class="zos-login-security">密码可由浏览器保存和自动填充。工作台不保存密码。取消保持登录后，本次密码登录仅在当前页面有效。</p>
      </main>
    </div>`;

  let pending = busy;
  const remember = () => Boolean(root.querySelector?.('[data-login-remember]')?.checked);
  const otpEmail = root.querySelector?.('[data-login-otp-email]');
  const otpToken = root.querySelector?.('[data-login-otp-token]');
  function send(action, value, message = '正在核验登录…') {
    if (pending || !action) return;
    pending = true;
    const controls = root.querySelectorAll?.('button, input') || [];
    const status = root.querySelector?.('[data-login-message]');
    if (status) status.textContent = message;
    for (const control of controls) control.disabled = true;
    async function run() {
      try { await action(value); }
      catch { if (status) status.textContent = '暂时无法完成，请重试。'; }
      finally {
        pending = false;
        for (const control of controls) control.disabled = false;
      }
    }
    void run();
  }
  bind(root, '[data-login-password-form]', 'submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    send(actions.onPassword, {
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
      rememberEmail: remember(),
      keepLogin: root.querySelector?.('[data-keep-login]')?.checked === true,
    });
    form.elements.password.value = '';
  });
  bind(root, '[data-login-request-otp]', 'click', () => {
    if (!otpEmail?.value.trim() || otpEmail.reportValidity?.() === false) return;
    send(actions.onRequestOtp, { email: otpEmail.value.trim(), rememberEmail: remember() }, '正在发送验证码…');
  });
  bind(root, '[data-login-otp-form]', 'submit', event => {
    event.preventDefault();
    if (!otpEmail?.value.trim() || !otpToken?.value.trim()) return;
    send(actions.onVerifyOtp, { email: otpEmail.value.trim(), token: otpToken.value.trim(), rememberEmail: remember() });
    otpToken.value = '';
  });
  bind(root, '[data-login-recheck]', 'click', () => send(actions.onRecheck));
  bind(root, '[data-login-remove-device]', 'click', () => send(actions.onRemoveDevice));
  if (state.reason === 'otp_sent') otpToken?.focus?.();
}
