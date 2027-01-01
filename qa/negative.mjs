// 仅在内存中变异正式记录；不改盘上快照、不生成生产素材。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {snapshot,evidence,verify,chinese} from './check.mjs'
const [root,proof]=process.argv.slice(2)
assert(root&&proof,'node qa/negative.mjs 静态根 evidence.json')
await verify(root,proof)
const data=JSON.parse(readFileSync(join(root,'snapshot.json')))
const e=JSON.parse(readFileSync(proof)).feeds
let n=0
function rejected(object,key,value,fn=snapshot) {
  const prev=object[key]
  try {
    object[key]=value
    assert.throws(()=>fn(data,e),`误放行 ${key}`)
    n++
  } finally {object[key]=prev}
}
for(const bad of ['未翻译TFT19_Ahri','数字12345678901234567890','异兽（??经验值）','符文\u200b','\uff30\uff22\uff25','英雄{{变量}}']) {
  assert.throws(()=>chinese('用户可见',bad));n++
}
const c=data.comps.find(r=>r.positions.length>=2&&r.builds.length)
const m=data.comps.find(r=>r.counters.length)
rejected(c.units,0,'0');rejected(c.positions[0],'cell',c.positions[1].cell)
rejected(m.counters[0],'id',m.id);rejected(c.builds[0].items,0,'0')
rejected(c.units,0,m.units[0]);rejected(m.counters[0],'id',c.id)
rejected(c.positions[0],'items',[data.items.find(x=>x.source==='meta').id])
rejected(data.champions[0],'id',data.items[0].id)
rejected(m,'grade','S');rejected(m,'positions',c.positions)
rejected(c.stats,'win',100);rejected(c.stats,'pick',0.99999)
rejected(data.augments[0],'stages',[1]);rejected(data.items[0],'components',[data.items[0].id])
rejected(data.traits[0],'thresholds',[3,2]);rejected(data,'patch','19.1')
rejected(e,'queue',1090,evidence);rejected(e.op.last,'runId',null,evidence)
rejected(e.meta.first,'total',1,evidence);rejected(e.op.counts,'early',-1,evidence)
console.log('拒绝异常输入',n)
