import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryEvidence } from '../supabase/functions/_shared/huahuo-delivery.mjs';

const ref = (...ids) => [{ link_record_ids: ids, text: '同名项目' }];
const p = (id='A',order='X',fields={}) => ({
  record_id:id, fields:{项目名称:'同名项目',订单:ref(order),项目状态:'进行中',...fields},
});
const d = (id,fields={}) => ({
  record_id:id, fields:{交付编号:id,项目:ref('A'),交付状态:'待交付',计划交付日期:'2026-12-18',...fields},
});

test('按飞书真实关联取最早待交付日期，不返回联系人、金额或订单信息',()=>{
  const result=deliveryEvidence([p(),p('B','Y')],[
    d('1',{订单:ref('X'),计划交付日期:Date.parse('2026-12-16T16:00:00Z'),接收人:'私人信息'}),
    d('2'),d('3',{项目:null,订单:[{record_id:'Y'}],计划交付日期:'2026-12-20'}),
  ]);
  assert.deepEqual(result.byProject.get('A'),{deliveryDueDate:'2026-12-17',deliveryDueEvidence:'delivery_table'});
  assert.equal(result.byProject.get('B').deliveryDueDate,'2026-12-20');
  assert.deepEqual(result.coverage,{linked:3,projects:2,unresolved:0,excluded:0});
});

test('无唯一项目、订单冲突、同名、空或多个关联时不能猜测',()=>{
  const records=[
    d('1',{项目:'同名项目'}),d('2',{订单:ref('Y')}),d('3',{项目:ref('A','B')}),
    d('4',{项目:[],订单:ref('Z')}),d('5',{项目:ref('X')}),d('6',{项目:{text:'同名项目'},订单:ref('X')}),
    d('7',{项目:[{record_id:'A'}, {text:'未识别'}]}),d('8',{订单:ref('X','X')}),
  ];
  const result=deliveryEvidence([p(),p('B','Y')],records);
  assert.equal(result.byProject.size,0);
  assert.equal(result.coverage.unresolved,records.length);
  for(const projects of [[p(),p()],[p(),p('B','X')]]) {
    assert.equal(deliveryEvidence(projects,[d('9',{项目:[],订单:ref('X')})]).byProject.size,0);
  }
  assert.equal(deliveryEvidence([p(),p()],[d('1')]).byProject.size,0);
});

test('重复交付、无日期、非法日期和未知状态均待核验，禁止改用拍摄日期',()=>{
  const rows=[d('1'), d('1'), d('a',{交付编号:'2'}),d('b',{交付编号:'2'}),
    d('3',{计划交付日期:'2026-02-29',拍摄日期:'2026-12-10'}),d('4',{计划交付日期:null}),
    d('5',{交付状态:'未知'}),d('6',{交付状态:''}),d('7',{计划交付日期:'周末'}),
    d('8',{计划交付日期:'0000000000000'}),d('9',{计划交付日期:['2026-01-12','2026-12-18']})];
  const result=deliveryEvidence([p()],rows);
  assert.equal(result.byProject.size,0);
  assert.equal(result.coverage.unresolved,rows.length);
});

test('排除测试、取消、实际已交付、客户已确认以及已关闭项目',()=>{
  const records=[d('1',{是否测试:true}),d('2',{交付状态:'已取消'}),d('3',{实际交付日期:'2026-11-01'}),
    d('4',{交付状态:'已交付'}),d('5',{客户确认状态:'已确认'}),d('测试-6'),d('7',{项目:ref('B')})];
  const result=deliveryEvidence([p(),p('B','Y',{项目状态:'已归档'})],records);
  assert.equal(result.byProject.size,0);
  assert.equal(result.coverage.excluded,records.length);
  assert.equal(deliveryEvidence([p('A','X',{是否测试:1})],[d('3')]).byProject.size,0);
});
