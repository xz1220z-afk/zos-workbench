export const VIEW_STATES = Object.freeze([
  'loading', 'empty', 'stale', 'failed', 'conflict',
  'authentication_required', 'pending_configuration', 'source_timeout', 'source_refresh_failed',
  'feishu_auth_failed', 'feishu_permission_denied', 'cached', 'source_cached', 'partial',
]);

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function stateMessage(state, label = '数据') {
  return {
    loading: `${label}正在读取…`,
    empty: `${label}暂无可展示内容`,
    stale: `${label}已过期，请刷新来源`,
    failed: `${label}读取失败，请查看数据健康页`,
    conflict: `${label}存在跨端冲突，等待你选择版本`,
    authentication_required: `登录 Supabase 后读取${label}`,
    pending_configuration: `${label}来源尚未配置，请在数据健康页查看详情`,
    source_timeout: `${label}读取超时，请稍后重试`,
    source_refresh_failed: `${label}更新失败，请重试`,
    feishu_auth_failed: '飞书应用认证失败，请检查数据源连接',
    feishu_permission_denied: '飞书读取权限待检查',
    cached: `${label}暂时只能读取缓存`,
    source_cached: `${label}暂时只能读取缓存`,
    partial: `${label}仅完成部分更新，请查看数据健康页`,
  }[state] || '';
}

export function renderState(state, label) {
  const normalized = VIEW_STATES.includes(state) ? state : 'empty';
  return `<div class="v13-state" data-state="${normalized}">${escapeHtml(stateMessage(normalized, label))}</div>`;
}

export function displayValue(value, fallback = '—') {
  const text = humanText(value, '');
  return text ? escapeHtml(text) : fallback;
}
import { humanText } from '../value-utils.mjs?v=2.12.10';
