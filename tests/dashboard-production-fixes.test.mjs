import test from 'node:test';
import assert from 'node:assert/strict';

import { render } from '../src/app/views/dashboard-view.mjs';
import { render as renderDecisions } from '../src/app/views/decision-view.mjs';
import { render as renderMobile } from '../src/app/views/mobile-view.mjs';

test('CEO dashboard formats money and never exposes JavaScript object placeholders', () => {
  const container = { innerHTML: '' };
  render(container, {
    today: '2026-08-02',
    state: 'ready',
    sources: {
      wanjia: { summary: { paymentGmv: 2882883.6000000043 } },
      huahuo: { summary: { outstandingAmount: 28000 } },
    },
    todayTop3: [{ id: 'a1', title: { text: '确认项目动作' } }],
    decisions: [{ id: 'd1', factSummary: { text: '核对项目状态' }, category: 'high_risk', severity: 'high', status: 'open' }],
    health: [], mustRead: [], calendar: [], calendarConflicts: [],
  });

  assert.match(container.innerHTML, /¥2,882,883\.60/);
  assert.match(container.innerHTML, /确认项目动作/);
  assert.match(container.innerHTML, /核对项目状态/);
  assert.doesNotMatch(container.innerHTML, /2882883\.6000000043|\[object Object\]/);
});

test('decision center also normalizes legacy rich-value decisions', () => {
  const container = { innerHTML: '' };
  renderDecisions(container, { state: 'ready', decisions: [{
    id: 'd-rich', status: 'open', severity: 'high',
    factSummary: { text: '确认客户交付时间' },
    recommendedAction: { text: '今天联系负责人' },
  }] });
  assert.match(container.innerHTML, /确认客户交付时间/);
  assert.match(container.innerHTML, /今天联系负责人/);
  assert.doesNotMatch(container.innerHTML, /\[object Object\]/);
});

test('decision surfaces separate CEO choices from owner follow-up and resolved history', () => {
  const decisions = [
    { id: 'ceo', status: 'open', category: 'revenue_pending', severity: 'high', factSummary: '花火项目待回款', recommendedAction: '确认收款方案' },
    { id: 'follow', status: 'open', category: 'stale', severity: 'medium', factSummary: '普通项目超过 7 天未更新', recommendedAction: '负责人跟进' },
    { id: 'history', status: 'pending_resolution', severity: 'high', factSummary: '旧风险', decisionNote: '来源风险已消失，等待人工确认解除' },
  ];
  const dashboard = { innerHTML: '' };
  render(dashboard, { state: 'ready', today: '2026-08-07', decisions, health: [], mustRead: [], calendar: [], calendarConflicts: [] });
  assert.match(dashboard.innerHTML, /<span>待我决策<\/span><strong>1<\/strong>/);
  assert.match(dashboard.innerHTML, /花火项目待回款/);
  assert.doesNotMatch(dashboard.innerHTML, /普通项目超过 7 天未更新|来源风险已消失/);

  const center = { innerHTML: '' };
  renderDecisions(center, { state: 'ready', decisions });
  assert.match(center.innerHTML, /需要你决定[\s\S]*1/);
  assert.match(center.innerHTML, /负责人跟进[\s\S]*1/);
  assert.match(center.innerHTML, /解除确认与历史<\/span><strong>1<\/strong>/);
  assert.match(center.innerHTML, /其中 1 条待确认解除/);
  assert.doesNotMatch(center.innerHTML, /已归档历史/);
  assert.match(center.innerHTML, /data-decision-action="approve"/);
  assert.match(center.innerHTML, /data-decision-action="delegate"/);
  assert.match(center.innerHTML, /data-decision-action="defer"/);
  assert.match(center.innerHTML, /data-decision-source="ceo"/);
  assert.equal((center.innerHTML.match(/data-preview-decision=/g) || []).length, 0);

  const mobile = { innerHTML: '' };
  renderMobile(mobile, { decisions });
  assert.match(mobile.innerHTML, /1 项需要确认/);
});

test('decision inbox limits history, exposes load more and renders a safe action drawer', () => {
  const history = Array.from({ length: 20 }, (_, index) => ({
    id: `history-${index}`, status: index === 0 ? 'pending_resolution' : 'approved',
    severity: 'medium', factSummary: `历史事项 ${index}`, decisionNote: '已处理',
  }));
  const container = { innerHTML: '' };
  renderDecisions(container, {
    state: 'ready',
    decisions: [
      { id: 'ceo', status: 'open', category: 'revenue_pending', severity: 'high', factSummary: '待确认回款', recommendedAction: '确认方案' },
      ...history,
    ],
    decisionUi: {
      action: { decisionId: 'ceo', action: 'approve' }, busy: false, error: null,
      search: '', company: 'all', status: 'all', followUpLimit: 6, historyLimit: 6,
    },
  });

  assert.equal((container.innerHTML.match(/class="decision-history-row/g) || []).length, 6);
  assert.match(container.innerHTML, /data-decision-load-more="history"/);
  assert.match(container.innerHTML, /role="dialog"/);
  assert.match(container.innerHTML, /data-decision-confirm/);
  assert.doesNotMatch(container.innerHTML, /历史事项 19/);

  const pending = { innerHTML: '' };
  renderDecisions(pending, {
    state: 'ready', decisions: [history[0]],
    decisionUi: { action: null, search: '', company: 'all', status: 'all', followUpLimit: 6, historyLimit: 6 },
  });
  assert.match(pending.innerHTML, /data-decision-action="resolve"/);
  assert.match(pending.innerHTML, /data-decision-action="reopen"/);
  assert.doesNotMatch(pending.innerHTML, /data-preview-decision/);
});

test('home distinguishes the business date, read time and missing values', () => {
  const container = { innerHTML: '' };
  const model = {
    sources: {
      wanjia: {
        summary: { paymentGmv: 0 },
        dataStatus: { state: 'realtime_validated', dataDate: '2026-12-09' },
        fetchedAt: '2026-12-10T10:40:15Z',
      },
      huahuo: { fetchedAt: 'invalid' },
    },
    reminderQueue: [],
  };

  render(container, model);
  assert.match(container.innerHTML, /万嘉网络<\/span><strong>¥0\.00<\/strong>.*数据截至 2026-12-09.*最近读取 2026-12-10 18:40（北京时间）/);
  assert.match(container.innerHTML, /花火影像<\/span><strong>待核验<\/strong>.*数据截至 待核验.*最近读取 待核验/);

  render(container, { ...model, online: false });
  assert.match(container.innerHTML, /万嘉网络<\/span><strong>待核验<\/strong>.*数据截至 2026-12-09/);
  assert.match(container.innerHTML, /提醒待核验/);
  assert.doesNotMatch(container.innerHTML, /0 条提醒/);
});

test('confirmed business reads override an Edge offline signal without certifying other sources', () => {
  const model = {
    online: false,
    sources: {
      huahuo: { summary: { outstandingAmount: 0 }, fetchedAt: '2026-12-10T10:40:15Z' },
      lingli: { summary: { received: 50 } },
    },
    autoRefresh: { phase: 'partial', succeeded: ['huahuo'], failed: [{ source: 'lingli' }] },
  };
  const desktop = { innerHTML: '' };
  const mobile = { innerHTML: '' };
  render(desktop, model);
  renderMobile(mobile, model);
  assert.match(desktop.innerHTML, /部分来源未更新/);
  assert.doesNotMatch(desktop.innerHTML, /离线 · 使用缓存/);
  for (const view of [desktop, mobile]) {
    assert.match(view.innerHTML, /花火影像<\/span><strong>¥0\.00<\/strong>.*最近读取 2026-12-10 18:40/);
    assert.match(view.innerHTML, /玲丽教育<\/span><strong>待核验<\/strong>/);
  }
});

test('a calendar-only refresh failure leaves verified decision and intelligence counts visible', () => {
  const container = { innerHTML: '' };
  render(container, {
    today: '2026-12-10',
    autoRefresh: {
      phase: 'partial', succeeded: ['sync', 'wanjia', 'huahuo', 'lingli', 'projects', 'intelligence'],
      failed: [{ source: 'calendar', safeCode: 'source_timeout' }],
    },
    decisions: [], mustRead: [], calendarConflicts: [],
  });
  assert.match(container.innerHTML, /待我决策<\/span><strong>0<\/strong>/);
  assert.match(container.innerHTML, /行业情报<\/span><strong>0<\/strong>/);
  assert.match(container.innerHTML, /日历冲突<\/span><strong>待核验<\/strong>/);
});

test('home agenda uses the Beijing day and the full deadlines drawer includes every row', () => {
  const container = { innerHTML: '' };
  const calendar = [
    { id: 'yesterday', title: '昨日旧日程', startAt: '2026-12-09T09:00:00+08:00' },
    { id: 'today', title: '今天跨午夜日程', startAt: '2026-12-09T23:00:00+08:00', endAt: '2026-12-10T01:00:00+08:00' },
    { id: 'tomorrow', title: '明日新日程', startAt: '2026-12-11T09:00:00+08:00' },
    { id: 'private', title: '私人标题不能展示', privacy: 'private', startAt: '2026-12-10T15:00:00+08:00' },
  ];
  const work = Array.from({ length: 6 }, (_, index) => ({ title: `验收期限${index + 1}`, days: index + 1 }));
  render(container, { today: '2026-12-10', calendar, importantDates: { work }, importantDatesPanel: 'work' });
  assert.match(container.innerHTML, /今天跨午夜日程/);
  assert.match(container.innerHTML, /个人安排/);
  assert.doesNotMatch(container.innerHTML, /昨日旧日程|明日新日程|私人标题不能展示/);
  const [page, dialog] = container.innerHTML.split('role="dialog"');
  assert.doesNotMatch(page, /验收期限5|验收期限6/);
  assert.match(dialog, /验收期限5.*验收期限6/);
});

test('home uses a validated complete-day snapshot rather than zero from an empty realtime view', () => {
  const container = { innerHTML: '' };
  const dataDate = '2026-12-09';
  const status = { state: 'historical_snapshot', validation: 'passed', dataDate, latestRecordCount: 2 };
  const source = {
    dataStatus: status,
    summary: { paymentGmv: 0 },
    latestSnapshot: { dataDate, records: [{ dataDate, paymentGmv: 20.1 }, { dataDate, paymentGmv: 0 }] },
  };
  render(container, { today: '2026-12-10', sources: { wanjia: source } });
  assert.match(container.innerHTML, /万嘉网络<\/span><strong>¥20\.10<\/strong>.*最近批次支付 GMV.*数据截至 2026-12-09/);
  render(container, { today: '2026-12-10', sources: { wanjia: { ...source, dataStatus: { ...status, latestRecordCount: 3 } } } });
  assert.match(container.innerHTML, /万嘉网络<\/span><strong>待核验<\/strong>/);
});

test('dated ERP flags are separate from CEO decisions and suppressed for incomplete batches', () => {
  const dataDate = '2026-12-22';
  const records = ['高退款','零核销且高退款','零GMV'].map((anomalyFlag,i) => ({merchantId:String(i),dataDate,riskLevel:'高',anomalyFlag}));
  const wanjia = {dataStatus:{dataDate,state:'historical_snapshot',validation:'passed',latestRecordCount:3},latestSnapshot:{dataDate,records}};
  const model = {today:'2026-12-23',sources:{wanjia},decisions:[],state:'ready'};
  const center = {};
  renderDecisions(center,model);
  assert.match(center.innerHTML,/3 家有风险标记，其中 2 家涉及高退款/);
  assert.match(center.innerHTML,/需要你决定<\/span><strong>0/);
  wanjia.dataStatus.latestRecordCount++;
  renderDecisions(center,model);
  assert.doesNotMatch(center.innerHTML,/经营提醒/);
});
