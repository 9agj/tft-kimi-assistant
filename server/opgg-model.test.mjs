import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformRecommended, transformStats, transformDesktopStats, applyDesktopDetail, appendOpgg, sourceTime, lookupMapper, summarizeDetailCoverage } from './opgg-model.mjs'
const fixture = async name => JSON.parse(await fs.readFile(new URL(`./fixtures/opgg/${name}.json`, import.meta.url)))
const now = '2026-12-04T17:20:00.000Z'
const lookup = await fixture('lookups'), recommended = await fixture('recommended'), stats = await fixture('stats')
const desktop = await fixture('desktop-list'), desktopDetail = await fixture('desktop-detail'), buildUp = await fixture('desktop-build-up')
const clone = structuredClone
const rec = (data = recommended, lk = lookup, detail = data.initialCompDetail) => transformRecommended(data, new Map([[detail.comp.id, detail]]), lk, now)

test('editorial recommendation has stable identity, exact board, ordinal and no fabricated statistics', () => {
  const r = rec(), c = r.comps[0], d = r.details.get(c.compId)
  assert.equal(c.compId, 'opgg_19_recommended_10'); assert.equal(c.clusterId, undefined)
  assert.equal(c.sourceTier, 'S'); assert.equal(c.statsAvailable, false)
  for (const key of ['count', 'avg', 'firstRate', 'top4Rate', 'pickRate', 'updatedAt']) assert.equal(Object.hasOwn(c, key), false)
  assert.equal(c.sourceUpdatedAt, null); assert.equal(c.sourceMeta.sourceUpdatedAtRaw, '2026-12-01 13:56:20')
  assert.ok(d.positioningComplete); assert.ok(d.opggGuide.sections.early); assert.ok(d.opggGuide.buildup.length)
  assert.ok(d.builds.every(x => x.count === undefined && x.avg === undefined && c.units[x.unitOrdinal] === x.unit))
  assert.ok(d.positioning.every(x => c.units[x.unitOrdinal] === x.unit && x.position >= 1 && x.position <= 28))
  // t17 /recommended/rows: Zeri hex {row:0,col:6} is public p7, not old p28.
  assert.equal(d.positioning[0].position, 7)
})
test('strict lookup and season reject contamination', () => {
  const bad = clone(lookup); bad._metadata.set = 'TFTSet18'
  assert.throws(() => rec(recommended, bad), /lookup set mismatch/)
  const old = clone(recommended); old.patch = '18.9'
  assert.throws(() => rec(old), /locale\/set\/revision/)
})
test('detail mismatched id/revision never supplies another recommendation', () => {
  const d = clone(recommended.initialCompDetail); d.revision += '-other'
  const r = rec(recommended, lookup, d)
  assert.equal(r.comps.length, 0); assert.match(r.rejected[0].error, /identity\/version/)
})
test('unmapped main unit excludes whole comp; missing item is reported without invented value', () => {
  const d = clone(recommended.initialCompDetail); d.comp.board[0].champion.apiName = 'DA_UNKNOWN19'
  assert.equal(rec(recommended, lookup, d).comps.length, 0)
  const item = clone(recommended.initialCompDetail); item.comp.board[0].resolvedItems[0].apiName = 'UNKNOWN_ITEM'
  const r = rec(recommended, lookup, item)
  assert.equal(r.comps.length, 1); assert.ok(r.issues.some(i => i.id === 'UNKNOWN_ITEM'))
  assert.ok(r.comps[0].builds.every(b => !b.buildName.includes('UNKNOWN_ITEM')))
})
test('duplicate recommendation ids and repeated cells fail explicitly', () => {
  const d = clone(recommended); d.comps.push(d.comps[0]); assert.throws(() => rec(d), /duplicate recommendation id/)
  const raw = clone(recommended.initialCompDetail); raw.comp.board[1].hex = raw.comp.board[0].hex
  assert.match(rec(recommended, lookup, raw).rejected[0].error, /duplicate board cell/)
})
test('case mapping is exact or unique case-only, never fuzzy', () => {
  const issues = [], map = lookupMapper(lookup, issues)
  assert.equal(map('units', 'da_renekton19', 'test'), 'DA_Renekton19')
  assert.equal(map('units', 'Renekton', 'test'), null); assert.equal(issues[0].reason, 'case-normalized')
})
test('SSR dictionary indices resolve against tables and rates remain separate', () => {
  const r = transformStats(stats, lookup, now), c = r.comps[0]
  assert.equal(c.units[0], 'DA_Renekton19'); assert.equal(c.sourceTier, 'OP'); assert.equal(c.stars[0], 'DA_Renekton19')
  assert.equal(c.firstRate, c.sourceStats.winRate * 100); assert.equal(c.top4Rate, c.sourceStats.top4Rate * 100)
  assert.equal(c.pickRate, c.sourceStats.pickRate * 100); assert.equal(c.sourceStats.pickRatePerLobby, 0.04072872977806128)
  assert.equal(c.traits[0], 'DA_Bodyguard19_1'); assert.equal(r.details.get(c.compId).positioning.length, 0)
})
test('bad table indices and wrong generation/filters reject statistics family', () => {
  const p = clone(stats); p.value.comps[0].units[0].champion = 99999
  assert.throws(() => transformStats(p, lookup, now), /table index missing/)
  const old = clone(stats); old.value.generation.set = 18
  assert.throws(() => transformStats(old, lookup, now), /source\/set\/generation/)
  const filters = clone(stats); filters.value.filters.tier = 'DIAMOND'
  assert.throws(() => transformStats(filters, lookup, now), /active\/filter/)
})
test('desktop stat.label matches observed website values and verifies count denominator', () => {
  const c = transformDesktopStats(desktop, lookup, now).comps[0]
  assert.equal(c.avg, 3.79); assert.equal(c.count, 15308); assert.equal(c.sourceTier, 'OP')
  assert.equal(c.sourceMeta.statScope, 'label'); assert.equal(c.sourceMeta.sampleDenominator, 3006821)
  assert.equal(c.sourceMeta.rateDenominatorVerified, true)
  assert.equal(c.sourceMeta.observedWindow.windowFrom, '2026-12-03T00:43:33.000Z')
  const p = clone(desktop); p.data[0].stat.label.pickRate = 0.9
  const r = transformDesktopStats(p, lookup, now)
  assert.equal(r.comps[0].pickRate, 90); assert.equal(r.comps[0].sourceMeta.pickRateBasis, 'unknown')
  assert.ok(r.issues.some(i => i.reason === 'pick-rate-denominator-unverified'))
})
test('desktop rejects silent tier/window changes and preserves duplicate unit slots', () => {
  const bad = clone(desktop); bad.metadata.slice.requested.tier = 'DIAMOND'
  assert.throws(() => transformDesktopStats(bad, lookup, now), /slice mismatch/)
  const p = clone(desktop); p.data[0].units[1] = { ...p.data[0].units[0], tier: 2, items: [] }
  const c = transformDesktopStats(p, lookup, now).comps[0]
  assert.equal(c.units[0], c.units[1]); assert.equal(c.units.length, p.data[0].units.length)
  assert.equal(c.builds[0].unitOrdinal, 0)
})
test('generation-locked detail maps actual buildup coordinates without global-unit guide positions', () => {
  const r = transformDesktopStats(desktop, lookup, now), c = r.comps[0], d = r.details.get(c.compId)
  applyDesktopDetail(c, d, desktopDetail, buildUp, lookup, r.issues)
  assert.equal(d.coverage.detail, 'generation-locked'); assert.equal(d.positioningComplete, true)
  assert.equal(d.positioning.find(x => x.unit === 'DA_Ashe19').position, 1) // t17 cell {x:1,y:1}
  assert.ok(d.positioning.every(x => c.units[x.unitOrdinal] === x.unit))
  assert.ok(d.options['8'].length); assert.deepEqual(d.early_options, {}) // Rainstick absent in this archived lookup.
  assert.ok(r.issues.some(i => i.id === 'DA_OceanSong19_Rainstick'))
})
test('generation mismatch keeps original detail untouched', () => {
  const r = transformDesktopStats(desktop, lookup, now), c = r.comps[0], d = r.details.get(c.compId), before = JSON.stringify(d)
  const raw = clone(desktopDetail); raw.metadata.generation.runId = '20260101T000000Z'
  assert.throws(() => applyDesktopDetail(c, d, raw, buildUp, lookup), /generation mismatch/)
  assert.equal(JSON.stringify(d), before)
})
test('append preserves existing records byte-for-byte and prechecks collisions atomically', () => {
  const r = transformDesktopStats(desktop, lookup, now), comps = [{ compId: 'comp_19_1_2_ranked', id: 2, source: 'metatft' }]
  const old = { item: [{ count: 42 }] }, details = new Map([[comps[0].compId, old]])
  const before = JSON.stringify(comps[0]); appendOpgg(comps, details, r)
  assert.equal(JSON.stringify(comps[0]), before); assert.equal(details.get(comps[0].compId), old)
  const n = comps.length; assert.throws(() => appendOpgg(comps, details, r), /collision/); assert.equal(comps.length, n)
})
test('ambiguous source timestamps are retained only as raw metadata', () => {
  assert.equal(sourceTime('2026-12-01 13:56:20'), null)
  assert.equal(sourceTime('2026-12-01T13:56:20+09:00'), '2026-12-01T04:56:20.000Z')
})

test('snapshot coverage includes editorial builds but excludes empty build records', () => {
  const rows = [
    { item: [{ units: [] }], positioningComplete: true, early_options: { 4: [{}] }, options: {} },
    { item: [], builds: [{ buildName: ['DA_JeweledGauntlet'] }], options: { 8: [{}] } },
    { item: [], builds: [{ buildName: [] }, { buildName: [' ', null, 2] }, {}] },
  ]
  assert.deepEqual(summarizeDetailCoverage(rows.values()), { positioningComplete: 1, items: 2, transition: 1, variants: 1 })
  assert.deepEqual(summarizeDetailCoverage([]), { positioningComplete: 0, items: 0, transition: 0, variants: 0 })
})

test('list and detail reject actual slice substitutions rather than relabeling them ALL/global', () => {
  const mutations = [
    s => { s.used.region = 'kr' }, s => { s.used.tiers = ['CHALLENGER'] },
    s => { s.used.mode = 'days' }, s => { s.used.windowHours = 24 },
    s => { s.applied = false }, s => { s.droppedTiers = ['MASTER'] },
    s => { delete s.used.tiers }, s => { delete s.droppedTiers },
  ]
  for (const mutate of mutations) {
    const raw = clone(desktop); mutate(raw.metadata.slice)
    assert.throws(() => transformDesktopStats(raw, lookup, now), /slice mismatch/)
    const r = transformDesktopStats(desktop, lookup, now), c = r.comps[0], d = r.details.get(c.compId)
    const changed = clone(desktopDetail); mutate(changed.metadata.slice)
    const before = JSON.stringify(d)
    assert.throws(() => applyDesktopDetail(c, d, changed, buildUp, lookup), /slice mismatch/)
    assert.equal(JSON.stringify(d), before)
  }
})

test('buildup rejects observed region, window, tier and optional slice conflicts', () => {
  for (const change of [
    b => { b.metadata.region.used = 'kr' }, b => { b.metadata.window.hours = 24 },
    b => { b.metadata.tierFilter = 'CHALLENGER' },
    b => { b.metadata.slice = clone(desktop.metadata.slice); b.metadata.slice.used.tiers = ['DIAMOND'] },
  ]) {
    const r = transformDesktopStats(desktop, lookup, now), c = r.comps[0], d = r.details.get(c.compId)
    const changed = clone(buildUp); change(changed)
    assert.throws(() => applyDesktopDetail(c, d, desktopDetail, changed, lookup), /(?:slice|region\/window|tier) mismatch/)
  }
})

const tanky = await fixture('desktop-twotanky')
const tankyContext = (raw = tanky.list) => {
  const result = transformDesktopStats(raw, lookup, now), comp = result.comps[0]
  return { result, comp, detail: result.details.get(comp.compId) }
}
const tankyBoard = b => b.data.buildUp.filter(x => Number(x.level) === 8).sort((a, b) => b.play - a.play)[0]
test('real TwoTanky preserves both instances and distinguishes explicit empty equipment from missing evidence', () => {
  const { result, comp, detail } = tankyContext()
  assert.deepEqual(comp.unitInstances.slice(0, 2).map(x => [x.unitOrdinal, x.stars, x.items.length]), [[0, 3, 3], [1, 2, 0]])
  applyDesktopDetail(comp, detail, tanky.detail, tanky.build, lookup, result.issues)
  const malz = detail.positioning.filter(x => x.unit === 'DA_Malzahar19')
  assert.equal(malz.length, 1); assert.equal(malz[0].unitOrdinal, 1); assert.equal(malz[0].position, 7) // source cell {x:7,y:1}, t17 literal grid
  assert.equal(malz[0].instanceMatchBasis, 'observed-equipment')
  assert.equal(detail.positioningComplete, false)
  const missing = clone(tanky.build)
  for (const row of tankyBoard(missing).units) if (row.characterId === 'DA_Malzahar19') delete row.items
  const ctx = tankyContext(); applyDesktopDetail(ctx.comp, ctx.detail, tanky.detail, missing, lookup, ctx.result.issues)
  assert.equal(ctx.detail.positioning.some(x => x.unit === 'DA_Malzahar19'), false)
  assert.ok(ctx.result.issues.some(x => x.reason === 'instance-ambiguous'))
})
test('duplicate instances match explicit stars/equipment independent of source order; contradictions stay unmatched', () => {
  const reversed = clone(tanky.build), board = tankyBoard(reversed)
  board.units = [
    { characterId: 'DA_Malzahar19', tier: 2, items: [], cell: { x: 7, y: 1 } },
    { characterId: 'DA_Malzahar19', tier: 3, items: [...tanky.list.data[0].units[0].items].reverse(), cell: { x: 6, y: 1 } },
  ]
  const ctx = tankyContext(); applyDesktopDetail(ctx.comp, ctx.detail, tanky.detail, reversed, lookup, ctx.result.issues)
  assert.deepEqual(ctx.detail.positioning.map(x => [x.unitOrdinal, x.position]), [[1, 7], [0, 6]])
  const contradicted = clone(reversed); tankyBoard(contradicted).units[1].tier = 2
  const bad = tankyContext(); applyDesktopDetail(bad.comp, bad.detail, tanky.detail, contradicted, lookup, bad.result.issues)
  assert.deepEqual(bad.detail.positioning.map(x => x.unitOrdinal), [1])
  assert.ok(bad.result.issues.some(x => x.reason === 'instance-unmatched'))
})

for (const kind of ['missing', 'null', 'unmapped', 'partial']) test(`candidate ${kind} equipment stays unknown instead of becoming an empty or complete loadout`, () => {
  const raw = clone(tanky.list), candidate = raw.data[0].units[1], builds = clone(tanky.build)
  const knownItem = raw.data[0].units[0].items[0]
  if (kind === 'missing') delete candidate.items
  if (kind === 'null') candidate.items = null
  if (kind === 'unmapped') candidate.items = ['UNKNOWN_EQUIPMENT']
  if (kind === 'partial') {
    candidate.items = [knownItem, 'UNKNOWN_EQUIPMENT']
    for (const row of tankyBoard(builds).units) if (row.characterId === 'DA_Malzahar19') row.items = [knownItem]
  }
  const ctx = tankyContext(raw)
  applyDesktopDetail(ctx.comp, ctx.detail, tanky.detail, builds, lookup, ctx.result.issues)
  assert.equal(ctx.detail.positioning.some(x => x.unit === 'DA_Malzahar19'), false)
  assert.ok(ctx.result.issues.some(x => x.kind === 'instance'))
  assert.equal(ctx.comp.unitInstances[1].itemsEvidence, kind)
  assert.equal(ctx.comp.unitInstances[1].stars, 2); assert.equal(ctx.comp.unitInstances[1].unitOrdinal, 1)
})
test('explicit empty list or null placeholder slots remain complete observed empty equipment', () => {
  for (const items of [[], [null, null, null]]) {
    const raw = clone(tanky.list); raw.data[0].units[1].items = items
    const ctx = tankyContext(raw)
    applyDesktopDetail(ctx.comp, ctx.detail, tanky.detail, tanky.build, lookup, ctx.result.issues)
    assert.equal(ctx.comp.unitInstances[1].itemsEvidence, 'complete')
    assert.deepEqual(ctx.comp.unitInstances[1].items, [])
    assert.deepEqual(ctx.detail.positioning.filter(x => x.unit === 'DA_Malzahar19').map(x => [x.unitOrdinal, x.position]), [[1, 7]])
  }
})
test('unknown alternate candidate cannot manufacture uniqueness by being filtered away', () => {
  const raw = clone(tanky.list); delete raw.data[0].units[0].items
  const ctx = tankyContext(raw)
  applyDesktopDetail(ctx.comp, ctx.detail, tanky.detail, tanky.build, lookup, ctx.result.issues)
  assert.equal(ctx.detail.positioning.some(x => x.unit === 'DA_Malzahar19'), false)
  assert.ok(ctx.result.issues.some(x => x.reason === 'instance-ambiguous'))
  const byStars = clone(tanky.build)
  for (const row of tankyBoard(byStars).units) if (row.characterId === 'DA_Malzahar19') row.tier = 2
  const proven = tankyContext(raw)
  applyDesktopDetail(proven.comp, proven.detail, tanky.detail, byStars, lookup, proven.result.issues)
  assert.deepEqual(proven.detail.positioning.filter(x => x.unit === 'DA_Malzahar19').map(x => x.unitOrdinal), [1])
  const starsOnlyRaw = clone(tanky.list); delete starsOnlyRaw.data[0].units[1].items
  for (const row of tankyBoard(byStars).units) if (row.characterId === 'DA_Malzahar19') delete row.items
  const starsOnly = tankyContext(starsOnlyRaw)
  applyDesktopDetail(starsOnly.comp, starsOnly.detail, tanky.detail, byStars, lookup, starsOnly.result.issues)
  assert.deepEqual(starsOnly.detail.positioning.filter(x => x.unit === 'DA_Malzahar19').map(x => [x.unitOrdinal, x.instanceMatchBasis]), [[1, 'observed-stars']])
})
