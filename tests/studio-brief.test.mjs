import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMorningBrief } from '../src/app/studio-brief.mjs';

const today = '2026-12-11';
const runNow = today + 'T09:00:00+08:00';
const sync = { phase: 'idle', lastSuccessAt: runNow, succeeded: ['sync', 'wanjia', 'huahuo', 'lingli', 'calendar', 'projects', 'intelligence'] };
const choice = { id: 'choose', source: 'huahuo', decisionScope: 'ceo', status: 'open', factSummary: '确认资源安排', recommendedAction: '核对人员' };
const task = { id: 'write', title: '审阅函件', dueAt: '2026-12-11T02:30:00Z', status: 'todo' };
const sample = (patch = {}) => ({
  today, runNow, autoRefresh: sync, decisions: [], tasks: [], businessExceptions: [], calendarConflicts: [], mustRead: [], ...patch,
});
const getIds = brief => brief.items.map(item => item.sourceId);

test('morning brief selects a personal decision, a deadline and a risk ahead of flexible work', () => {
  const model = sample({
    decisions: [choice, { ...choice, id: 'other', factSummary: '审核备忘' }],
    businessExceptions: [{ id: 'risk1', severity: 'high', title: '交付风险' }],
    tasks: [task, { id: 'later', title: '整理资料', priority: 3 }],
  });
  const original = structuredClone(model);
  const brief = buildMorningBrief(model);
  assert.deepEqual(getIds(brief), ['choose', 'write', 'risk1']);
  assert.equal(brief.state, 'ready');
  assert.equal(brief.date, today);
  assert.deepEqual(brief.items.map(item => item.page), ['decisions', 'tasks', 'risk']);
  assert.equal(brief.items[0].decisionId, choice.id);
  assert.equal(brief.items[0].recommendedAction, '核对人员');
  assert.equal(brief.items[1].taskId, task.id);
  assert.match(brief.items[1].reason, /10:30/);
  assert.ok(brief.items.every(item => item.action && item.reason));
  assert.ok(!brief.summary.includes(choice.factSummary));
  assert.deepEqual(buildMorningBrief(model), brief);
  assert.deepEqual(model, original);
});

test('refresh reclassifications and deleted tasks take precedence over saved Top 3 items', () => {
  const model = sample({
    decisions: [
      { ...choice, decisionScope: 'owner' }, { ...choice, id: 'a', status: 'approved' },
      { ...choice, id: 'b', verificationReason: '缺少来源凭证' },
    ],
    tasks: ['done', 'cancelled', 'completed'].map(status => ({ ...task, id: status, status })),
    businessExceptions: [{ id: 'resolved', title: '已解决', status: 'resolved' }],
    todayTop3: [
      { sourceId: 'choose', sourceType: 'decision', title: '曾经的决策' },
      { sourceId: 'done', sourceType: 'task', title: '曾经的任务' },
      { sourceId: 'missing', sourceType: 'task', title: '已删除的任务' },
    ],
  });
  assert.deepEqual(buildMorningBrief(model).items, []);
});

test('stale sources and incomplete calendar ranges cannot erase other verified work', () => {
  const model = sample({
    decisions: [choice, { ...choice, id: 'lingli', source: 'lingli', factSummary: '审核资料' }],
    tasks: [task], autoRefresh: { ...sync, phase: 'partial', failed: [{ source: 'huahuo' }] },
    externalCalendarRange: '2026-11-01/2026-12-01',
    calendarConflicts: [{ ids: ['a', 'b'], startAt: today + 'T09:40' }],
  });
  const brief = buildMorningBrief(model);
  assert.deepEqual(getIds(brief), ['lingli', 'write']);
  assert.equal(brief.state, 'partial');
  assert.match(brief.summary, /待核验/);
  for (const source of [{ state: 'stale' }, { health: { state: 'failed' } }, { dataStatus: { validation: 'failed' } },
    { dataStatus: { validation: 'passed', state: 'historical_snapshot' } }]) {
    assert.deepEqual(getIds(buildMorningBrief({ ...model, sources: { lingli: source } })), ['write']);
  }
});

test('an offline, expired, unauthenticated or uninitialized dataset does not imply an empty agenda', () => {
  for (const phase of ['offline', 'authentication_required', 'stale']) {
    const brief = buildMorningBrief(sample({ tasks: [task], decisions: [choice], autoRefresh: { ...sync, phase } }));
    assert.equal(brief.state, 'unverified');
    assert.deepEqual(brief.items, []);
    assert.match(brief.summary, /待核验/);
  }
  assert.equal(buildMorningBrief().state, 'unverified');
  assert.equal(buildMorningBrief(sample()).state, 'empty');
  assert.equal(buildMorningBrief(sample({ online: false, tasks: [task] })).state, 'ready');
});

test('conflicts use Shanghai time, hide private titles and exclude earlier days and ended conflicts', () => {
  const brief = buildMorningBrief(sample({
    calendarConflicts: [
      { ids: ['x', 'y'], startAt: '2026-12-11T00:55:00Z', title: '私人事项', endAt: '2026-12-11T01:20:00Z' },
      { ids: ['a', 'b'], startAt: '2026-12-11T00:00:00Z', endAt: '2026-12-11T00:30:00Z' },
      { ids: ['e', 'f'], startAt: '2026-12-12T10:00:00+08:00' },
      { ids: ['g', 'h'], startAt: '2026-12-10T07:00:00+08:00' },
    ],
    tasks: [{ ...task, title: '私人任务', privacy: 'private' }, { ...task, title: '生活提醒', company: 'life' }],
  }));
  assert.equal(brief.items.length, 1);
  assert.equal(brief.items[0].page, 'calendar');
  assert.equal(brief.items[0].date, today);
  assert.match(JSON.stringify(brief), /08:55/);
  assert.doesNotMatch(JSON.stringify(brief), /私人|生活提醒/);
});

test('date-only deadlines and Shanghai local datetimes are independent of host timezone', () => {
  const brief = buildMorningBrief(sample({ tasks: [
    { ...task, title: '已逾期', id: 'late', dueAt: '2026-12-10T15:59:00Z' },
    { ...task, title: '今天', id: 'plain', dueAt: null, dueDate: today },
    { ...task, title: '上午工作', id: 'local', dueAt: '2026-12-11T09:15' },
    { ...task, title: '明天', id: 'next', dueAt: '2026-12-11T16:15:00Z' },
  ] }));
  assert.deepEqual(getIds(brief), ['late', 'local', 'plain']);
  assert.match(brief.items[0].reason, /逾期/);
  assert.match(brief.items[1].reason, /09:15/);
  assert.doesNotMatch(brief.items[2].reason, /\d\d:\d\d/);
});

test('only fresh and unread high-relevance intelligence can fill a free slot', () => {
  const article = { title: '规则变更', score: 91, externalId: 'story', publishedAt: '2026-12-11T07:00:00+08:00' };
  const model = sample({ mustRead: [
    article,
    { ...article, title: '分值偏低', externalId: 'low', score: 65 },
    { ...article, title: '已读消息', externalId: 'read', status: 'read' },
    { ...article, title: '已过期', externalId: 'old', publishedAt: '2026-12-07T08:00+08:00' },
    { ...article, title: '未发布', externalId: 'future', publishedAt: '2026-12-11T23:00+08:00' },
  ] });
  assert.deepEqual(getIds(buildMorningBrief(model)), ['story']);
  assert.deepEqual(getIds(buildMorningBrief({ ...model, intelligenceState: 'cached' })), []);
});

test('legacy Top 3 allows task samples and rich text while deduplicating by identity or title', () => {
  const brief = buildMorningBrief({
    today, decisions: [choice],
    todayTop3: [
      { sourceType: 'decision', sourceId: 'choose', title: '旧标题' },
      { sourceType: 'task', sourceId: 'skip', title: choice.factSummary },
      { sourceType: 'task', sourceId: 't', title: { text: '今日留言' } },
      { sourceType: 'task', sourceId: 't', title: '已知重复' },
      { id: 'legacy', title: '梳理方案' },
    ],
  });
  assert.deepEqual(brief.items.map(item => item.title), [choice.factSummary, '今日留言', '梳理方案']);
});

test('closed and private versions cannot be restored from older task copies', () => {
  const model = sample({ tasks: [
    { ...task, id: 'closed', status: 'completed', updatedAt: runNow },
    { ...task, id: 'closed', updatedAt: '2026-12-10T10:00:00+08:00' },
    { ...task, id: 'local', localOnly: true },
    { ...task, id: 'secret', agentContext: { agentId: 'REL-001' } },
  ] });
  assert.deepEqual(buildMorningBrief(model).items, []);
});

test('morning brief and task center agree on a past clock time today, even with the host in a different timezone', () => {
  const result = buildMorningBrief(sample({ tasks: [{ ...task, dueAt: today + 'T08:10' }] }));
  assert.match(result.items[0].reason, /今天 08:10 截止/);
  assert.match(result.items[0].reason, /已逾期/);
  const timeless = buildMorningBrief(sample({ tasks: [{ ...task, dueAt: today + 'T08:10' }], runNow: null }));
  assert.doesNotMatch(timeless.items[0].reason, /逾期/);
});

test('a frozen idle refresh report expires and an empty model cannot imply all work is clear', () => {
  const result = buildMorningBrief(sample({ runNow: today + 'T09:31:00+08:00', decisions: [choice], tasks: [task] }));
  assert.equal(result.state, 'unverified');
  assert.equal(result.items.length, 0);
  assert.equal(buildMorningBrief({ today }).state, 'unverified');
});

test('calendar conflicts are suppressed after either meeting ends, even without an end in the pair', () => {
  const model = sample({
    calendar: [{ id: 'a', endAt: today + 'T08:30' }, { id: 'b', endAt: today + 'T09:30' }],
    calendarConflicts: [{ ids: ['a', 'b'], startAt: today + 'T08:00' }],
  });
  assert.deepEqual(buildMorningBrief(model).items, []);
});
