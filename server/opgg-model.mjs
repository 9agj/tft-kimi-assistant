// OP.GG keeps editorial recommendations and measured comp statistics separate.
export const OPGG_URLS = Object.freeze({
  recommended: 'https://op.gg/zh-cn/tft/challenger-picks',
  stats: 'https://op.gg/zh-cn/tft/meta-trends/comps',
})
export const OPGG_ID = /^opgg_19_(?:recommended_[1-9]\d*|stats_[a-f0-9]{32})$/
const NORMALIZATION_VERSION = 'opgg-bottom-origin-v2'
// t17 proves this one alias/metadata/slot relation; do not generalize hero lookup.
const RAINSTICK = Object.freeze({ sourceId: 'DA_OceanSong19_Rainstick', metadataId: 'TFT19_Rainstick', slot: 'beachPop1' })
const isBoardObject = id => id === RAINSTICK.sourceId || id === RAINSTICK.metadataId
const list = x => Array.isArray(x) ? x : []
const text = x => typeof x === 'string' ? x : ''
const unique = x => [...new Set(x)]
const finite = x => typeof x === 'number' && Number.isFinite(x)
function itemFieldEvidence(row) {
  return row.items === undefined ? 'missing' : row.items === null ? 'null' : Array.isArray(row.items) ? 'complete' : 'invalid'
}
export function sourceTime(raw) {
  return typeof raw === 'string' && /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) && Number.isFinite(Date.parse(raw))
    ? new Date(raw).toISOString() : null
}
function assert(condition, message) { if (!condition) throw new Error(message) }
function patch19(patch) { return typeof patch === 'string' && /^19\.\d+(?:[a-z])?$/.test(patch) }

export function lookupMapper(lookup, issues = []) {
  assert(lookup?._metadata?.set === 'TFTSet19', 'OPGG lookup set mismatch: expected TFTSet19')
  const maps = Object.fromEntries(['units', 'items', 'traits'].map(kind => {
    const exact = new Map(list(lookup[kind]).map(x => [x.apiName, x]))
    const lower = new Map()
    for (const id of exact.keys()) {
      const key = id.toLowerCase()
      lower.set(key, lower.has(key) ? null : id)
    }
    return [kind, { exact, lower }]
  }))
  return (kind, id, context) => {
    if (maps[kind].exact.has(id)) return id
    const match = typeof id === 'string' ? maps[kind].lower.get(id.toLowerCase()) : null
    issues.push({ kind, id: id ?? null, context, reason: match ? 'case-normalized' : 'unmapped' })
    return match ?? null
  }
}
function base(kind, id, tier, meta, fetchedAt, rawTime) {
  const compId = `opgg_19_${kind}_${id}`
  assert(OPGG_ID.test(compId), `Invalid OPGG identity: ${compId}`)
  const updated = sourceTime(rawTime)
  return {
    id, compId, source: 'opgg', sources: ['opgg'], sourceKind: kind, sourceId: String(id),
    sourceTier: text(tier) || null, tierSource: 'opgg', sourceUrl: `${OPGG_URLS[kind]}?deckId=${id}`,
    sourceUpdatedAt: updated, fetchedAt, ...(updated ? { updatedAt: updated } : {}),
    sourceMeta: { ...meta, normalizationVersion: NORMALIZATION_VERSION, sourceUpdatedAtRaw: rawTime ?? null },
  }
}
function emptyDetail(comp) {
  return { id: comp.id, compId: comp.compId, source: 'opgg', sourceKind: comp.sourceKind,
    sourceId: comp.sourceId, sourceUrl: comp.sourceUrl, sourceMeta: comp.sourceMeta,
    sourceUpdatedAt: comp.sourceUpdatedAt, fetchedAt: comp.fetchedAt, statsAvailable: comp.statsAvailable,
    unitInstances: comp.unitInstances,
    item: [], builds: [], positioning: [], positioningComplete: false, early_options: {}, options: {},
    boardObjects: [], boardObjectsComplete: false, boardComplete: false,
    counters: [], final_level: [], coverage: { positioning: false, boardObjects: false, items: false, transition: false, variants: false } }
}
function traitsFromUnits(units, lookup) {
  const knownUnits = new Map(list(lookup.units).map(u => [u.apiName, u]))
  const counts = new Map()
  for (const id of unique(units)) for (const t of list(knownUnits.get(id)?.traitApiNames)) counts.set(t, (counts.get(t) ?? 0) + 1)
  return list(lookup.traits).flatMap(t => {
    const effects = list(t.effects).filter(e => finite(e.minUnits) && e.minUnits <= (counts.get(t.apiName) ?? 0))
    return effects.length ? [`${t.apiName}_${effects.length}`] : []
  })
}
function recommendedPosition(hex) {
  const r = hex?.row, c = hex?.col
  return Number.isInteger(r) && r >= 0 && r < 4 && Number.isInteger(c) && c >= 0 && c < 7 ? r * 7 + c + 1 : null
}
function statsPosition(cell) {
  const x = cell?.x, y = cell?.y
  return Number.isInteger(x) && x >= 1 && x <= 7 && Number.isInteger(y) && y >= 1 && y <= 4 ? (y - 1) * 7 + x : null
}
function mapBoardObjects(entries, lookup, boardSource, heroCells, issues) {
  const counts = new Map(), identities = new Map()
  for (const row of entries) if (row.position !== null) counts.set(row.position, (counts.get(row.position) ?? 0) + 1)
  return entries.map(row => {
    const known = isBoardObject(row.sourceId), problems = []
    const candidates = known ? list(lookup.units).filter(unit => unit.apiName === RAINSTICK.metadataId &&
      list(unit.assetNames).includes(RAINSTICK.sourceId) && unit.shopUnit === false && unit.cost === 0) : []
    const metadata = candidates.length === 1 ? candidates[0] : null
    if (!known) problems.push('unknown-board-entity')
    else if (!metadata) problems.push(candidates.length ? 'object-metadata-ambiguous' : 'object-metadata-missing-or-inexact')
    const icon = text(metadata?.localIcon).trim() || null
    if (!icon) problems.push('object-icon-missing')
    if (row.position === null) problems.push('object-position-missing-or-invalid')
    const heroConflict = row.position !== null && heroCells.has(row.position)
    const objectConflict = row.position !== null && counts.get(row.position) > 1
    if (heroConflict) problems.push('object-hero-cell-conflict')
    if (objectConflict) problems.push('object-object-cell-conflict')
    // Board/version + source entity + raw cell define identity, not source array order.
    // Identical duplicates have no distinguishable source identity: retain numbered records and a gap.
    const cell = row.rawCell
    const coordinates = boardSource.coordinateSystem === 'hex' ? [cell?.row ?? null, cell?.col ?? null] : [cell?.x ?? null, cell?.y ?? null]
    const identity = JSON.stringify([boardSource, row.sourceId, coordinates])
    const occurrence = identities.get(identity) ?? 0
    identities.set(identity, occurrence + 1)
    const objectId = `${identity}:${occurrence}`
    for (const reason of problems) issues.push({ kind: 'board-object', id: row.sourceId, objectId, context: boardSource.compId, reason })
    return { objectId, sourceId: row.sourceId, metadataId: metadata?.apiName ?? null,
      kind: known ? 'board-token' : 'unclassified', slot: known ? RAINSTICK.slot : null,
      name: text(metadata?.name) || row.sourceId || '未知棋盘对象', icon,
      position: row.position, rawCell: structuredClone(row.rawCell), boardSource: { ...boardSource },
      placementAvailable: row.position !== null && !heroConflict && !objectConflict, issues: problems }
  })
}
function mapBoard(board, map, context, issues, lookup, boardSource) {
  assert(Array.isArray(board) && board.length > 0, `OPGG empty board: ${context}`)
  const cells = new Set(), heroes = [], objects = []
  for (const [i, row] of board.entries()) {
    const sourceId = row.champion?.apiName, position = recommendedPosition(row.hex)
    if (isBoardObject(sourceId)) {
      objects.push({ sourceId, position, rawCell: row.hex ?? null })
      continue
    }
    const unit = map('units', sourceId, `${context}[${i}]`)
    assert(unit, `OPGG unmapped unit: ${context}[${i}] ${sourceId ?? 'missing'}`)
    assert(!isBoardObject(unit), `OPGG inexact board object alias: ${context}[${i}] ${sourceId}`)
    // Editorial boards may contain distinct copies of the same champion.
    assert(position === null || !cells.has(position), `OPGG duplicate board cell: ${context} ${position}`)
    if (position !== null) cells.add(position)
    const items = list(row.resolvedItems).map(x => map('items', x.apiName, context)).filter(Boolean)
    const unresolved = list(row.items).filter(key => !list(row.resolvedItems).some(x => x.key === key))
    for (const id of unresolved) issues.push({ kind: 'items', id, context, reason: 'unresolved-source-item' })
    heroes.push({ unit, unitOrdinal: heroes.length, ...(position === null ? {} : { position }), stars: Number.isInteger(row.stars) ? row.stars : 1,
      items, carry: row.carry === true })
  }
  assert(heroes.length > 0, `OPGG empty hero board: ${context}`)
  const boardObjects = mapBoardObjects(objects, lookup, boardSource, cells, issues)
  return { heroes, boardObjects, boardObjectsComplete: boardObjects.every(row => row.issues.length === 0) }
}
function recommendation(comp, raw, data, lookup, fetchedAt, issues) {
  assert(Number.isSafeInteger(comp.id) && comp.id > 0, 'OPGG recommendation id must be a positive integer')
  assert(raw?.comp?.id === comp.id && raw.locale === data.locale && raw.patch === data.patch && raw.revision === data.revision,
    `OPGG recommendation detail identity/version mismatch: ${comp.id}`)
  const map = lookupMapper(lookup, issues), source = raw.comp
  const boardSource = { compId: `opgg_19_recommended_${comp.id}`, kind: 'recommended', boardId: String(comp.id),
    revision: data.revision, coordinateSystem: 'hex' }
  const mapped = mapBoard(source.board, map, `recommended:${comp.id}`, issues, lookup, boardSource)
  const board = mapped.heroes, units = board.map(x => x.unit)
  const record = {
    ...base('recommended', comp.id, source.tierLabel ?? comp.tierLabel ?? source.tier ?? comp.tier,
      { set: 19, patch: data.patch, revision: data.revision, provider: 'TFT Labs', rateUnit: 'fraction', pickRateBasis: 'unknown' }, fetchedAt, source.updated_at),
    name: [{ name: text(source.title || comp.title), type: 'source' }], units, traits: traitsFromUnits(units, lookup),
    stars: board.filter(x => x.stars === 3).map(x => x.unit), stars_4: board.filter(x => x.stars === 4).map(x => x.unit),
    unitInstances: board.map(({ unit, unitOrdinal, stars, items }) => ({ unit, unitOrdinal, stars, items })),
    statsAvailable: false, builds: board.filter(x => x.items.length).map(x => ({ unit: x.unit, unitOrdinal: x.unitOrdinal, buildName: x.items })),
  }
  const detail = emptyDetail(record)
  detail.builds = record.builds
  detail.positioning = board.filter(x => x.position !== undefined).map(x => ({ unit: x.unit, unitOrdinal: x.unitOrdinal, position: x.position }))
  detail.positioningComplete = detail.positioning.length === units.length
  detail.boardObjects = mapped.boardObjects
  detail.boardObjectsComplete = mapped.boardObjectsComplete
  detail.boardComplete = detail.positioningComplete && detail.boardObjectsComplete
  const buildup = []
  for (const [variantIndex, variant] of list(source.buildup).entries()) {
    const boards = {}, notes = {}, boardObjects = {}, boardObjectsComplete = {}
    for (const [level, rows] of Object.entries(variant.boards ?? {})) {
      if (!/^\d{1,2}$/.test(level) || !list(rows).length) continue
      try {
        const mapped = mapBoard(rows, map, `recommended:${comp.id}:buildup:${level}`, issues, lookup,
          { ...boardSource, kind: 'recommended-buildup', variantIndex, level })
        boards[level] = mapped.heroes
        boardObjects[level] = mapped.boardObjects
        boardObjectsComplete[level] = mapped.boardObjectsComplete
        ;(detail.early_options[level] ??= []).push({ unit_list: boards[level].map(x => x.unit).join('&') })
      } catch (error) { issues.push({ kind: 'board', context: `recommended:${comp.id}:buildup:${level}`, reason: error.message }) }
      if (typeof variant.levelNotes?.[level] === 'string') notes[level] = variant.levelNotes[level]
    }
    buildup.push({ name: text(variant.name), levelSet: text(variant.levelSet), boards, notes, boardObjects, boardObjectsComplete })
  }
  const sections = Object.fromEntries(['key', 'early', 'mid', 'late'].flatMap(k => typeof source.deck_detail_sections?.[k] === 'string' ? [[k, source.deck_detail_sections[k]]] : []))
  detail.opggGuide = { title: text(source.title), summary: text(source.summary), sections,
    augmentGuide: text(source.augment_guide), augmentPriority: list(source.augment_priority).filter(x => typeof x === 'string'), buildup }
  detail.coverage = { positioning: detail.positioningComplete, boardObjects: detail.boardObjectsComplete, items: detail.builds.length > 0,
    transition: Object.keys(detail.early_options).length > 0, variants: false }
  return { comp: record, detail }
}

export function transformRecommended(data, detailDocs, lookup, fetchedAt) {
  assert(data?.locale === 'zh-cn' && patch19(data.patch) && typeof data.revision === 'string' && data.revision.startsWith(data.patch + '-'),
    'OPGG recommendation locale/set/revision mismatch')
  assert(Array.isArray(data.comps) && data.comps.length > 0 && data.comps.length <= 200, 'OPGG recommendation list is empty or oversized')
  const seen = new Set(), comps = [], details = new Map(), issues = [], rejected = []
  lookupMapper(lookup)
  for (const row of data.comps) {
    assert(!seen.has(row.id), `OPGG duplicate recommendation id: ${row.id}`); seen.add(row.id)
    try {
      const converted = recommendation(row, detailDocs.get(row.id), data, lookup, fetchedAt, issues)
      comps.push(converted.comp); details.set(converted.comp.compId, converted.detail)
    } catch (error) { rejected.push({ id: row.id, error: error.message }) }
  }
  return { comps, details, issues, rejected, sourceMeta: { set: 19, patch: data.patch, revision: data.revision, provider: 'TFT Labs', normalizationVersion: NORMALIZATION_VERSION } }
}

export function decodeStatsPayload(payload) {
  const tables = payload?.tables, value = payload?.value
  assert(tables && value && Array.isArray(value.comps), 'OPGG statistics payload schema mismatch')
  const at = (kind, index) => {
    assert(Number.isInteger(index) && index >= 0 && tables[kind]?.[index], `OPGG table index missing: ${kind}[${index}]`)
    return tables[kind][index]
  }
  return { ...value, comps: value.comps.map(c => ({ ...c,
    units: list(c.units).map(row => ({ ...at('champions', row.champion), ...row,
      itemsEvidence: itemFieldEvidence(row), items: list(row.items).map(i => at('items', i)) })),
    traits: list(c.traits).map(row => ({ ...at('traits', row.trait), ...row })),
  })) }
}
export function transformStats(payload, lookup, fetchedAt) {
  return transformStatsData(decodeStatsPayload(payload), lookup, fetchedAt)
}
function requireDesktopSlice(slice) {
  assert(slice?.applied === true && slice.requested?.region === 'global' && slice.requested?.tier === null && slice.requested?.window === 72 &&
    slice.used?.region === null && slice.used?.tiers === null && slice.used?.mode === 'hours' && slice.used?.windowHours === 72 &&
    Array.isArray(slice.droppedTiers) && slice.droppedTiers.length === 0, 'OPGG desktop statistics slice mismatch')
}
export function transformDesktopStats(raw, lookup, fetchedAt) {
  const m = raw?.metadata, g = m?.generation
  requireDesktopSlice(m?.slice)
  assert(Array.isArray(raw?.data) && g, 'OPGG desktop statistics schema mismatch')
  const data = { source: 'v4', status: 'ready', generation: g, filters: { region: 'global', tier: 'ALL', window: 72 },
    metadata: { ...m, archived: g.archived, updatedAt: g.importedAt, population: g.population, gameCount: m.gameStatCounts },
    transport: 'desktop-v4', statScope: 'label', observedWindow: m.sources?.tier1 ?? null,
    comps: raw.data.map(row => ({ ...row, name: row.name?.zh_CN ?? row.name?.en_US ?? '',
      units: list(row.units).map(u => ({ ...u, star: u.tier, itemsEvidence: itemFieldEvidence(u),
        items: list(u.items).filter(key => key !== null).map(key => ({ key })) })),
      traits: list(row.traits).map(t => ({ ...t, count: t.numUnits })),
      stats: row.stat?.label ? { ...row.stat.label, tier: row.stat.opTier, score: row.stat.opScore,
        count: row.stat.label.compsCount, smallSample: row.stat.smallSample, deck: row.stat.deck } : null,
    })) }
  return transformStatsData(data, lookup, fetchedAt)
}
function transformStatsData(data, lookup, fetchedAt) {
  const g = data.generation, filters = data.filters
  assert(data.source === 'v4' && data.status === 'ready' && g?.set === 19 && patch19(g.patch) && /^set19-/.test(g.artifactVersion) && /^\d{8}T\d{6}Z$/.test(g.runId),
    'OPGG statistics source/set/generation mismatch')
  assert(data.metadata?.archived === false && filters?.region === 'global' && filters.tier === 'ALL' && filters.window === 72,
    'OPGG statistics active/filter mismatch')
  assert(data.comps.length > 0 && data.comps.length <= 200, 'OPGG statistics list is empty or oversized')
  const active = data.metadata.active
  if (active) assert(['set', 'patch', 'artifactVersion', 'runId'].every(k => active[k] === g[k]), 'OPGG statistics active generation mismatch')
  const issues = [], rejected = [], comps = [], details = new Map(), seen = new Set(), map = lookupMapper(lookup, issues)
  const sourceMeta = { set: 19, patch: g.patch, artifactVersion: g.artifactVersion, runId: g.runId, normalizationVersion: NORMALIZATION_VERSION,
    region: filters.region, tier: filters.tier, windowHours: filters.window, population: data.metadata.population,
    gameCount: data.metadata.gameCount, rateUnit: 'fraction', pickRateBasis: 'player-games',
    transport: data.transport ?? 'website-ssr', statScope: data.statScope ?? 'website', observedWindow: data.observedWindow ?? null,
    ...(data.transport === 'desktop-v4' ? { endpoint: 'https://tft-api.op.gg/api/v4/decks?region=global&window=72' } : {}) }
  for (const row of data.comps) {
    assert(!seen.has(row.id), `OPGG duplicate statistics id: ${row.id}`); seen.add(row.id)
    try {
      const units = list(row.units).map(x => map('units', x.key, `stats:${row.id}`))
      assert(units.length > 0 && units.every(Boolean), `OPGG unmapped statistics unit: ${row.id}`)
      assert(!units.some(isBoardObject), `OPGG board object in statistics hero list: ${row.id}`)
      // Duplicate champions are meaningful in Two Tanky boards; preserve multiplicity.
      const s = row.stats
      assert(s && finite(s.avgPlacement) && s.avgPlacement >= 1 && s.avgPlacement <= 8 && Number.isSafeInteger(s.count) && s.count > 0,
        `OPGG invalid statistics: ${row.id}`)
      for (const k of ['winRate', 'top4Rate', 'pickRate']) assert(finite(s[k]) && s[k] >= 0 && s[k] <= 1, `OPGG invalid fraction ${k}: ${row.id}`)
      const traits = list(row.traits).flatMap(x => {
        const id = map('traits', x.key, `stats:${row.id}`)
        const effectCount = id ? list(lookup.traits.find(t => t.apiName === id)?.effects).filter(e => finite(e.minUnits) && e.minUnits <= x.count).length : 0
        return effectCount > 0 ? [`${id}_${effectCount}`] : []
      })
      const unitInstances = row.units.map((x, i) => {
        const mapped = x.items.map(item => map('items', item.key, `stats:${row.id}`)), items = mapped.filter(Boolean)
        const itemsEvidence = x.itemsEvidence !== 'complete' ? x.itemsEvidence : mapped.every(Boolean) ? 'complete' : items.length ? 'partial' : 'unmapped'
        if (['missing', 'null', 'invalid'].includes(itemsEvidence)) issues.push({ kind: 'items', context: `stats:${row.id}:${i}`, reason: `source-items-${itemsEvidence}` })
        return { unit: units[i], unitOrdinal: i, ...(Number.isInteger(x.star) ? { stars: x.star } : {}), items, itemsEvidence }
      })
      const builds = unitInstances.flatMap(x => x.items.length ? [{ unit: x.unit, unitOrdinal: x.unitOrdinal, buildName: x.items }] : [])
      const denominator = finite(s.totalCount) && s.totalCount > 0 ? s.totalCount : data.metadata.gameCount
      const rateConsistent = finite(denominator) && denominator > 0 && Math.abs(s.pickRate - s.count / denominator) < 1e-8
      if (!rateConsistent) issues.push({ kind: 'statistics', context: `stats:${row.id}`, reason: 'pick-rate-denominator-unverified', observed: s.pickRate, count: s.count, denominator })
      const record = { ...base('stats', row.id, s.tier, { ...sourceMeta, sampleDenominator: denominator,
        rateDenominatorVerified: rateConsistent, pickRateBasis: rateConsistent ? 'player-games' : 'unknown',
        sourceTimeRole: data.transport === 'desktop-v4' ? 'generation-imported' : 'source-updated' }, fetchedAt, data.metadata.updatedAt),
        sourceUrl: `${OPGG_URLS.stats}?${new URLSearchParams({ deckId: row.id, region: filters.region, tier: filters.tier, window: String(filters.window), version: g.artifactVersion, runId: g.runId })}`,
        name: [{ name: text(row.name), type: 'source' }], units, traits, builds,
        stars: row.units.flatMap((x, i) => x.star === 3 ? [units[i]] : []), stars_4: row.units.flatMap((x, i) => x.star === 4 ? [units[i]] : []),
        unitInstances,
        statsAvailable: true, sourceStats: structuredClone(s), count: s.count, avg: s.avgPlacement,
        firstRate: s.winRate * 100, top4Rate: s.top4Rate * 100, pickRate: s.pickRate * 100,
      }
      const detail = emptyDetail(record)
      detail.builds = builds
      detail.coverage.items = builds.length > 0
      // The public list has cell:null; no inferred layout, counters or transition statistics.
      detail.coverage.detail = 'list-only'
      comps.push(record); details.set(record.compId, detail)
    } catch (error) { rejected.push({ id: row.id, error: error.message }) }
  }
  return { comps, details, issues, rejected, sourceMeta, sourceUpdatedAt: sourceTime(data.metadata.updatedAt) }
}

function requireGeneration(metadata, expected) {
  assert(metadata?.generation && ['artifactVersion', 'runId', 'patch'].every(k => metadata.generation[k] === expected[k]), 'OPGG detail generation mismatch')
}
export function applyDesktopDetail(comp, detail, raw, builds, lookup, issues = []) {
  requireGeneration(raw?.metadata, comp.sourceMeta)
  requireGeneration(builds?.metadata, comp.sourceMeta)
  assert(raw?.data?.id === comp.sourceId, 'OPGG desktop detail identity/filter mismatch')
  requireDesktopSlice(raw.metadata.slice)
  assert(builds.metadata.region?.requested === 'global' && builds.metadata.region?.used === 'global' && builds.metadata.region?.applied === true && builds.metadata.window?.hours === 72,
    'OPGG buildup region/window mismatch')
  assert(builds.metadata.tierFilter === 'unsupported', 'OPGG buildup tier mismatch')
  if (Object.hasOwn(builds.metadata, 'slice')) requireDesktopSlice(builds.metadata.slice)
  const source = raw.data, map = lookupMapper(lookup, issues)
  const mapUnits = (ids, context) => {
    const units = list(ids).map(id => map('units', id, context))
    assert(units.length && units.every(Boolean), `OPGG unmapped detail units: ${context}`)
    assert(!units.some(isBoardObject), `OPGG board object in detail hero list: ${context}`)
    return units
  }
  const options = {}, early = {}
  for (const variant of list(source.guide?.finalBoard?.variants)) {
    try {
      const units = mapUnits(variant.unitIds, `stats:${comp.id}:variant`)
      const level = String(units.length)
      ;(options[level] ??= []).push({ unit_list: units.join('&'),
        ...(finite(variant.sampleN) ? { count: variant.sampleN } : {}),
        ...(finite(variant.averagePlacement) ? { avg: variant.averagePlacement } : {}) })
    } catch (error) { issues.push({ kind: 'board', context: comp.compId, reason: error.message }) }
  }
  const candidates = list(builds.data?.buildUp)
  assert(candidates.every(b => b.finalDeckId === comp.sourceId), 'OPGG buildup deck identity mismatch')
  for (const [kind, board] of [['early', builds.data?.early], ['middle', builds.data?.middle]]) {
    if (!board?.units?.length) continue
    assert(board.finalDeckId === comp.sourceId, `OPGG ${kind} identity mismatch`)
    try {
      const units = mapUnits(board.units.map(u => u.characterId), `stats:${comp.id}:${kind}`)
      ;(early[String(board.level)] ??= []).push({ unit_list: units.join('&') })
    } catch (error) { issues.push({ kind: 'board', context: comp.compId, reason: error.message }) }
  }
  const target = Number(source.guide?.summary?.modalLevel ?? source.cluster?.modalLevel)
  const levels = candidates.map(b => Number(b.level)).filter(Number.isFinite)
  const selectedLevel = levels.includes(target) ? target : levels.filter(l => l < target).length ? Math.max(...levels.filter(l => l < target)) : Math.max(...levels)
  const board = candidates.filter(b => Number(b.level) === selectedLevel).sort((a, b) => (b.play ?? 0) - (a.play ?? 0))[0]
  const positioning = [], objectEntries = [], heroCells = new Set()
  const boardSource = { compId: comp.compId, kind: 'stats-buildup', boardId: board?.deckId ?? null,
    level: board ? selectedLevel : null, artifactVersion: comp.sourceMeta.artifactVersion, runId: comp.sourceMeta.runId, coordinateSystem: 'cell' }
  if (board) {
    const instances = new Map(), occupied = new Set(), assigned = new Set()
    comp.units.forEach((id, index) => { if (!instances.has(id)) instances.set(id, []); instances.get(id).push(index) })
    const sameItems = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
    for (const row of board.units ?? []) {
      const context = `stats:${comp.id}:positioning`
      const position = statsPosition(row.cell)
      if (isBoardObject(row.characterId)) {
        objectEntries.push({ sourceId: row.characterId, position, rawCell: row.cell ?? null })
        continue
      }
      const unit = map('units', row.characterId, context)
      const original = instances.get(unit)
      if (!unit || !original?.length) {
        // Preserve unmatched board entries without inventing hero population or guessing token aliases.
        objectEntries.push({ sourceId: text(row.characterId) || null, position, rawCell: row.cell ?? null })
        continue
      }
      if (position === null) continue
      heroCells.add(position)
      let matches = original, instanceMatchBasis
      if (original.length > 1) {
        // Duplicate champion identity is not source order. Missing items/tier gives no evidence.
        const hasItems = Array.isArray(row.items), hasStars = Number.isInteger(row.tier)
        const items = hasItems ? row.items.filter(id => id !== null).map(id => map('items', id, context)) : null
        const itemsComplete = hasItems && items.every(Boolean)
        const candidates = original.map(index => {
          const candidate = comp.unitInstances?.find(i => i.unitOrdinal === index && i.unit === unit)
          const starsKnown = Number.isInteger(candidate?.stars)
          const equipmentKnown = candidate?.itemsEvidence === 'complete' && Array.isArray(candidate.items)
          const contradicted = (hasStars && starsKnown && candidate.stars !== row.tier) ||
            (itemsComplete && equipmentKnown && !sameItems(candidate.items, items))
          const proven = (hasItems || hasStars) && (!hasStars || starsKnown) && (!hasItems || (itemsComplete && equipmentKnown))
          return { index, possible: !contradicted, proven }
        })
        // Unknown candidates remain possible: filtering them out would manufacture uniqueness.
        const possible = candidates.filter(c => c.possible)
        matches = possible.length === 1 && possible[0].proven ? [possible[0].index] : []
        instanceMatchBasis = hasItems && hasStars ? 'observed-stars-equipment' : hasItems ? 'observed-equipment' : 'observed-stars'
        // Test uniqueness against the original candidates, not only those left after earlier rows.
        if (matches.length !== 1 || assigned.has(matches[0])) {
          issues.push({ kind: 'instance', id: unit, context,
            reason: possible.length ? 'instance-ambiguous' : 'instance-unmatched',
            candidateOrdinals: original, observedItems: hasItems ? row.items : null, observedStars: hasStars ? row.tier : null })
          continue
        }
      }
      const unitOrdinal = matches[0]
      if (assigned.has(unitOrdinal)) continue
      assert(!occupied.has(position), 'OPGG duplicate buildup cell')
      occupied.add(position); assigned.add(unitOrdinal)
      positioning.push({ unit, unitOrdinal, position, ...(instanceMatchBasis ? { instanceMatchBasis } : {}) })
    }
  }
  const boardObjects = mapBoardObjects(objectEntries, lookup, boardSource, heroCells, issues)
  detail.positioning = positioning
  detail.positioningComplete = positioning.length === comp.units.length
  detail.boardObjects = boardObjects
  detail.boardObjectsComplete = Boolean(board) && boardObjects.every(row => row.issues.length === 0)
  detail.boardComplete = detail.positioningComplete && detail.boardObjectsComplete
  detail.early_options = early
  detail.options = options
  detail.sourceMeta = { ...detail.sourceMeta, detailTransport: 'desktop-v4', normalizationVersion: NORMALIZATION_VERSION,
    positioningBasis: 'buildup-modal-level-most-played', positioningLevel: board ? selectedLevel : null,
    positioningSampleN: board?.play ?? null, buildUpProcessedAt: builds.metadata.timeline?.processedAt ?? null }
  detail.coverage = { ...detail.coverage, detail: 'generation-locked', positioning: detail.positioningComplete, boardObjects: detail.boardObjectsComplete,
    transition: Object.keys(early).length > 0, variants: Object.keys(options).length > 0 }
  return detail
}

// Snapshot-wide coverage counts observed detail content, across all sources.
export function summarizeDetailCoverage(details) {
  const rows = [...details]
  return {
    positioningComplete: rows.filter(d => d.positioningComplete).length,
    items: rows.filter(d => list(d.item).length > 0 || list(d.builds).some(b =>
      list(b.buildName).some(id => typeof id === 'string' && id.trim().length > 0))).length,
    transition: rows.filter(d => Object.values(d.early_options ?? {}).some(x => list(x).length)).length,
    variants: rows.filter(d => Object.values(d.options ?? {}).some(x => list(x).length)).length,
  }
}

export function appendOpgg(comps, details, result) {
  const ids = new Set(comps.map(c => c.compId))
  for (const comp of result.comps) {
    assert(OPGG_ID.test(comp.compId) && !ids.has(comp.compId) && !details.has(comp.compId) && result.details.has(comp.compId),
      `OPGG append identity collision/missing detail: ${comp.compId}`)
    ids.add(comp.compId)
  }
  comps.push(...result.comps)
  for (const comp of result.comps) details.set(comp.compId, result.details.get(comp.compId))
}
