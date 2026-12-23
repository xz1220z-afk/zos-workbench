import { escapeHtml } from './view-utils.mjs?v=2.15.1';
import { realtimeFailure } from '../ai-error-messages.mjs?v=2.15.1';

const SCOPES = Object.freeze([
  ['auto', '自动'], ['wanjia', '万嘉'], ['huahuo', '花火'], ['lingli', '玲丽'],
  ['life', '生活'], ['knowledge', '知识库'], ['intelligence', '情报'], ['agent', 'Agent OS'],
]);

const STATE_COPY = Object.freeze({
  idle: '准备好后输入或说出任务', listening: '正在听，只处理本次主动收音',
  transcribing: '正在整理语音，你仍可编辑文字', routing: '正在选择正确来源',
  answering: '正在结合来源分析', completed: '已完成分析',
  preview_required: '等待你的确认', executing: '正在执行已允许动作',
  failed: '本次没有完成，输入内容已保留', unsupported: '当前浏览器不支持语音，请继续使用键盘',
  permission_denied: '未获麦克风权限，请继续使用键盘',
});

function list(items = [], empty = '暂无') {
  return items.length
    ? `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
    : `<p class="ai-command-empty">${escapeHtml(empty)}</p>`;
}

function sourcePills(sources = []) {
  if (!sources.length) return '<span class="ai-command-source is-muted">未返回可核验来源</span>';
  return sources.map((source) => {
    const label = typeof source === 'string' ? source : source.label;
    const date = typeof source === 'object' ? source.date : '';
    return `<span class="ai-command-source">${escapeHtml(label || '来源')}${date ? ` · ${escapeHtml(date)}` : ''}</span>`;
  }).join('');
}

function resultPanel(result) {
  if (!result) return '';
  const sections = result.sections || {};
  const actions = result.execution?.actions || [];
  return `<section class="ai-command-result" aria-live="polite">
    <header><div><small>AI RESPONSE</small><h3>${escapeHtml(result.task || '本次任务')}</h3></div><span class="ai-command-level">${escapeHtml(result.execution?.level || 'L0')}</span></header>
    <div class="ai-command-sources">${sourcePills(result.sources)}</div>
    <div class="ai-command-result-grid">
      <article><h4>事实</h4>${list(sections.facts, '当前回答没有新增事实')}</article>
      <article><h4>推断</h4>${list(sections.inference, '未作额外推断')}</article>
      <article><h4>建议</h4>${list(sections.advice, '暂无建议')}</article>
      <article><h4>待确认</h4>${list(sections.pending, '暂无待确认项')}</article>
      <article><h4>下一步</h4>${list(sections.next, '可继续追问或选择下方操作')}</article>
    </div>
    ${actions.length ? `<div class="ai-command-actions">${actions.map((action, index) => `<button type="button" class="v13-action${action.type === 'save_task_draft' ? ' v13-action-primary' : ''}" data-ai-command-action="${index}">${escapeHtml(action.label || action.title || (action.type === 'navigate' ? '打开页面' : '查看操作'))}</button>`).join('')}</div>` : ''}
  </section>`;
}

function previewPanel(preview) {
  if (!preview) return '';
  return `<section class="ai-command-preview" role="region" aria-label="高风险操作预览">
    <header><div><small>L2 CONTROLLED ACTION</small><h3>等待你的确认</h3></div><span>尚未执行</span></header>
    <dl><div><dt>对象</dt><dd>${escapeHtml(preview.target || '待确认')}</dd></div><div><dt>精确变更</dt><dd>${escapeHtml(JSON.stringify(preview.changes || {}))}</dd></div><div><dt>影响范围</dt><dd>${escapeHtml(preview.impact || '待确认')}</dd></div><div><dt>测试方案</dt><dd>${escapeHtml(preview.testPlan || '执行后回读')}</dd></div><div><dt>回滚方案</dt><dd>${escapeHtml(preview.rollback || '停止执行')}</dd></div></dl>
    <button type="button" class="v13-action" data-ai-command-confirm disabled>当前仅生成预览，安全执行器未接入</button>
  </section>`;
}

function realtimeVoicePanel(model = {}) {
  const voice = model.realtimeVoice || { supported: false, state: 'unsupported', muted: false, captionsEnabled: true, caption: '' };
  const active = ['connecting', 'reconnecting', 'listening', 'speaking', 'muted', 'idle_warning'].includes(voice.state);
  const labels = {
    connecting: '正在建立加密语音会话…', reconnecting: '连接波动，正在重试一次…',
    listening: '正在听你说', speaking: 'ChatGPT 正在回答', muted: '麦克风已静音',
    idle_warning: '90 秒无交互，即将自动结束', failed: '实时对话未连接，可继续使用文字或快捷语音',
    ended: '实时对话已结束', unsupported: '当前浏览器不支持实时对话', idle: '需要时再主动开始',
  };
  const statusLabel = voice.state === 'failed' ? realtimeFailure(voice.reason)
    : active && voice.playbackBlocked ? '声音播放受阻，麦克风已静音。恢复播放后可手动解除静音。'
    : labels[voice.state] || labels.idle;
  return `<section class="ai-realtime-voice" data-ai-realtime-state="${escapeHtml(voice.state || 'idle')}">
    <div><small>CHATGPT REALTIME</small><strong>实时语音对话</strong><span role="status">${escapeHtml(statusLabel)}</span></div>
    ${active ? `<div class="ai-realtime-controls" role="group" aria-label="实时语音控制">
      ${voice.playbackBlocked ? '<button type="button" class="v13-action" data-ai-realtime-play>恢复播放</button>' : ''}
      <button type="button" class="v13-action" data-ai-realtime-interrupt ${voice.state === 'speaking' ? '' : 'disabled'}>打断回答</button>
      <button type="button" class="v13-action" data-ai-realtime-mute ${voice.playbackBlocked ? 'disabled' : ''} aria-pressed="${voice.muted ? 'true' : 'false'}">${voice.muted ? '恢复麦克风' : '麦克风静音'}</button>
      <button type="button" class="v13-action" data-ai-realtime-captions aria-pressed="${voice.captionsEnabled ? 'true' : 'false'}">${voice.captionsEnabled ? '隐藏字幕' : '显示字幕'}</button>
      <button type="button" class="v13-action" data-ai-realtime-stop>结束对话</button>
    </div>` : `<button type="button" class="v13-action v13-action-primary" data-ai-realtime-start ${voice.supported ? '' : 'disabled'}>实时对话</button>`}
    ${voice.captionsEnabled && voice.caption ? `<p class="ai-realtime-caption" aria-live="polite">${escapeHtml(voice.caption)}</p>` : ''}
    <p class="ai-realtime-privacy">快捷语音只转成可编辑文字；实时对话不保存原始音频或字幕，高影响操作仍需你确认。</p>
  </section>`;
}

export function renderAiCommandHtml(model = {}) {
  const voice = model.voice || { supported: false, state: 'unsupported' };
  const state = model.state || 'idle';
  const listening = voice.state === 'listening' || state === 'listening';
  const busy = ['routing', 'answering', 'executing'].includes(state);
  return `<section class="ai-command v25-glass-hero" data-ai-command-state="${escapeHtml(state)}">
    <header class="ai-command-heading"><div><small>AI COMMAND · CONTROLLED EXECUTION</small><h2>说出你要完成的事</h2><p>输入问题，查询数据、分析问题或起草任务。</p></div><div class="ai-command-boundary"><strong>外部操作需确认</strong><span>查询与草案可直接在此完成</span></div></header>
    <form data-ai-command-form>
      <label for="aiCommandInput">任务</label>
      <div class="ai-command-composer">
        <textarea id="aiCommandInput" name="task" data-ai-command-input rows="3" placeholder="例如：查一下万嘉今天最需要处理的商家，并生成可撤销的任务草案">${escapeHtml(model.input || '')}</textarea>
        <button type="button" class="ai-command-mic${listening ? ' is-listening' : ''}" data-ai-voice-toggle aria-label="按住说话或点击麦克风" aria-pressed="${listening ? 'true' : 'false'}" ${voice.supported ? '' : 'disabled'}><span aria-hidden="true">${listening ? '■' : '●'}</span><small>${listening ? '松开结束' : '说话'}</small></button>
      </div>
      <div class="ai-command-scopes" role="group" aria-label="任务范围">${SCOPES.map(([value, label]) => `<button type="button" data-ai-command-scope="${value}" class="${model.scope === value ? 'is-active' : ''}" aria-pressed="${model.scope === value ? 'true' : 'false'}">${label}</button>`).join('')}</div>
      <div class="ai-command-footer"><div><strong>${escapeHtml(STATE_COPY[state] || STATE_COPY.idle)}</strong><small>${voice.supported ? '按住或点击后才收音；不持续监听，不保存原始音频。' : '当前浏览器不支持语音；键盘输入不受影响。'}</small>${model.error ? `<em>${escapeHtml(model.error)}</em>` : ''}</div><button type="submit" class="v13-action v13-action-primary" data-ai-command-submit ${busy ? 'disabled' : ''}>${busy ? '处理中…' : '交给 AI'}</button></div>
    </form>
    ${realtimeVoicePanel(model)}
    ${model.speechState === 'speaking' ? '<div class="ai-command-undo"><span>正在朗读 ChatGPT 回答</span><button type="button" class="v13-action" data-ai-speech-stop>停止朗读</button></div>' : ''}
    ${model.undo ? `<div class="ai-command-undo"><span>草案已保存到现有任务系统，可随时撤销。</span><button type="button" class="v13-action" data-ai-command-undo>撤销本次草案</button></div>` : ''}
    ${resultPanel(model.result)}${previewPanel(model.preview)}
  </section>`;
}

export function render(container, model = {}) {
  if (container) container.innerHTML = renderAiCommandHtml(model);
}
