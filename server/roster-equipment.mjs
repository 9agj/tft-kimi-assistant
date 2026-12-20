/**
 * Bind unit-keyed equipment facts to the unchanged, unsorted roster.
 * Callers normalize source item names before calling; they must retain raw facts.
 * A build index / record.unitOrdinal is NOT a roster occurrence identity.
 * This projection neither proves that recommended items were equipped nor grants eligibility.
 *
 * @param {{units: string[], records: Array<unknown>}} input JSON source values
 * @returns {{unitInstances: Array<{unit: string, unitOrdinal: number, items: string[]}>,
 *   assignments: Array<{recordIndex: number, unit: string, unitOrdinal: number}>,
 *   diagnostics: Array<{code: string, unit: string|null, recordIndices: number[], rosterOrdinals: number[]}>,
 *   sourceRecords: Array<unknown>}}
 */
export function projectRosterEquipment({ units, records }) {
  const isIdentity = value => typeof value === 'string' && value.length > 0
  if (!Array.isArray(units) || ![...units].every(isIdentity)) {
    throw new TypeError('units must be an array of non-empty string identities')
  }
  if (!Array.isArray(records)) throw new TypeError('records must be an array')

  const sourceRecords = structuredClone(records)
  const roster = new Map()
  for (const [ordinal, unit] of units.entries()) {
    if (!roster.has(unit)) roster.set(unit, [])
    roster.get(unit).push(ordinal)
  }

  const unitInstances = [], assignments = [], diagnostics = [], groups = new Map()
  const unresolved = (code, unit, recordIndices, rosterOrdinals = []) => {
    diagnostics.push({ code, unit, recordIndices: [...recordIndices], rosterOrdinals: [...rosterOrdinals] })
  }
  for (const [recordIndex, record] of sourceRecords.entries()) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      unresolved('INVALID_RECORD', null, [recordIndex])
    } else if (!isIdentity(record.unit)) {
      unresolved('INVALID_UNIT', null, [recordIndex])
    } else {
      if (!groups.has(record.unit)) groups.set(record.unit, [])
      groups.get(record.unit).push(recordIndex)
    }
  }

  for (const [unit, recordIndices] of groups) {
    const ordinals = roster.get(unit) ?? []
    if (ordinals.length === 0) {
      unresolved('SOURCE_UNIT_NOT_IN_ROSTER', unit, recordIndices)
      continue
    }
    if (ordinals.length !== 1) {
      unresolved('AMBIGUOUS_ROSTER_UNIT', unit, recordIndices, ordinals)
      continue
    }
    // Multiple records may be competing statistical builds. Never take the first
    // or concatenate them; source-specific aggregation is the caller's job.
    if (recordIndices.length !== 1) {
      unresolved('MULTIPLE_EQUIPMENT_RECORDS', unit, recordIndices, ordinals)
      continue
    }
    const recordIndex = recordIndices[0]
    const record = sourceRecords[recordIndex]
    if (!Array.isArray(record.items) || ![...record.items].every(isIdentity)) {
      unresolved('INVALID_ITEMS', unit, recordIndices, ordinals)
      continue
    }
    const unitOrdinal = ordinals[0]
    unitInstances.push({ unit, unitOrdinal, items: [...record.items] })
    assignments.push({ recordIndex, unit, unitOrdinal })
  }

  unitInstances.sort((a, b) => a.unitOrdinal - b.unitOrdinal)
  assignments.sort((a, b) => a.unitOrdinal - b.unitOrdinal)
  diagnostics.sort((a, b) => a.recordIndices[0] - b.recordIndices[0])
  return { unitInstances, assignments, diagnostics, sourceRecords }
}
