// Isolated historical regression only: fixtures include PBE-seeded lookup metadata.
// Nothing here qualifies runtime/packaged inputs as live S19; that separate gate remains blocked.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { transformRecommended, transformDesktopStats, applyDesktopDetail, lookupMapper } from './opgg-model.mjs'

const fixture = async name => JSON.parse(await fs.readFile(new URL(`./fixtures/opgg/${name}.json`, import.meta.url)))
const oracle = await fixture('coordinate-oracle-t17')
const historicalLookup = await fixture('lookups'), recommended = await fixture('recommended')
const now = '2026-12-04T17:35:23.357Z'
const clone = structuredClone
const withToken = () => ({ ...clone(historicalLookup), units: [...clone(historicalLookup.units), clone(oracle.tokenMetadata)] })
const statsContext = (lookup = withToken()) => {
  const result = transformDesktopStats(oracle.list, lookup, now), comp = result.comps[0]
  assert.ok(comp, JSON.stringify(result.rejected))
  return { result, comp, detail: result.details.get(comp.compId), lookup }
}
const apply = (ctx, build = oracle.build, raw = oracle.detail) => applyDesktopDetail(ctx.comp, ctx.detail, raw, build, ctx.lookup, ctx.result.issues)
const rec = (data, lookup = historicalLookup) => transformRecommended(data, new Map([[data.initialCompDetail.comp.id, data.initialCompDetail]]), lookup, now)
const tokenRow = build => build.data.buildUp[0].units.find(row => row.characterId === 'DA_OceanSong19_Rainstick')
const sourceBoard = oracle.build.data.buildUp[0]

test('oracle records independent t17 inputs and keeps historical PBE provenance visible', () => {
  assert.equal(oracle.provenance.t17Oracle.sha256, '04e102a2901da054495daa120206ec9fab151739f9ffdb11e8f04d19ccaa83af')
  assert.equal(oracle.provenance.rawInputs[2].sha256, '69c851d3e95fb61029b45d04ca0b0123ffa66f217914f7365abdd11db275debc')
  assert.equal(historicalLookup._metadata.patch, 'pbe')
  assert.equal(historicalLookup._metadata.seededFrom, 'pbe')
  assert.match(oracle.provenance.liveQualification.recommended, /unverified/)
  assert.equal(oracle.grid.length, 28)
  assert.equal(new Set(oracle.grid.map(row => row[4])).size, 28)
})

test('recommended board and guide buildup match all 28 independent literal cells (synthetic relocations)', () => {
  const main = [], buildup = []
  for (const [row, col] of oracle.grid) {
    const data = clone(recommended), unit = clone(data.initialCompDetail.comp.board[0])
    unit.hex = { row, col }
    data.initialCompDetail.comp.board = [unit]
    data.initialCompDetail.comp.buildup = [{ name: 'synthetic relocation', boards: { 4: [clone(unit)] } }]
    const result = rec(data), detail = result.details.get('opgg_19_recommended_10')
    assert.ok(detail, JSON.stringify(result.rejected))
    main.push(detail.positioning[0].position)
    buildup.push(detail.opggGuide.buildup[0].boards['4'][0].position)
  }
  const expected = oracle.grid.map(row => row[4])
  assert.deepEqual(main, expected)
  assert.deepEqual(buildup, expected)
})

test('statistics transform matches all 28 independent literal cells (synthetic relocations)', () => {
  const positions = []
  for (const [, , x, y] of oracle.grid) {
    const ctx = statsContext(), build = clone(oracle.build)
    build.data.buildUp[0].units = [{ characterId: ctx.comp.units[0], cell: { x, y } }]
    apply(ctx, build)
    positions.push(ctx.detail.positioning[0].position)
  }
  assert.deepEqual(positions, oracle.grid.map(row => row[4]))
})

test('archived recommended nine-unit board matches t17 literal rows without recomputing expected values', () => {
  const result = rec(recommended), detail = result.details.get('opgg_19_recommended_10')
  assert.deepEqual(detail.positioning.map(row => [row.unit, row.position]), oracle.recommendedRows.map(row => [row.unit, row.targetPosition]))
  assert.equal(detail.sourceMeta.normalizationVersion, 'opgg-bottom-origin-v2')
  assert.equal(result.sourceMeta.normalizationVersion, 'opgg-bottom-origin-v2')
})

test('recommended final and guide objects stay separate from duplicate hero stars/equipment (synthetic insertion, not website observation)', () => {
  const data = clone(recommended), source = data.initialCompDetail.comp
  const first = clone(source.board[0]), second = clone(first)
  second.hex = { row: 0, col: 0 }; second.stars = 2; second.items = []; second.resolvedItems = []
  const token = { champion: { apiName: 'DA_OceanSong19_Rainstick' }, hex: { row: 1, col: 1 } }
  source.board = [first, token, second]
  source.buildup = [{ name: 'synthetic object insertion', boards: { 4: clone(source.board) } }]
  const withoutObject = clone(data)
  withoutObject.initialCompDetail.comp.board.splice(1, 1)
  withoutObject.initialCompDetail.comp.buildup[0].boards['4'].splice(1, 1)
  const lookup = withToken(), result = rec(data, lookup), baseline = rec(withoutObject, lookup)
  const comp = result.comps[0], detail = result.details.get('opgg_19_recommended_10')
  assert.ok(detail, JSON.stringify(result.rejected))
  assert.deepEqual(comp, baseline.comps[0], 'objects cannot alter hero population, traits, ordinals, stars or equipment')
  assert.deepEqual(comp.units, [first.champion.apiName, first.champion.apiName])
  assert.deepEqual(comp.unitInstances.map(row => row.unitOrdinal), [0, 1])
  assert.equal(comp.unitInstances[0].stars, first.stars); assert.equal(comp.unitInstances[1].stars, 2)
  assert.deepEqual(comp.unitInstances[1].items, [])
  assert.deepEqual(detail.positioning, baseline.details.get(comp.compId).positioning)
  const [object] = detail.boardObjects
  assert.equal(detail.boardObjects.length, 1)
  assert.equal(object.metadataId, 'TFT19_Rainstick'); assert.equal(object.slot, 'beachPop1')
  assert.equal(object.position, 9); assert.deepEqual(object.rawCell, { row: 1, col: 1 })
  assert.equal(object.boardSource.kind, 'recommended'); assert.equal(object.boardSource.boardId, '10')
  assert.equal(object.boardSource.revision, data.revision); assert.equal(object.boardSource.coordinateSystem, 'hex')
  assert.equal(detail.positioningComplete, true); assert.equal(detail.boardObjectsComplete, true); assert.equal(detail.boardComplete, true)
  const guide = detail.opggGuide.buildup[0], [guideObject] = guide.boardObjects['4']
  assert.deepEqual(guide.boards['4'], baseline.details.get(comp.compId).opggGuide.buildup[0].boards['4'])
  assert.equal(guide.boardObjectsComplete['4'], true)
  assert.equal(guideObject.position, 9); assert.equal(guideObject.boardSource.kind, 'recommended-buildup')
  assert.equal(guideObject.boardSource.variantIndex, 0); assert.equal(guideObject.boardSource.level, '4')
  assert.notEqual(guideObject.objectId, object.objectId)
  assert.deepEqual(detail.early_options['4'], [{ unit_list: comp.units.join('&') }])
})

test('archived v28 board retains eight hero ordinals and the separate exact Rainstick object', () => {
  const ctx = statsContext(), before = JSON.stringify(ctx.comp)
  apply(ctx)
  assert.equal(JSON.stringify(ctx.comp), before, 'objects must not alter population, traits, stars or equipment')
  assert.equal(ctx.comp.units.length, 8); assert.equal(ctx.comp.unitInstances.length, 8)
  assert.deepEqual(ctx.detail.positioning.map(row => [row.unit, row.position]), oracle.statsRows.filter(row => row.kind === 'champion').map(row => [row.unit, row.targetPosition]))
  assert.equal(ctx.detail.positioningComplete, true)
  assert.equal(ctx.detail.boardObjectsComplete, true); assert.equal(ctx.detail.boardComplete, true)
  const [object] = ctx.detail.boardObjects
  assert.equal(ctx.detail.boardObjects.length, 1)
  assert.equal(object.sourceId, 'DA_OceanSong19_Rainstick')
  assert.equal(object.metadataId, 'TFT19_Rainstick'); assert.equal(object.slot, 'beachPop1')
  assert.equal(object.kind, 'board-token'); assert.equal(object.name, '雨棍')
  assert.equal(object.position, 9); assert.deepEqual(object.rawCell, { x: 2, y: 2 })
  assert.equal(object.icon, '/cdn/file/metatft/champions/tft19_rainstick.png')
  assert.equal(object.placementAvailable, true); assert.deepEqual(object.issues, [])
  assert.equal(object.boardSource.boardId, 'bee1d0565a59ea55ab3ea4a41e7b813d')
  assert.equal(object.boardSource.compId, ctx.comp.compId)
  assert.equal(object.boardSource.artifactVersion, 'set19-v28')
  assert.equal(object.boardSource.runId, '20261204T154129Z')
  assert.equal(ctx.detail.sourceMeta.positioningBasis, 'buildup-modal-level-most-played')
  assert.equal(ctx.detail.sourceMeta.normalizationVersion, 'opgg-bottom-origin-v2')
  assert.equal(ctx.detail.coverage.boardObjects, true)
  assert.equal(lookupMapper(ctx.lookup)('units', 'DA_OceanSong19_Rainstick', 'strict hero lookup'), null)
  const reverse = clone(oracle.build); reverse.data.buildUp[0].units.reverse()
  const reordered = statsContext(); apply(reordered, reverse)
  assert.equal(reordered.detail.boardObjects[0].objectId, object.objectId)
})

test('Rainstick follows its cell instead of hardcoded p9 and missing/invalid cells remain explicit', () => {
  const relocated = clone(oracle.build); tokenRow(relocated).cell = { x: 7, y: 4 }
  const ctx = statsContext(); apply(ctx, relocated)
  assert.equal(ctx.detail.boardObjects[0].position, 28)
  for (const cell of [null, { x: 0, y: 2 }, { x: 2, y: 5 }, { x: 2.5, y: 2 }]) {
    const build = clone(oracle.build); tokenRow(build).cell = cell
    const ctx = statsContext(); apply(ctx, build)
    assert.equal(ctx.detail.boardObjects.length, 1)
    assert.equal(ctx.detail.boardObjects[0].position, null)
    assert.deepEqual(ctx.detail.boardObjects[0].rawCell, cell)
    assert.equal(ctx.detail.boardObjects[0].placementAvailable, false)
    assert.equal(ctx.detail.positioningComplete, true)
    assert.equal(ctx.detail.boardObjectsComplete, false); assert.equal(ctx.detail.boardComplete, false)
    assert.ok(ctx.result.issues.some(row => row.reason === 'object-position-missing-or-invalid'))
  }
})

test('unknown objects and absent, ambiguous or inexact metadata retain visible incomplete records without fuzzy mapping', () => {
  const badLookups = [
    clone(historicalLookup),
    { ...withToken(), units: [...withToken().units, clone(oracle.tokenMetadata)] },
    { ...withToken(), units: [...clone(historicalLookup.units), { ...clone(oracle.tokenMetadata), assetNames: ['da_oceansong19_rainstick'] }] },
  ]
  for (const lookup of badLookups) {
    const ctx = statsContext(lookup); apply(ctx)
    const [object] = ctx.detail.boardObjects
    assert.equal(object.sourceId, 'DA_OceanSong19_Rainstick'); assert.equal(object.metadataId, null)
    assert.equal(object.position, 9); assert.equal(ctx.detail.positioningComplete, true)
    assert.equal(ctx.detail.boardObjectsComplete, false)
    assert.ok(object.issues.some(reason => /metadata/.test(reason)))
  }
  const unknown = clone(oracle.build); tokenRow(unknown).characterId = 'DA_UNKNOWN_TOKEN19'
  const ctx = statsContext(); apply(ctx, unknown)
  const [object] = ctx.detail.boardObjects
  assert.equal(object.sourceId, 'DA_UNKNOWN_TOKEN19'); assert.equal(object.metadataId, null)
  assert.equal(object.kind, 'unclassified'); assert.equal(object.position, 9)
  assert.equal(ctx.detail.positioningComplete, true); assert.equal(ctx.detail.boardObjectsComplete, false)
  assert.ok(ctx.result.issues.some(row => row.reason === 'unknown-board-entity'))
})

test('missing icon keeps a readable placeholder contract and independent incomplete coverage', () => {
  const lookup = withToken(); delete lookup.units.at(-1).localIcon
  const ctx = statsContext(lookup); apply(ctx)
  const [object] = ctx.detail.boardObjects
  assert.equal(object.name, '雨棍'); assert.equal(object.icon, null)
  assert.equal(object.position, 9); assert.equal(object.placementAvailable, true)
  assert.ok(object.issues.includes('object-icon-missing'))
  assert.equal(ctx.detail.positioningComplete, true); assert.equal(ctx.detail.boardObjectsComplete, false)
})

test('object/hero and object/object collisions keep raw position and issues without claiming whole-board completeness', () => {
  const heroCollision = clone(oracle.build); tokenRow(heroCollision).cell = { x: 1, y: 1 }
  const ctx = statsContext(); apply(ctx, heroCollision)
  const [object] = ctx.detail.boardObjects
  assert.equal(object.position, 1); assert.deepEqual(object.rawCell, { x: 1, y: 1 })
  assert.equal(object.placementAvailable, false); assert.ok(object.issues.includes('object-hero-cell-conflict'))
  assert.equal(ctx.detail.positioningComplete, true); assert.equal(ctx.detail.boardComplete, false)
  const duplicate = clone(oracle.build); duplicate.data.buildUp[0].units.push(clone(tokenRow(duplicate)))
  const two = statsContext(); apply(two, duplicate)
  assert.equal(two.detail.boardObjects.length, 2)
  assert.equal(new Set(two.detail.boardObjects.map(row => row.objectId)).size, 2)
  assert.ok(two.detail.boardObjects.every(row => row.issues.includes('object-object-cell-conflict') && !row.placementAvailable))
  assert.equal(two.detail.boardObjectsComplete, false)
})

test('no selected board stays unobserved; an observed hero-only board has complete empty object coverage', () => {
  const missing = clone(oracle.build); missing.data.buildUp = []
  const ctx = statsContext(); apply(ctx, missing)
  assert.deepEqual(ctx.detail.boardObjects, []); assert.equal(ctx.detail.boardObjectsComplete, false)
  assert.equal(ctx.detail.boardComplete, false)
  const heroes = clone(oracle.build); heroes.data.buildUp[0].units = heroes.data.buildUp[0].units.filter(row => row.characterId !== 'DA_OceanSong19_Rainstick')
  const clean = statsContext(); apply(clean, heroes)
  assert.deepEqual(clean.detail.boardObjects, []); assert.equal(clean.detail.boardObjectsComplete, true)
  assert.equal(clean.detail.boardComplete, true)
})

test('existing modal-level/most-played choice is unchanged (synthetic competing boards, not website default proof)', () => {
  const build = clone(oracle.build)
  build.data.buildUp.unshift({ ...clone(sourceBoard), deckId: 'higher-level-synthetic', level: '9', play: 10000 })
  build.data.buildUp.push({ ...clone(sourceBoard), deckId: 'lower-play-synthetic', play: 62 })
  const ctx = statsContext(); apply(ctx, build)
  assert.equal(ctx.detail.boardObjects[0].boardSource.boardId, sourceBoard.deckId)
  assert.equal(ctx.detail.sourceMeta.positioningLevel, 8); assert.equal(ctx.detail.sourceMeta.positioningSampleN, 63)
  const fallback = clone(oracle.detail); fallback.data.guide.summary.modalLevel = 10
  const upper = statsContext(); apply(upper, build, fallback)
  assert.equal(upper.detail.boardObjects[0].boardSource.boardId, 'higher-level-synthetic')
})

test('coordinate/object conversion neither mutates original fixtures nor upgrades source formal qualification', () => {
  const before = JSON.stringify([oracle, recommended, historicalLookup]), ctx = statsContext()
  apply(ctx); rec(recommended)
  assert.equal(JSON.stringify([oracle, recommended, historicalLookup]), before)
  assert.equal(ctx.comp.sourceMeta.live, undefined)
  assert.equal(ctx.comp.sourceMeta.queue, undefined)
  assert.equal(ctx.lookup._metadata.patch, 'pbe')
})
