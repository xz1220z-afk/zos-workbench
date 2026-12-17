const HUMAN_TEXT_KEYS = ['text', 'title', 'name', 'label', 'value'];

export function humanText(value, fallback = '') {
  if (value == null || value === '') return fallback;
  if (typeof value === 'string') {
    const text = value.trim();
    return text && !text.includes('[object Object]') ? text : fallback;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    const parts = value.map((item) => humanText(item, '')).filter(Boolean);
    return parts.length ? [...new Set(parts)].join('、') : fallback;
  }
  if (typeof value === 'object') {
    for (const key of HUMAN_TEXT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        const text = humanText(value[key], '');
        if (text) return text;
      }
    }
  }
  return fallback;
}

export function formatCurrency(value, fallback = '—') {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return `¥${number.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const beijingTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatBusinessDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '待核验';
}

export function formatBeijingReadTime(value) {
  if (typeof value !== 'string' || !value.trim()) return '待核验';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? beijingTime.format(timestamp) + '（北京时间）' : '待核验';
}
