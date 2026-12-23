function rows(value) {
  return Array.isArray(value) ? value : [];
}

function count(value) {
  return rows(value).length;
}

const FRESH_MS = 30 * 60_000;
const timestamp = value => typeof value === 'number' ? value : Date.parse(value);

// Recheck on every render. A sleeping tab can retain an idle status long after
// the last successful poll. Partial reads have their own, more recent attempt.
export function homeRefreshStatus({ autoRefresh, runNow } = {}) {
  const phase = autoRefresh?.phase || 'idle';
  if (!autoRefresh || !['idle', 'partial', 'refreshing'].includes(phase)) return autoRefresh;
  const readAt = phase === 'partial' ? autoRefresh.lastAttemptAt
    : phase === 'refreshing' ? autoRefresh.previousReadAt ?? autoRefresh.lastSuccessAt : autoRefresh.lastSuccessAt;
  if (readAt == null) return autoRefresh;
  const read = timestamp(readAt);
  const now = timestamp(runNow);
  const invalid = !Number.isFinite(read) || read <= 0 || read > now;
  if (!invalid && !(now - read >= FRESH_MS)) return autoRefresh;
  return {
    ...autoRefresh, phase: phase === 'refreshing' ? phase : 'stale',
    staleReason: invalid ? 'invalid_time' : 'age',
  };
}

export function homeAppearsOffline({ autoRefresh, online } = {}) {
  if (autoRefresh?.phase === 'offline') return true;
  return online === false && !autoRefresh?.succeeded?.length;
}

export function homeDataUnverified(model = {}) {
  const autoRefresh = homeRefreshStatus(model);
  if (homeAppearsOffline(model)) return true;
  if (!autoRefresh) return false;
  return !autoRefresh.lastSuccessAt || Boolean(autoRefresh.staleReason) || Boolean(autoRefresh.failed?.length)
    || ['offline', 'stale', 'partial', 'authentication_required'].includes(autoRefresh.phase);
}

export const DECISION_SOURCES = Object.freeze(['sync', 'wanjia', 'huahuo', 'lingli', 'projects']);

export function homeSourcesUnverified(model, ...sources) {
  // The calendar page can have a verified range that no longer covers today.
  if (sources.includes('calendar')) {
    if (model.externalCalendarState && model.externalCalendarState !== 'synced') return true;
    if (model.calendarSyncState && !['idle', 'synced'].includes(model.calendarSyncState)) return true;
    if (model.externalCalendarRange && model.today) {
      const [start, end] = String(model.externalCalendarRange).split('/');
      if (!(start <= model.today && model.today < end)) return true;
    }
  }
  if (sources.includes('intelligence')) {
    const d = model.dailyIndustry;
    if (d?.awaiting || d?.historical || d?.unavailable || d?.incomplete || d?.preview) return true;
    if (['cached','source_cached','failed','partial','authentication_required','pending_configuration','loading'].includes(model.intelligenceState)) return true;
  }
  if (!homeDataUnverified(model)) return false;
  const refresh = homeRefreshStatus(model);
  if (homeAppearsOffline(model) || !refresh || refresh.staleReason) return true;
  const retry = refresh.phase === 'refreshing' && refresh.failed?.length;
  if (refresh.phase !== 'partial' && !retry) return true;
  return sources.some((source) => !refresh.succeeded?.includes(source)
    || refresh.failed?.some((item) => item.source === source || item.source === 'all'));
}

export function buildWorkHomepagePresence(model = {}) {
  const decisions = rows(model.decisions);
  const decisionsAvailable = decisions.length && !homeSourcesUnverified(model, ...DECISION_SOURCES);
  if (homeDataUnverified(model) && !decisionsAvailable) return {
    kicker: '工作首页',
    title: '今日数据待核验',
    summary: '可查看本机已有记录。同步成功后可核对待决策、日程与经营数据。',
    primaryAction: { label: '查看数据健康', target: 'health' },
    secondaryAction: { label: '快速收集', event: 'quick-capture' },
    tone: 'priority',
  };
  const dates = rows(model.importantDates?.work);
  const actions = rows(model.todayTop3);
  const risks = rows(model.businessExceptions).length + rows(model.calendarConflicts).length;
  if (decisions.length) return {
    kicker: 'TODAY · DECISION', title: `今天有 ${decisions.length} 件事需要你拍板`,
    summary: actions.length ? `${actions.length} 项行动已进入今日清单` : '先处理待确认事项，再安排今日执行。',
    primaryAction: { label: '查看待我决策', target: 'decisions' }, secondaryAction: { label: '快速收集', event: 'quick-capture' }, tone: 'decision',
  };
  if (dates.length || risks) return {
    kicker: 'TODAY · PRIORITY', title: `今天有 ${dates.length + risks} 个节点值得优先处理`,
    summary: actions.length ? `${actions.length} 项行动已进入今日清单` : '查看风险、期限与日程后决定下一步。',
    primaryAction: { label: '查看今日行动', target: 'today' }, secondaryAction: { label: '快速收集', event: 'quick-capture' }, tone: 'priority',
  };
  const opportunities = rows(model.mustRead).length;
  if (opportunities) return {
    kicker: 'TODAY · OPPORTUNITY', title: `今天有 ${opportunities} 条情报值得查看`,
    summary: actions.length ? `${actions.length} 项行动已进入今日清单` : '从已验证的信息里选择一个可推进动作。',
    primaryAction: { label: '查看今日情报', target: 'intelligence' }, secondaryAction: { label: '快速收集', event: 'quick-capture' }, tone: 'opportunity',
  };
  return {
    kicker: 'TODAY · OPERATING RHYTHM', title: '今天的节奏已排好',
    summary: actions.length ? `${actions.length} 项行动已进入今日清单` : '暂未发现需要立即处理的事项。',
    primaryAction: { label: '查看今日行动', target: 'today' }, secondaryAction: { label: '快速收集', event: 'quick-capture' }, tone: 'calm',
  };
}

export function buildLifeHomepagePresence(model = {}) {
  const items = rows(model.life);
  const dates = rows(model.importantDates?.life);
  const agenda = rows(model.lifeNextSevenDays);
  const rituals = rows(model.rituals);
  if (items.length) return {
    kicker: 'LIFE · TODAY', title: `今天留给自己的时间还有 ${items.length} 段`,
    summary: '仅显示你已授权的本地生活安排；工作区不会显示标题或备注。',
    primaryAction: { label: '查看生活安排', target: 'calendar' }, secondaryAction: { label: '记录生活事项', event: 'life-capture' }, tone: 'today',
  };
  if (dates.length || agenda.length) return {
    kicker: 'LIFE · PREPARE', title: `未来 7 天有 ${dates.length + agenda.length} 个值得提前准备的日子`,
    summary: '提前留出时间与心意，不在这里暴露私人事项标题。',
    primaryAction: { label: '查看重要日子', target: 'important-dates' }, secondaryAction: { label: '记录生活事项', event: 'life-capture' }, tone: 'prepare',
  };
  if (rituals.length) return {
    kicker: 'LIFE · CARE', title: '今天有一件关怀小事可以完成',
    summary: '提醒仅在本地显示，任何外发或预约仍需你确认。',
    primaryAction: { label: '查看仪式提醒', target: 'life' }, secondaryAction: { label: '记录生活事项', event: 'life-capture' }, tone: 'care',
  };
  return {
    kicker: 'LIFE · RHYTHM', title: '今天可以给自己留一点空间',
    summary: '生活区仅自己可见；没有自动外发、自动日历或隐私读取。',
    primaryAction: { label: '记录生活事项', target: 'life-capture' }, secondaryAction: { label: '导入私人日期', event: 'private-date-import' }, tone: 'calm',
  };
}
