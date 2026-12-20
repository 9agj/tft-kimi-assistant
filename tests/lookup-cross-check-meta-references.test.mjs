// A-META-REFS: a meta page must keep what the audit established for each referenced ID
// (status + candidates) and expose a diagnosis that names the meta table, family, facet and
// row of every unresolved reference. These cases run without the AWS fixture root: they drive
// the real audit producer into the real projection and diagnosis, then inspect the result.
import test from 'node:test'
import assert from 'node:assert/strict'
import { auditMetaLookupReferences } from '../server/datatft-lookups.mjs'
import { diagnoseMetaPage, projectMetaReferences } from '../server/lookup-cross-check.mjs'

const lookup = () => ({
  units: [{ apiName: 'TFT19_Ahri' }, { apiName: 'TFT19_Dup' }, { apiName: 'TFT19_Dup' }],
  items: [{ apiName: 'TFT_Item_Guinsoos' }],
  traits: [{ apiName: 'TFT19_Trait_Arcana' }],
  augments: [{ apiName: 'DA_Augment_A' }],
})
const unitsSource = rows => ({ id: 'metatft-900', doc: { results: rows.map(unit => ({ unit })) } })
const audit = rows => auditMetaLookupReferences(lookup(), { units: unitsSource(rows) })

test('a resolved reference keeps its earlier shape and a clean page reports no diagnosis', () => {
  const produced = audit(['TFT19_Ahri'])
  assert.equal(produced.families.units.references.length, 1)
  const projection = projectMetaReferences(lookup(), produced.references, produced.families)
  assert.equal(projection.references.length, 1)
  const reference = projection.references[0]
  assert.deepEqual(Object.keys(reference).sort(),
    ['candidates', 'family', 'occurrences', 'rawId', 'sourcePointer', 'status', 'table', 'tokenIndex'])
  assert.equal(reference.table, 'units')
  assert.equal(reference.rawId, 'TFT19_Ahri')
  assert.equal(reference.sourcePointer, '/results/0/unit')
  assert.equal(reference.status, 'resolved')
  assert.deepEqual(reference.candidates, ['/units/0'])
  assert.equal(reference.family, 'units')
  assert.deepEqual(reference.occurrences, [{ pointer: '/results/0/unit', tokenIndex: undefined,
    originalId: undefined, family: 'units', facet: 'units', compId: null }])
  assert.deepEqual(projection.shapeIssues, [])

  const diagnosis = diagnoseMetaPage(projection)
  assert.equal(diagnosis.status, 'clean', 'a normal page must not produce a false report')
  assert.deepEqual(diagnosis.counts, { references: 1, resolved: 1, missing: 0, conflict: 0, invalidId: 0, shapeIssues: 0 })
  assert.deepEqual(diagnosis.missing, [])
  assert.deepEqual(diagnosis.conflicts, [])
})

test('a referenced ID the sealed lookup does not know becomes a locating missing diagnostic', () => {
  const produced = audit(['TFT19_Ahri', 'TFT19_NotInLookup'])
  const projection = projectMetaReferences(lookup(), produced.references, produced.families)
  assert.deepEqual(projection.references.map(reference => reference.status), ['resolved', 'missing'])
  const diagnosis = diagnoseMetaPage(projection)
  assert.equal(diagnosis.status, 'needs-review')
  assert.deepEqual(diagnosis.counts, { references: 2, resolved: 1, missing: 1, conflict: 0, invalidId: 0, shapeIssues: 0 })
  assert.equal(diagnosis.missing.length, 1)
  const [missing] = diagnosis.missing
  assert.equal(missing.code, 'META_REFERENCE_MISSING')
  assert.equal(missing.table, 'units')
  assert.equal(missing.rawId, 'TFT19_NotInLookup')
  assert.equal(missing.family, 'units')
  assert.equal(missing.sourcePointer, '/results/1/unit')
  assert.deepEqual(missing.candidates, [])
  assert.deepEqual(missing.occurrences.map(occurrence => occurrence.pointer), ['/results/1/unit'])
  assert.deepEqual(missing.occurrences.map(occurrence => occurrence.facet), ['units'])
})

test('two lookup rows claiming one apiName become a conflict that names both candidate rows', () => {
  const produced = audit(['TFT19_Dup'])
  const projection = projectMetaReferences(lookup(), produced.references, produced.families)
  assert.equal(projection.references[0].status, 'conflict')
  const diagnosis = diagnoseMetaPage(projection)
  assert.equal(diagnosis.status, 'needs-review')
  assert.equal(diagnosis.counts.conflict, 1)
  const [conflict] = diagnosis.conflicts
  assert.equal(conflict.code, 'META_REFERENCE_CONFLICT')
  assert.equal(conflict.table, 'units')
  assert.equal(conflict.rawId, 'TFT19_Dup')
  assert.deepEqual(conflict.candidates, ['/units/1', '/units/2'])
  assert.equal(conflict.sourcePointer, '/results/0/unit')
})

test('a reference the page adds itself is resolved from the sealed lookup instead of being dropped', () => {
  const produced = audit(['TFT19_Ahri'])
  const refs = [...produced.references,
    { kind: 'items', id: 'TFT_Item_Guinsoos', pointer: '/results/data/cluster_details/c1/build_items/0/itemNames',
      family: 'pool', facet: 'build_items' },
    { kind: 'items', id: 'TFT_Item_Absent', pointer: '/results/data/cluster_details/c1/top_itemNames/0/itemNames',
      family: 'pool', facet: 'top_itemNames' }]
  const projection = projectMetaReferences(lookup(), refs, produced.families)
  assert.deepEqual(projection.references.map(reference => reference.status), ['resolved', 'resolved', 'missing'])
  const added = projection.references[1]
  assert.deepEqual(added.candidates, ['/items/0'], 'a page-added reference resolves against the same sealed lookup')
  assert.equal(added.family, 'pool')
  assert.equal(added.sourcePointer, '/results/data/cluster_details/c1/build_items/0/itemNames')
  const diagnosis = diagnoseMetaPage(projection)
  assert.equal(diagnosis.counts.missing, 1)
  assert.equal(diagnosis.missing[0].rawId, 'TFT_Item_Absent')
  assert.deepEqual(diagnosis.missing[0].occurrences.map(occurrence => occurrence.facet), ['top_itemNames'])
})

test('a row without a usable ID is reported as a locating shape issue, never silently skipped', () => {
  const projection = projectMetaReferences(lookup(), [
    { kind: 'units', id: '   ', pointer: '/results/9/unit' },
    { kind: 'units', id: 19, pointer: '/results/10/unit' },
  ], {})
  assert.deepEqual(projection.references, [])
  assert.equal(projection.shapeIssues.length, 2)
  const diagnosis = diagnoseMetaPage(projection)
  assert.equal(diagnosis.status, 'needs-review')
  assert.deepEqual(diagnosis.counts, { references: 0, resolved: 0, missing: 0, conflict: 0, invalidId: 0, shapeIssues: 2 })
  assert.deepEqual(diagnosis.shapeIssues.map(issue => [issue.code, issue.pointer, issue.reason, issue.family]),
    [['META_PAGE_SHAPE', '/results/9/unit', 'Missing/invalid ID', null],
      ['META_PAGE_SHAPE', '/results/10/unit', 'Missing/invalid ID', null]])
})

test('a slot whose parent row failed its shape check is reported once, not twice', () => {
  const produced = audit(['TFT19_Ahri'])
  const broken = { pointer: '/results/itemNames/0', reason: 'Expected array', family: 'units', facet: 'itemNames' }
  const projection = projectMetaReferences(lookup(), [...produced.references,
    { kind: 'units', id: 'TFT19_Ahri', pointer: '/results/itemNames/0/unit', family: 'units' }], produced.families, [broken])
  assert.equal(projection.references.length, 1, 'the slot under a malformed row must not become a second group')
  assert.equal(projection.shapeIssues.length, 1)
  const diagnosis = diagnoseMetaPage(projection)
  assert.equal(diagnosis.counts.shapeIssues, 1)
  assert.equal(diagnosis.missing.length, 0, 'the malformed parent already carries the report')
  assert.deepEqual(diagnosis.shapeIssues[0].family, 'units')
  assert.deepEqual(diagnosis.shapeIssues[0].facet, 'itemNames')
})