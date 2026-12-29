import { check, header, policy } from './schema.mjs'

export function current(cluster) {
  const info = cluster.cluster_info
  check(info.state === 'published' && info.is_default === true && info.is_deleted === false && info.is_failed === false, 'CLUSTER_STATE')
  check(/^TFTSet[1-9]\d*$/.test(info.tft_set) && info.cluster_details.tft_set === info.tft_set && Number.isSafeInteger(info.cluster_id) && info.cluster_id > 0, 'CLUSTER')
  return { season: info.tft_set, clusterId: info.cluster_id, members: info.cluster_details.clusters.map(row => row.Cluster) }
}
function patchOf(row) {
  check(typeof row.patch === 'string' && /^[1-9]\d*\.[1-9]\d*$/.test(row.patch) && (row.b_patch_version === null || /^[a-z]?$/.test(row.b_patch_version) && typeof row.b_patch_version === 'string'), 'PATCH_EVIDENCE')
  return row.patch + (row.b_patch_version ?? '')
}
function ranked(doc, target, clustered = false) {
  check(doc.queue_id === 1100 && doc.tft_set === target.season, 'RANKED')
  check(!clustered || doc.cluster_id === target.clusterId, 'CLUSTER_ID')
  check(Number.isSafeInteger(doc.updated) && Math.abs(Date.now() - doc.updated) < 3600000, 'STALE')
  check(doc.channel === undefined || doc.channel === 'live', 'CHANNEL')
  if (doc.resolved_patch !== undefined) check(patchOf(doc.resolved_patch) === target.patch, 'MIXED_PATCH')
  if (doc.patch !== undefined) check(doc.patch === target.patch, 'MIXED_PATCH')
}
export function qualify(cluster, stats) {
  const target = { ...current(cluster), patch: patchOf(stats.resolved_patch) }
  ranked(stats, target, true)
  check(stats.results.length > 2 && target.members.length > 0, 'EMPTY_RANKED')
  const fields = { ...policy, set: Number(target.season.slice(6)), patch: target.patch, generatedAt: new Date().toISOString() }
  header(fields, [])
  return { ...target, fields }
}
function rates(row, total) {
  const p = row.places
  check(Array.isArray(p) && [8, 9].includes(p.length) && p.every(n => Number.isSafeInteger(n) && n >= 0), 'PLACES')
  const sum = list => list.reduce((a, b) => a + b, 0)
  const count = sum(p.slice(0, 8))
  check(count > 0 && (p.length === 8 || p[8] === count) && (row.count === undefined || row.count === count) && Number.isSafeInteger(total) && total >= count, 'COUNT')
  return { count, avg: sum(p.slice(0, 8).map((n, i) => (i+1)*n)) / count, top4: sum(p.slice(0, 4)) / count, win: p[0] / count, pick: count / total }
}
function catalog(doc, key, target) {
  ranked(doc, target)
  check(patchOf(doc.resolved_patch) === target.patch && doc.games.length === 1 && patchOf(doc.games[0]) === target.patch && doc.results.length, 'GAMES')
  const stats = new Map()
  for (const row of doc.results) {
    const id = row[key]
    check(typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id) && !/pbe/i.test(id) && !stats.has(id), 'CATALOG_REF')
    stats.set(id, rates(row, doc.games[0].count))
  }
  return stats
}
const split = s => s.split(',').map(part => part.trim())
function positions(units, data) {
  // Greedy assignment of distinct cells from observed frequencies, not a recorded board.
  const ranked = units.map(unit => {
    const candidates = (data.units[unit]?.positions ?? []).map(({ cell, count }) => {
      check(/^cell_([1-9]|1\d|2[0-8])$/.test(cell) && Number.isSafeInteger(count) && count > 0, 'POSITION')
      return { cell: Number(cell.slice(5)), count }
    }).sort((a, b) => b.count - a.count)

    return { unit, candidates }
  }).filter(row=>row.candidates.length).sort((a, b) => b.candidates[0].count - a.candidates[0].count)
  const used = new Set()
  return ranked.map(({ unit, candidates }) => {
    const hit = candidates.find(p => !used.has(p.cell))
    if (!hit) return null
    used.add(hit.cell)
    return { unit, cell: hit.cell }
  }).filter(Boolean)
}
function options(data, key) {
  return Object.entries(data).flatMap(([level, rows]) => rows.map(r => ({ level: Number(level), units: r[key].split('&'), count: r.count, avg: r.avg })))
}
export function convert({cluster,stats,pool,units,items,details}) {
  const target = qualify(cluster,stats)
  ranked(pool,target,true)
  const data=pool.results.data
  check(data.cluster_id===target.clusterId && data.tft_set===target.season,'POOL')
  const {unit_lookup,trait_lookup}=cluster.cluster_info.cluster_details
  const unitStats=catalog(units,'unit',target), itemStats=catalog(items,'itemName',target)
  const doc={...target.fields,augments:[], champions:[...unitStats].map(([id,stats])=>{
    const r=unit_lookup[id]
    check(r && (r.apiName===id || r.assetName===id),'UNIT_REF')
    return {id,name:r.name,cost:r.unit_cost,traits:[...new Set(r.trait_bonus.map(t=>t.apiName))],stats}
  }),traits:Object.entries(trait_lookup).map(([id,r])=>{
    check(id===r.apiName,'TRAIT_ID')
    return {id,name:r.name,thresholds:[...new Set(r.levels.map(l=>l.num).filter(n=>n>0))].sort((a,b)=>a-b)}
  }),items:[...itemStats].map(([id,stats])=>({id,name:id.replace(/^DA_/,'').replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2'),stats}))}
  const known=a=>a.every(id=>unitStats.has(id)) && new Set(a).size===a.length
  const usable=o=>known(o.units) && o.units.length && o.count>0 && Number.isFinite(o.avg)
  const summaries = stats.results.filter(r => r.cluster === '')
  check(summaries.length === 1 && summaries[0].places.length === 1, 'TOTAL')
  const byId = new Map(stats.results.map(r => [String(r.cluster), r]))
  check(byId.size === stats.results.length && [...byId.keys()].every(k => k === '' || k === '-1' || Object.hasOwn(data.cluster_details, k)), 'STATS_ID')
  const ids = Object.keys(data.cluster_details)
  check(new Set(target.members).size === ids.length && ids.length === target.members.length && details.size === ids.length, 'MEMBERS')
  doc.comps = ids.map(id => {
    const row = data.cluster_details[id], detail = details.get(id)
    check(String(row.Cluster) === id && target.members.includes(row.Cluster) && byId.has(id) && detail, 'MEMBER')
    ranked(detail, target, true)
    const r = detail.results
    check(r.cluster === id, 'DETAIL_ID')
    const units = split(row.units_string)
    const name = row.name.map(part => {
      const list = { unit: doc.champions, trait: doc.traits, item: doc.items }[part.type]
      const entity = list?.find(e => e.id === part.name)
      check(entity, 'NAME_REF')
      return entity.name
    }).join(' · ')
    return { id, name, icon: doc.champions.find(c => c.id === units[0])?.icon, units,
      traits: split(row.traits_string).map(t => t.replace(/_\d+$/, '')), stars: row.stars,
      stats: rates(byId.get(id), summaries[0].places[0]), positions: positions([...new Set(units)], r.positioning),
      builds: r.builds.filter(b=>unitStats.has(b.unit) && b.buildName.length && b.buildName.every(i=>itemStats.has(i)) && b.count>0).map(b => {
        check(b.cluster === id, 'BUILD_CLUSTER')
        return { unit: b.unit, items: b.buildName, count: b.count, avg: b.avg }
      }), early: options(r.early_options, 'unit_list').filter(usable), late: options(r.options, 'units_list').filter(usable),
      counters: r.counters.filter(c=>ids.includes(String(c.against)) && String(c.against)!==id).map(c => ({ id: String(c.against), delta: c.place_change })),
      trends: r.trends.filter(t=>t.count>0).map(t => ({ day: t.day, count: t.count, avg: t.avg })) }
  })
  return doc
}
