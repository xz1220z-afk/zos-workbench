import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { render as renderDecisions } from '../src/app/views/decision-view.mjs';

const root = new URL('../', import.meta.url);

test('decision badges, drawer and filters use Chinese labels while retaining source keys', () => {
  const container = { innerHTML: '' };
  const decisions = [
    { id: 'a', status: 'open', source: 'huahuo', severity: 'high', requiresCeoDecision: true },
    { id: 'b', status: 'open', company: 'wanjia', source: 'feishu', severity: 'medium', requiresCeoDecision: true },
    { id: 'c', status: 'open', source: 'lingli', severity: 'low', requiresCeoDecision: true },
    { id: 'd', status: 'open', source: 'projects', requiresCeoDecision: false },
    { id: 'e', status: 'pending_resolution' },
    { id: 'f', status: 'open', source: 'inbox', severity: '中', requiresCeoDecision: true },
  ];
  renderDecisions(container, { decisions, decisionUi: { action: { decisionId: 'a', action: 'source' } } });
  assert.match(container.innerHTML, /v13-severity-high">高风险<\/span><span>花火影像<\/span>/);
  assert.match(container.innerHTML, /v13-severity-medium">中风险<\/span><span>万嘉网络<\/span>/);
  assert.match(container.innerHTML, /v13-severity-low">低风险<\/span><span>玲丽教育<\/span>/);
  assert.match(container.innerHTML, /v13-severity-medium">中风险<\/span><span>收集箱<\/span>/);
  assert.match(container.innerHTML, /负责人跟进<\/span><span>企业项目<\/span>/);
  assert.match(container.innerHTML, /v13-chip">待确认解除<\/span>/);
  assert.match(container.innerHTML, /v13-chip">花火影像<\/span><h2>查看来源/);
  assert.match(container.innerHTML, /来源系统<\/dt><dd>花火影像<\/dd>/);
  renderDecisions(container, { decisions, decisionUi: { company: 'huahuo', status: 'open' } });
  assert.match(container.innerHTML, /option value="huahuo" selected>花火影像<\/option>/);
  assert.match(container.innerHTML, /option value="open" selected>待处理<\/option>/);
  assert.match(container.innerHTML, /data-decision-card="a"/);
  assert.doesNotMatch(container.innerHTML, /data-decision-card="[bcdef]"/);
});

test('unrecognized decision labels preserve case and render as escaped text only', () => {
  const container = { innerHTML: '' };
  renderDecisions(container, {
    decisions: [
      { id: 'one', status: 'open', source: 'ACME <Labs>', severity: 'Priority "A" & B', requiresCeoDecision: true },
      { id: 'two', status: 'open', company: 'constructor', requiresCeoDecision: true },
      { id: 'three', status: 'Custom<State>' },
    ],
  });
  assert.match(container.innerHTML, /v13-severity-unknown">Priority &quot;A&quot; &amp; B<\/span><span>ACME &lt;Labs&gt;<\/span>/);
  assert.match(container.innerHTML, /待判断<\/span><span>constructor<\/span>/);
  assert.match(container.innerHTML, /v13-chip">Custom&lt;State&gt;<\/span>/);
  assert.doesNotMatch(container.innerHTML, /<Labs>|<State>|\[native code\]/);
});

test('premium interaction stylesheet defines tactile, accessible decision controls', async () => {
  const css = await readFile(new URL('assets/app.css', root), 'utf8');
  assert.match(css, /--motion-fast:\s*140ms/);
  assert.match(css, /\.v13-action:active[^}]*transform:\s*scale\(\.98\)/s);
  assert.match(css, /:focus-visible[^}]*outline/s);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.decision-action-drawer/);
  assert.match(css, /\.decision-action-drawer[\s\S]{0,800}min-height:\s*44px/);
  assert.match(css, /\.decision-card:hover[^}]*translateY\(-2px\)/s);
});

test('hundreds of decision history records render progressively instead of blocking first paint', () => {
  const decisions = Array.from({ length: 343 }, (_, index) => ({
    id: `history-${index}`, status: 'approved', factSummary: `历史 ${index}`, decisionNote: '已处理',
  }));
  const container = { innerHTML: '' };
  renderDecisions(container, {
    decisions,
    decisionUi: { historyLimit: 6, followUpLimit: 6, search: '', company: 'all', status: 'all' },
  });
  assert.equal((container.innerHTML.match(/class="decision-history-row/g) || []).length, 6);
  assert.match(container.innerHTML, /data-decision-load-more="history"/);
});
