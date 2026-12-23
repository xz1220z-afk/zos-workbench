import { isWork, COMPANIES } from './executive-facts.mjs?v=2.15.1';

export const SEARCH_SCOPES=Object.freeze({all:'全部',project:'项目',customer:'客户与商户',task:'任务',intelligence:'情报',agent:'Agent',knowledge:'知识',private:'私人'});
const normalize=value=>text(value).normalize('NFKC').toLocaleLowerCase('zh-CN');
function text(value) { return String(value || '').trim(); }

function entry(item, authority, source, fallbackId, target = null) {
  return {
    id: text(item.id || item.path || fallbackId),
    title: text(item.title || item.name || item.path || '未命名'),
    subtitle: text(item.company || item.folder || item.sourceName || item.status),
    tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
    authority, source, updatedAt: item.updatedAt || item.sourceUpdatedAt || item.mtime || null,
    privacy: isWork(item)?'work':'private', target,
    excluded: Boolean(item.deletedAt || item.deleted || item.archivedAt || item.archived || item.localOnly || item.agentContext?.localOnly || ['deleted','cancelled','canceled','void','archived'].includes(item.status)
      || [item.agentId,item.agentContext?.agentId].some(id=>String(id || '').toUpperCase()==='REL-001')),
  };
}

export function buildSearchIndex({
  business = [], tasks = [], projects = [], agents = [], knowledge = [], intelligence = [], actions = [], life = [],
  content = [], reading = [], cards = [], social = [], agentRuns = [], assets = [], brainstorms = [],
} = {}) {
  return [
    ...business.map((item, index) => {
      const page = { wanjia: 'local-life', huahuo: 'spark-media', lingli: 'lingli' }[item.source];
      const id = text(item.merchantId || item.id || item.sourceRecordId);
      const kind = id ? ({wanjia:'merchant',huahuo:'shoot',lingli:'school'}[item.source] || null) : null;
      const company=COMPANIES[item.source]?.name || item.company;
      const client=text(item.clientName || item.customerName);
      const fact={...item,title:item.title || item.projectName || item.merchantName,company:[company,client,item.dataDate].filter(Boolean).join(' · '),
        tags:[...(Array.isArray(item.tags)?item.tags:[]),item.merchantId,item.projectType,item.shootingDate,item.industry].filter(Boolean)};
      const scopes=[...((item.projectName || kind==='shoot')?['project']:[]),...((client || kind==='merchant')?['customer']:[])];
      return {...entry(fact, 'business_fact', item.source || 'feishu', `business-${index}`, page ? { page, kind, id } : null),scopes};
    }),
    ...tasks.map((item, index) => entry(item, 'user_action', 'zos', `task-${index}`, { page: 'tasks', kind: 'task', id: text(item.id) })),
    ...projects.map((item, index) => entry(item, 'user_action', 'zos', `project-${index}`, { page: 'enterprise', kind: 'project', id: text(item.id) })),
    ...agents.map((item, index) => entry({ ...item, id: item.agentId }, 'agent_record', 'agent_identity', `identity-${index}`, { page: 'agent-workbench', kind: 'agent', id: text(item.agentId) })),
    ...knowledge.map((item, index) => entry(item, 'knowledge_metadata', 'obsidian', `knowledge-${index}`)),
    ...intelligence.map((item, index) => entry({...item,company:[item.sourceName,COMPANIES[item.company]?.name || item.company,String(item.publishedAt || item.sourceDate || '').slice(0,10)].filter(Boolean).join(' · '),tags:[...(Array.isArray(item.tags)?item.tags:[]),item.factSummary].filter(Boolean)}, 'intelligence_candidate', item.sourceName || 'intelligence', `intel-${index}`, { page: 'intelligence', kind: item.externalId ? 'intelligence' : null, id: text(item.externalId) })),
    ...actions.map((item, index) => entry(item, 'user_action', 'zos', `action-${index}`, { page: 'inbox' })),
    ...life.map((item, index) => entry(item, 'private_life', 'life', `life-${index}`)),
    ...content.map((item, index) => entry(item, 'content_work', 'content_growth', `content-${index}`)),
    ...reading.map((item, index) => entry(item, 'knowledge_metadata', 'reading', `reading-${index}`)),
    ...cards.map((item, index) => entry(item, 'knowledge_metadata', 'knowledge_card', `card-${index}`)),
    ...social.map((item, index) => entry({ ...item, title: item.claim, name: item.claim }, 'intelligence_candidate', 'social_insight', `social-${index}`)),
    ...agentRuns.map((item, index) => entry({ ...item, title: item.objective, name: item.objective }, 'agent_record', 'agent_run', `agent-${index}`)),
    ...assets.map((item, index) => entry(item, 'content_asset', 'content_asset', `asset-${index}`)),
    ...brainstorms.map((item, index) => entry(item, 'knowledge_metadata', 'brainstorm', `brainstorm-${index}`)),
  ];
}

function matchesScope(item,scope) {
  if (scope==='private') return item.privacy==='private' || item.authority==='private_life';
  if (scope==='all') return true;
  if (item.scopes?.includes(scope) || item.target?.kind===scope) return true;
  return item.authority===({intelligence:'intelligence_candidate',agent:'agent_record',knowledge:'knowledge_metadata'})[scope];
}

export function searchWorkspace(index = [], query = '', { includePrivate = false, limit = 30, scope='all' } = {}) {
  const needle = normalize(query).slice(0,120);
  if (!needle || !Object.hasOwn(SEARCH_SCOPES,scope)) return [];
  const tokens=needle.split(/\s+/).filter(Boolean);
  const authorityWeight = {
    business_fact: 30, user_action: 20, content_work: 18, agent_record: 16,
    intelligence_candidate: 15, knowledge_metadata: 10, content_asset: 8, private_life: 0,
  };
  return index.filter(item=>!item.excluded && matchesScope(item,scope)
    && (includePrivate || (item.authority!=='private_life' && item.privacy!=='private'))).map((item) => {
    const haystack=normalize([item.title,item.subtitle,...item.tags].join(' '));
    const titleIndex=normalize(item.title).indexOf(needle);
    const matchScore = titleIndex === 0 ? 100 : titleIndex > 0 ? 80 : tokens.every(term=>haystack.includes(term)) ? 50 : 0;
    const score = matchScore ? matchScore + (authorityWeight[item.authority] || 0) : 0;
    return { ...item, score };
  }).filter((item) => item.score > 0).sort((left, right) => right.score - left.score
    || String(right.updatedAt || '').localeCompare(String(left.updatedAt || ''))).slice(0, limit);
}
