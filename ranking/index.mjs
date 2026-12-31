import { concurrent, id, requireData as check, sha256 } from '../server/shared.mjs'

const root = 'https://api-hc.metatft.com/tft-'
const filter = '?queue=1100&patch=current&days=1&permit_filter_adjustment=true'
const statsPath = 'comps-api/comps_stats' + filter
const clusterPath = 'comps-api/latest_cluster_info'
const positive = n => Number.isSafeInteger(n) && n > 0
const validAvg = a => Number.isFinite(a) && a >= 1 && a <= 8
const split = s => s.split(/,\s*/).filter(Boolean)
const compId = n => id('meta',String(n))
const sum = values => values.reduce((a,b)=>a+b,0)

function patchOf(v) {
  check(typeof v?.patch === 'string' && Object.hasOwn(v,'b_patch_version') && /^(?:[a-z])?$/.test(v.b_patch_version ?? ''), '排位补丁字段异常')
  return v.patch + (v.b_patch_version ?? '')
}
function scope(d, ctx, requirePatch = false) {
  check(d.tft_set === ctx.season && d.queue_id === 1100, '排位赛季或队列不符')
  if (requirePatch || 'resolved_patch' in d) check(patchOf(d.resolved_patch) === ctx.patch, '排位补丁不符')
  if ('cluster_id' in d) check(d.cluster_id === ctx.cluster, '排位集群不符')
}
function anchor(d,ctx) {
  const c = d.cluster_info
  check(c.state === 'published' && c.is_default === true && c.is_deleted === false && c.is_failed === false, '集群未正式发布')
  check(positive(d.cluster_id) && d.cluster_id === c.cluster_id && [d,c,c.cluster_details].every(x=>x.tft_set === ctx.season), '集群身份异常')
  const ids = c.cluster_details.clusters.map(x=>x.Cluster)
  check(ids.length && ids.every(positive) && new Set(ids).size === ids.length, '集群成员异常')
  return {cluster:d.cluster_id, ids:ids.map(String), fingerprint:sha256(JSON.stringify(c.cluster_details))}
}
function metrics(places,total) {
  check(Array.isArray(places) && places.length === 8 && places.every(n=>Number.isSafeInteger(n) && n >= 0), '名次分布异常')
  const count = sum(places)
  check(positive(count), '无有效名次')
  const m = {count, avg:sum(places.map((n,i)=>n*(i+1)))/count, top4:sum(places.slice(0,4))/count, win:places[0]/count}
  if (total !== undefined) {
    check(positive(total) && total >= count,'样本分母异常')
    m.pick = count/total
  }
  return m
}
function board(d,ctx) {
  scope(d,ctx,true)
  check(d.cluster_id === ctx.cluster,'榜单缺少集群')
  const rows = new Map(d.results.map(x=>[x.cluster,x]))
  const total = rows.get('')?.places?.[0]
  check(rows.size === d.results.length && positive(total) && rows.delete(''), '榜单重复或缺少总样本')
  const result = new Map()
  let n = 0
  for (const [key,row] of rows) {
    const s = metrics(row.places.slice(0,8),total)
    check(row.places.length === 9 && s.count === row.places[8] && s.count === row.count, '阵容样本数不一致')
    n += s.count
    if (key !== '-1') result.set(key,s)
  }
  check(total === n && result.size === ctx.ids.length && ctx.ids.every(k=>result.has(k)), '榜单成员或总样本不一致')
  return result
}
function links(catalog, missing) {
  const tables = {}
  for (const table of ['champions','items','traits']) {
    const byId = new Map(catalog[table].map(x=>[x.id,x]))
    const keys = new Map()
    for (const [raw,key] of catalog.lookup[table]) {
      const normalized = raw.toLowerCase()
      check(byId.has(key) && (!keys.has(normalized) || keys.get(normalized).id === key), '图鉴映射冲突：'+raw)
      keys.set(normalized,byId.get(key))
    }
    tables[table] = raw => {
      check(typeof raw === 'string' && raw.length > 0,'空实体键')
      const row = keys.get(raw.toLowerCase())
      if (!row) missing[table].add(raw)
      return row
    }
  }
  return tables
}
function entityStats(d,ctx,resolve,field) {
  scope(d,ctx,true)
  check(d.games.length === 1 && patchOf(d.games[0]) === ctx.patch && positive(d.games[0].count), '图鉴样本混版')
  const out = new Map()
  for (const x of d.results) {
    const stats = metrics(x.places)
    const entity = resolve(x[field])
    if (!entity) continue
    check(!out.has(entity),'同一图鉴实体有多份统计：'+x[field])
    out.set(entity,stats)
  }
  check(out.size,'无可关联统计')
  return out
}

// 每个副本只使用实测过的格子；冲突时为前一个副本寻找下一可用格。
function positions(keys,units,raw) {
  const candidates = keys.map(key=>(raw[key]?.positions ?? []).map(({cell,count})=>{
    const i = Number(/^cell_(\d+)$/.exec(cell)?.[1])-1
    check(Number.isInteger(i) && i>=0 && i<28 && positive(count),'站位数据异常')
    return {cell:(3-Math.floor(i/7))*7+i%7+1,count}
  }).sort((a,b)=>b.count-a.count))
  const occupied = new Map()
  function assign(index,seen) {
    for (const {cell} of candidates[index]) {
      if (seen.has(cell)) continue
      seen.add(cell)
      if (!occupied.has(cell) || assign(occupied.get(cell),seen)) {
        occupied.set(cell,index)
        return true
      }
    }
    return false
  }
  const order = keys.map((_,i)=>i).sort((a,b)=>(candidates[a][0]?.count??0)-(candidates[b][0]?.count??0))
  for (const i of order) assign(i,new Set())
  return Array.from(occupied,([cell,i])=>({unit:units[i],cell})).sort((a,b)=>a.cell-b.cell)
}
function sample(row) {
  check(positive(row.count) && validAvg(row.avg),'详情样本异常')
  return {count:row.count,avg:row.avg}
}
function groups(raw,field,resolve,key) {
  const out = []
  for (const [label,rows] of Object.entries(raw)) {
    const level = Number(label)
    check(positive(level) && level<=12,'转型等级异常')
    for (const row of rows) {
      if ('cluster' in row) check(String(row.cluster) === key,'转型数据错位')
      const units = row[field].split('&').map(x=>resolve(x)?.id)
      if (units.every(Boolean)) out.push({level,units,...sample(row)})
    }
  }
  return out
}
const rhythm = new Map([['Fast 8','快速升八'],['Fast 9','快速升九'],['Standard','常规升级'],['lvl 5','五级搜牌'],['lvl 6','六级搜牌'],['lvl 7','七级搜牌']])
const grading = '按阵容平均名次分档，样本不足一千场不评级；低于4.2为顶尖，依次以4.4、4.6、4.8划分强势、稳健、进阶和挑战。'
function grade({count,avg}) {
  if (count<1000) return '未评级'
  return avg<4.2?'顶尖':avg<4.4?'强势':avg<4.6?'稳健':avg<4.8?'进阶':'挑战'
}
function composition(key,base,r,stats,lookup,ctx) {
  const keys = split(base.units_string)
  const units = keys.map(x=>lookup.champions(x)?.id)
  const traits = split(base.traits_string).map(x=>lookup.traits(x.replace(/_\d+$/,''))?.id)
  check(units.length && units.every(Boolean) && traits.every(Boolean),'主阵容缺少映射：'+key)
  const title = base.name.map(x=>(x.type === 'unit'?lookup.champions:lookup.traits)(x.name)?.name)
  check(title.length && title.every(Boolean) && rhythm.has(base.levelling),'阵容名或节奏缺失：'+key)
  const builds = []
  for (const b of r.builds) {
    check(String(b.cluster) === key,'出装数据错位')
    const unit = lookup.champions(b.unit)?.id
    if (!units.includes(unit) || !b.buildName.length) continue
    const items = b.buildName.map(x=>lookup.items(x)?.id)
    if (items.every(Boolean)) builds.push({unit,items,...sample(b)})
  }
  const counters = []
  for (const c of r.counters) {
    const target = String(c.against)
    check(ctx.ids.includes(target) && Number.isFinite(c.place_change),'克制数据错位')
    if (target !== key && c.place_change>0) counters.push({id:compId(target),delta:c.place_change})
  }
  const trends = r.trends.map(t=>{
    check(new Date(t.day).toISOString() === t.day,'趋势日期异常')
    return {day:t.day.slice(0,10),...sample(t)}
  })
  const stars = base.stars.map(x=>lookup.champions(x)?.id).filter(x=>units.includes(x))
  return {id:compId(key),name:title.join('·'),source:'meta',grade:grade(stats),units,traits,stats,
    positions:positions(keys,units,r.positioning.units),builds,
    early:groups(r.early_options,'unit_list',lookup.champions,key),late:groups(r.options,'units_list',lookup.champions,key),
    counters,trends,stars,tips:`${rhythm.get(base.levelling)}。站位按常用格推算，遇到所列对手时平均名次变差。`,code:''}
}

export async function collectMeta({get,catalog,set,patch}) {
  check(positive(set) && new RegExp(`^${set}\\.[1-9]\\d*[a-z]?$`).test(patch),'赛季与补丁不符')
  const inputs = []
  async function read(path) {
    const url = root+path
    const data = await get(url)
    inputs.push({url,sha256:sha256(data),bytes:data.length})
    return JSON.parse(data.toString('utf8'))
  }
  const ctx = {season:`TFTSet${set}`,patch}
  Object.assign(ctx,anchor(await read(clusterPath),ctx))
  const stats = board(await read(statsPath),ctx)
  const data = await read('comps-api/comps_data?queue=1100')
  scope(data,ctx)
  const info = data.results.data
  const bases = info.cluster_details
  check(data.cluster_id === ctx.cluster && info.cluster_id === ctx.cluster && info.tft_set === ctx.season && Object.keys(bases).length === stats.size,'阵容资料与榜单不符')
  const missing = {champions:new Set(),items:new Set(),traits:new Set()}
  const lookup = links(catalog,missing)
  const units = await read('stat-api/units'+filter)
  const items = await read('stat-api/items'+filter)
  const heroStats = entityStats(units,ctx,lookup.champions,'unit')
  const itemStats = entityStats(items,ctx,lookup.items,'itemName')
  const gaps = []
  const comps = await concurrent(ctx.ids,4,async key=>{
    const base = bases[key]
    check(String(base?.Cluster) === key,'阵容资料编号不符')
    const d = await read(`comps-api/comp_details?queue=1100&cluster_id=${ctx.cluster}&comp=${key}`)
    scope(d,ctx)
    check(d.cluster_id === ctx.cluster && d.results.cluster === key,'阵容详情编号不符')
    const row = composition(key,base,d.results,stats.get(key),lookup,ctx)
    const dropped = {positions:row.units.length-row.positions.length, builds:d.results.builds.length-row.builds.length,
      early:Object.values(d.results.early_options).flat().length-row.early.length,late:Object.values(d.results.options).flat().length-row.late.length}
    if (Object.values(dropped).some(Boolean)) gaps.push({key,...dropped})
    return row
  })
  const closing = anchor(await read(clusterPath),ctx)
  check(closing.cluster === ctx.cluster && closing.fingerprint === ctx.fingerprint,'采集期间集群切换')
  board(await read(statsPath),ctx)
  // 完整批次核验后才提交，失败不污染调用方。
  for (const [table,values] of [[catalog.champions,heroStats],[catalog.items,itemStats]]) {
    for (const row of table) {
      if (values.has(row)) row.stats = values.get(row)
      else delete row.stats
    }
  }
  const evidence = {set,patch,queue:1100,cluster:ctx.cluster,fingerprint:ctx.fingerprint,grading,inputs,
    scope:'阵容、英雄、装备榜直接回传补丁；详情为同赛季、同排位、同发布集群、同阵容编号关联，非逐条补丁证明。趋势为集群历史。',
    counts:{comps:comps.length,rawChampions:units.results.length,champions:heroStats.size,rawItems:items.results.length,items:itemStats.size},
    unmatched:Object.fromEntries(Object.entries(missing).map(([k,v])=>[k,[...v].sort()])),gaps}
  return {comps,evidence}
}
