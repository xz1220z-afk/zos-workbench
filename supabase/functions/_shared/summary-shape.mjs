// Match the exact 2.13 dashboard report. No arbitrary text field is forwarded.
const intro='请给负责人写一份简短经营判断，仅依据下列汇总，按公司分列事实、待确认和第一步建议，最多 240 字。禁止猜测增长、延期或客户流失。万嘉 GMV 非收入，花火待收不等于逾期。缺数据时先说明核对方法。无需执行任务。'
const day=s=>/^20\d{2}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s
function measure(s,label,matched=false){
 if(!s.startsWith(label+' '))return false
 const m=/^(待核验|-?(?:0|[1-9]\d{0,9})(?:\.\d{1,17})? 元)，日期 (未提供|20\d\d-\d\d-\d\d)(?:，匹配 (\d{1,7}) 家)?$/.exec(s.slice(label.length+1))
 if(!m)return false
 if(m[1]!=='待核验'){
   // The deployed dashboard serializes decimals after addition using JS String.
   const raw=m[1].split(' ')[0], amount=Number(raw)
   if((raw.split('.')[1]?.length??0)>12 &&
      (String(amount)!==raw||Math.abs(amount-Math.round(amount*100)/100)>Number.EPSILON*Math.max(1,Math.abs(amount))*4))return false
 }
 return (m[2]==='未提供'||day(m[2])) && (matched||!m[3])
}
export function validSummary(question){
 if(typeof question!=='string'||question.length>1200)return false
 const a=question.split('\n')
 return a.length===8 && a[0]===intro && a[1].startsWith('观察日 ') && day(a[1].slice(4))
   && measure(a[2],'万嘉网络 支付 GMV',true) && measure(a[3],'花火影像 待回款') && measure(a[4],'玲丽教育 本月实收')
   && /^花火在办项目 (待核验|\d{1,7})，玲丽在读人数 (待核验|\d{1,7})$/.test(a[5])
   && /^待决策 (待核验|\d{1,7})，已发现需处理项 \d{1,7}$/.test(a[6])
   && (a[7]==='无足够连续日数据'||/^连续日核验 \d{1,7} 家，动销中断 \d{1,7} 家$/.test(a[7]))
}
