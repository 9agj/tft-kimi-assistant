import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { buildLookupFacts, crossCheckLookup, loadLookupEvidence, parseSealedCapture } from '../server/lookup-cross-check.mjs'
import { assessSourceEligibility } from '../shared/snapshot-eligibility.mjs'
import { filterApprovedInputs } from '../server/model.mjs'
import { collectOpgg, extractLookupMetadata, OPGG_STATS_API, parseFlight } from '../server/opgg.mjs'
import { applyDesktopDetail, transformDesktopStats } from '../server/opgg-model.mjs'

const root = process.env.LOOKUP_CROSS_CHECK_FIXTURES
if (!root) throw new Error('LOOKUP_CROSS_CHECK_FIXTURES must name the immutable approved AWS fixture root')
const EXPECTED_MANIFEST = { bytes: 11339, sha256: 'bcc46d7c86a365c6ab54ecf31c27818868b1ea503c242f2c55cfe438092e1747' }
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const serializedBytes = value => Buffer.byteLength(JSON.stringify(value))
let loaded
let result
let observedFetches

before(async () => {
  const priorFetch = globalThis.fetch
  observedFetches = []
  globalThis.fetch = async (...args) => {
    observedFetches.push(String(args[0]))
    throw new Error('network disabled in sealed lookup tests')
  }
  try {
    const manifestBytes = await readFile(path.join(root, 'lookup-evidence.json'))
    assert.deepEqual({ bytes: manifestBytes.length, sha256: hash(manifestBytes) }, EXPECTED_MANIFEST)
    const manifest = JSON.parse(manifestBytes.toString('utf8'))
    assert.equal(manifest.captures.length, 22)
    loaded = await loadLookupEvidence(root)
    result = crossCheckLookup(loaded)
  } finally {
    globalThis.fetch = priorFetch
  }
})

const row = key => result.crossCheck.rows.find(entry => entry.key === key)

test('sealed original bytes are fixed, parsed, and recomputed without network access', () => {
  assert.deepEqual(observedFetches, [])
  assert.equal(loaded.captures.length, 22)
  assert.deepEqual(Object.fromEntries(Object.entries(result.crossCheck.providers).map(([key, value]) => [key, value.state])),
    { datatft: 'usable', metatft: 'usable', opgg: 'usable' })
  assert.equal(result.crossCheck.ruleId, 'lookup-crosscheck-v1')
  assert.equal(result.qualification.method, 'cross-check')
  assert.equal(result.lookup._metadata.set, 'TFTSet19')
  for (const table of ['units', 'items', 'traits', 'augments']) {
    const rows = result.crossCheck.rows.filter(entry => entry.table === table)
    const accepted = rows.filter(entry => entry.disposition === 'accepted')
    const excluded = rows.filter(entry => entry.disposition === 'excluded')
    const hiddenFields = rows.reduce((total, entry) => total + Object.values(entry.fields).filter(field => field.state === 'hidden-conflict').length, 0)
    assert.deepEqual(result.crossCheck.counts[table], {
      candidates: rows.length, accepted: accepted.length, excluded: excluded.length, hiddenFields,
    })
    assert.equal(result.lookup[table].length, accepted.length)
    for (const entry of accepted) {
      assert.ok(entry.matchedSources.includes('datatft'), entry.key)
      assert.ok(entry.matchedSources.length >= 2, entry.key)
      assert.deepEqual(entry.matchedSources, ['datatft', 'metatft', 'opgg'].filter(provider => entry.matchedSources.includes(provider)))
      for (const [field, state] of Object.entries(entry.fields)) {
        if (state.state === 'hidden-conflict') {
          const keys = field.split('.')
          let value = entry.output
          for (const key of keys) value = value?.[key]
          assert.equal(value, undefined, `${entry.key}.${field} must be withheld`)
        }
      }
    }
    for (const entry of excluded) assert.ok(entry.issues.some(issue => ['LOOKUP_ID_CONFLICT', 'LOOKUP_INSUFFICIENT_MATCH'].includes(issue.code)), entry.key)
  }
})

test('two-source and three-source rows distinguish uncovered sources from conflicts', () => {
  const two = row('units:DA_BaronNashor19')
  assert.equal(two.disposition, 'accepted')
  assert.deepEqual(two.matchedSources, ['datatft', 'metatft'])
  assert.deepEqual(two.notCoveredSources, ['opgg'])

  const three = row('units:DA_19_Ahri')
  assert.equal(three.disposition, 'accepted')
  assert.deepEqual(three.matchedSources, ['datatft', 'metatft', 'opgg'])
  assert.ok(three.notCoveredSources.length === 0)
})

test('only original explicit aliases normalize IDs; page-local trait codes stay unresolved relations', () => {
  const alias = result.crossCheck.aliases.find(entry => entry.from === 'DA_Ahri19')
  assert.deepEqual(alias, {
    from: 'DA_Ahri19', to: 'DA_19_Ahri',
    basis: { artifactId: 'datatft-001', pointer: '/gameData/seasonRules/19/heroAliases/DA_Ahri19' },
  })
  assert.ok(result.crossCheck.observations.units.some(entry => entry.provider === 'datatft'
    && entry.rawId === 'DA_Ahri19' && entry.canonicalId === 'DA_19_Ahri'))
  assert.equal(result.crossCheck.aliases.some(entry => entry.from === 'DA_Ahri'), false)

  // The payload page writes page-local short codes ("Hitmaker") while the planner page already writes
  // the canonical key; the short code must stay an unresolved relation, never an identity conflict.
  const unresolved = row('items:DA_Hitmaker19_Emblem')
  assert.equal(unresolved.disposition, 'accepted')
  assert.equal(unresolved.issues.some(issue => issue.code === 'LOOKUP_ID_CONFLICT'), false)
  assert.deepEqual(unresolved.output.associatedTraits, ['DA_Hitmaker19'])
  const opgg = result.crossCheck.observations.items.filter(entry => entry.provider === 'opgg'
    && entry.canonicalId === 'DA_Hitmaker19_Emblem')
  assert.equal(opgg.length, 2)
  assert.deepEqual(opgg.find(entry => entry.fields.associatedTraits).fields.associatedTraits.raw, ['DA_Hitmaker19'])
  const pageLocal = opgg.find(entry => entry.uncovered?.associatedTraits)
  assert.deepEqual(pageLocal.uncovered.associatedTraits.raw, ['Hitmaker'])
  assert.equal(pageLocal.uncovered.associatedTraits.reason, 'unresolved-page-id')
  assert.equal(Object.hasOwn(pageLocal.fields, 'associatedTraits'), false)
  assert.equal(pageLocal.uncovered.associatedTraits.refs[0].pointer, '/records/f/1/2/3/children/3/payload/tables/items/14/associatedTraits')
  for (const id of ['DA_Hitmaker19_Emblem', 'TFT_Emblem_CHANGEME', 'DA_KDA19_Emblem', 'DA_Oceansong19_Emblem', 'DA_Swiftstriker19_Emblem']) {
    const accepted = row(`items:${id}`)
    assert.equal(accepted.disposition, 'accepted')
    assert.equal(accepted.issues.some(issue => issue.code === 'LOOKUP_ID_CONFLICT'), false)
  }
})

test('comparable numerical conflicts are hidden field-only; dataTFT-only fields stay unchecked', () => {
  const conflicted = row('units:DA_Briar19')
  assert.equal(conflicted.disposition, 'accepted')
  assert.equal(conflicted.fields['stats.armor'].state, 'hidden-conflict')
  assert.equal(conflicted.fields['stats.magicResist'].state, 'hidden-conflict')
  assert.equal(Object.hasOwn(conflicted.output.stats, 'armor'), false)
  assert.equal(Object.hasOwn(conflicted.output.stats, 'magicResist'), false)
  assert.equal(conflicted.output.cost, 3)

  const unchecked = row('units:DA_19_Ahri')
  assert.equal(unchecked.fields.ability.state, 'unchecked')
  assert.ok(Object.hasOwn(unchecked.output, 'ability'))
})

test('PBE and mutated original bodies are rejected at the raw capture boundary', () => {
  const capture = loaded.captures.find(entry => entry.record.id === 'datatft-001')
  const pbe = { ...capture.record, url: 'https://www.datatft.com/_latest?channel=pbe' }
  assert.throws(() => parseSealedCapture(pbe, capture.bytes), /PBE lookup forbidden/)
  const pbeBody = Buffer.from(JSON.stringify({ channel: 'pbe' }))
  const pbeRecord = { ...capture.record, bytes: pbeBody.length, sha256: hash(pbeBody) }
  assert.throws(() => parseSealedCapture(pbeRecord, pbeBody), /PBE lookup forbidden/)
  const mutated = Buffer.concat([capture.bytes, Buffer.from(' ')])
  assert.throws(() => parseSealedCapture(capture.record, mutated), /original bytes\/SHA mismatch/)
  assert.deepEqual(observedFetches, [])
})

test('conflicting duplicate observations from one source hide the field without adding a source vote', () => {
  const built = buildLookupFacts(loaded)
  const facts = structuredClone(built.facts)
  const eligible = assessSourceEligibility({ family: 'lookup', captures: built.captures,
    converterFacts: built.converterFacts, crossCheckFacts: facts })
  assert.equal(eligible.state, 'verified')

  let chosen
  for (const table of ['units', 'items', 'traits', 'augments']) {
    for (const checked of eligible.crossCheck.rows.filter(r => r.table === table && r.disposition === 'accepted' && r.fields)) {
      const opggs = facts.observations[table].filter(o => o.provider === 'opgg' && o.canonicalId === checked.canonicalId)
      const datatft = facts.observations[table].find(o => o.provider === 'datatft' && o.canonicalId === checked.canonicalId)
      if (!opggs.length || !datatft) continue
      for (const opgg of opggs) {
        const field = Object.keys(opgg.fields).find(key => checked.fields[key]?.state === 'checked'
          && opgg.fields[key]?.state === 'value' && datatft.fields[key]?.state === 'value' && opgg.fields[key]?.scope
          && checked.fields[key].refs.some(ref => opgg.fields[key].refs.some(candidate => candidate.artifactId === ref.artifactId && candidate.pointer === ref.pointer)))
        if (field) { chosen = { table, checked, opgg, field }; break }
      }
      if (chosen) break
    }
    if (chosen) break
  }
  assert.ok(chosen, 'sealed report must expose at least one comparable OP.GG numeric field')
  const { table, checked, opgg, field } = chosen
  const approvedSourcesBefore = [...checked.matchedSources]
  const hiddenCountBefore = eligible.crossCheck.counts[table].hiddenFields
  const artifactId = 'cross-test-opgg-conflict'
  const original = opgg.fields[field]
  const alternate = typeof original.raw === 'number' ? original.raw + 1 : String(Number(original.raw) + 1)
  const syntheticBytes = Buffer.from(JSON.stringify({ id: opgg.rawId, value: alternate }))
  facts.artifacts.push({ id: artifactId, kind: 'derived-json', sha256: hash(syntheticBytes), bytes: syntheticBytes.length,
    parentIds: [original.refs[0].artifactId], converterId: 'server/lookup-cross-check.mjs',
    observed: { '/id': opgg.rawId, '/value': alternate } })
  facts.observations[table].push({ ...structuredClone(opgg), refs: [{ artifactId, pointer: '/id' }],
    fields: { [field]: { state: 'value', raw: alternate, refs: [{ artifactId, pointer: '/value' }], scope: structuredClone(original.scope) } } })

  const conflicted = assessSourceEligibility({ family: 'lookup', captures: built.captures,
    converterFacts: built.converterFacts, crossCheckFacts: facts })
  assert.equal(conflicted.state, 'verified')
  const row = conflicted.crossCheck.rows.find(r => r.table === table && r.canonicalId === checked.canonicalId)
  assert.equal(row.disposition, 'accepted')
  assert.deepEqual(row.matchedSources, approvedSourcesBefore)
  assert.equal(row.matchedSources.filter(p => p === 'opgg').length, 1)
  assert.equal(row.fields[field].state, 'hidden-conflict')
  assert.equal(conflicted.crossCheck.counts[table].hiddenFields, hiddenCountBefore + 1)
  for (const [name, before] of Object.entries(checked.fields)) {
    if (name !== field) assert.deepEqual(row.fields[name], before, `unrelated field ${name} must remain unchanged`)
  }
  let output = row.output
  for (const key of field.split('.')) output = output?.[key]
  assert.equal(output, undefined)
})

test('unapproved detail references are excluded and emitted as exact cascade records', () => {
  const crossCheckBytesBefore = serializedBytes(result.crossCheck)
  const lookupSourceBytesBefore = serializedBytes(result.qualification)
  const evidenceBytes = serializedBytes(result.qualification.evidence)
  const report = structuredClone(result.crossCheck)
  report.cascades = []
  const filtered = filterApprovedInputs({ lookup: result.lookup, crossCheck: report, detailId: 'cascade-test', detail: {
    results: { options: { final: [{ units_list: 'not-approved-unit' }] } },
  } })
  assert.deepEqual(filtered.detail.results.options.final, [])
  assert.deepEqual(report.cascades, [{
    path: 'api/comps/cascade-test.json',
    recordId: 'cascade-test#/options/final/0',
    issue: { code: 'LOOKUP_REFERENCE_UNRESOLVED', path: 'api/comps/cascade-test.json/data/results/options/final/0', recordId: 'cascade-test#/options/final/0' },
    causedBy: ['units:not-approved-unit'],
  }])
  const qualificationAfter = { ...result.qualification, crossCheck: report }
  console.log(JSON.stringify({ event: 'lookup-cross-check-size',
    crossCheck: { minifiedBytesBeforeCascade: crossCheckBytesBefore, minifiedBytesAfterCascade: serializedBytes(report) },
    lookupSourceIncludingEvidence: { minifiedBytesBeforeCascade: lookupSourceBytesBefore,
      minifiedBytesAfterCascade: serializedBytes(qualificationAfter), evidenceBytes: evidenceBytes },
    cascades: { count: report.cascades.length, minifiedBytes: serializedBytes(report.cascades) },
    metaJson: { minifiedBytes: null, status: 'not measured; fixture-only negative-path test fails before meta.json is written; production scrape is out of scope; leave to t62' } }))
})

const readOpggFixture = async name => JSON.parse(await readFile(new URL(`../server/fixtures/opgg/${name}.json`, import.meta.url), 'utf8'))

 test('A01/A02/A03 source spans slice and parse the original Flight records', () => {
  for (const page of ['A01', 'A02', 'A03']) {
    const capture = loaded.captures.find(entry => entry.record.id === `opgg-${page}`)
    assert.ok(capture, `sealed ${page} source must exist`)
    const html = capture.doc
    const extracted = extractLookupMetadata(html)
    const selections = extracted.document.extraction.selections
    assert.ok(selections.length > 0, `${page} must expose source Flight frames`)
    for (const selection of selections) {
      assert.equal(selection.offsetUnit, 'utf16-code-units')
      const tuple = JSON.parse(html.slice(selection.start, selection.end))
      assert.equal(tuple[0], 1)
      const selectedRecords = parseFlight(tuple[1])
      assert.ok(selectedRecords.size > 0)
      for (const id of selectedRecords.keys()) {
        assert.ok(Object.hasOwn(extracted.document.records, id), `${page} selected record ${id} must be locatable`)
      }
    }
    if (page === 'A03') assert.equal(selections[0].start, 1444723)
  }
  assert.deepEqual(observedFetches, [])
})

test('OPGG statistics retain original row indices through partial and full exclusion', async () => {
  const opggLookup = await readOpggFixture('lookups')
  const original = await readOpggFixture('desktop-list')
  const allowed = new Set(result.lookup.units.map(unit => unit.apiName))
  const aliases = new Map((result.crossCheck.aliases ?? []).map(entry => [entry.from, entry.to]))
  const canonical = id => aliases.get(id) ?? id
  const acceptedIndex = original.data.findIndex(row => row.units?.length
    && row.units.every(unit => allowed.has(canonical(unit.key))))
  const excludedIndex = original.data.findIndex((_row, index) => index !== acceptedIndex)
  assert.notEqual(acceptedIndex, -1, 'the sealed source must contain a row whose unit IDs are approved')
  assert.notEqual(excludedIndex, -1, 'the sealed source must contain a second row for the exclusion case')

  const partial = structuredClone(original)
  const rejectedSourceRow = partial.data[excludedIndex]
  rejectedSourceRow.units = [{ key: 'NOT_APPROVED_SOURCE_UNIT', items: [null, null, null] }]
  const report = structuredClone(result.crossCheck)
  report.cascades = []
  const filtered = filterApprovedInputs({ lookup: result.lookup, crossCheck: report, detailId: 'ledger-test',
    opggStats: partial, transformStats: transformDesktopStats, fetchedAt: '2026-12-04T16:40:00.000Z' })
  const ledger = filtered.opggStatsResult.sourceMeta.lookupRows
  assert.deepEqual(ledger, {
    total: original.data.length, accepted: 1, excluded: original.data.length - 1,
    rows: original.data.map((row, index) => ({ index, id: row.id, disposition: index === excludedIndex ? 'excluded' : 'accepted' })),
  })
  assert.equal(filtered.opggStatsResult.comps.length, 1)
  assert.deepEqual(report.cascades.filter(entry => entry.recordId === `opgg_19_stats_${rejectedSourceRow.id}`), [{
    path: 'api/comps.json', recordId: `opgg_19_stats_${rejectedSourceRow.id}`,
    issue: { code: 'LOOKUP_REFERENCE_UNRESOLVED', path: `api/comps.json/data/${excludedIndex}`, recordId: `opgg_19_stats_${rejectedSourceRow.id}` },
    causedBy: ['units:NOT_APPROVED_SOURCE_UNIT'],
  }])

  const exhausted = structuredClone(original)
  exhausted.data.forEach((row, index) => { row.units = [{ key: `NOT_APPROVED_${index}`, items: [null, null, null] }] })
  const exhaustedReport = structuredClone(result.crossCheck)
  exhaustedReport.cascades = []
  const allExcluded = filterApprovedInputs({ lookup: result.lookup, crossCheck: exhaustedReport, detailId: 'ledger-test',
    opggStats: exhausted, transformStats: transformDesktopStats, fetchedAt: '2026-12-04T16:40:00.000Z' })
  assert.deepEqual(allExcluded.opggStatsLedger, {
    total: original.data.length, accepted: 0, excluded: original.data.length,
    rows: original.data.map((row, index) => ({ index, id: row.id, disposition: 'excluded' })),
  })
  assert.equal(allExcluded.opggStatsResult.comps.length, 0)
  assert.equal(exhaustedReport.cascades.length, original.data.length)

  const empty = structuredClone(original)
  empty.data = []
  const emptyReport = structuredClone(result.crossCheck)
  emptyReport.cascades = []
  const originallyEmpty = filterApprovedInputs({ lookup: result.lookup, crossCheck: emptyReport, opggStats: empty })
  assert.deepEqual(originallyEmpty.opggStatsLedger, { total: 0, accepted: 0, excluded: 0, rows: [] })
  assert.throws(() => filterApprovedInputs({ lookup: result.lookup, crossCheck: structuredClone(result.crossCheck),
    opggStats: empty, transformStats: transformDesktopStats, fetchedAt: '2026-12-04T16:40:00.000Z' }), /OPGG statistics list is empty or oversized/)
})

test('selected desktop board is rejected in place without falling back to another candidate', async () => {
  const [opggLookup, stats, sourceDetail, sourceBuildUp] = await Promise.all([
    readOpggFixture('lookups'), readOpggFixture('desktop-list'), readOpggFixture('desktop-detail'), readOpggFixture('desktop-build-up'),
  ])
  const converted = transformDesktopStats(stats, opggLookup, '2026-12-04T16:40:00.000Z')
  const comp = converted.comps.find(row => row.sourceId === sourceDetail.data.id)
  assert.ok(comp, 'the sealed selected detail must match a real converted statistics row')
  const sourceCandidates = sourceBuildUp.data.buildUp
  assert.equal(sourceCandidates.length, 62)
  const selectedIndex = 40
  assert.equal(sourceCandidates[selectedIndex].deckId, 'bee1d0565a59ea55ab3ea4a41e7b813d')
  assert.equal(Number(sourceCandidates[selectedIndex].level), 8)
  assert.equal(sourceCandidates[selectedIndex].play, 63)
  const mutatedBuildUp = structuredClone(sourceBuildUp)
  mutatedBuildUp.data.buildUp[selectedIndex].units[0].characterId = 'NOT_APPROVED_BOARD_HERO'
  const originalOrder = sourceCandidates.map(row => row.deckId)

  const detail = structuredClone(converted.details.get(comp.compId))
  const issues = [...converted.issues]
  applyDesktopDetail(comp, detail, sourceDetail, mutatedBuildUp, opggLookup, issues)
  const report = structuredClone(result.crossCheck)
  report.cascades = []
  const filtered = filterApprovedInputs({ lookup: result.lookup, crossCheck: report, detailId: comp.compId,
    opggBuildUp: mutatedBuildUp })
  assert.deepEqual(filtered.opggBuildUp.data.buildUp.map(row => row.deckId), originalOrder)
  assert.equal(filtered.opggBuildUp.data.buildUp.length, 62)
  const selectedBoardId = sourceCandidates[selectedIndex].deckId
  assert.ok(detail.boardObjects.some(row => row.boardSource.boardId === selectedBoardId))
  assert.equal(detail.sourceMeta.positioningSampleN, 63)

  filtered.checkSelectedBoard(detail, issues)
  assert.deepEqual(detail.positioning, [])
  assert.equal(detail.positioningComplete, false)
  assert.equal(detail.coverage.positioning, false)
  assert.equal(detail.boardComplete, false)
  assert.ok(detail.boardObjects.every(row => row.sourceId !== 'NOT_APPROVED_BOARD_HERO'), 'the excluded unrecognized hero must not survive in boardObjects')
  assert.equal(detail.sourceMeta.positioningSampleN, 63, 'the original chosen candidate must not be replaced by the lower-heat board')
  assert.ok(report.cascades.some(entry => entry.recordId === `${comp.compId}#/positioning/${selectedIndex}`
    && entry.issue.path === `api/comps/${comp.compId}.json/data/buildUp/${selectedIndex}`
    && entry.causedBy.includes('units:NOT_APPROVED_BOARD_HERO')))
})

// Extension of the selected-board path contract: the same reject() adds the
// served document's /data parent, so opggDetail variants and opggBuildUp
// early/middle pointers must not repeat that segment either.
test('opgg variant and built-up option cascades keep a single /data segment', () => {
  const report = structuredClone(result.crossCheck)
  report.cascades = []
  const detailId = 'path-fix-test'
  const filtered = filterApprovedInputs({
    lookup: result.lookup,
    crossCheck: report,
    detailId,
    opggDetail: { data: { guide: { finalBoard: { variants: [
      { unitIds: ['NOT_APPROVED_VARIANT_0'], play: 1 },
      { unitIds: ['NOT_APPROVED_VARIANT_1'], play: 2 },
    ] } } } },
    opggBuildUp: { data: {
      buildUp: [{ level: 8, play: 63, units: [{ characterId: 'GOOD_HERO' }] }],
      early: { units: [{ characterId: 'NOT_APPROVED_EARLY' }] },
      middle: { units: [{ characterId: 'NOT_APPROVED_MIDDLE' }] },
    } },
  })
  const api = `api/comps/${detailId}.json`
  for (const index of [0, 1]) {
    const entry = report.cascades.find(row => row.recordId === `${detailId}#/options/${index}`)
    assert.ok(entry, `variant ${index} must be reported`)
    assert.equal(entry.issue.path, `${api}/data/guide/finalBoard/variants/${index}`)
    assert.equal(entry.path, api)
    assert.deepEqual(entry.causedBy, [`units:NOT_APPROVED_VARIANT_${index}`])
  }
  for (const kind of ['early', 'middle']) {
    const entry = report.cascades.find(row => row.recordId === `${detailId}#/early_options/${kind}`)
    assert.ok(entry, `${kind} option must be reported`)
    assert.equal(entry.issue.path, `${api}/data/${kind}`)
    assert.deepEqual(entry.causedBy, [`units:NOT_APPROVED_${kind.toUpperCase()}`])
    assert.equal(filtered.opggBuildUp.data[kind], undefined, `rejected ${kind} option must be removed whole`)
  }
  assert.ok(report.cascades.every(entry => entry.issue.path.startsWith(`${api}/data/`)))
  assert.ok(report.cascades.every(entry => !entry.issue.path.includes('/data/data/')), 'cascade paths must not repeat the /data segment')
  assert.deepEqual(filtered.opggDetail.data.guide.finalBoard.variants, [])
  assert.equal(filtered.opggBuildUp.data.buildUp.length, 1)
  assert.equal(typeof filtered.checkSelectedBoard, 'function', 'selection stays owned by the existing converter')
})

// A-Q1-FACTS: each MetaTFT response keeps its own Q1 identity facts; a fact the response did not
// observe is recorded and removes its vote instead of being supplied by a sibling or the audit.
test('Q1 identity facts stay owned by their response and a missing fact does not vote', () => {
  const walk = (value, pointer) => pointer.split('/').slice(1).reduce((v, k) =>
    v != null && Object.hasOwn(v, k.replaceAll('~1', '/').replaceAll('~0', '~')) ? v[k.replaceAll('~1', '/').replaceAll('~0', '~')] : undefined, value)
  const built = buildLookupFacts(loaded)
  const metaIds = new Set(loaded.captures.filter(c => c.record.provider === 'metatft').map(c => c.record.id))
  const q1 = built.diagnostics.metaQ1
  assert.equal(q1.length, metaIds.size)
  for (const entry of q1) {
    assert.equal(entry.artifactId, entry.id)
    assert.ok(metaIds.has(entry.id))
    assert.equal(entry.vote, true)
    assert.deepEqual(entry.missing, [])
    const capture = loaded.captures.find(c => c.record.id === entry.id)
    for (const fact of entry.facts) {
      assert.equal(fact.state, 'present', `${entry.id}${fact.pointer} must be present in its own body`)
      assert.deepEqual(fact.raw, walk(capture.doc, fact.pointer), `${entry.id}${fact.pointer} must read its own body`)
    }
  }
  for (const identityRef of built.facts.providers.metatft.identityRefs) {
    assert.ok(metaIds.has(identityRef.artifactId), `identity ref must name a metatft response: ${identityRef.artifactId}`)
    const capture = loaded.captures.find(c => c.record.id === identityRef.artifactId)
    assert.notEqual(walk(capture.doc, identityRef.pointer), undefined, `${identityRef.artifactId}${identityRef.pointer} must resolve in that response`)
  }
  const detail = loaded.captures.find(c => c.record.id === 'metatft-007')
  const doc = structuredClone(detail.doc)
  delete doc.queue_id
  const bytes = Buffer.from(JSON.stringify(doc))
  const trimmed = parseSealedCapture({ ...detail.record, bytes: bytes.length, sha256: hash(bytes) }, bytes)
  const cut = buildLookupFacts({ ...loaded, captures: loaded.captures.map(c => c.record.id === detail.record.id ? trimmed : c) })
  const entry = cut.diagnostics.metaQ1.find(e => e.id === 'metatft-007')
  assert.equal(entry.vote, false, 'a response missing its own queue identity must not vote')
  assert.deepEqual(entry.missing, ['/queue_id'])
  assert.deepEqual(cut.facts.providers.metatft.identityRefs.filter(r => r.artifactId === 'metatft-007'), [])
  for (const other of cut.diagnostics.metaQ1.filter(e => e.id !== 'metatft-007')) {
    assert.deepEqual(other.facts, q1.find(e => e.id === other.id).facts, `${other.id} keeps only its own facts`)
  }
})

// A-META-REFS: a meta page keeps the audit's status and candidates for every referenced ID and
// exposes a diagnosis that names the meta table, family, facet and row of each unresolved one.
test('meta pages keep reference status and expose locatable diagnostics', () => {
  const built = buildLookupFacts(loaded)
  const pages = built.diagnostics.metaPages
  assert.ok(pages.length > 0, 'the capture set must yield meta pages')
  let unresolvedTotal = 0
  for (const page of pages) {
    assert.ok(page.diagnostics, `${page.artifactId} must carry a diagnosis`)
    const { status, counts, missing, conflicts, invalidIds, shapeIssues } = page.diagnostics
    assert.equal(counts.references, page.references.length)
    const statuses = page.references.map(reference => reference.status)
    for (const [i, reference] of page.references.entries()) {
      assert.ok(['resolved', 'missing', 'conflict', 'invalid-id'].includes(reference.status),
        `${page.artifactId}/references/${i} must keep its audit status`)
      assert.ok(Array.isArray(reference.candidates), `${page.artifactId}/references/${i} must keep its candidates`)
      assert.equal(typeof reference.table, 'string')
      assert.equal(typeof reference.rawId, 'string')
      assert.match(reference.sourcePointer, /^\//)
      if (reference.status === 'resolved') assert.equal(reference.candidates.length, 1, `${reference.table}:${reference.rawId} resolves to one row`)
      else if (reference.status === 'conflict') assert.ok(reference.candidates.length > 1, `${reference.table}:${reference.rawId} names every candidate row`)
      else assert.equal(reference.candidates.length, 0, `${reference.table}:${reference.rawId} has no candidate row`)
    }
    assert.equal(counts.resolved, statuses.filter(value => value === 'resolved').length)
    assert.equal(counts.missing, statuses.filter(value => value === 'missing').length)
    assert.equal(counts.conflict, statuses.filter(value => value === 'conflict').length)
    assert.equal(counts.invalidId, statuses.filter(value => value === 'invalid-id').length)
    assert.equal(counts.shapeIssues, page.shapeIssues.length)
    assert.equal(missing.length, counts.missing)
    assert.equal(conflicts.length, counts.conflict)
    assert.equal(invalidIds.length, counts.invalidId)
    assert.equal(status, counts.missing + counts.conflict + counts.invalidId + counts.shapeIssues ? 'needs-review' : 'clean')
    for (const entry of [...missing, ...conflicts, ...invalidIds]) {
      assert.match(entry.sourcePointer, /^\//, `${page.artifactId} must locate ${entry.table}:${entry.rawId}`)
      assert.ok(entry.occurrences.length >= 1, `${entry.table}:${entry.rawId} must name at least one slot`)
      for (const occurrence of entry.occurrences) assert.match(occurrence.pointer, /^\//)
    }
    unresolvedTotal += counts.missing + counts.conflict + counts.invalidId
  }
  assert.equal(typeof unresolvedTotal, 'number')
})

// A-SEAL-PARENTS: the derived table chain names sealed ancestors only; a swapped shell whose
// relationships still check out must stop the load instead of becoming the table's identity.
test('the derived table parents are sealed and a replaced shell stops the load', () => {
  const built = buildLookupFacts(loaded)
  const edges = built.diagnostics.sealChain, byId = new Map(built.facts.artifacts.map(a => [a.id, a]))
  assert.equal(edges.length, 6)
  for (const { from, to } of edges) {
    assert.ok(byId.get(from).parentIds.includes(to), `${from} <- ${to} must be a recorded parent edge`)
    assert.match(byId.get(to).sha256, /^[a-f0-9]{64}$/, `${to} must keep its sealed signature`)
  }
  const shell = loaded.captures.find(c => c.record.role === 'datatft-config')
  const doc = structuredClone(shell.doc)
  doc.__replaced_shell = 'test'
  const bytes = Buffer.from(JSON.stringify(doc))
  const swapped = parseSealedCapture({ ...shell.record, bytes: bytes.length, sha256: hash(bytes) }, bytes)
  assert.throws(() => buildLookupFacts({ ...loaded, captures: loaded.captures.map(c => c.record.id === shell.record.id ? swapped : c) }),
    /does not bind the frozen raw module\/bootstrap\/config\/consumer receipt/)
  assert.throws(() => buildLookupFacts({ ...loaded, captures: loaded.captures.filter(c => c.record.role !== 'datatft-consumer') }),
    /capture role count mismatch: datatft-consumer/)
})

// A-Q1-FACTS: a response whose own body contradicts the request that produced it is not a vote.
// The raw value stays for audit, the failed pointer is named, and no identity ref survives.
test('Q1 identity facts must agree with their own request: wrong cluster and wrong comp do not vote', () => {
  const built = buildLookupFacts(loaded)
  const detail = loaded.captures.find(c => c.record.id === 'metatft-007')
  const reseal = mutate => {
    const doc = structuredClone(detail.doc)
    mutate(doc)
    const bytes = Buffer.from(JSON.stringify(doc))
    return parseSealedCapture({ ...detail.record, bytes: bytes.length, sha256: hash(bytes) }, bytes)
  }
  const swap = capture => buildLookupFacts({ ...loaded, captures: loaded.captures.map(c => c.record.id === detail.record.id ? capture : c) })
  for (const [name, mutate, pointer, raw] of [
    ['wrong cluster', doc => { doc.cluster_id = 999999 }, '/cluster_id', 999999],
    ['wrong comp', doc => { doc.results.cluster = '999999' }, '/results/cluster', '999999'],
  ]) {
    const cut = swap(reseal(mutate))
    const entry = cut.diagnostics.metaQ1.find(e => e.id === 'metatft-007')
    assert.equal(entry.vote, false, `${name}: a response contradicting its own request must not vote`)
    assert.deepEqual(entry.missing, [pointer], `${name}: the failed fact is named`)
    assert.ok(entry.issues.some(i => i.code === 'LOOKUP_IDENTITY_MISMATCH' && i.pointer === pointer), `${name}: the mismatch is recorded`)
    assert.deepEqual(entry.facts.find(f => f.pointer === pointer).raw, raw, `${name}: the raw value stays for audit`)
    assert.deepEqual(cut.facts.providers.metatft.identityRefs.filter(r => r.artifactId === 'metatft-007'), [], `${name}: no identity ref survives`)
    for (const other of cut.diagnostics.metaQ1.filter(e => e.id !== 'metatft-007')) {
      assert.deepEqual(other.facts, built.diagnostics.metaQ1.find(e => e.id === other.id).facts, `${name}: ${other.id} keeps only its own facts`)
    }
  }
})
