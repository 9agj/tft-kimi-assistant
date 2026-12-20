import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { convertDataTftS19, auditMetaLookupReferences } from './datatft-lookups.mjs'

const root = process.env.DATA_TFT_T67_FIXTURES
if (!root) throw new Error('DATA_TFT_T67_FIXTURES must name the immutable approved AWS fixture root')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const clone = x => structuredClone(x)
const own = (x, key) => Object.hasOwn(x, key)
const alias = { DA_Ahri19: 'DA_19_Ahri', DA_SeraphineIndie19: 'DA_Seraphine19_Indie' }
async function json(relative, expectedHash) {
  const bytes = await readFile(path.join(root, relative))
  if (expectedHash !== undefined) assert.equal(hash(bytes), expectedHash, relative)
  return { doc: JSON.parse(bytes.toString('utf8')), bytes: bytes.length, sha256: hash(bytes) }
}
async function capture(id) {
  const request = (await json(`MetaTFT/${id}.request.json`)).doc
  assert.equal(request.bodyComplete, true)
  assert.equal(request.status, 200)
  assert.equal(request.curlExitCode, 0)
  assert.equal(request.failure, null)
  assert.equal(request.id, id)
  const url = new URL(request.url)
  assert.deepEqual(url.searchParams.getAll('queue'), request.parameters.queue)
  assert.deepEqual(request.parameters.queue, ['1100'])
  if (request.parameters.comp) {
    assert.deepEqual(url.searchParams.getAll('comp'), request.parameters.comp)
    assert.deepEqual(url.searchParams.getAll('cluster_id'), request.parameters.cluster_id)
  }
  const body = await json(`MetaTFT/${id}.body`, request.sha256)
  assert.equal(body.bytes, request.capturedBytes)
  if (request.parameters.comp) {
    assert.equal(String(body.doc.results.cluster), request.parameters.comp[0])
    assert.equal(String(body.doc.cluster_id), request.parameters.cluster_id[0])
  }
  return { id, doc: body.doc, request, identity: { bytes: body.bytes, sha256: body.sha256 } }
}
const current = await json('dataTFT/current-decoded.json', 'a55cc3fc73a4b2aa6b1f45b0045d2626c5fcf70456abed94ded08e5d491f45fa')
const config = await json('dataTFT/001.body', '441c80dfbf7265d75a7a709429e980f299043a0d65db040a9b1f1d017b85c8e0')
const tables = await json('dataTFT/S19-source-tables.json', '3fecb2e85b7fbe0c66f1a36481c133e8abe2912ddc7612d6671ed08ba6e6accd')
const moduleBytes = await readFile(new URL('./datatft-lookups.mjs', import.meta.url))
const sourceConsumerBytes = await readFile(path.join(root, 'dataTFT/006.body'))
assert.equal(hash(sourceConsumerBytes), '80a477d6d58c931ae94107c981a31b74324bd4e5a2eb5899eb642c92a2df9723')
const sourceConsumerRequest = (await json('dataTFT/006.request.json')).doc
assert.equal(sourceConsumerRequest.bodyComplete, true)
assert.equal(sourceConsumerRequest.httpStatus, 200)
assert.equal(sourceConsumerRequest.sha256, hash(sourceConsumerBytes))
assert.equal(sourceConsumerRequest.bodyBytes, sourceConsumerBytes.length)
const meta = { comps: await capture('001'), units: await capture('003'), items: await capture('004'), details: [] }
for (let n = 7; n <= 16; n++) {
  const source = await capture(String(n).padStart(3, '0'))
  source.compId = source.request.parameters.comp[0]
  meta.details.push(source)
}
function convert(raw = current.doc, options = {}) {
  return convertDataTftS19(raw, { config: config.doc, meta,
    identities: { current: { bytes: current.bytes, sha256: current.sha256 },
      converter: { bytes: moduleBytes.length, sha256: hash(moduleBytes) } }, ...options })
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  return value
}

test('current exact bytes and five table equality, never substitute historical plaintext', () => {
  assert.equal(current.bytes, 1672408)
  for (const key of ['heros19', 'equips19', 'races19', 'jobs19', 'hexs19']) assert.deepEqual(current.doc[key], tables.doc[key])
  assert.deepEqual([current.doc.heros19.length, current.doc.summons19.length, current.doc.equips19.length,
    current.doc.races19.length, current.doc.jobs19.length], [94, 6, 156, 35, 14])
  assert.deepEqual(current.doc.hexs19.map(group => group.length), [96, 142, 119])
  assert.deepEqual(config.doc.gameData.seasonRules['19'].heroAliases, alias)
})
test('all raw rows including six summons, special forms and missing markers remain exact; no input mutation', () => {
  const raw = freeze(clone(current.doc)), cfg = freeze(clone(config.doc)), m = freeze(clone(meta))
  const before = JSON.stringify({ raw, cfg, m })
  const { lookup, report } = convertDataTftS19(raw, { config: cfg, meta: m })
  assert.equal(JSON.stringify({ raw, cfg, m }), before)
  assert.deepEqual(report.sourceCounts, { heroes: 94, summons: 6, items: 156, races: 35, jobs: 14, augments: 357 })
  assert.deepEqual([lookup.units.length, lookup.items.length, lookup.traits.length, lookup.augments.length], [100, 156, 49, 357])
  for (const key of ['heros19', 'summons19', 'equips19', 'races19', 'jobs19']) {
    assert.deepEqual(report.rows.filter(row => row.table === key).map(row => row.raw), raw[key])
  }
  raw.hexs19.forEach((group, g) => assert.deepEqual(report.rows.filter(row => row.table === `hexs19/${g}`).map(row => row.raw), group))
  assert.equal(raw.heros19.filter(row => Array.isArray(row.missing)).length, 9)
  assert.equal(raw.heros19.filter(row => row.jobIds === '').length, 13)
  assert.equal(report.sourceWarnings.filter(row => row.pointer.startsWith('/heros19/')).length, 9)
})
test('every hero maps observed identity, mana and strict source stats; source lacks shopUnit', () => {
  const { lookup, report } = convert()
  current.doc.heros19.forEach((source, i) => {
    const unit = lookup.units[i]
    assert.equal(unit.apiName, alias[source.key] ?? source.key)
    assert.equal(unit.name, source.displayName)
    assert.equal(unit.cost, source.price)
    assert.equal(unit.stats.mana, source.magic)
    assert.equal(unit.stats.initialMana, source.startMagic)
    assert.equal(unit.stats.armor, source.armor)
    assert.equal(unit.stats.magicResist, source.spellBlock)
    assert.equal(unit.stats.range, source.attackRange)
    assert.equal(unit.stats.attackSpeed, Number(source.attackSpeed))
    for (const [key, field] of [['hp', 'lifeData'], ['damage', 'attackData']]) {
      assert.equal(own(unit.stats, key), false, 'series-first semantics are not proved')
      const trace = report.fields.find(row => row.target === `/units/${i}/stats/${key}`)
      assert.equal(trace.sourceValue, source[field])
      assert.deepEqual(trace.series, source[field].split('/').map(Number))
      assert.equal(trace.state, 'unmapped')
    }
    assert.equal(unit.ability.name, source.skillName)
    if (own(source, 'skillDetail2')) assert.equal(unit.ability.desc, source.skillDetail2)
    else assert.equal(own(unit.ability, 'desc'), false)
    assert.equal(own(unit, 'shopUnit'), false)
    assert.deepEqual(unit.traits, [...source.races, ...source.jobs])
    assert.ok(report.fields.some(row => row.target === `/units/${i}/stats/mana` && row.sourcePointer === `/heros19/${i}/magic`))
  })
  assert.deepEqual(report.aliases.map(row => [row.from, row.to]).sort(), Object.entries(alias).sort())
  assert.ok(report.consumerCompatibility.blockers.find(row => row.code === 'SHOP_UNIT_UNKNOWN').pointers.length >= 94)
})
test('formula uses actual equipId-to-key map, absent is absent, repeated components survive', () => {
  const { lookup, report } = convert()
  const byId = new Map(current.doc.equips19.map(row => [row.equipId, row]))
  current.doc.equips19.forEach((source, i) => {
    const item = lookup.items[i]
    assert.equal(item.apiName, source.key)
    assert.equal(item.desc, source.effect)
    if (own(source, 'formula')) assert.deepEqual(item.composition, source.formula.split(',').map(token => byId.get(Number(token)).key))
    else assert.equal(own(item, 'composition'), false)
    assert.equal(own(item, 'effects'), false)
    assert.deepEqual(report.rows.find(row => row.pointer === `/equips19/${i}`).raw.effectAttr, source.effectAttr)
  })
  assert.equal(current.doc.equips19.filter(row => own(row, 'formula')).length, 55)
  assert.equal(lookup.items.filter(row => !own(row, 'composition')).length, 101)
  assert.equal(current.doc.equips19.filter(row => row.effectAttr === '').length, 24)
  assert.deepEqual(lookup.items.find(row => row.apiName === 'DA_Deathblade').composition, ['DA_Component_BFSword', 'DA_Component_BFSword'])
})
test('race/job namespaces never mix; trait effects keep repeated source order, no false style/max/variables', () => {
  const { lookup, report } = convert()
  const sourceTraits = [...current.doc.races19, ...current.doc.jobs19]
  sourceTraits.forEach((source, i) => {
    const trait = lookup.traits[i]
    assert.equal(trait.apiName, source.key)
    assert.equal(trait.name, source.name)
    assert.deepEqual(trait.effects.map(row => row.minUnits), source.level.map(row => row.level))
    for (const effect of trait.effects) for (const key of ['style', 'maxUnits', 'variables']) assert.equal(own(effect, key), false)
    source.level.forEach(level => assert.ok(trait.desc.includes(level.levelDesc)))
  })
  assert.deepEqual(lookup.traits.find(row => row.apiName === 'DA_TrueDamage19').effects.map(row => row.minUnits), [3, 5, 5, 3, 5, 5])
  assert.ok(report.edges.some(row => row.kind === 'trait-membership' && row.namespace === 'race'))
  assert.ok(report.edges.some(row => row.kind === 'trait-membership' && row.namespace === 'job'))
  assert.ok(report.issues.some(row => row.code === 'TRAIT_BRANCH_NOT_FLAT'))
})
test('all augment groups/type/round preserved; rarity follows sealed source consumer, no normalized numeric type', () => {
  const { lookup, report } = convert()
  const source = current.doc.hexs19.flat()
  assert.deepEqual(report.groupLengths, [96, 142, 119])
  source.forEach((row, i) => {
    assert.equal(lookup.augments[i].apiName, row.hexId)
    assert.equal(lookup.augments[i].desc, row.desc)
    assert.deepEqual(lookup.augments[i].tags, row.round)
    assert.equal(lookup.augments[i].texture, row.img)
    const group = current.doc.hexs19.findIndex(rows => rows.includes(row))
    assert.equal(lookup.augments[i].rarity, ['Silver', 'Gold', 'Prismatic'][group])
    const trace = report.fields.find(f => f.target === `/augments/${i}/rarity`)
    assert.equal(trace.sourcePointer, `/hexs19/${group}`)
    assert.equal(trace.operation, 'source-consumer-augmentLevel-and-quality-labels')
    assert.equal(own(lookup.augments[i], 'type'), false)
  })
})
test('source selector/report can never be a formal verified or consumer-ready result', () => {
  const { lookup, report } = convert()
  assert.deepEqual(lookup._metadata, { set: 'TFTSet19' })
  assert.equal(report.qualification, 'not-assessed-by-this-converter')
  assert.equal(report.identities.bytesVerifiedHere, false)
  assert.equal(report.consumerCompatibility.status, 'not-ready; diagnostic-only')
  assert.equal(own(lookup._metadata, 'release'), false)
  assert.equal(own(lookup._metadata, 'patch'), false)
  assert.equal(own(lookup._metadata, 'queue'), false)
})
test('real Meta all defined lookup-reference fields audited before existing model filters', () => {
  const { lookup, report } = convert()
  const closure = report.referenceClosure
  assert.equal(closure.families.pool.inputRows, 63)
  const poolRows = Object.values(meta.comps.doc.results.data.cluster_details)
  const expectedPoolUnits = [...new Set(poolRows.flatMap(row => [
    ...row.units_string.split(',').map(id => id.trim()),
    ...(row.stars ?? []), ...(row.stars_4 ?? []), ...(row.builds ?? []).map(build => build.unit),
    ...(row.name ?? []).filter(part => part.type === 'unit').map(part => part.name),
  ]))].sort()
  assert.deepEqual(closure.families.pool.uniqueIds.units, expectedPoolUnits)
  assert.equal(closure.families.pool.references.filter(row => row.facet === 'builds.item').length,
    poolRows.reduce((n, row) => n + (row.builds ?? []).reduce((m, b) => m + b.buildName.length, 0), 0))
  const exact = new Set(lookup.units.map(row => row.apiName).filter(Boolean))
  const expectedMissingUnits = [...new Set(meta.units.doc.results.map(row => row.unit))].filter(id => !exact.has(id)).sort()
  const unitFamily = closure.families.units
  assert.deepEqual([...new Set(unitFamily.unresolved.filter(row => row.status === 'missing').map(row => row.id))].sort(), expectedMissingUnits)
  if (unitFamily.unresolved.length || unitFamily.shapeIssues.length) {
    assert.equal(unitFamily.plannedRowsIfSeparatelyQualified, 0)
    assert.equal(unitFamily.inputRows, meta.units.doc.results.length)
    assert.match(unitFamily.action, /whole-family-zero/)
  }
  assert.equal(closure.families.items.inputRows, meta.items.doc.results.length)
  const itemKeys = new Set(current.doc.equips19.map(row => row.key))
  const expectedMissingItems = meta.items.doc.results.filter(row => !itemKeys.has(row.itemName)).map(row => row.itemName).sort()
  assert.deepEqual(closure.families.items.unresolved.filter(row => row.status === 'missing').map(row => row.id).sort(), expectedMissingItems)
  assert.equal(meta.items.doc.results.length, 146)
  assert.equal(closure.detailCoverage.collectedCompIds.length, 10)
  assert.equal(closure.detailCoverage.missingCompIds.length, 53)
  for (const source of meta.details) {
    const f = closure.families[`detail:${source.id}`], r = source.doc.results
    const positionKeys = Object.keys(r.positioning?.units ?? {})
    assert.equal(f.references.filter(row => row.facet === 'positioning').length, positionKeys.length)
    for (const [facet, field] of [['options', 'units_list'], ['early_options', 'unit_list']]) {
      const rawRows = Object.values(r[facet] ?? {}).flat()
      assert.equal(f.facets[`${facet}Rows`] ?? 0, rawRows.length)
      assert.equal(f.references.filter(row => row.facet === facet).length, rawRows.reduce((n, row) => n + row[field].split('&').length, 0))
    }
    const sourceOptions = Object.values(r.options ?? {}).flat()
    assert.equal(f.references.filter(row => row.facet === 'options.traits').length,
      sourceOptions.reduce((n, row) => n + (row.traits_list === '' ? 0 : row.traits_list.split('&').length), 0))
    assert.equal(f.references.filter(row => row.facet === 'itemNames').length, (r.itemNames ?? []).length)
    const itemRows = r.itemNames ?? []
    assert.equal(f.references.filter(row => row.facet === 'itemNames.units').length,
      itemRows.reduce((n, row) => n + (Array.isArray(row.units) ? row.units.length : 0), 0))
    const invalidUnitLists = itemRows.flatMap((row, i) => Array.isArray(row.units) ? [] : [`/results/itemNames/${i}/units`])
    assert.deepEqual(f.shapeIssues.filter(issue => /^\/results\/itemNames\/\d+\/units$/.test(issue.pointer))
      .map(issue => issue.pointer), invalidUnitLists)
    if (invalidUnitLists.length) {
      assert.equal(f.action, 'stop-core-candidate')
      assert.equal(f.plannedRowsIfSeparatelyQualified, null)
    }
    assert.equal(f.references.filter(row => row.facet === 'builds.unit').length, (r.builds ?? []).length)
    assert.equal(f.references.filter(row => row.facet === 'builds.item').length, (r.builds ?? []).reduce((n, row) => n + row.buildName.length, 0))
  }
})
test('unknown optional real-family row zeroes whole family, never clean-subset filtering', () => {
  const { lookup } = convert()
  const modified = clone(meta)
  modified.units.doc.results.push({ unit: '__T67_UNRESOLVED_TEST_ID__', places: [0, 0, 0, 0, 0, 0, 0, 0] })
  const f = auditMetaLookupReferences(lookup, modified).families.units
  assert.equal(f.inputRows, meta.units.doc.results.length + 1)
  assert.equal(f.plannedRowsIfSeparatelyQualified, 0)
  assert.ok(f.unresolved.some(row => row.id === '__T67_UNRESOLVED_TEST_ID__'))
})
test('core unresolved reference stops candidate and points to exact comp/facet', () => {
  const { lookup } = convert()
  const modified = clone(meta), compId = Object.keys(modified.comps.doc.results.data.cluster_details)[0]
  modified.comps.doc.results.data.cluster_details[compId].units_string += ',__T67_UNRESOLVED_CORE__'
  const f = auditMetaLookupReferences(lookup, modified).families.pool
  assert.equal(f.action, 'stop-core-candidate')
  assert.ok(f.unresolved.some(row => row.id === '__T67_UNRESOLVED_CORE__' && row.compId === compId && row.pointer.endsWith('/units_string')))
})
test('missing alias, unreviewed alias and canonical collision remain observable', () => {
  const cfg = clone(config.doc)
  delete cfg.gameData.seasonRules['19'].heroAliases.DA_Ahri19
  const absent = convert(current.doc, { config: cfg })
  assert.ok(absent.report.referenceClosure.families.pool.unresolved.some(row => row.id === 'DA_19_Ahri'))
  cfg.gameData.seasonRules['19'].heroAliases.DA_Ahri19 = 'guessed-name'
  assert.ok(convert(current.doc, { config: cfg }).report.issues.some(row => row.code === 'UNREVIEWED_ALIAS'))
  const collision = clone(current.doc)
  collision.heros19.push({ ...clone(collision.heros19[0]), key: 'DA_19_Ahri' })
  assert.ok(convert(collision).report.issues.some(row => row.code === 'DUPLICATE_OUTPUT_ID' && row.detail.apiName === 'DA_19_Ahri'))
})
test('missing table, duplicate numeric ID, malformed formula, absent/null/zero stay distinct', () => {
  const raw = clone(current.doc)
  delete raw.jobs19
  const firstFormula = raw.equips19.find(row => own(row, 'formula'))
  firstFormula.formula = '999999999'
  raw.equips19.push(clone(raw.equips19[0]))
  raw.heros19[0].startMagic = 0
  raw.heros19[0].magic = null
  delete raw.heros19[0].armor
  const { lookup, report } = convert(raw)
  assert.equal(lookup.units[0].stats.initialMana, 0)
  assert.equal(lookup.units[0].stats.mana, null)
  assert.equal(own(lookup.units[0].stats, 'armor'), false)
  assert.ok(report.issues.some(row => row.code === 'MISSING_OR_INVALID_TABLE' && row.pointer === '/jobs19'))
  assert.ok(report.issues.some(row => row.code === 'UNRESOLVED_FORMULA_COMPONENT'))
  assert.ok(report.issues.some(row => row.code === 'DUPLICATE_OUTPUT_ID' && row.pointer === '/items'))
  const out = lookup.items.find(row => row.apiName === firstFormula.key)
  assert.equal(own(out, 'composition'), false)
  assert.equal(report.fields.find(row => row.target === '/units/0/stats/mana').state, 'null')
  assert.equal(report.fields.find(row => row.target === '/units/0/stats/armor').state, 'missing')
})


test('six summons use exact name/id/key schema, never hero displayName or source-helper sentinel cost', () => {
  const { lookup, report } = convert()
  const rows = report.rows.filter(row => row.table === 'summons19')
  current.doc.summons19.forEach((source, i) => {
    const unit = lookup.units[current.doc.heros19.length + i]
    assert.deepEqual(unit, { apiName: source.key, name: source.name })
    assert.deepEqual(rows[i].raw, source)
    assert.ok(report.fields.some(f => f.sourcePointer === `/summons19/${i}/id`
      && f.sourceValue === source.id && f.state === 'unmapped'))
  })
})

test('rarity proof is exact static source normalization and quality labels, not image suffix guessing', () => {
  const slice = (start, end) => sourceConsumerBytes.subarray(start, end).toString('utf8')
  assert.match(slice(755624, 755842), /augmentLevel:r\(e\+1\)\?e\+1:void 0/)
  assert.match(slice(1226295, 1226389), /quality:n\+1/)
  assert.ok(slice(1232691, 1232800).includes('["1","银色"],["2","金色"],["3","棱彩"]'))
  const { lookup, report } = convert()
  assert.deepEqual(['Silver', 'Gold', 'Prismatic'].map(r => lookup.augments.filter(a => a.rarity === r).length), [96, 142, 119])
  const images = new Map()
  current.doc.hexs19.flat().forEach(row => images.set(row.img, [...(images.get(row.img) ?? []), row.hexId]))
  assert.equal(images.size, 303)
  assert.equal([...images.values()].filter(ids => ids.length > 1).length, 44)
  for (const ids of images.values()) for (const id of ids) assert.equal(lookup.augments.filter(a => a.apiName === id).length, 1)
  const emptyRounds = current.doc.hexs19.flat().filter(row => row.round.length === 0)
  assert.equal(emptyRounds.length, 7)
  emptyRounds.forEach(row => assert.deepEqual(lookup.augments.find(a => a.apiName === row.hexId).tags, []))
  assert.equal(report.consumerCompatibility.blockers.some(b => b.code === 'AUGMENT_RARITY_UNPROVEN'), false)
})

test('pool builds equipment and detail options activated traits are complete pre-model reference facets', () => {
  const { lookup } = convert()
  const modified = clone(meta)
  const compId = Object.keys(modified.comps.doc.results.data.cluster_details)[0]
  modified.comps.doc.results.data.cluster_details[compId].builds[0].buildName.push('__T72_UNKNOWN_BUILD_ITEM__')
  const detail = modified.details[0], optionLevel = Object.keys(detail.doc.results.options)[0]
  detail.doc.results.options[optionLevel][0].traits_list += '&__T72_UNKNOWN_TRAIT_2'
  const audit = auditMetaLookupReferences(lookup, modified)
  const pool = audit.families.pool, f = audit.families[`detail:${detail.id}`]
  assert.equal(pool.action, 'stop-core-candidate')
  assert.ok(pool.unresolved.some(r => r.id === '__T72_UNKNOWN_BUILD_ITEM__' && r.compId === compId && r.facet === 'builds.item' && r.pointer.includes('/buildName/')))
  assert.equal(f.action, 'stop-core-candidate')
  assert.ok(f.unresolved.some(r => r.id === '__T72_UNKNOWN_TRAIT' && r.originalId === '__T72_UNKNOWN_TRAIT_2' && r.facet === 'options.traits' && r.captureId === detail.id))
})

test('shape failure and duplicate lookup IDs stay visible; optional zeroing is whole-family only', () => {
  const { lookup } = convert()
  const modified = clone(meta), collision = clone(lookup)
  const unitId = modified.units.doc.results[0].unit
  collision.units.push(clone(collision.units.find(row => row.apiName === unitId)))
  const conflict = auditMetaLookupReferences(collision, modified).families.units
  assert.ok(conflict.unresolved.some(row => row.id === unitId && row.status === 'conflict'))
  assert.equal(conflict.inputRows, modified.units.doc.results.length)
  assert.equal(conflict.plannedRowsIfSeparatelyQualified, 0)
  modified.items.doc.results = { cannotBeSilentlyTreatedAsEmpty: true }
  const f = auditMetaLookupReferences(lookup, modified).families.items
  assert.equal(f.status, 'unresolved')
  assert.ok(f.shapeIssues.some(row => row.pointer === '/results'))
  assert.equal(f.plannedRowsIfSeparatelyQualified, 0)
})

test('source stats absent/empty/malformed series stay unprojected; no 99-cost or invented default scalar', () => {
  const raw = clone(current.doc)
  delete raw.heros19[0].lifeData
  raw.heros19[0].attackData = ''
  raw.heros19[1].lifeData = '10/not-a-number/30'
  const { lookup, report } = convert(raw)
  for (const unit of lookup.units) if (unit.stats) {
    assert.equal(own(unit.stats, 'hp'), false)
    assert.equal(own(unit.stats, 'damage'), false)
  }
  assert.equal(report.fields.find(f => f.target === '/units/0/stats/hp').sourcePresent, false)
  assert.equal(report.fields.find(f => f.target === '/units/0/stats/damage').sourceValue, '')
  assert.equal(own(report.fields.find(f => f.target === '/units/1/stats/hp'), 'series'), false)
  assert.equal(own(lookup.units[94], 'cost'), false)
})

test('sealed pool name entries enumerate every unit and trait reference with exact source context', () => {
  const { lookup } = convert()
  const captured = freeze(clone(meta)), before = JSON.stringify(captured)
  const expected = []
  const escape = value => value.replace(/~/g, '~0').replace(/\//g, '~1')
  for (const [compId, row] of Object.entries(captured.comps.doc.results.data.cluster_details)) {
    assert.ok(Array.isArray(row.name))
    row.name.forEach((entry, nameIndex) => {
      assert.ok(entry !== null && typeof entry === 'object' && !Array.isArray(entry))
      assert.ok(entry.type === 'unit' || entry.type === 'trait')
      expected.push({ captureId: captured.comps.id, kind: entry.type === 'unit' ? 'units' : 'traits',
        id: entry.name, pointer: `/results/data/cluster_details/${escape(compId)}/name/${nameIndex}/name`,
        compId, facet: 'name', nameType: entry.type, nameIndex })
    })
  }
  const f = auditMetaLookupReferences(lookup, captured).families.pool
  const references = f.references.filter(row => row.facet === 'name')
  assert.equal(expected.length, 134)
  assert.deepEqual(['traits', 'units'].map(kind => expected.filter(row => row.kind === kind).length), [63, 71])
  assert.deepEqual(references.map(({ captureId, kind, id, pointer, compId, facet, nameType, nameIndex }) =>
    ({ captureId, kind, id, pointer, compId, facet, nameType, nameIndex })), expected)
  for (const row of references) {
    const candidates = lookup[row.kind].flatMap((entity, index) => entity.apiName === row.id ? [`/${row.kind}/${index}`] : [])
    assert.equal(row.status, 'resolved')
    assert.deepEqual(row.candidates, candidates)
  }
  assert.equal(f.facets.nameRows, expected.length)
  assert.equal(f.referenceCounts.name, expected.length)
  assert.equal(f.inputRows, Object.keys(captured.comps.doc.results.data.cluster_details).length)
  assert.equal(f.action, 'source-and-consumer-gates-still-required')
  assert.equal(f.plannedRowsIfSeparatelyQualified, 63)
  assert.equal(JSON.stringify(captured), before)
})

// These cases alter name only; every other core facet stays valid and unchanged.
function auditNameCase(lookup, mutate, verify) {
  const pool = clone(meta.comps), compId = Object.keys(pool.doc.results.data.cluster_details)[0]
  const row = pool.doc.results.data.cluster_details[compId]
  const otherFacets = clone(row)
  delete otherFacets.name
  mutate(row, lookup)
  const withoutName = clone(row)
  delete withoutName.name
  assert.deepEqual(withoutName, otherFacets)
  const captured = freeze({ comps: pool }), frozenLookup = freeze(lookup)
  const before = JSON.stringify({ captured, lookup: frozenLookup })
  const f = auditMetaLookupReferences(frozenLookup, captured).families.pool
  assert.equal(f.action, 'stop-core-candidate')
  assert.equal(f.status, 'unresolved')
  assert.equal(f.plannedRowsIfSeparatelyQualified, null)
  assert.equal(f.inputRows, Object.keys(pool.doc.results.data.cluster_details).length)
  verify(f, { compId, captureId: pool.id, pointer: `/results/data/cluster_details/${compId}/name` })
  assert.equal(JSON.stringify({ captured, lookup: frozenLookup }), before)
}

test('name-only unknown unit and trait IDs stop core without alias guessing or source filtering', () => {
  for (const [type, kind] of [['unit', 'units'], ['trait', 'traits']]) {
    const { lookup } = convert()
    const id = `__T27_UNKNOWN_NAME_${type}__`
    auditNameCase(lookup, row => { row.name = [{ type, name: id }] }, (f, context) => {
      assert.deepEqual(f.shapeIssues, [])
      assert.equal(f.unresolved.length, 1)
      assert.deepEqual(f.unresolved[0], { captureId: context.captureId, kind, id,
        pointer: `${context.pointer}/0/name`, compId: context.compId, facet: 'name', nameType: type,
        nameIndex: 0, status: 'missing', candidates: [] })
    })
  }
})

test('name-only duplicate IDs conflict in their declared unit or trait namespace and stop core', () => {
  for (const [type, kind] of [['unit', 'units'], ['trait', 'traits']]) {
    const { lookup } = convert()
    const entry = { type, name: `__T27_CONFLICT_NAME_${type}__` }
    const duplicate = { ...clone(lookup[kind][0]), apiName: entry.name }
    lookup[kind].push(duplicate, clone(duplicate))
    auditNameCase(lookup, row => { row.name = [clone(entry)] }, (f, context) => {
      assert.equal(f.unresolved.length, 1, 'the conflict exists only in name, not another core facet')
      const conflict = f.unresolved[0]
      assert.deepEqual(conflict, { captureId: context.captureId, kind, id: entry.name,
        pointer: `${context.pointer}/0/name`, compId: context.compId, facet: 'name', nameType: type,
        nameIndex: 0, status: 'conflict', candidates: lookup[kind].flatMap((row, i) => row.apiName === entry.name ? [`/${kind}/${i}`] : []) })
      assert.deepEqual(f.shapeIssues, [])
    })
  }
})

test('name-only wrong namespaces and invalid IDs stay exact and stop required core', () => {
  const { lookup: sourceLookup } = convert()
  for (const [type, kind, wrongKind] of [['unit', 'units', 'traits'], ['trait', 'traits', 'units']]) {
    const wrongId = sourceLookup[wrongKind].find(row => !sourceLookup[kind].some(entity => entity.apiName === row.apiName)).apiName
    const values = [wrongId, '', ' ', null, 0, {}, undefined]
    for (const id of values) auditNameCase(clone(sourceLookup), row => {
      row.name = [{ type, ...(id === undefined ? {} : { name: id }) }]
    }, (f, context) => {
      assert.deepEqual(f.shapeIssues, [])
      assert.equal(f.unresolved.length, 1)
      assert.deepEqual(f.unresolved[0], { captureId: context.captureId, kind, id: id === undefined ? null : id,
        pointer: `${context.pointer}/0/name`, compId: context.compId, facet: 'name', nameType: type,
        nameIndex: 0, status: id === wrongId || id === ' ' ? 'missing' : 'invalid-id', candidates: [] })
    })
  }
})

test('name-only bad array, entry shape and type stop core with exact diagnostic pointers', () => {
  const { lookup } = convert()
  const cases = [
    { value: null, suffix: '', reason: 'Expected array' },
    { value: {}, suffix: '', reason: 'Expected array' },
    { value: 'DA_19_Ahri', suffix: '', reason: 'Expected array' },
    ...[null, [], 0, 'unit'].map(value => ({ value: [value], suffix: '/0', reason: 'Expected object' })),
    ...[{}, { type: null }, { type: 'item' }, { type: 'Unit' }, { type: 0 }].map(value =>
      ({ value: [{ ...value, name: 'DA_19_Ahri' }], suffix: '/0/type', reason: 'Expected name entry type unit or trait' })),
  ]
  for (const scenario of cases) auditNameCase(clone(lookup), row => { row.name = clone(scenario.value) }, (f, context) => {
    assert.deepEqual(f.shapeIssues, [{ pointer: `${context.pointer}${scenario.suffix}`, reason: scenario.reason }])
    assert.deepEqual(f.unresolved, [])
    assert.equal(f.references.some(row => row.facet === 'name' && row.compId === context.compId), false)
  })
})

test('full diagnostic report is reproducible from exact sealed originals, not formal/source/consumer signoff', async () => {
  const { lookup, report } = convert()
  const summary = {
    converter: { bytes: moduleBytes.length, sha256: hash(moduleBytes) },
    current: { bytes: current.bytes, sha256: current.sha256 },
    sourceCounts: report.sourceCounts,
    lookupCounts: Object.fromEntries(['units', 'items', 'traits', 'augments'].map(k => [k, lookup[k].length])),
    sourceQualification: report.qualification,
    consumerCompatibility: report.consumerCompatibility,
    referenceFamilies: Object.fromEntries(Object.entries(report.referenceClosure.families).map(([name, f]) => [name, {
      inputRows: f.inputRows, references: f.references.length, unresolved: f.unresolved,
      shapeIssues: f.shapeIssues, uniqueIds: f.uniqueIds, facets: f.facets,
      plannedRowsIfSeparatelyQualified: f.plannedRowsIfSeparatelyQualified, action: f.action,
    }])),
    detailCoverage: report.referenceClosure.detailCoverage,
  }
  console.log('T72_REFERENCE_SUMMARY ' + JSON.stringify(summary))
  if (process.env.DATA_TFT_T72_DIAGNOSTICS) {
    const output = path.resolve(process.env.DATA_TFT_T72_DIAGNOSTICS)
    const relative = path.relative(path.resolve(root), output)
    assert.ok(relative.startsWith('..' + path.sep), 'Never write into immutable fixture root')
    await writeFile(output, JSON.stringify({ lookup, report, summary }), { flag: 'wx' })
  }
})
