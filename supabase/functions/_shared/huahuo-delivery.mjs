import { feishuText } from './feishu-values.mjs';

const closed = /^(已关闭|关闭|已取消|已作废|作废|已终止|已归档|已交付|已交片|已交付完成|交付完成|已完成|已结案|结案|无需交付)$/;
const pending = /^(待交付|待交片|待制作|制作中|进行中|待处理|处理中|后期中|剪辑中|修图中|部分交付|未交付|延期|已延期|已逾期|逾期)$/;
const test = /(?:^|[^a-z])test(?:$|[^a-z])|^(?:【|\[)?测试(?:项目|单|数据|[-_\s】\]]|$)/i;
const fields = row => row?.fields ?? row ?? {};
const id = raw => typeof raw==='string' && raw.trim()===raw && raw.length ? raw : null;
const isSample = f => /^(是|true|1)$/i.test(feishuText(f.是否测试))
  || ['项目编号','项目名称','交付编号'].some(key=>test.test(feishuText(f[key])));

// Keep an invalid link distinct from an absent link. A display name, a
// half-decoded array, or a second candidate must never rescue a failed join.
function links(raw) {
  if (raw==null || raw==='') return [];
  if (Array.isArray(raw)) return raw.flatMap(item=>{
    const ids=links(item);
    return ids.length?ids:[null];
  });
  if (typeof raw!=='object') return [null];
  const keys=['link_record_ids','record_ids','record_id'].filter(key=>Object.hasOwn(raw,key));
  if (keys.length!==1) return [null];
  const values=keys[0]==='record_id'?[raw.record_id]:raw[keys[0]];
  return Array.isArray(values)?values.map(id):[null];
}

function plannedDay(raw) {
  if (Array.isArray(raw)) return raw.length===1?plannedDay(raw[0]):null;
  const value=feishuText(raw);
  if (/^[1-9]\d{12}$/.test(value)) return new Date(Number(value)+28800000).toISOString().slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString().slice(0,10)===value?value:null;
}

function indexUnique(map,key,row) {
  if (key) map.set(key,map.has(key)?null:row);
}

// An order is only a fallback for an absent project link, and can only refer
// to one project. Index closed projects too, so ambiguity stays visible.
export function deliveryEvidence(projects=[],deliveries=[]) {
  const project=new Map(),order=new Map(),record=new Map(),number=new Map(),byProject=new Map();
  const coverage={linked:0,projects:0,unresolved:0,excluded:0};
  for (const row of projects) {
    indexUnique(project,id(row?.record_id),row);
    for (const key of links(fields(row).订单)) indexUnique(order,key,row);
  }
  for (const row of deliveries) {
    indexUnique(record,id(row?.record_id),row);
    indexUnique(number,feishuText(fields(row).交付编号),row);
  }
  for (const row of deliveries) {
    const f=fields(row),state=feishuText(f.交付状态);
    if (isSample(f) || closed.test(state) || feishuText(f.实际交付日期)
      || /^(已确认|客户已确认|已验收|已签收)$/.test(feishuText(f.客户确认状态))) {
      coverage.excluded++;continue;
    }
    const due=plannedDay(f.计划交付日期),code=feishuText(f.交付编号);
    const p=links(f.项目),o=links(f.订单);
    const target=p.length?project.get(p[0]):order.get(o[0]);
    if (!due || !pending.test(state) || !target || p.length>1 || o.length>1
      || (o.length && order.get(o[0])!==target) || project.get(target.record_id)!==target
      || record.get(row?.record_id)!==row || (code && number.get(code)!==row)) {
      coverage.unresolved++;continue;
    }
    const source=fields(target);
    if (isSample(source) || [source.项目状态,source.当前阶段,source.阶段,source.交付状态].some(v=>closed.test(feishuText(v)))) {
      coverage.excluded++;continue;
    }
    const previous=byProject.get(target.record_id);
    if (!previous || due<previous.deliveryDueDate) {
      byProject.set(target.record_id,{deliveryDueDate:due,deliveryDueEvidence:'delivery_table'});
    }
    coverage.linked++;
  }
  coverage.projects=byProject.size;
  return {byProject,coverage};
}
