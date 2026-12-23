import { realtimeFailure } from '../ai-error-messages.mjs?v=2.15.1';
import { escapeHtml } from './view-utils.mjs?v=2.15.1';

export function renderMobileCommandSheetHtml(model = {}) {
  if (!model.open) return '';
  const voice = model.voice || { supported: false, state: 'unsupported' };
  const listening = voice.state === 'listening';
  const realtime = model.realtimeVoice || { supported: false, state: 'unsupported', muted: false, captionsEnabled: true, caption: '' };
  const realtimeActive = ['connecting', 'reconnecting', 'listening', 'speaking', 'muted', 'idle_warning'].includes(realtime.state);
  const status = realtime.playbackBlocked ? '声音播放受阻，麦克风已静音。恢复播放后可手动解除静音。'
    : ({connecting:'正在连接…',reconnecting:'正在重新连接…',speaking:'ChatGPT 正在回答',muted:'麦克风已静音',
        idle_warning:'即将自动结束对话',listening:'正在听你说'})[realtime.state];
  const realtimeControls = realtimeActive
    ? `<section class="mobile-realtime-voice" data-ai-realtime-state="${escapeHtml(realtime.state)}">
        <strong role="status">${escapeHtml(status)}</strong>
        ${realtime.playbackBlocked ? '<button type="button" data-ai-realtime-play>恢复播放</button>' : ''}
        ${realtime.captionsEnabled && realtime.caption ? `<p aria-live="polite">${escapeHtml(realtime.caption)}</p>` : ''}
        <div><button type="button" data-ai-realtime-interrupt ${realtime.state === 'speaking' ? '' : 'disabled'}>打断</button><button type="button" data-ai-realtime-mute ${realtime.playbackBlocked ? 'disabled' : ''}>${realtime.muted ? '恢复麦克风' : '静音'}</button><button type="button" data-ai-realtime-captions>${realtime.captionsEnabled ? '隐藏字幕' : '显示字幕'}</button><button type="button" data-ai-realtime-stop>结束</button></div>
      </section>`
    : `${realtime.state === 'failed' ? `<p role="status">${escapeHtml(realtimeFailure(realtime.reason))}</p>` : ''}
       ${!realtime.supported ? '<p>此环境不支持实时对话，请使用支持麦克风的安全浏览器页面，或改用文字。</p>' : ''}
       <button type="button" class="mobile-realtime-start"  data-ai-realtime-start ${realtime.supported ? '' : 'disabled'}>实时对话</button>`;
  return `<div class="mobile-ai-backdrop" data-mobile-ai-close></div>
    <aside class="mobile-ai-sheet" data-mobile-ai-command-sheet tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="mobileAiTitle">
      <header><div><small>AI OFFICE</small><h2 id="mobileAiTitle">说出或输入任务</h2></div><button type="button" data-mobile-ai-close aria-label="关闭">×</button></header>
      <form data-ai-command-form>
        <label for="mobileAiCommandInput">任务</label>
        <textarea id="mobileAiCommandInput" data-ai-command-input name="command" rows="4">${escapeHtml(model.input || '')}</textarea>
        <div class="mobile-ai-controls">
          <button type="button" data-ai-voice-toggle ${voice.supported ? '' : 'disabled'} aria-pressed="${listening}">${!voice.supported ? '语音不可用' : listening ? '松开结束' : '按住说话'}</button>
          <button type="submit" class="v13-action v13-action-primary">交给 AI</button>
        </div>
      </form>
      ${voice.state === 'permission_denied' ? '<p role="status">请在浏览器网站设置中允许麦克风权限，或改用文字。</p>' : ''}
      ${voice.state === 'failed' ? '<p role="status">语音识别未完成，请重试或改用文字。</p>' : ''}
      ${realtimeControls}
      <p>${voice.supported ? '快捷语音只转成可编辑文字；实时对话不保存原始音频。' : '当前浏览器不支持快捷语音；键盘输入仍可使用。'}</p>
    </aside>`;
}

export function renderMobileCommandSheet(container, model = {}) {
  if (container) container.innerHTML = renderMobileCommandSheetHtml(model);
}
