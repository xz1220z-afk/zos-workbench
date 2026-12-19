import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchIndex, searchWorkspace } from '../src/app/search-center.mjs';
import { render } from '../src/app/views/search-view.mjs';
import { createCeoOsApplication } from '../src/app.mjs';
import { createStateStore } from '../src/app/state-store.mjs';

test('search distinguishes business facts, knowledge metadata and private life', () => {
  const index = buildSearchIndex({
    business: [{ id: 'b1', title: '万嘉商家项目', company: '万嘉', updatedAt: '2026-08-02' }],
    knowledge: [{ path: 'SOP/商家跟进.md', title: '商家跟进 SOP', tags: ['运营'] }],
    life: [{ id: 'l1', title: '家庭聚会', privacy: 'private' }],
  });
  assert.deepEqual(new Set(index.map((item) => item.authority)), new Set(['business_fact', 'knowledge_metadata', 'private_life']));
  assert.equal(searchWorkspace(index, '商家')[0].authority, 'business_fact');
  assert.equal(searchWorkspace(index, '家庭', { includePrivate: false }).length, 0);
});


test('results carry fixed-route targets for their original records', () => {
  const index = buildSearchIndex({
    tasks: [{ id: 'task-1', title: '验收任务' }],
    projects: [{ id: 'project-1', name: '验收项目' }],
    agents: [{ agentId: 'AG-001', name: '验收助手' }],
    actions: [{ id: 'inbox-1', title: '验收收集项' }],
    knowledge: [{ path: '验收.md' }],
  });
  assert.deepEqual(index.map((item) => item.target), [
    { page: 'tasks', kind: 'task', id: 'task-1' },
    { page: 'enterprise', kind: 'project', id: 'project-1' },
    { page: 'agent-workbench', kind: 'agent', id: 'AG-001' },
    null,
    { page: 'inbox' },
  ]);
  const root = { innerHTML: '' };
  render(root, { searchQuery: '验收任务', searchResults: searchWorkspace(index, '验收任务') });
  assert.match(root.innerHTML, /<button type="button"[^>]*data-search-result="0"[^>]*>验收任务<\/button>/);
});

test('clicking a search result opens the specific task in the task editor', async () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const store = createStateStore({ storage, deviceId: 'mac-1' });
  store.saveEntity('tasks', { id: 'task-1', title: '验收任务' });
  const listeners = new Map();
  const pages = [];
  const app = createCeoOsApplication({
    storage, store, createOperatingRuntime: false, navigateTo: (page) => pages.push(page),
    document: { getElementById: () => null, addEventListener(type, handler) { listeners.set(type, [...(listeners.get(type) || []), handler]); } },
  });
  await app.start();
  app.runtime.searchQuery = '验收任务';
  const trigger = { dataset: { searchResult: '0' } };
  await Promise.all(listeners.get('click').map((listener) => listener({
    target: { closest: (selector) => selector === '[data-search-result]' ? trigger : null },
  })));
  assert.deepEqual(pages, ['tasks']);
  assert.equal(app.runtime.taskDrawerOpen, true);
  assert.equal(app.runtime.taskDraft.id, 'task-1');
  app.stop();
});
test('work search excludes local/private/removed data, normalizes full-width identifiers, and keeps separate private scope',()=>{
  const rows=buildSearchIndex({
    business:[{source:'wanjia',merchantId:'００１',merchantName:'商户样例',industry:'生活'}],
    agents:[{agentId:'REL-001',name:'样例私人助手'}],
    tasks:[
      {id:'p',title:'样例私事',privacy:'private'},
      {id:'a',title:'样例历史',status:'archived'},
      {id:'b',title:'样例已删除',deletedAt:'2026-11-30'},
      {id:'c',title:'样例本机',agentContext:{agentId:'rel-001'}},
      {id:'d',title:'样例任务',status:'done'},
    ],intelligence:[{externalId:'ix',company:'huahuo',title:'样例资讯',factSummary:'本周资讯',publishedAt:'2026-12-03'}],
  });
  const query=(q,opts)=>searchWorkspace(rows,q,opts).map(x=>x.target?.id);
  assert.deepEqual(query('样例',{scope:'task'}),['d']);
  assert.deepEqual(query('样例',{scope:'private',includePrivate:true}),['p']);
  assert.deepEqual(query('样例',{scope:'private',includePrivate:false}),[]);
  assert.deepEqual(query('万嘉 001',{scope:'customer'}),['００１']);
  assert.deepEqual(query('本周 2026-12-03 花火',{scope:'intelligence'}),['ix']);
  assert.deepEqual(query('样例').sort(),['００１','d','ix'].sort());
});
test('completing a task stamps its transition, reopening clears it, edits keep the date and logout clears search',async()=>{
  const values=new Map();
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  const store=createStateStore({storage,deviceId:'test-transition'});
  let time='2026-12-18T07:30:00+08:00';
  const app=createCeoOsApplication({storage,store,createOperatingRuntime:false,now:()=>time,
    document:{getElementById:()=>null,addEventListener(){}}});
  await app.start();
  try {
    app.saveTask({id:'t',title:'更新演示',status:'todo'});
    app.saveTask({id:'t',status:'done'});
    const task=()=>store.load().collections.tasks.find(t=>t.id==='t');
    const initial=time;
    assert.equal(task().completedAt,initial);
    time='2026-12-19T07:30:00+08:00';
    app.saveTask({id:'t',title:'已改标题'});
    assert.equal(task().completedAt,initial);
    app.saveTask({id:'t',status:'todo'});
    assert.equal(task().completedAt,null);
    app.saveTask({id:'t',status:'completed'});
    assert.equal(task().completedAt,time);
    Object.assign(app.runtime,{searchQuery:'个人示例',searchScope:'private',searchResults:[{title:'个人示例'}]});
  } finally {app.stop();}
  assert.equal(app.runtime.searchQuery,'');
  assert.equal(app.runtime.searchScope,'all');
  assert.deepEqual(app.runtime.searchResults,[]);
});
