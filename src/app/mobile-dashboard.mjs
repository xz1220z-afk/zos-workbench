import { todayWorkEvents } from './calendar-center.mjs?v=2.12.10';

function countStatus(runs, values) {
  return runs?.filter((run) => values.includes(run.status)).length ?? null;
}

export function buildMobileDashboard(viewModel = {}) {
  const declaredTotal = viewModel.agentOsOverview?.summary?.total;
  const total = Number.isSafeInteger(declaredTotal) && declaredTotal >= 0 ? declaredTotal : null;
  const runs = Array.isArray(viewModel.agentRuns) && (viewModel.agentRuns.length || total !== null)
    ? viewModel.agentRuns
    : null;
  return {
    headline: viewModel.homePresence || { title: '等待当前事实', summary: '刷新来源后生成今日行动摘要。' },
    agentMetrics: {
      total,
      running: countStatus(runs, ['running', 'executing']),
      completed: countStatus(runs, ['completed']),
      failed: countStatus(runs, ['failed', 'error']),
    },
    topActions: (viewModel.todayTop3 || []).slice(0, 3),
    sections: [
      { id: 'companies', pageId: 'local-life', count: Object.keys(viewModel.companyOperating || {}).length },
      { id: 'calendar', pageId: 'calendar', count: todayWorkEvents(viewModel.calendar, viewModel.today).length },
      { id: 'intelligence', pageId: 'intelligence', count: (viewModel.mustRead || []).length },
      { id: 'health', pageId: 'health', count: (viewModel.health || []).filter((item) => item.state !== 'synced').length },
    ],
  };
}
