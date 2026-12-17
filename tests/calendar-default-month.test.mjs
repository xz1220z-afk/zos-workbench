import test from 'node:test';
import assert from 'node:assert/strict';
import { createCeoOsApplication } from '../src/app.mjs';
import { calendarLayout } from '../src/app/calendar-center.mjs';
import { renderCalendarHtml } from '../src/app/views/calendar-view.mjs';

test('calendar opens in month mode by default and keeps other views optional', () => {
  const app = createCeoOsApplication({ document: { getElementById: () => null, addEventListener() {} }, storage: { getItem: () => null, setItem() {} }, createOperatingRuntime: false });
  assert.equal(app.runtime.calendarView, 'month');
  app.setCalendarView('week');
  assert.equal(app.runtime.calendarView, 'week');
  app.setCalendarView('unsupported');
  assert.equal(app.runtime.calendarView, 'month');
});

test('calendar helpers and rendering also default to the month view', () => {
  assert.equal(calendarLayout([], { anchor: '2026-08-08' }).view, 'month');
  assert.match(renderCalendarHtml({ calendarAnchor: '2026-08-08', calendar: [] }), /calendar-month-grid/);
});

test('month columns start on Monday and mark today separately from a selected date', () => {
  const model = { calendarAnchor: '2026-12-16', today: '2026-12-16', calendar: [],
    calendarSelection: { startDate: '2026-12-17' } };
  const html = renderCalendarHtml(model);
  assert.deepEqual([...html.matchAll(/class="calendar-weekday">周(.)</g)].map(match => match[1]), [...'一二三四五六日']);
  const days = [...html.matchAll(/<section class="calendar-day[^"]*" data-calendar-select-date="([^"]+)"[^>]*>/g)];
  assert.equal(days.length, 42);
  assert.equal(days[0][1], '2026-11-30');
  assert.deepEqual(days.filter(([tag]) => tag.includes('aria-current="date"')).map(([,date]) => date), [model.today]);
  assert.match(days.find(([, date]) => date === '2026-12-17')[0], /is-selected/);
  assert.doesNotMatch(renderCalendarHtml({ ...model, calendarView: 'week' }), /calendar-weekday/);
});

test('month counts include only the displayed events and open the same day details', () => {
  const date = '2026-12-16';
  const events = ['例会', '复盘'].map((title, i) => ({
    id: 'ev-' + i, title, startAt: date + 'T02:00:00.000Z', endAt: date + 'T02:30:00.000Z',
  }));
  const model = { calendarAnchor: date, calendar: events, calendarFiltered: events.slice(0, 1),
    calendarDaySheetOpen: true, calendarSelectedDate: date };
  const html = renderCalendarHtml(model);
  assert.match(html, /class="calendar-day-count">1 项/);
  assert.match(html, /calendar-day-sheet-events">[\s\S]*例会/);
  assert.doesNotMatch(html, /复盘/);
  assert.match(renderCalendarHtml({ ...model, calendarFiltered: events }), /class="calendar-day-count">2 项/);
  assert.doesNotMatch(renderCalendarHtml({ ...model, calendarView: 'week' }), /calendar-day-count/);
});
