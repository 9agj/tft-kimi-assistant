function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The bundled guide file is an explicitly unqualified UI fallback, not a
 * snapshot document. Still require exact selected-snapshot comp membership so
 * a stale entry cannot be shown for a different selection.
 */
export function selectGuideExtraEntry(document, compId, snapshotCompIds) {
  if (typeof compId !== 'string' || !compId || !Array.isArray(snapshotCompIds) || !snapshotCompIds.includes(compId)) return undefined
  if (!isRecord(document)) return undefined
  const entry = document[compId]
  if (!isRecord(entry) || !['datatft', 'metatft', 'opgg'].includes(String(entry.source)) || entry.compId !== compId || typeof entry.title !== 'string') return undefined
  return entry
}
