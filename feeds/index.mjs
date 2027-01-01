import assert from 'node:assert/strict'
import {hash} from '../source.mjs'
import {gather,distribution,positive} from './sources.mjs'
import {globalBoard,distributions} from './positions.mjs'

const id=(source,key)=>BigInt('0x'+hash([source,key].join('\0')).substring(0,24)).toString()
const tiers=new Set(['OP','S','A','B','C','D'])
const tempo=new Map(Object.entries({'Fast 8':'快速升八','Fast 9':'快速升九',Standard:'常规升级','lvl 5':'五级搜牌','lvl 6':'六级搜牌','lvl 7':'七级搜牌'}))
function sample(count,avg) {
  assert(positive(count) && Number.isFinite(avg) && avg>=1 && avg<=8,'样本或平均名次异常')
  return {count,avg}
}
function opSample(s) {return sample(s.count,s.avgPlacement)}
function opStats(s) {
  const {winRate:win,top4Rate:top4,pickRate:pick}=s
  assert([win,top4,pick].every(Number.isFinite) && win>=0 && win<=top4 && top4<=1 && pick>=0 && pick<=1,'全球榜比例非法')
  return {...opSample(s),win,top4,pick}
}
export function roster(units,set,official) {
  if(!official) return ''
  assert(positive(set) && units.length,'阵容或赛季为空')
  const body=new RegExp(`^02([a-fA-F0-9]{30})TFTSet${set}$`).exec(official)?.[1]
  assert(body && body.match(/.../g).filter(x=>x!=='000').length===units.length,'原码赛季或副本数不符')
  return official
}
function dictionary(catalog) {
  const missing={}, byKey={}
  for(const table of ['champions','traits','items']) {
    const list=new Map(catalog[table].map(r=>[r.id,r])), keys=new Map()
    missing[table]=new Set()
    for(const [k,v] of catalog.lookup[table]) {
      const key=k.toLowerCase(), row=list.get(v)
      assert(row && (!keys.has(key) || keys.get(key)===row),'实体键无效或冲突：'+key)
      keys.set(key,row)
    }
    byKey[table]=keys
  }
  function lookup(table,key,strict=true) {
    assert(typeof key==='string' && key.length>0,'实体键缺失')
    const row=byKey[table].get(key.toLowerCase())
    if(!row) {
      missing[table].add(key)
      assert(!strict,'缺少主实体：'+key)
    }
    return row
  }
  return {lookup,report:()=>Object.fromEntries(Object.entries(missing).map(([k,v])=>[k,[...v].sort()]))}
}
function globalRows(op,catalog,lookup,set) {
  const {value,tables}=op.comps
  const hero=k=>lookup('champions',k).id
  const windows=op.windows.map(w=>({window:w.filters.window,rows:new Map(w.comps.map(x=>[x.id,x]))}))
  return value.comps.map(r=>{
    const {comp,guide}=op.details[r.id]
    const units=r.units.map(u=>hero(tables.champions[u.champion].key))
    const traits=r.traits.map(t=>lookup('traits',tables.traits[t.trait].key).id)
    const builds=[],stars=[]
    for(const [i,u] of r.units.entries()) {
      if(u.items.length) builds.push({unit:units[i],items:u.items.map(j=>lookup('items',tables.items[j].key).id)})
      if(u.star===3) stars.push(units[i])
    }
    let name=r.name
    for(const t of tables.traits) if(/[a-z]/i.test(t.name) && name.includes(t.name)) name=name.replaceAll(t.name,lookup('traits',t.key).name)
    const grade=r.stats.tier
    assert(tiers.has(grade) && /\p{Script=Han}/u.test(name) && !/[a-z]/i.test(name),'名称或评级未转换：'+name)
    const positions=globalBoard(units,guide.positioning,hero,op.rendered[r.id])
    const late=guide.variants.map(v=>{
      assert(v.sourceKind==='final' && positive(v.level) && v.level<=12 && v.units.length,'后期阵容类型异常')
      return {level:v.level,units:v.units.map(u=>hero(u.key)),...opSample(v)}
    })
    const trends=windows.map(({window,rows})=>{
      const x=rows.get(r.id)
      assert(x?.teamCode===r.teamCode,'全球榜窗口阵容不一致')
      return {window,...opSample(x.stats)}
    })
    assert(positive(comp.strategyLevel) && comp.strategyLevel<=12 && typeof comp.isReroll==='boolean','搜牌等级缺证')
    const carries=r.units.filter(u=>u.role==='carry').map(u=>lookup('champions',tables.champions[u.champion].key).name)
    const tips=(carries.length?`主力输出：${carries.join('、')}。`:'')+`策略等级：${comp.strategyLevel}级。搜牌型：${comp.isReroll?'是':'否'}。`
    return {source:'op',id:id('op',r.id),name,grade,units,traits,stats:opStats(r.stats),positions,distributions:[],builds,stars,early:[],late,counters:[],trends,tips,code:roster(units,set,r.teamCode)}
  })
}
function variants(group,key,field,lookup) {
  return Object.entries(group).flatMap(([l,options])=>{
    const level=Number(l)
    assert(positive(level) && level<=12,'等级异常')
    return options.flatMap(o=>{
      if(o.cluster!=null) assert(String(o.cluster)===key,'过渡变阵错位')
      if(o.level!=null) assert(Number(o.level)===level,'过渡变阵等级冲突')
      const units=o[field].split('&').map(k=>lookup('champions',k,false)?.id)
      return units.every(Boolean)?[{level,units,...sample(o.count,o.avg)}]:[]
    })
  })
}
function metaRow(raw,key,lookup,catalog,set) {
  const b=raw.bases[key], d=raw.details[key], stats=raw.stats.get(key)
  const keys=b.units_string.split(/,\s*/)
  const units=keys.map(k=>lookup('champions',k).id)
  const traits=b.traits_string.split(/,\s*/).map(k=>lookup('traits',k.replace(/_\d+$/,'')).id)
  const parts=b.name.map(t=>{
    assert(['unit','trait'].includes(t.type),'未知名称类型')
    return lookup(t.type==='unit'?'champions':'traits',t.name).name
  })
  const name=parts.some(x=>x.includes('未核实'))?`阵容编号 ${key}`:parts.join('·')
  assert(/\p{Script=Han}/u.test(name) && !/[a-z]/i.test(name) && tempo.has(b.levelling),'阵容名或节奏缺证：'+name)
  const grade='未评级', positions=[]
  const frequencies=distributions(keys,units,d.positioning.units)
  const builds=d.builds.flatMap(x=>{
    assert(String(x.cluster)===key,'出装错位')
    const unit=lookup('champions',x.unit,false)?.id
    const items=x.buildName.map(k=>lookup('items',k,false)?.id)
    return units.includes(unit) && items.length && items.every(Boolean)?[{unit,items,...sample(x.count,x.avg)}]:[]
  })
  const stars=b.stars.map(k=>lookup('champions',k,false)?.id).filter(u=>units.includes(u))
  const early=variants(d.early_options,key,'unit_list',lookup), late=variants(d.options,key,'units_list',lookup)
  const counters=d.counters.flatMap(x=>{
    const target=String(x.against), delta=x.place_change
    assert(raw.stats.has(target) && Number.isFinite(delta),'对抗目标或变动非法')
    return target!==key && delta>0?[{id:id('meta',target),delta}]:[]
  })
  const trends=d.trends.map(t=>{
    assert(new Date(t.day).toISOString()===t.day && t.day.endsWith('T00:00:00.000Z'),'非日粒度趋势')
    return {day:t.day.slice(0,10),...sample(t.count,t.avg)}
  }).sort((a,b)=>a.day.localeCompare(b.day))
  assert(new Set(trends.map(t=>t.day)).size===trends.length,'趋势日期重复')
  const steps=d.levels.filter(x=>/^[1-9]\d*$/.test(x.stage) && /^[1-9]\d*$/.test(x.round) && positive(x.level) && positive(x.count)).map(x=>`${x.stage}-${x.round}升${x.level}级`)
  const tips=tempo.get(b.levelling)+'。'+(steps.length?'升级记录：'+steps.join('、')+'。':'')
  return {source:'meta',id:id('meta',key),name,grade,units,traits,stats,positions,distributions:frequencies,builds,stars,early,late,counters,trends,tips,code:''}
}
function assignStats(data,table,field,lookup) {
  const seen=new Set()
  for(const row of data.results) {
    const entity=lookup(table,row[field],false), s=distribution(row.places)
    if(!entity) continue
    assert(!seen.has(entity),'图鉴重复统计：'+row[field])
    seen.add(entity)
    entity.stats=s
  }
  assert(seen.size,'图鉴统计无关联')
  return seen.size
}
function coverage(rows,raw) {
  const counts={comps:rows.length}, gaps=[]
  for(const [i,r] of rows.entries()) {
    const row={id:r.id}
    for(const k of ['positions','early','late','trends','counters','builds','code']) {
      const n=k==='code'?Number(Boolean(r[k])):r[k].length
      counts[k]=(counts[k]??0)+Number(n>0)
      if(!n) row[k]='缺证'
    }
    if(r.positions.length<r.units.length) row.positions=r.units.length-r.positions.length
    if(raw) {
      const d=raw.details[raw.ids[i]]
      for(const [k,n] of Object.entries({early:Object.values(d.early_options).flat().length,late:Object.values(d.options).flat().length,builds:d.builds.length})) if(n>r[k].length) row[k]=n-r[k].length
    }
    if(Object.keys(row).length>1) gaps.push(row)
  }
  return {counts,gaps}
}
export function convert({op,raw,set,patch},catalog,evidence) {
  const {lookup,report}=dictionary(catalog.meta)
  const global=globalRows(op,catalog.op,dictionary(catalog.op).lookup,set)
  const meta=raw.ids.map(k=>metaRow(raw,k,lookup,catalog.meta,set))
  const champions=assignStats(raw.units,'champions','unit',lookup),items=assignStats(raw.items,'items','itemName',lookup)
  Object.assign(evidence.meta,coverage(meta,raw),{unmatched:report(),scope:'阵容按当前补丁三天铂金以上，图鉴一天；允许来源调整筛选。详情按排位队列、赛季、发布集群和阵容编号关联，非逐条补丁。日趋势是集群历史。',records:{},urls:raw.urls})
  evidence.op.records={}
  evidence.op.pages=op.pages
  evidence.boards=[]
  for(const rows of [meta,global]) for(const [index,row] of rows.entries()) {
    const isOp=row.source==='op', sourceRow=op.comps.value.comps[index]
    const key=isOp?sourceRow.id:raw.ids[index]
    const ref=isOp?op.pages[key]:raw.urls[key]
    const rawUnits=isOp?sourceRow.units.map(u=>({key:op.comps.tables.champions[u.champion].key,items:u.items.map(i=>op.comps.tables.items[i].key)})):raw.bases[key].units_string.split(/,\s*/).map(key=>({key}))
    evidence[row.source].records[row.id]={...ref,index,rawId:key,rawUnits,board:isOp?op.pages.comps:raw.urls.stats,grade:isOp?sourceRow.stats.tier:null,code:isOp?sourceRow.teamCode:null,rawStats:isOp?sourceRow.stats:raw.stats.get(key)}
    const proof=evidence[row.source].records[row.id]
    if(isOp) {
      const p=op.details[key].guide.positioning
      proof.positionStatus=row.positions.length?'双端逐格一致':p.available?'页面棋盘隐藏，未展示':'来源未提供'
      proof.sourceCells=p.units?.map(x=>({key:x.unit.key,sourceCell:x.sourceCell,cell:x.cell,displayOrder:x.displayOrder}))??[]
      proof.strategy={level:sourceRow.strategyLevel,reroll:sourceRow.isReroll}
    } else {
      proof.places=raw.places?.[key]
      proof.rawBuilds=raw.details[key].builds.map(({unit,buildName,count,avg})=>({unit,buildName,count,avg}))
      proof.strategy={levels:raw.details[key].levels,levelling:raw.bases[key].levelling}
    }
    evidence.boards.push({...ref,id:row.id,source:row.source,orientation:row.positions.length?'front_to_back':'unavailable',positions:row.positions,distributions:row.distributions})
    row.positions=row.positions.map(({cell,unit,items})=>({cell,unit,items}))
  }
  Object.assign(evidence.meta.counts,{champions,items,rawChampions:raw.units.results.length,rawItems:raw.items.results.length,unitGames:raw.units.games[0].count,itemGames:raw.items.games[0].count})
  Object.assign(evidence.op,coverage(global),{scope:'全球铂金以上，重叠窗口非逐日。排位队列由同版四图鉴核实，阵容页无独立队列字段。图鉴为全段位。',queues:['champion','item','synergy','augments'].map(k=>op[k].context.queues[0].id)})
  return {set,patch,catalog,comps:[...meta,...global],evidence}
}
export async function collect({get,buildCatalog}) {
  const data=await gather(get)
  const catalog=await buildCatalog({...data.op,meta:data.raw,get,set:data.set,patch:data.patch})
  return convert(data,catalog,await data.close())
}
