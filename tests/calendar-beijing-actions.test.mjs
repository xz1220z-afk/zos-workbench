import test from 'node:test';
import assert from 'node:assert/strict';
import { createCeoOsApplication } from '../src/app.mjs';

async function calendarActions(t) {
  const previousZone = process.env.TZ;
  const originalFormData = globalThis.FormData;
  process.env.TZ = 'America/Los_Angeles';
  globalThis.FormData = class extends URLSearchParams {
    constructor(form) { super(form.fields); }
  };
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
    globalThis.FormData = originalFormData;
  });
  const listeners = new Map();
  const memory = new Map();
  const app = createCeoOsApplication({
    document: {
      addEventListener(name, callback) { listeners.set(name, callback); },
      getElementById: () => null,
    },
    storage: {
      getItem: key => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, value),
      removeItem: key => memory.delete(key),
    },
    createOperatingRuntime: false,
    fetchImpl: async () => ({ ok: false }),
    now: () => '2026-12-11T00:00:00+08:00',
  });
  t.after(() => app.stop());
  await app.start();
  return {
    app,
    submit: fields => listeners.get('submit')({
      preventDefault() {},
      target: { matches: selector => selector === '[data-calendar-form]', fields },
    }),
    drop: (id, date) => listeners.get('drop')({
      preventDefault() {},
      dataTransfer: { getData: () => id },
      target: { closest: () => ({ dataset: { calendarDropDate: date } }) },
    }),
  };
}

test('calendar form saves a Beijing midnight weekly event on the intended weekday', async t => {
  const { app, submit } = await calendarActions(t);
  await submit({
    title: '周一例会', scheduleKind: 'calendar', recurrenceFrequency: 'weekly',
    startAt: '2026-12-14T00:10', endAt: '2026-12-14T01:00',
  });
  const [meeting] = app.store.load().collections.calendar;
  assert.equal(meeting.startAt, '2026-12-13T16:10:00.000Z');
  assert.equal(meeting.endAt, '2026-12-13T17:00:00.000Z');
  const days = app.viewModel().calendarLayout.days.filter(day => day.events.some(row => row.title === meeting.title));
  assert.deepEqual(days.slice(0, 2).map(day => day.date), ['2026-12-14', '2026-12-21']);
});

test('calendar task form saves start, deadline and reminder in Beijing and drag preserves duration', async t => {
  const { app, submit, drop } = await calendarActions(t);
  await submit({
    title: '核对日报', scheduleKind: 'task', occupyCalendar: 'on',
    startAt: '2026-12-11T00:10', dueAt: '2026-12-11T01:00', reminderAt: '2026-12-10T23:55',
  });
  const [task] = app.store.load().collections.tasks;
  assert.equal(new Date(task.startAt).toISOString(), '2026-12-10T16:10:00.000Z');
  assert.equal(new Date(task.dueAt).toISOString(), '2026-12-10T17:00:00.000Z');
  assert.equal(new Date(task.reminderAt).toISOString(), '2026-12-10T15:55:00.000Z');
  drop(task.id, '2026-12-15');
  const [moved] = app.store.load().collections.tasks;
  assert.equal(moved.startAt, '2026-12-14T16:10:00.000Z');
  assert.equal(moved.dueAt, '2026-12-14T17:00:00.000Z');
});

test('dragging an event across a device daylight saving boundary keeps the Beijing time and precision', async t => {
  const { app, drop } = await calendarActions(t);
  app.saveCalendar({
    title: '跨时区日程', startAt: '2026-06-15T00:10:20.123+08:00', endAt: '2026-06-15T02:30:00+08:00',
  });
  const [event] = app.store.load().collections.calendar;
  drop(event.id, '2026-12-11');
  const [moved] = app.store.load().collections.calendar;
  assert.equal(moved.startAt, '2026-12-10T16:10:20.123Z');
  assert.equal(moved.endAt, '2026-12-10T18:30:00.000Z');
});

test('dragging a deadline-only calendar task preserves its Beijing deadline without inventing a start', async t => {
  const { app, drop } = await calendarActions(t);
  app.saveTask({ title: '截止事项', dueAt: '2026-12-11T23:59:00+08:00', occupyCalendar: true });
  const [task] = app.store.load().collections.tasks;
  drop(task.id, '2027-01-01');
  const [moved] = app.store.load().collections.tasks;
  assert.equal(moved.startAt, null);
  assert.equal(moved.dueAt, '2027-01-01T15:59:00.000Z');
});

test('an event created in the calendar can be reopened immediately using the returned id', async t => {
  const { app } = await calendarActions(t);
  const event = app.saveCalendar({ title: '复盘', startAt: '2026-12-11T10:00:00+08:00' });
  assert.ok(event.id);
  assert.equal(event.id, app.store.load().collections.calendar[0].id);
  app.saveCalendar({ id: event.id, title: '经营复盘' });
  const records = app.store.load().collections.calendar;
  assert.equal(records.length, 1);
  assert.equal(records[0].title, '经营复盘');
});
