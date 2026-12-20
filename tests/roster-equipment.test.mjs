import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { projectRosterEquipment as project } from '../server/roster-equipment.mjs'

// Record the actual minimal test inputs, including rejected inputs, for reproducible evidence.
const inputVectors = []
const projectRosterEquipment = input => {
  inputVectors.push(structuredClone(input))
  return project(input)
}
after(() => {
  const json = JSON.stringify(inputVectors)
  console.log(`input-vectors-sha256=${createHash('sha256').update(json).digest('hex')}`)
  console.log(`input-vectors-json=${json}`)
})

const record = (unit, items, extra = {}) => ({ unit, items, ...extra })

// Source order may be shuffled and may carry a misleading source build ordinal.
test('binds shuffled source identities to actual roster ordinal, not source ordinal', () => {
  const units = ['DA_A', 'DA_B', 'DA_C']
  const records = [
    record('DA_C', ['item-c'], { unitOrdinal: 0, count: 0, raw: { source: 'MetaTFT' } }),
    record('DA_A', ['item-a'], { unitOrdinal: 2 }),
  ]
  const unitsBefore = structuredClone(units)
  const recordsBefore = structuredClone(records)
  const result = projectRosterEquipment({ units, records })
  assert.deepEqual(result.unitInstances, [
    { unit: 'DA_A', unitOrdinal: 0, items: ['item-a'] },
    { unit: 'DA_C', unitOrdinal: 2, items: ['item-c'] },
  ])
  assert.deepEqual(result.assignments, [
    { recordIndex: 1, unit: 'DA_A', unitOrdinal: 0 },
    { recordIndex: 0, unit: 'DA_C', unitOrdinal: 2 },
  ])
  assert.equal(result.diagnostics.length, 0)
  assert.deepEqual(units, unitsBefore)
  assert.deepEqual(records, recordsBefore)
  assert.notEqual(result.sourceRecords, records)
  assert.deepEqual(result.sourceRecords, records)
})

test('repeated hero does not receive an ambiguous unit-keyed build', () => {
  const result = projectRosterEquipment({
    units: ['DA_A', 'DA_B', 'DA_A'],
    records: [record('DA_A', ['item-a'])],
  })
  assert.deepEqual(result.unitInstances, [])
  assert.deepEqual(result.assignments, [])
  assert.deepEqual(result.diagnostics, [{
    code: 'AMBIGUOUS_ROSTER_UNIT', unit: 'DA_A', recordIndices: [0], rosterOrdinals: [0, 2],
  }])
  assert.deepEqual(result.sourceRecords, [record('DA_A', ['item-a'])])
})

test('source unit absent from roster stays diagnosable and is never relabelled', () => {
  const source = record('DA_X', ['item-x'], { count: 0, refs: ['raw://opgg/unit-x'] })
  const result = projectRosterEquipment({ units: ['DA_A'], records: [source] })
  assert.deepEqual(result.unitInstances, [])
  assert.deepEqual(result.diagnostics, [{
    code: 'SOURCE_UNIT_NOT_IN_ROSTER', unit: 'DA_X', recordIndices: [0], rosterOrdinals: [],
  }])
  assert.deepEqual(result.sourceRecords[0], source)
  assert.equal(result.sourceRecords[0].count, 0)
})

test('preserves count=0 as source fact while only projecting item names', () => {
  const result = projectRosterEquipment({
    units: ['DA_A', 'DA_B'],
    records: [record('DA_B', ['item-zero'], { count: 0, unitOrdinal: 900 })],
  })
  assert.deepEqual(result.unitInstances, [{ unit: 'DA_B', unitOrdinal: 1, items: ['item-zero'] }])
  assert.equal(result.sourceRecords[0].count, 0)
  assert.equal(result.sourceRecords[0].unitOrdinal, 900)
  assert.deepEqual(result.diagnostics, [])
})

test('an explicit empty equipment array binds, but an absent record creates no empty instance', () => {
  const result = projectRosterEquipment({
    units: ['DA_A', 'DA_B'],
    records: [record('DA_A', [])],
  })
  assert.deepEqual(result.unitInstances, [{ unit: 'DA_A', unitOrdinal: 0, items: [] }])
  assert.equal(result.unitInstances.some(instance => instance.unit === 'DA_B'), false)
})

test('multiple builds for one unit are not selected or merged implicitly', () => {
  const records = [record('DA_A', ['item-1'], { buildIndex: 0 }), record('DA_A', ['item-2'], { buildIndex: 1 })]
  const result = projectRosterEquipment({ units: ['DA_A'], records })
  assert.deepEqual(result.unitInstances, [])
  assert.deepEqual(result.diagnostics, [{
    code: 'MULTIPLE_EQUIPMENT_RECORDS', unit: 'DA_A', recordIndices: [0, 1], rosterOrdinals: [0],
  }])
  assert.deepEqual(result.sourceRecords, records)
})

test('rejects missing/invalid equipment shape without defaulting it to explicit empty', () => {
  const records = [
    { unit: 'DA_A' },
    { unit: 'DA_B', items: null },
    { unit: 'DA_C', items: ['good', 4] },
  ]
  const result = projectRosterEquipment({ units: ['DA_A', 'DA_B', 'DA_C'], records })
  assert.deepEqual(result.unitInstances, [])
  assert.deepEqual(result.diagnostics, [0, 1, 2].map(recordIndex => ({
    code: 'INVALID_ITEMS', unit: ['DA_A', 'DA_B', 'DA_C'][recordIndex], recordIndices: [recordIndex], rosterOrdinals: [recordIndex],
  })))
  assert.deepEqual(result.sourceRecords, records)
})

test('keeps invalid identity records as original indexed diagnostics', () => {
  const records = [null, { unit: '' }, { unit: 'DA_A', items: [] }]
  const result = projectRosterEquipment({ units: ['DA_A'], records })
  assert.deepEqual(result.unitInstances, [{ unit: 'DA_A', unitOrdinal: 0, items: [] }])
  assert.deepEqual(result.diagnostics, [
    { code: 'INVALID_RECORD', unit: null, recordIndices: [0], rosterOrdinals: [] },
    { code: 'INVALID_UNIT', unit: null, recordIndices: [1], rosterOrdinals: [] },
  ])
  assert.deepEqual(result.sourceRecords, records)
})

test('requires well-shaped roster and record collections', () => {
  assert.throws(() => projectRosterEquipment({ units: ['DA_A', 3], records: [] }), TypeError)
  assert.throws(() => projectRosterEquipment({ units: ['DA_A'], records: {} }), TypeError)
})

test('keeps repeated equipment and independent raw metadata with frozen input', () => {
  const input = {
    units: ['DA_Annie19', 'DA_Ashe19'],
    records: [{ unit: 'DA_Annie19', items: ['DA_GargoyleStoneplate', 'DA_GargoyleStoneplate'], count: 0, raw: { buildIndex: 3, patchRef: ['source-a'] } }],
  }
  const freeze = value => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze)
      Object.freeze(value)
    }
    return value
  }
  freeze(input)
  const result = projectRosterEquipment(input)
  assert.deepEqual(result, projectRosterEquipment(input))
  assert.deepEqual(result.unitInstances[0].items, ['DA_GargoyleStoneplate', 'DA_GargoyleStoneplate'])
  assert.deepEqual(result.sourceRecords, input.records)
  result.unitInstances[0].items.push('output-only')
  result.sourceRecords[0].raw.patchRef.push('raw-output-only')
  assert.equal(input.records[0].items.length, 2)
  assert.deepEqual(input.records[0].raw.patchRef, ['source-a'])
  assert.equal(result.sourceRecords[0].items.length, 2)
})

test('identity matching is exact and adds no evidence, eligibility or invented empty records', () => {
  const result = projectRosterEquipment({
    units: ['DA_Ashe19'],
    records: [record('da_ashe19', ['item']), record('DA_Ashe19 ', ['item'])],
  })
  assert.deepEqual(result.unitInstances, [])
  assert.deepEqual(result.diagnostics.map(row => row.code), ['SOURCE_UNIT_NOT_IN_ROSTER', 'SOURCE_UNIT_NOT_IN_ROSTER'])
  assert.deepEqual(Object.keys(result).sort(), ['assignments', 'diagnostics', 'sourceRecords', 'unitInstances'])
  assert.deepEqual(projectRosterEquipment({ units: [], records: [] }), {
    unitInstances: [], assignments: [], diagnostics: [], sourceRecords: [],
  })
})
