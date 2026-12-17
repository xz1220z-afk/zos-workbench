import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar } from '../src/app/calendar-center.mjs';
import { normalizeCalendarDraft } from '../src/app/calendar-event.mjs';
import { beijingDateTimeInput, renderCalendarHtml } from '../src/app/views/calendar-view.mjs';

const calendarAnchor = '2026-12-11';
const calendar = buildCalendar({ calendar: [
  { id: 'morning', title: '运营周会', startAt: '2026-12-11T10:00:00+08:00' },
  { id: 'afternoon', title: '项目复盘', startAt: '2026-12-11T07:30:00Z', source: 'feishu_calendar' },
  { id: 'all-day', title: '活动', date: calendarAnchor },
] });

test('normalized local and Feishu meetings use Beijing time in all calendar views and day sheets', () => {
  for (const calendarView of ['day', 'week', 'month', 'list']) {
    const html = renderCalendarHtml({
      calendar, calendarAnchor, calendarView,
      calendarDaySheetOpen: true, calendarSelectedDate: calendarAnchor,
    });
    const times = [...html.matchAll(/<time>([^<]+)<\/time>/g)].map(match => match[1]);
    assert.deepEqual(times, ['全天', '10:00', '15:30', '全天', '10:00', '15:30'], calendarView);
  }
});

test('datetime-local fields can be normalized without moving the meeting or changing offset-aware input', () => {
  const stored = normalizeCalendarDraft({
    title: '运营周会', startAt: beijingDateTimeInput('2026-12-11T10:00'),
    endAt: beijingDateTimeInput('2026-12-11T11:00:00+08:00'),
  });
  assert.equal(stored.startAt, '2026-12-11T02:00:00.000Z');
  assert.equal(stored.endAt, '2026-12-11T03:00:00.000Z');
  assert.equal(beijingDateTimeInput(stored.startAt), stored.startAt);
  assert.equal(beijingDateTimeInput(null), null);
});

test('calendar details and both editors keep Beijing dates and clock times on a non-Beijing device', () => {
  const previousZone = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const draft = {
      id: 'night', title: '跨日安排', source: 'user_calendar',
      startAt: '2026-12-10T16:00:00Z', endAt: '2026-12-11T01:30:00+08:00',
      reminderAt: '2026-12-10T15:45:00Z', dueAt: '2026-12-11T02:30',
    };
    const model = { calendar: [draft], calendarView: 'day', calendarAnchor };
    const detail = renderCalendarHtml({ ...model, calendarPanel: 'detail', selectedCalendarId: draft.id });
    assert.ok(detail.includes('<time>00:00</time>'));
    assert.ok(detail.includes('<dd>2026-12-11 00:00</dd>'));
    assert.ok(detail.includes('<dd>2026-12-11 01:30</dd>'));
    const editor = { ...model, calendarPanel: 'editor', calendarDraft: draft };
    const schedule = renderCalendarHtml(editor);
    assert.match(schedule, /name="startAt"[^>]*value="2026-12-11T00:00"/);
    assert.match(schedule, /name="endAt"[^>]*value="2026-12-11T01:30"/);
    const task = renderCalendarHtml({ ...editor, calendarDraftKind: 'task' });
    assert.match(task, /name="startAt"[^>]*value="2026-12-11T00:00"/);
    assert.match(task, /name="dueAt"[^>]*value="2026-12-11T02:30"/);
    assert.match(task, /name="reminderAt"[^>]*value="2026-12-10T23:45"/);
    const trash = renderCalendarHtml({
      ...model, calendarPanel: 'trash',
      calendarTrash: [{ id: 'removed', entity: 'calendar', deletedAt: '2026-12-10T16:15:00Z' }],
    });
    assert.ok(trash.includes('<small>2026-12-11 00:15</small>'));
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});
