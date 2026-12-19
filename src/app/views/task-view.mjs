import { beijingDateTimeInput, localDateTime } from './calendar-view.mjs?v=2.12.10';
import { escapeHtml } from './view-utils.mjs?v=2.12.10';
import { taskCompletion } from '../task-center.mjs?v=2.12.10';

function option(value, label, selected) {
  return `<option value="${escapeHtml(value)}" ${selected === value ? 'selected' : ''}>${escapeHtml(label)}</option>`;
}

const TASK_COMPANIES = new Map([['ceo','个人工作'],['wanjia','万嘉网络'],['huahuo','花火影像'],['lingli','玲丽教育'],['life','个人']]);
function taskDay(value) {
  return localDateTime(value).slice(0, 10);
}

function taskCard(task) {
  const completion = taskCompletion(task);
  const due = localDateTime(task.dueAt).replace('T', ' ') || taskDay(task.dueDate) || '待安排';
  return `<article class="task-center-card" data-task-id="${escapeHtml(task.id || '')}">
    <button class="task-check" data-task-toggle="${escapeHtml(task.id || '')}" aria-label="完成任务">${['done', 'completed'].includes(task.status) ? '✓' : ''}</button>
    <button class="task-card-open" data-task-edit="${escapeHtml(task.id || '')}" aria-label="打开任务：${escapeHtml(task.title)}"><span class="task-card-meta"><span data-priority="${Number(task.priority) || 0}">P${Number(task.priority) || 0}</span><span>${escapeHtml(TASK_COMPANIES.get(task.company || 'ceo') || task.company)}</span><time>${escapeHtml(due)}</time></span><strong>${escapeHtml(task.title)}</strong>${task.description ? `<span class="task-card-description">${escapeHtml(task.description)}</span>` : ''}${completion.total ? `<small>子任务 ${completion.completed}/${completion.total} · ${completion.percent}%</small>` : ''}</button>
    <button class="v13-action" data-task-edit="${escapeHtml(task.id || '')}">编辑</button>
  </article>`;
}

// A date-only deadline lasts through the Beijing day. A time-specific deadline
// can expire within it, but only when the view has a clock for that same day.
export function overdueDeadline(task, today, runNow) {
  if (task.deletedAt || task.completedAt || task.completed || ['done', 'completed', 'cancelled', 'canceled', 'archived', 'deleted', 'closed', 'resolved', 'dismissed', 'ignored'].includes(task.status)) return '';
  const due = task.dueAt || task.dueDate;
  if (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(due)) return '';
  const prefix = due.slice(0, 10);
  if (!Number.isFinite(Date.parse(prefix)) || new Date(prefix).toISOString().slice(0, 10) !== prefix) return '';
  const dateTime = localDateTime(due);
  const day = dateTime.slice(0, 10);
  if (!day || day > today) return '';
  if (day < today) return day;
  if (task.allDay || due.length === 10 || !runNow || taskDay(runNow) !== today) return '';
  const now = typeof runNow === 'number' ? runNow : Date.parse(beijingDateTimeInput(runNow));
  return Date.parse(beijingDateTimeInput(due)) < now ? dateTime : '';
}

function taskMatchesQuickFilter(task, filter, today, localDeviceId, runNow) {
  if (filter === 'today') return [task.startAt, task.dueAt, task.dueDate].some((value) => taskDay(value) === today);
  if (filter === 'overdue') return Boolean(overdueDeadline(task, today, runNow));
  if (filter === 'mine') {
    const creator = String(task.creatorId || task.createdBy || task.deviceId || '').trim();
    return Boolean(creator && localDeviceId && creator === localDeviceId);
  }
  if (filter === 'todo') return !['done', 'completed', 'cancelled'].includes(task.status);
  if (filter === 'done') return ['done', 'completed'].includes(task.status);
  return true;
}

function agentContextNotice(context) {
  if (!context?.agentId) return '';
  return `<section class="task-agent-context" aria-label="已带入 Agent 上下文">
    <div><span class="v14-kicker">已带入 Agent 上下文</span><strong>${escapeHtml(context.agentName || context.name || context.agentId)}</strong><small>${escapeHtml(context.agentId)} · ${escapeHtml(context.agentStatus || context.status || 'draft')}</small></div>
    <p>当前仅用于草稿或只读分析，不会自动执行外部动作。保存任务也不会写入 Vault、飞书或发送消息。${context.localOnly ? '该私密任务只保存在本机，不参与云同步。' : ''}</p>
  </section>`;
}

export function render(container, viewModel = {}) {
  if (!container) return;
  const allTasks = [...(viewModel.tasks || []), ...(viewModel.localAgentTasks || [])];
  const activeFilter = viewModel.taskQuickFilter || 'all';
  const tasks = allTasks.filter((task) => taskMatchesQuickFilter(task, activeFilter, viewModel.today || taskDay(new Date().toISOString()), viewModel.taskOwnerDeviceId || viewModel.deviceId, viewModel.runNow));
  const draft = viewModel.taskDraft || {};
  const drawer = viewModel.taskDrawerOpen ? `<aside class="task-drawer" role="dialog" aria-modal="true" aria-labelledby="taskEditorTitle">
    <form id="richTaskForm" data-task-form>
      <header><div><span class="v14-kicker">EXECUTION TASK</span><h2 id="taskEditorTitle">${draft.id ? '编辑任务' : '新建任务'}</h2></div><button type="button" data-task-close aria-label="关闭">×</button></header>
      ${agentContextNotice(draft.agentContext)}
      <input type="hidden" name="id" value="${escapeHtml(draft.id || '')}">
      <label class="task-field task-field-wide">标题<input id="task-title" name="title" required maxlength="200" value="${escapeHtml(draft.title || '')}" placeholder="下一步要完成什么？"></label>
      <label class="task-field task-field-wide">说明<textarea id="task-description" name="description" rows="3" placeholder="背景、交付标准或注意事项">${escapeHtml(draft.description || '')}</textarea></label>
      <label class="task-field">开始时间<input id="task-start-at" name="startAt" type="datetime-local" value="${escapeHtml(localDateTime(draft.startAt))}"></label>
      <label class="task-field">截止时间<input id="task-due-at" name="dueAt" type="datetime-local" value="${escapeHtml(localDateTime(draft.dueAt))}"></label>
      <label class="task-field task-inline"><input name="allDay" type="checkbox" ${draft.allDay ? 'checked' : ''}>全天任务</label>
      <label class="task-field">优先级<select id="task-priority" name="priority">${[0, 1, 2, 3].map((value) => option(String(value), `P${value}`, String(draft.priority ?? 0))).join('')}</select></label>
      <label class="task-field">公司<select id="task-company" name="company">${[...TASK_COMPANIES].map(([value,label]) => option(value,label,draft.company || 'ceo')).join('')}</select></label>
      <label class="task-field">标签<input id="task-tags" name="tags" value="${escapeHtml((draft.tags || []).join('、'))}" placeholder="经营、回款、交付"></label>
      <label class="task-field">项目<input id="task-project" name="projectId" value="${escapeHtml(draft.projectId || '')}" placeholder="项目 ID（可选）"></label>
      <label class="task-field">清单<input name="listId" value="${escapeHtml(draft.listId || '')}" placeholder="清单 ID（可选）"></label>
      <label class="task-field">业务类型<select name="businessEntityType">${[['','不绑定'],['merchant','商家'],['project','项目'],['intelligence','情报'],['client','客户']].map(([value,label]) => option(value,label,draft.businessEntityType || '')).join('')}</select></label>
      <label class="task-field">业务对象<input id="task-business-entity" name="businessEntityId" value="${escapeHtml(draft.businessEntityId || '')}" placeholder="商家/项目/情报 ID"></label>
      <label class="task-field">执行人<input name="assigneeIds" value="${escapeHtml((draft.assigneeIds || []).join('、'))}" placeholder="姓名或成员 ID，顿号分隔"></label>
      <label class="task-field">预计分钟<input id="task-estimate" name="estimateMinutes" type="number" min="1" max="1440" value="${escapeHtml(draft.estimateMinutes || '')}"></label>
      <label class="task-field">提醒时间<input id="task-reminder" name="reminderAt" type="datetime-local" value="${escapeHtml(localDateTime(draft.reminderAt))}"></label>
      <label class="task-field">重复<select id="task-recurrence" name="recurrence">${[['','不重复'],['daily','每天'],['weekly','每周'],['monthly','每月'],['yearly','每年']].map(([value,label]) => option(value,label,draft.recurrence || '')).join('')}</select></label>
      <label class="task-field task-field-wide">子任务（每行一项）<textarea id="task-subtasks" name="subtasks" rows="4" placeholder="联系负责人&#10;核对数据&#10;提交结果">${escapeHtml((draft.subtasks || []).map((item) => item.title).join('\n'))}</textarea></label>
      <footer>${draft.id ? `<button type="button" class="v13-action task-delete-action" data-task-delete="${escapeHtml(draft.id)}">删除任务</button>` : ''}<button type="button" class="v13-action" data-task-close>取消</button><button class="v13-action v13-action-primary" type="submit">保存任务</button></footer>
    </form>
  </aside><div class="task-drawer-backdrop" data-task-close></div>` : '';
  const filterButton = (value, label, attribute = 'data-task-quick-filter') => `<button ${attribute}="${value}" class="${activeFilter === value ? 'active' : ''}" aria-pressed="${activeFilter === value}">${label}</button>`;
  container.innerHTML = `<section class="task-center-shell"><div class="v14-section-head"><div><span class="v14-kicker">TASK CENTER · 跨端同步</span><h3>执行任务</h3><p>任务可绑定公司、项目、商家、提醒与专注记录。</p></div><button class="v13-action v13-action-primary" data-task-capture>＋ 新建任务</button></div><nav class="mobile-task-quick-filters" aria-label="任务快捷筛选">${filterButton('today', '今日')}${filterButton('overdue', '逾期')}${filterButton('mine', '我创建的')}</nav><details class="task-full-filters" ${viewModel.isMobile ? '' : 'open'}><summary>完整筛选</summary><div class="task-full-filter-options" role="group" aria-label="任务完整筛选">${filterButton('all', '全部', 'data-task-full-filter')}${filterButton('todo', '进行中', 'data-task-full-filter')}${filterButton('done', '已完成', 'data-task-full-filter')}</div></details><div class="task-center-list">${tasks.map(taskCard).join('') || '<div class="v13-state" data-state="empty">暂无任务，先建立一个明确的下一步动作。</div>'}</div>${drawer}</section>`;
}
