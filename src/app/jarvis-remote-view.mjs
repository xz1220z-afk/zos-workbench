import { escapeHtml } from './views/view-utils.mjs?v=2.12.10';

const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function timestamp(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? clock.format(time) : '时间待核对';
}

const roleNames = new Map(Object.entries({
  wanjiaplanning:'万嘉统筹',wanjiap01:'短视频导演',wanjiap02:'脚本',wanjiap04:'剪辑',wanjiaquality:'万嘉质检',
  huahuoplanning:'花火统筹',huahuocreative:'宣传片导演',huahuop02:'文案',huahuopost:'后期制作',huahuoquality:'花火质检',
}));

function taskCard(row) {
  const roles = (Array.isArray(row.roles) ? row.roles : []).map(key=>roleNames.get(key)).filter(Boolean).join(' → ');
  const state = row.state === '阻塞' ? 'failed' : ['执行中', '质检中', '返工'].includes(row.state) ? 'running' : 'idle';
  const receipt = row.receipt === '本人已确认' ? '本人已确认收件' : row.receipt || '收件待确认';
  return `<article data-office-state="${state}" style="overflow-wrap:anywhere">
    <div><strong>${escapeHtml(row.company)}${escapeHtml(row.kind)} · V${escapeHtml(row.version)}</strong>
      <code>${escapeHtml(row.id)}</code></div>
    <span>${escapeHtml(row.state)}</span>
    ${roles ? `<small>${escapeHtml(roles)}</small>` : ''}
    <p style="font-size:13px">${escapeHtml(row.source)} · ${escapeHtml(row.assets)} 份文件<br>${escapeHtml(receipt)}<br>更新于 ${timestamp(row.updatedAt)}</p>
  </article>`;
}

export function renderJarvisRemote(feed) {
  const version = feed?.appVersion ? ' · 工作台 v' + escapeHtml(feed.appVersion) : '';
  if (feed?.state === 'unavailable') return `<section class="ai-office-panel" data-jarvis-remote aria-label="Mini 同步任务">
    <header><div><h3>Mini 同步 · 只读</h3>
      <p role="status">暂时无法读取 Mini 任务。网络恢复或回到本页时会自动重试。${version}</p>
    </div></header></section>`;
  if (!Array.isArray(feed?.rows)) return '';
  const rows = feed.rows.filter(row => row && typeof row.id === 'string' && row.id.trim());
  if (!rows.length) return '';
  const status = feed.state === 'synced' ? '已同步'
    : feed.state === 'offline' ? '离线，显示上次同步结果' : '等待连接，显示上次同步结果';
  return `<section class="ai-office-panel" data-jarvis-remote aria-label="Mini 同步任务">
    <header><div><h3>Mini 同步 · 只读 · ${rows.length} 项任务</h3>
      <p role="status" style="font-size:13px">${status} · Mini 生成于 ${timestamp(feed.generatedAt)}（北京时间）${version}</p>
    </div></header>
    <div class="ai-office-seats">${rows.map(taskCard).join('')}</div>
  </section>`;
}
