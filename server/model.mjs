export const SET = 'TFTSet19'

export function requireSet(doc) {
  const set = doc?._metadata?.set ?? doc?.tft_set ?? doc?.results?.data?.tft_set
  if (set !== SET) throw new Error(`Expected ${SET}, received ${set}`)
  return doc
}

export function placementStats(places, totalMatches, fallback) {
  const top8 = (places ?? []).slice(0, 8)
  const count = fallback > 0 ? fallback : top8.reduce((a, b) => a + b, 0)
  if (!count) return undefined
  return {
    count,
    avg: top8.reduce((a, b, i) => a + b * (i + 1), 0) / count,
    firstRate: (top8[0] ?? 0) / count * 100,
    top4Rate: top8.slice(0, 4).reduce((a, b) => a + b, 0) / count * 100,
    pickRate: totalMatches > 0 ? count / totalMatches * 100 : undefined,
  }
}

export function transformComps(raw, stats, lookups) {
  requireSet(raw)
  requireSet(raw.results?.data)
  requireSet(stats)
  if (Number(raw.queue_id) !== 1100 || Number(stats.queue_id) !== 1100) throw new Error('MetaTFT queue mismatch')
  const valid = new Set(lookups.units.map(u => u.apiName))
  const knownTraits = new Set(lookups.traits.map(t => t.apiName))
  const details = raw.results?.data?.cluster_details ?? {}
  const clusterId = raw.results?.data?.cluster_id
  if (!clusterId || !Object.keys(details).length) throw new Error('Empty S19 comp pool')
  if (Number(stats.cluster_id) !== Number(clusterId)) throw new Error('MetaTFT cluster mismatch')
  for (const [id, detail] of Object.entries(details)) {
    if (String(detail.Cluster) !== id) throw new Error(`MetaTFT pool member mismatch: ${id}`)
  }
  const total = stats.results?.find(s => s.cluster === '')?.places?.[0]
  if (!total) throw new Error('Missing population denominator')
  const members = (stats.results ?? []).filter(s => s.cluster)
  const byCluster = new Map()
  for (const row of members) {
    const id = String(row.cluster)
    if (byCluster.has(id)) throw new Error(`Duplicate MetaTFT stats member: ${id}`)
    if (!Object.hasOwn(details, id)) continue
    byCluster.set(id, row)
  }
  for (const id of Object.keys(details)) {
    const row = byCluster.get(id)
    if (!row || String(row.cluster) !== id) throw new Error(`Missing MetaTFT stats member: ${id}`)
  }
  return Object.entries(details).flatMap(([id, d]) => {
    const units = (d.units_string ?? '').split(',').map(s => s.trim()).filter(Boolean)
    if (!units.length || units.some(u => !valid.has(u))) return []
    const row = byCluster.get(id)
    const rates = placementStats(row.places, total, row.count)
    if (!rates) return []
    const traits = (d.traits_string ?? '').split(',').map(s => s.trim()).filter(s => knownTraits.has(s.replace(/_\d+$/, '')))
    return [{
      compId: `comp_19_${clusterId}_${id}_ranked`, clusterId, id: Number(id),
      units, traits, name: d.name ?? [], ...rates,
      builds: (d.builds ?? []).filter(b => valid.has(b.unit)),
      stars: (d.stars ?? []).filter(u => valid.has(u)),
      stars_4: (d.stars_4 ?? []).filter(u => valid.has(u)),
      levelling: d.levelling,
      updatedAt: new Date(raw.updated ?? Date.now()).toISOString(),
      sourceMeta: { patch: stats.resolved_patch?.patch ?? null, patchRef: ['metatft-pool', 'metatft-stats', 'lookup'] },
    }]
  }).sort((a, b) => a.avg - b.avg)
}

export function transformDetail(raw, comp, lookups) {
  requireSet(raw)
  if (Number(raw.queue_id) !== 1100) throw new Error('MetaTFT detail queue mismatch')
  if (Number(raw.cluster_id) !== Number(comp.clusterId)) throw new Error('Stale cluster response')
  const r = raw.results
  if (!r || Number(r.cluster) !== comp.id) throw new Error('Empty or mismatched comp detail')
  const validUnits = new Set(lookups.units.map(u => u.apiName))
  const validItems = new Set(lookups.items.map(i => i.apiName))
  const candidates = Object.fromEntries(comp.units.map(unit => [unit,
    (r.positioning?.units?.[unit]?.positions ?? [])
      .map(p => ({ position: Number(String(p.cell).replace('cell_', '')), count: p.count ?? 0 }))
      .filter(p => p.position >= 1 && p.position <= 28)
      .sort((a, b) => b.count - a.count),
  ]))
  const used = new Set()
  const positioning = []
  const ordered = [...comp.units].sort((a, b) => (candidates[b]?.[0]?.count ?? 0) - (candidates[a]?.[0]?.count ?? 0))
  for (const unit of ordered) {
    const p = candidates[unit]?.find(p => !used.has(p.position))
    if (p) { used.add(p.position); positioning.push({ unit, position: p.position }) }
  }
  // A row belongs to S19 only when every referenced unit is in this lookup.
  const options = (src, late) => Object.fromEntries(Object.entries(src ?? {}).map(([level, rows]) => [level,
    rows.flatMap(row => {
      const names = String(late ? row.units_list : row.unit_list).split('&')
      return names.length && names.every(u => validUnits.has(u))
        ? [{ unit_list: names.join('&'), count: row.count, avg: row.avg, win: row.win }] : []
    }),
  ]))
  const item = (r.itemNames ?? []).filter(i => validItems.has(i.itemNames)).map(i => ({
    ...i, units: (i.units ?? []).filter(u => validUnits.has(u.units)),
  }))
  const trendRows = [...(r.trends ?? [])].sort((a, b) => String(a.day).localeCompare(String(b.day))).slice(-3)
  const change = trendRows.length > 1 ? (trendRows.at(-1).avg - trendRows[0].avg) / (trendRows.length - 1) : 0
  return {
    id: comp.id, final_level: r.final_levels ?? [], item, positioning,
    positioningCandidates: candidates,
    positioningComplete: positioning.length === comp.units.length,
    options: options(r.options, true), early_options: options(r.early_options, false),
    builds: (r.builds ?? []).filter(b => validUnits.has(b.unit) && (b.buildName ?? []).every(i => validItems.has(i))),
    counters: r.counters ?? [], trends: change < -0.1 ? 'up' : change > 0.1 ? 'down' : 'steady',
    sourceUpdatedAt: new Date(raw.updated ?? Date.now()).toISOString(),
    sourceMeta: { patchRef: ['metatft-detail', 'lookup'] },
  }
}

export function transformCatalog(raw, lookups, kind) {
  requireSet(raw)
  const field = kind === 'units' ? 'unit' : 'itemName'
  const allowed = new Set(lookups[kind].map(x => x.apiName))
  const total = raw.games?.[0]?.count
  return (raw.results ?? []).filter(x => allowed.has(x[field])).flatMap(x => {
    const rates = placementStats(x.places, total)
    return rates ? [{ [field]: x[field], ...rates,
      sourceMeta: { patch: raw.resolved_patch?.patch ?? null, patchRef: [kind === 'units' ? 'metatft-units' : 'metatft-items', 'lookup'] } }] : []
  })
}

export function deriveUnitItems(details) {
  const perUnit = new Map()
  const perItem = new Map()
  for (const d of details) for (const i of d.item ?? []) for (const u of i.units ?? []) {
    const key = `${u.units}|${i.itemNames}`
    const previous = perUnit.get(key)
    if (!previous || (u.count ?? 0) > previous.count) perUnit.set(key, { unit: u.units, itemName: i.itemNames, count: u.count ?? 0 })
  }
  const units = {}
  for (const row of [...perUnit.values()].sort((a, b) => b.count - a.count)) {
    units[row.unit] ??= { unit: row.unit, items: [], source: 'S19 comp_details',
      sourceMeta: { patchRef: ['metatft-detail', 'lookup'] } }
    units[row.unit].items.push({ itemName: row.itemName })
    perItem.set(row.itemName, [...(perItem.get(row.itemName) ?? []), { unit: row.unit }])
  }
  return { tft_set: SET, queue_id: 'ranked', units,
    itemNames: Object.fromEntries([...perItem].map(([id, units]) => [id, { itemName: id, units,
      sourceMeta: { patchRef: ['metatft-detail', 'lookup'] } }])),
    provenance: 'S19 comp_details itemNames; recommendation ordering, not independent match statistics',
  }
}

// Cross-check boundary only: the existing statistical formulae above are unchanged.
// Each rejected aggregate/facet stays whole; never trim a bad unit from a team and
// then represent the shortened team as complete. Report every discarded source row.
export function filterApprovedInputs(input) {
  const { lookup, crossCheck, detailId = 'detail' } = input
  if (!lookup || !crossCheck || !Array.isArray(crossCheck.rows) || !Array.isArray(crossCheck.cascades)) {
    throw new Error('LOOKUP_CROSSCHECK_INVALID: missing approved IDs/report')
  }
  const allowed = Object.fromEntries(['units', 'items', 'traits', 'augments'].map(table => [table,
    new Set(crossCheck.rows.filter(r => r.table === table && r.disposition === 'accepted').map(r => r.canonicalId))]))
  const alias = new Map((crossCheck.aliases ?? []).map(a => [a.from, a.to]))
  const normalize = id => alias.get(id) ?? id
  const bad = (table, ids) => ids.map(normalize).filter(id => !allowed[table].has(id)).map(id => `${table}:${String(id)}`)
  const esc = x => String(x).replaceAll('~', '~0').replaceAll('/', '~1')
  function reject(path, recordId, pointer, causes) {
    crossCheck.cascades.push({ path, recordId, issue: { code: 'LOOKUP_REFERENCE_UNRESOLVED',
      path: `${path}/data${pointer}`, recordId }, causedBy: [...new Set(causes)].sort() })
  }
  const tokens = (value, separator) => typeof value === 'string' ? value.split(separator).map(x => x.trim()).filter(Boolean) : []
  const traits = (value, separator) => tokens(value, separator).map(id => id.replace(/_\d+$/, ''))
  const output = {}
  if (input.pool) {
    const pool = structuredClone(input.pool), rows = pool.results?.data?.cluster_details ?? {}
    for (const [id, row] of Object.entries(rows)) {
      const compId = `comp_19_${pool.results.data.cluster_id}_${id}_ranked`, p = `/results/data/cluster_details/${esc(id)}`
      const unitIds = tokens(row.units_string, ','), causes = bad('units', unitIds)
      if (!unitIds.length || causes.length) {
        reject('api/comps.json', compId, p, causes.length ? causes : ['units:<missing>'])
        delete rows[id]; continue
      }
      row.units_string = unitIds.map(normalize).join(',')
      for (const field of ['stars', 'stars_4']) if (Array.isArray(row[field])) row[field] = row[field].filter((v, i) => {
        const c = bad('units', [v]); if (c.length) reject('api/comps.json', `${compId}#/${field}/${i}`, `${p}/${field}/${i}`, c)
        return !c.length
      }).map(normalize)
      if (Array.isArray(row.builds)) row.builds = row.builds.filter((v, i) => {
        const c = [...bad('units', [v.unit]), ...bad('items', v.buildName ?? [])]
        if (c.length) reject('api/comps.json', `${compId}#/builds/${i}`, `${p}/builds/${i}`, c)
        return !c.length
      }).map(v => ({ ...v, unit: normalize(v.unit), ...(Array.isArray(v.buildName) ? { buildName: v.buildName.map(normalize) } : {}) }))
      // The source is a string. Keep its actual pointer and the unfiltered token ordinal.
      const oldTraits = typeof row.traits_string === 'string' ? row.traits_string.split(',') : []
      row.traits_string = oldTraits.flatMap((token, i) => {
        const v = token.trim()
        if (!v) return []
        const c = bad('traits', [v.replace(/_\d+$/, '')])
        if (c.length) reject('api/comps.json', `${compId}#/traits/${i}`, `${p}/traits_string`, c)
        return c.length ? [] : [v]
      }).join(',')
      if (Array.isArray(row.name)) row.name = row.name.filter((v, i) => {
        const table = v.type === 'unit' ? 'units' : v.type === 'trait' ? 'traits' : null
        const c = table ? bad(table, [v.name]) : []
        if (c.length) reject('api/comps.json', `${compId}#/name/${i}`, `${p}/name/${i}`, c)
        return !c.length
      }).map(v => ['unit', 'trait'].includes(v.type) ? { ...v, name: normalize(v.name) } : v)
    }
    output.pool = pool
  }
  for (const kind of ['units', 'items']) if (input[kind]) {
    const doc = structuredClone(input[kind]), field = kind === 'units' ? 'unit' : 'itemName'
    doc.results = (doc.results ?? []).filter((row, i) => {
      const c = bad(kind, [row[field]])
      if (c.length) reject(`api/${kind}.json`, String(row[field]), `/results/${i}`, c)
      return !c.length
    }).map(row => ({ ...row, [field]: normalize(row[field]) }))
    output[kind] = doc
  }
  if (input.ranking) {
    const doc = structuredClone(input.ranking)
    ;(doc.content?.content?.tierList ?? []).forEach((group, g) => {
      group.content = (group.content ?? []).filter((row, i) => {
        const c = row.type === 'augment' ? bad('augments', [row.id]) : []
        if (c.length) reject('api/augmentRanking.json', String(row.id), `/content/content/tierList/${g}/content/${i}`, c)
        return !c.length
      }).map(row => row.type === 'augment' ? { ...row, id: normalize(row.id) } : row)
    })
    output.ranking = doc
  }
  if (input.detail) {
    const doc = structuredClone(input.detail), r = doc.results ?? {}, api = `api/comps/${detailId}.json`
    if (r.positioning?.units) for (const id of Object.keys(r.positioning.units)) {
      const c = bad('units', [id])
      if (c.length) { reject(api, `${detailId}#/positioning/${id}`, `/results/positioning/units/${esc(id)}`, c); delete r.positioning.units[id] }
      else if (normalize(id) !== id) { r.positioning.units[normalize(id)] = r.positioning.units[id]; delete r.positioning.units[id] }
    }
    for (const [field, list] of [['options', 'units_list'], ['early_options', 'unit_list']]) {
      for (const [level, rows] of Object.entries(r[field] ?? {})) if (Array.isArray(rows)) {
        r[field][level] = rows.filter((row, i) => {
          const ids = tokens(row[list], '&'), c = [...bad('units', ids),
            ...(row.traits_list ? bad('traits', traits(row.traits_list, '&')) : [])]
          if (!ids.length || c.length) reject(api, `${detailId}#/${field}/${level}/${i}`, `/results/${field}/${esc(level)}/${i}`, c.length ? c : ['units:<missing>'])
          return ids.length && !c.length
        }).map(row => ({ ...row, [list]: tokens(row[list], '&').map(normalize).join('&') }))
      }
    }
    r.builds = (r.builds ?? []).filter((row, i) => {
      const c = [...bad('units', [row.unit]), ...bad('items', row.buildName ?? [])]
      if (c.length) reject(api, `${detailId}#/builds/${i}`, `/results/builds/${i}`, c)
      return !c.length
    }).map(row => ({ ...row, unit: normalize(row.unit), buildName: (row.buildName ?? []).map(normalize) }))
    r.itemNames = (r.itemNames ?? []).filter((row, i) => {
      const unitCauses = Array.isArray(row.units) ? bad('units', row.units.map(u => u.units)) : ['units:<missing>']
      const c = [...bad('items', [row.itemNames]), ...unitCauses]
      if (c.length) reject(api, `${detailId}#/item/${i}`, `/results/itemNames/${i}`, c)
      return !c.length
    }).map(row => ({ ...row, itemNames: normalize(row.itemNames), units: row.units.map(u => ({ ...u, units: normalize(u.units) })) }))
    output.detail = doc
  }
  // OP.GG keeps its existing statistics/board algorithms. Only this shared
  // pre-transform boundary knows the approved IDs and records exclusions.
  if (input.opggStats) {
    const doc = structuredClone(input.opggStats)
    const sourceRows = doc.data
    if (!Array.isArray(sourceRows)) throw new Error('OPGG desktop statistics schema mismatch')
    const rows = [], indexes = new Map(), rejected = [], issues = []
    doc.data = sourceRows.flatMap((row, index) => {
      if (indexes.has(row.id)) throw new Error(`OPGG duplicate statistics id: ${row.id}`)
      indexes.set(row.id, index)
      const p = `/${index}`, recordId = `opgg_19_stats_${row.id}`
      const ids = (row.units ?? []).map(u => u.key), causes = bad('units', ids)
      if (!ids.length) causes.push('units:<missing>')
      const entry = { index, id: row.id, disposition: causes.length ? 'excluded' : 'accepted' }
      rows.push(entry)
      if (causes.length) {
        // reject() adds the /data parent; pass only the source row's index segment.
        reject('api/comps.json', recordId, `/${index}`, causes)
        rejected.push({ index, id: row.id, error: 'LOOKUP_REFERENCE_UNRESOLVED', causedBy: [...new Set(causes)].sort() })
        return []
      }
      const before = crossCheck.cascades.length
      row.units = row.units.map((unit, i) => {
        const copy = { ...unit, key: normalize(unit.key) }
        if (Array.isArray(unit.items)) {
          const c = bad('items', unit.items.filter(id => id !== null))
          if (c.length) {
            reject('api/comps.json', `${recordId}#/units/${i}/items`, `${p}/units/${i}/items`, c)
            delete copy.items
          } else copy.items = unit.items.map(id => id === null ? null : normalize(id))
        }
        return copy
      })
      if (Array.isArray(row.traits)) row.traits = row.traits.filter((trait, i) => {
        const c = bad('traits', [trait.key])
        if (c.length) reject('api/comps.json', `${recordId}#/traits/${i}`, `${p}/traits/${i}`, c)
        return !c.length
      }).map(trait => ({ ...trait, key: normalize(trait.key) }))
      for (const { issue } of crossCheck.cascades.slice(before)) {
        issues.push({ kind: 'lookup', id: row.id, context: issue.path, reason: issue.code })
      }
      return [row]
    })
    output.opggStats = doc
    const ledger = { total: sourceRows.length, accepted: doc.data.length, excluded: rejected.length, rows }
    output.opggStatsLedger = ledger
    if (input.transformStats) {
      // Only a nonempty source exhausted by whole-row exclusions has a valid empty result.
      // The original converter must still reject empty or oversized upstream lists.
      if (sourceRows.length > 200) throw new Error('OPGG statistics list is empty or oversized')
      const converted = doc.data.length || !sourceRows.length
        ? input.transformStats(doc, lookup, input.fetchedAt)
        : { comps: [], details: new Map(), issues: [], rejected: [], sourceUpdatedAt: null }
      for (const failure of converted.rejected) {
        const index = indexes.get(failure.id)
        rows[index].disposition = 'excluded'
        rejected.push({ ...failure, index })
      }
      ledger.accepted = converted.comps.length
      ledger.excluded = rejected.length
      if (ledger.accepted + ledger.excluded !== ledger.total) throw new Error('OPGG statistics row accounting mismatch')
      output.opggStatsResult = { ...converted, issues: [...issues, ...converted.issues],
        rejected: rejected.sort((a, b) => a.index - b.index), sourceMeta: { ...converted.sourceMeta, lookupRows: ledger } }
    }
  }
  if (input.opggDetail) {
    const doc = structuredClone(input.opggDetail), api = `api/comps/${detailId}.json`
    const variants = doc.data?.guide?.finalBoard?.variants
    if (Array.isArray(variants)) doc.data.guide.finalBoard.variants = variants.filter((row, i) => {
      const ids = row.unitIds ?? [], c = bad('units', ids)
      if (!ids.length || c.length) reject(api, `${detailId}#/options/${i}`, `/guide/finalBoard/variants/${i}`, c.length ? c : ['units:<missing>'])
      return ids.length && !c.length
    }).map(row => ({ ...row, unitIds: row.unitIds.map(normalize) }))
    output.opggDetail = doc
  }
  if (input.opggBuildUp) {
    const doc = structuredClone(input.opggBuildUp), api = `api/comps/${detailId}.json`
    // The existing converter owns selection. Preserve all candidates and their order.
    // An unresolved equipment list cannot be used as evidence for duplicate heroes.
    const candidates = Array.isArray(doc.data?.buildUp) ? doc.data.buildUp : []
    for (const board of candidates) for (const unit of board.units ?? []) {
      unit.characterId = normalize(unit.characterId)
      if (!Array.isArray(unit.items)) continue
      if (bad('items', unit.items.filter(id => id !== null)).length) delete unit.items
      else unit.items = unit.items.map(id => id === null ? null : normalize(id))
    }
    for (const kind of ['early', 'middle']) {
      const rows = doc.data?.[kind]?.units
      if (!Array.isArray(rows)) continue
      const causes = bad('units', rows.map(u => u.characterId))
      if (causes.length) {
        reject(api, `${detailId}#/early_options/${kind}`, `/${kind}`, causes)
        delete doc.data[kind]
      } else for (const unit of rows) unit.characterId = normalize(unit.characterId)
    }
    output.opggBuildUp = doc
    output.checkSelectedBoard = (detail, issues) => {
      const { positioningLevel, positioningSampleN } = detail.sourceMeta
      if (positioningLevel === null) return
      // Stable ties keep the first source row. Do not reimplement the modal-level rule.
      const index = candidates.findIndex(board => Number(board.level) === positioningLevel && (board.play ?? null) === positioningSampleN)
      if (index < 0) throw new Error('OPGG selected board does not match its source')
      const before = crossCheck.cascades.length, excludedObjects = new Set(), heroCauses = []
      // reject() adds the /data parent (the served document's wrap); pass only the pointer inside it.
      const pointer = `/buildUp/${index}`
      for (const [i, row] of (input.opggBuildUp.data.buildUp[index].units ?? []).entries()) {
        const id = normalize(row.characterId), object = detail.boardObjects.find(o => o.sourceId === id)
        const causes = bad('units', [object?.metadataId ?? id])
        if (causes.length) {
          if (object) excludedObjects.add(id)
          if (object?.kind === 'board-token') reject(api, `${detailId}#/boardObjects/${index}/${i}`, `${pointer}/units/${i}`, causes)
          else heroCauses.push(...causes)
        }
        if (Array.isArray(row.items)) {
          const items = bad('items', row.items.filter(item => item !== null))
          if (items.length) reject(api, `${detailId}#/positioning/${index}/${i}/items`, `${pointer}/units/${i}/items`, items)
        }
      }
      if (heroCauses.length) {
        reject(api, `${detailId}#/positioning/${index}`, pointer, heroCauses)
        detail.positioning = []
        detail.positioningComplete = detail.coverage.positioning = false
      }
      if (excludedObjects.size) {
        detail.boardObjects = detail.boardObjects.filter(o => !excludedObjects.has(o.sourceId))
        detail.boardObjectsComplete = detail.coverage.boardObjects = false
      }
      if (crossCheck.cascades.length > before) {
        detail.boardComplete = false
        for (const { issue } of crossCheck.cascades.slice(before)) {
          issues.push({ kind: 'lookup', id: detailId, context: issue.path, reason: issue.code })
        }
        sortCascades()
      }
    }
  }
  function sortCascades() {
    crossCheck.cascades.sort((a, b) => {
      for (const key of ['path', 'recordId']) if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1
      return 0
    })
  }
  sortCascades()
  return output
}
