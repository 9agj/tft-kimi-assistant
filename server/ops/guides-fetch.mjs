#!/usr/bin/env node
// Build a compId-keyed, provenance-preserving guide index from captured structured sources.
// It writes only data/extra/guides-extra.json; it never edits source datasets or product UI.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const ROOT = process.env.KIMI_ROOT || '/root/tft-kimi'
const EXTRA = path.join(ROOT, 'data', 'extra')
const SOURCE_ROOT = process.env.KIMI_DATATFT_SOURCE_DIR
const KEYMAP_PATH = process.env.KIMI_T149_KEYMAP
const DEFAULT_SNAPSHOT_ID = '20261219T182500-431'
const SNAPSHOT_ROOT = process.env.KIMI_T149_SNAPSHOT_DIR || path.join(ROOT, 'data', 'snapshots', process.env.KIMI_T149_SNAPSHOT_ID || DEFAULT_SNAPSHOT_ID)
const SNAPSHOT_ID = process.env.KIMI_T149_SNAPSHOT_ID || path.basename(SNAPSHOT_ROOT)
const OUTPUT = process.env.KIMI_T149_OUTPUT_PATH || path.join(EXTRA, 'guides-extra.json')
const CANDIDATE_OPGG_SOURCE = process.env.KIMI_T149_OPGG_SOURCE_COMPS || null
const BASE_GUIDES_PATH = process.env.KIMI_T149_BASE_GUIDES || null

function fail(message) {
  throw new Error(`[guides-fetch] ${message}`)
}

function readBytes(file) {
  try {
    return fs.readFileSync(file)
  } catch (error) {
    fail(`cannot read ${file}: ${error.code || error.message}`)
  }
}

function readJson(file) {
  const bytes = readBytes(file)
  try {
    return { value: JSON.parse(bytes.toString('utf8')), bytes }
  } catch (error) {
    fail(`invalid JSON ${file}: ${error.message}`)
  }
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

function evidence(file, bytes, canonicalPath) {
  return { path: canonicalPath, bytes: bytes.length, sha256: sha256(bytes) }
}

function asJsonText(value) {
  return value == null ? null : JSON.stringify(value)
}

function titleFromSource(comp) {
  if (typeof comp?.title === 'string' && comp.title) return comp.title
  if (typeof comp?.name === 'string' && comp.name) return comp.name
  if (Array.isArray(comp?.name)) {
    const names = comp.name.map((value) => typeof value === 'string' ? value : value?.name).filter((value) => typeof value === 'string' && value)
    if (names.length) return names[0]
  }
  return typeof comp?.compId === 'string' ? comp.compId : 'unknown-comp'
}

function buildPositionMap(units, positioning, diagnostics) {
  const positions = new Map()
  const conflicted = new Set()
  for (const row of Array.isArray(positioning) ? positioning : []) {
    if (typeof row?.unit !== 'string' || !Number.isInteger(row.position)) continue
    let ordinal
    if (Number.isInteger(row.unitOrdinal)) {
      ordinal = row.unitOrdinal
      if (units[ordinal] !== row.unit) {
        diagnostics.push({ code: 'POSITION_IDENTITY_MISMATCH', unit: row.unit, unitOrdinal: ordinal })
        continue
      }
    } else {
      const matches = units.flatMap((unit, index) => unit === row.unit ? [index] : [])
      if (matches.length !== 1) {
        diagnostics.push({ code: matches.length ? 'POSITION_IDENTITY_AMBIGUOUS' : 'POSITION_UNIT_NOT_IN_COMP', unit: row.unit, matches })
        continue
      }
      ordinal = matches[0]
    }
    if (positions.has(ordinal) && positions.get(ordinal) !== row.position) {
      positions.delete(ordinal)
      conflicted.add(ordinal)
      diagnostics.push({ code: 'POSITION_CONFLICT', unit: row.unit, unitOrdinal: ordinal })
      continue
    }
    if (!conflicted.has(ordinal)) positions.set(ordinal, row.position)
  }
  return positions
}

function projectItemsByUnit(itemRows, units, diagnostics) {
  const occurrences = new Map()
  for (const unit of units) occurrences.set(unit, (occurrences.get(unit) || 0) + 1)
  const byUnit = new Map()
  for (const [rowIndex, row] of (Array.isArray(itemRows) ? itemRows : []).entries()) {
    if (typeof row?.itemNames !== 'string') continue
    const unitStats = Array.isArray(row.units)
      ? row.units
      : (typeof row.unit === 'string' ? [{ units: row.unit, count: row.count, avg: row.avg, unit_pick: row.unit_pick, item_pick: row.item_pick }] : [])
    for (const stat of unitStats) {
      const unit = stat?.units
      if (typeof unit !== 'string' || occurrences.get(unit) !== 1) {
        const matches = typeof unit === 'string' ? occurrences.get(unit) || 0 : 0
        diagnostics.push({ code: matches > 1 ? 'ITEM_UNIT_IDENTITY_AMBIGUOUS' : 'ITEM_UNIT_NOT_IN_COMP', rowIndex, unit: unit ?? null, itemName: row.itemNames, count: stat?.count ?? null })
        continue
      }
      const values = byUnit.get(unit) ?? []
      values.push({ itemName: row.itemNames, count: stat.count, avg: stat.avg, unitPick: stat.unit_pick, itemPick: stat.item_pick })
      byUnit.set(unit, values)
    }
  }
  return Object.fromEntries([...byUnit].map(([unit, values]) => {
    const sorted = values.sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0) || a.itemName.localeCompare(b.itemName))
    const frequent = sorted.filter((row) => Number(row.count) > 0).slice(0, 5)
    const nonPositiveOrUnknown = sorted.filter((row) => !Number.isFinite(Number(row.count)) || Number(row.count) <= 0)
    return [unit, [...frequent, ...nonPositiveOrUnknown]]
  }))
}

const GUIDE_SECTION_HEADERS = ['开局', '核心装', '中期', '后期', '站位', '变阵', '克制', '运营']
const ITEM_STATS_PROJECTION_POLICY = '按单位保留count>0的前5条及全部count<=0/未知记录；原值不改写，未归属记录写diagnostics，完整输入由详情源SHA指纹覆盖。'

function clipGuideBody(value) {
  if (typeof value !== 'string') return ''
  const characters = Array.from(value.trim())
  return characters.length > 120 ? `${characters.slice(0, 119).join('')}…` : characters.join('')
}

function optionRows(value) {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).sort(([a], [b]) => {
    const left = Number(a); const right = Number(b)
    return Number.isFinite(left) && Number.isFinite(right) ? left - right : a.localeCompare(b)
  }).flatMap(([level, rows]) => Array.isArray(rows) ? rows.map((row) => ({ ...row, level: row?.level ?? level })) : [])
}

function formatOptionRows(value) {
  const rows = optionRows(value)
  return rows.slice(0, 2).map((row) => {
    const parts = []
    const level = row?.level ?? row?.levelSet ?? row?.stage
    const units = row?.unit_list ?? row?.unitList ?? row?.units
    if (level !== undefined && level !== null && level !== '') parts.push(`等级${level}`)
    if (typeof units === 'string' && units) parts.push(`阵容${units.replaceAll('|', '、').replaceAll('&', '、')}`)
    else if (Array.isArray(units) && units.length) parts.push(`阵容${units.join('、')}`)
    if (Number.isFinite(row?.count)) parts.push(`场次${row.count}`)
    if (Number.isFinite(row?.avg)) parts.push(`均名${row.avg}`)
    return parts.join('，')
  }).filter(Boolean).join('；')
}

function formatItemBuilds(projections) {
  return projections.filter((row) => row.buildName.length).slice(0, 3).map((row) => {
    const sample = Number.isFinite(row.count) ? `（样本${row.count}）` : ''
    return `${row.unit}：${row.buildName.join('、')}${sample}`
  }).join('；')
}

function formatItemStats(itemsByUnit) {
  return Object.entries(itemsByUnit).slice(0, 3).map(([unit, rows]) => {
    const names = rows.slice(0, 3).map((row) => `${row.itemName}${row.count === undefined ? '' : `(${row.count})`}`)
    return names.length ? `${unit}：${names.join('、')}` : ''
  }).filter(Boolean).join('；')
}

function formatFinalLevels(value) {
  if (!Array.isArray(value)) return ''
  return [...value].filter((row) => row?.level !== undefined)
    .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
    .slice(0, 2)
    .map((row) => `等级${row.level}：${row.count ?? '未知'}局，均名${row.avg ?? '未知'}`)
    .join('；')
}

function formatPositions(value) {
  if (!Array.isArray(value)) return ''
  return value.filter((row) => typeof row?.unit === 'string' && Number.isInteger(row.position))
    .slice(0, 5).map((row) => `${row.unit}位${row.position}`).join('；')
}

function formatCounters(value) {
  if (!Array.isArray(value)) return ''
  return value.slice(0, 2).map((row) => {
    const against = row?.against ?? row?.compId ?? row?.unit
    if (against === undefined) return ''
    const change = row?.place_change === undefined ? '' : `，名次变化${row.place_change}`
    return `对阵${against}${change}`
  }).filter(Boolean).join('；')
}

function structuredGuideSections({ source, comp, detail, itemProjections, itemsByUnit, detailEvidence, compSourcePath }) {
  const has = (value) => Array.isArray(value) ? value.length > 0 : typeof value === 'string' ? value.length > 0 : value != null
  const detailRef = detailEvidence.path
  const detailPath = (field) => has(detail?.[field]) ? `${detailRef}#/data/${field}` : null
  const compRef = compSourcePath
  const detailBuilds = Array.isArray(detail?.builds) && detail.builds.length > 0
  const compBuilds = Array.isArray(comp?.builds) && comp.builds.length > 0
  const buildRef = detailBuilds ? `${detailRef}#/data/builds` : (compBuilds ? `${compRef}/builds` : null)
  const hasItemInstances = source === 'opgg' && Array.isArray(comp?.unitInstances) && comp.unitInstances.some((instance) => Array.isArray(instance?.items) && instance.items.length > 0)
  const coreRefs = [hasItemInstances ? `${compRef}/unitInstances` : null, buildRef, Object.keys(itemsByUnit).length ? `${detailRef}#/data/item` : null].filter(Boolean)
  const earlyRows = optionRows(detail?.early_options)
  const options = optionRows(detail?.options)
  const numericLevels = options.map((row) => Number(row.level)).filter(Number.isFinite)
  const lowestOptionLevel = numericLevels.length ? Math.min(...numericLevels) : null
  const highestOptionLevel = numericLevels.length ? Math.max(...numericLevels) : null
  const middleRows = earlyRows.length > 1
    ? earlyRows.slice(1, 3)
    : (lowestOptionLevel === null ? [] : options.filter((row) => Number(row.level) === lowestOptionLevel).slice(0, 1))
  const lateCandidates = highestOptionLevel === null ? [] : options.filter((row) => Number(row.level) === highestOptionLevel)
  lateCandidates.sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
  const lateRows = lateCandidates.length ? [lateCandidates[0]] : []
  const variationRows = options.filter((row) => !lateRows.includes(row)).slice(0, 2)
  const levelValue = typeof comp?.levelling === 'string' && comp.levelling ? comp.levelling : detail?.levelling
  const bodies = [
    formatOptionRows(earlyRows.slice(0, 1)),
    [formatItemBuilds(itemProjections), formatItemStats(itemsByUnit)].filter(Boolean).join('；'),
    formatOptionRows(middleRows),
    lateRows.length ? formatOptionRows(lateRows) : formatFinalLevels(detail?.final_level),
    formatPositions(detail?.positioning),
    formatOptionRows(variationRows),
    formatCounters(detail?.counters),
    typeof levelValue === 'string' ? levelValue : '',
  ]
  const middleField = earlyRows.length > 1 ? detailPath('early_options') : (middleRows.length ? detailPath('options') : null)
  const lateField = lateRows.length ? detailPath('options') : detailPath('final_level')
  const sourceFields = [
    earlyRows.length ? detailPath('early_options') : null,
    coreRefs.length ? coreRefs.join('; ') : null,
    middleField,
    lateField,
    detailPath('positioning'),
    variationRows.length ? detailPath('options') : null,
    detailPath('counters'),
    typeof levelValue === 'string' && levelValue ? (typeof comp?.levelling === 'string' && comp.levelling ? `${compRef}/levelling` : `${detailRef}#/data/levelling`) : null,
  ]
  const guideSections = GUIDE_SECTION_HEADERS.map((h, index) => ({ h, body: clipGuideBody(bodies[index]) }))
  for (const section of guideSections) if (Array.from(section.body).length > 120) fail(`${source} ${comp?.compId} section ${section.h} exceeds 120 characters`)
  return { guideSections, sourceFields: Object.fromEntries(GUIDE_SECTION_HEADERS.map((h, index) => [h, sourceFields[index]])) }
}

function dataTftGuideSections(data, strategyRef) {
  const map = {
    '开局': ['open'],
    '核心装': ['core'],
    '中期': ['midDesc'],
    '后期': ['finalDesc'],
    '站位': [],
    '变阵': [],
    '克制': [],
    '运营': ['earlyDesc'],
  }
  const guideSections = GUIDE_SECTION_HEADERS.map((h) => ({ h, body: clipGuideBody(map[h].map((field) => data[field]).find((value) => typeof value === 'string') ?? '') }))
  const sourceFields = Object.fromEntries(GUIDE_SECTION_HEADERS.map((h) => [h, map[h].length && typeof data[map[h][0]] === 'string' ? `${strategyRef}#/data/${map[h][0]}` : null]))
  return { guideSections, sourceFields }
}

function selectBuildForInstance(builds, unit, unitOrdinal, allowUnitOnly, diagnostics) {
  const candidates = (Array.isArray(builds) ? builds : []).filter((row) => row?.unit === unit && Array.isArray(row?.buildName) && row.buildName.every((item) => typeof item === 'string'))
  const ordinalCandidates = candidates.filter((row) => Number.isInteger(row.unitOrdinal) && row.unitOrdinal === unitOrdinal)
  let eligible = ordinalCandidates
  if (!eligible.length && allowUnitOnly) {
    if (candidates.some((row) => Number.isInteger(row.unitOrdinal))) {
      diagnostics.push({ code: 'BUILD_IDENTITY_UNRESOLVED', unit, unitOrdinal })
      return null
    }
    eligible = candidates
  }
  if (!eligible.length) return null
  if (eligible.length === 1) return eligible[0]
  const scored = eligible.filter((row) => Number.isFinite(row.score))
  if (scored.length) {
    const maxScore = Math.max(...scored.map((row) => row.score))
    const best = scored.filter((row) => row.score === maxScore)
    if (best.length === 1) return best[0]
  }
  diagnostics.push({ code: 'BUILD_VARIANT_AMBIGUOUS', unit, unitOrdinal, candidates: eligible.length })
  return null
}

function structuredGuide({ source, comp, detail, rowIndex, compIndexEvidence, detailEvidence, compSourcePath }) {
  const diagnostics = []
  const units = Array.isArray(comp?.units) ? comp.units : []
  const positions = buildPositionMap(units, detail?.positioning, diagnostics)
  const detailBuilds = Array.isArray(detail?.builds) ? detail.builds : []
  const compBuilds = Array.isArray(comp?.builds) ? comp.builds : []
  const instances = Array.isArray(comp?.unitInstances) && source === 'opgg'
    ? comp.unitInstances
    : units.map((unit, unitOrdinal) => ({ unit, unitOrdinal }))
  const unitOccurrenceCount = new Map()
  for (const unit of units) unitOccurrenceCount.set(unit, (unitOccurrenceCount.get(unit) || 0) + 1)
  const itemProjections = []
  const seenOrdinals = new Set()
  const finalBoard = instances.flatMap((instance) => {
    const unit = instance?.unit
    const unitOrdinal = Number.isInteger(instance?.unitOrdinal) ? instance.unitOrdinal : null
    if (typeof unit !== 'string' || unitOrdinal === null || units[unitOrdinal] !== unit) {
      diagnostics.push({ code: 'UNIT_INSTANCE_IDENTITY_UNRESOLVED', unit: typeof unit === 'string' ? unit : null, unitOrdinal })
      return []
    }
    if (seenOrdinals.has(unitOrdinal)) {
      diagnostics.push({ code: 'DUPLICATE_UNIT_ORDINAL', unit, unitOrdinal })
      return []
    }
    seenOrdinals.add(unitOrdinal)
    let itemNames = Array.isArray(instance.items) ? instance.items.filter((item) => typeof item === 'string') : null
    let itemMethod = itemNames === null ? null : (source === 'opgg' ? 'source-unit-instance-items' : 'source-unit-instance-items')
    let itemBuild = null
    if (itemNames === null) {
      itemBuild = selectBuildForInstance(detailBuilds.length ? detailBuilds : compBuilds, unit, unitOrdinal, unitOccurrenceCount.get(unit) === 1, diagnostics)
      if (itemBuild) {
        itemNames = itemBuild.buildName.slice()
        itemMethod = Number.isFinite(itemBuild.score) ? 'highest-source-score-build' : 'single-source-build'
      } else {
        itemNames = []
        itemMethod = 'unresolved-empty'
        diagnostics.push({ code: 'ITEM_BUILD_UNRESOLVED', unit, unitOrdinal })
      }
    }
    itemProjections.push({ unit, unitOrdinal, method: itemMethod, buildName: itemNames, score: itemBuild?.score ?? null, count: itemBuild?.count ?? null })
    const result = { unit, unitOrdinal, items: itemNames }
    if (Number.isInteger(instance.stars)) result.stars = instance.stars
    const position = positions.get(unitOrdinal)
    if (Number.isInteger(position)) result.position = position
    return [result]
  })
  for (let unitOrdinal = 0; unitOrdinal < units.length; unitOrdinal++) {
    if (!seenOrdinals.has(unitOrdinal)) diagnostics.push({ code: 'UNIT_INSTANCE_MISSING', unit: units[unitOrdinal], unitOrdinal })
  }

  const summary = {
    units,
    traits: Array.isArray(comp?.traits) ? comp.traits : [],
    count: comp?.count,
    avg: comp?.avg,
    top4Rate: comp?.top4Rate,
    firstRate: comp?.firstRate,
    pickRate: comp?.pickRate,
  }
  const itemsByUnit = projectItemsByUnit(detail?.item, units, diagnostics)
  const itemSection = { items: itemsByUnit, builds: itemProjections }
  const sourceGuideSections = structuredGuideSections({ source, comp, detail, itemProjections, itemsByUnit, detailEvidence, compSourcePath })
  const sections = {
    key: asJsonText({ units, traits: summary.traits }),
    early: asJsonText(detail?.early_options),
    mid: asJsonText({ options: detail?.options ?? null, ...itemSection }),
    late: asJsonText({ levelling: comp?.levelling ?? detail?.levelling ?? null, final_level: detail?.final_level ?? null }),
  }
  const unitField = `${compSourcePath}/units; ${compSourcePath}/traits`
  const positionField = `${detailEvidence.path}#/data/positioning`
  const buildField = detailBuilds.length ? `${detailEvidence.path}#/data/builds` : `${compSourcePath}/builds`
  const instanceField = source === 'opgg' ? `${compSourcePath}/unitInstances` : unitField
  const title = source === 'opgg' ? titleFromSource(comp) : (typeof comp?.title === 'string' ? comp.title : comp.compId)
  return {
    source,
    compId: comp.compId,
    title,
    derived: true,
    summary: asJsonText(summary),
    sections,
    guideSections: sourceGuideSections.guideSections,
    augmentGuide: null,
    augmentPriority: [],
    buildup: finalBoard.length ? [{ name: `${source.toUpperCase()} 结构化站位与装备`, levelSet: '成型', boards: { 成型: finalBoard } }] : [],
    sourceFields: {
      summary: `${compSourcePath}/count; ${compSourcePath}/avg; ${compSourcePath}/top4Rate; ${compSourcePath}/firstRate; ${compSourcePath}/pickRate`,
      key: unitField,
      early: `${detailEvidence.path}#/data/early_options`,
      mid: `${detailEvidence.path}#/data/options; ${detailEvidence.path}#/data/item; ${buildField}`,
      late: `${compSourcePath}/levelling; ${detailEvidence.path}#/data/levelling; ${detailEvidence.path}#/data/final_level`,
      buildup: `${positionField}; ${buildField}; ${instanceField}`,
      guideSections: sourceGuideSections.sourceFields,
    },
    diagnostics,
    provenance: {
      source,
      sourceUrl: typeof comp?.sourceUrl === 'string' ? comp.sourceUrl : (typeof detail?.sourceUrl === 'string' ? detail.sourceUrl : null),
      sourceUpdatedAt: typeof comp?.sourceUpdatedAt === 'string' ? comp.sourceUpdatedAt : (typeof detail?.sourceUpdatedAt === 'string' ? detail.sourceUpdatedAt : null),
      compIndex: compIndexEvidence,
      detail: detailEvidence,
      sourceRowIndex: rowIndex,
      itemStatsProjectionPolicy: ITEM_STATS_PROJECTION_POLICY,
      equipmentProjection: comp?.equipmentProjection ?? null,
      itemProjections,
    },
  }
}

function candidateGuideSectionCoverage(entries) {
  const result = Object.fromEntries(['datatft', 'opgg', 'metatft'].map((source) => [source, {
    guides: 0,
    totalFields: 0,
    populatedFields: 0,
    emptyFields: 0,
    byHeading: Object.fromEntries(GUIDE_SECTION_HEADERS.map((h) => [h, 0])),
  }]))
  for (const guide of Object.values(entries)) {
    if (!Object.hasOwn(result, guide.source)) continue
    if (guide.source === 'datatft' && !guide.provenance?.mapping) continue
    if (!Array.isArray(guide.guideSections) || guide.guideSections.length !== GUIDE_SECTION_HEADERS.length) fail(`${guide.source} ${guide.compId} has malformed guideSections`)
    const bucket = result[guide.source]
    bucket.guides++
    bucket.totalFields += GUIDE_SECTION_HEADERS.length
    for (let index = 0; index < GUIDE_SECTION_HEADERS.length; index++) {
      const section = guide.guideSections[index]
      if (section.h !== GUIDE_SECTION_HEADERS[index] || typeof section.body !== 'string' || Array.from(section.body).length > 120) fail(`${guide.source} ${guide.compId} violates eight-section contract at ${GUIDE_SECTION_HEADERS[index]}`)
      if (section.body) {
        if (!guide.sourceFields?.guideSections?.[section.h]) fail(`${guide.source} ${guide.compId} section ${section.h} has content without a source path`)
        bucket.byHeading[section.h]++
        bucket.populatedFields++
      }
    }
  }
  for (const bucket of Object.values(result)) bucket.emptyFields = bucket.totalFields - bucket.populatedFields
  return result
}

function runCandidateOpggRekey() {
  if (!BASE_GUIDES_PATH) fail('set KIMI_T149_BASE_GUIDES to the preserved t141 guides-extra input')
  if (path.resolve(BASE_GUIDES_PATH) === path.resolve(OUTPUT)) fail('rekey base must be a separate preserved file, never the output path')
  const baseDoc = readJson(BASE_GUIDES_PATH)
  const expectedBaseSha = process.env.KIMI_T149_EXPECTED_BASE_SHA256
  if (expectedBaseSha && sha256(baseDoc.bytes) !== expectedBaseSha) fail(`preserved t141 base SHA mismatch: ${sha256(baseDoc.bytes)}`)
  const base = baseDoc.value
  if (!base || typeof base !== 'object' || !base._meta) fail('preserved t141 guides-extra is malformed')
  const baseEntries = Object.entries(base).filter(([key]) => key !== '_meta')
  const oldOpggEntries = baseEntries.filter(([, guide]) => guide?.source === 'opgg')
  const baseMetaEntries = baseEntries.filter(([, guide]) => guide?.source === 'metatft')
  const baseDataEntries = baseEntries.filter(([, guide]) => guide?.source === 'datatft')
  const baseDataCurrent = baseDataEntries.filter(([, guide]) => guide.provenance?.mapping)
  if (oldOpggEntries.length !== 48 || baseMetaEntries.length !== 68 || baseDataCurrent.length !== 9 || baseDataEntries.length !== 42) fail(`t141 base source counts mismatch: opgg=${oldOpggEntries.length}, metatft=${baseMetaEntries.length}, datatft=${baseDataCurrent.length}/${baseDataEntries.length}`)
  const candidateFile = path.resolve(CANDIDATE_OPGG_SOURCE)
  const candidateDoc = readJson(candidateFile)
  const candidateRows = candidateDoc.value?.data
  if (!Array.isArray(candidateRows) || candidateRows.length !== 126) fail('t153 candidate must contain exactly 126 comp rows')
  const candidateCounts = { opgg: 0, metatft: 0, datatft: 0 }
  const allCandidateIds = new Set()
  const candidateOpggRows = []
  for (const [index, comp] of candidateRows.entries()) {
    if (typeof comp?.compId !== 'string' || !comp.compId) fail(`t153 candidate row ${index} lacks compId`)
    if (allCandidateIds.has(comp.compId)) fail(`duplicate t153 candidate compId ${comp.compId}`)
    allCandidateIds.add(comp.compId)
    if (!Object.hasOwn(candidateCounts, comp.source)) fail(`unexpected candidate source ${comp.source} at ${comp.compId}`)
    candidateCounts[comp.source]++
    if (comp.source === 'opgg') candidateOpggRows.push({ comp, index })
  }
  if (candidateCounts.opgg !== 49 || candidateCounts.metatft !== 68 || candidateCounts.datatft !== 9) fail(`t153 source counts mismatch: ${JSON.stringify(candidateCounts)}`)
  const oldOpggKeys = new Set(oldOpggEntries.map(([key]) => key))
  const overlap = candidateOpggRows.map(({ comp }) => comp.compId).filter((key) => oldOpggKeys.has(key))
  if (overlap.length) fail(`t141 and t153 OP.GG key sets must be disjoint; overlap=${overlap.join(',')}`)
  for (const [key] of baseEntries.filter(([, guide]) => guide?.source !== 'opgg')) {
    if (candidateOpggRows.some(({ comp }) => comp.compId === key)) fail(`candidate OP.GG key collides with preserved source key ${key}`)
  }
  const candidateCanonicalPath = path.relative(ROOT, candidateFile).split(path.sep).join('/')
  const candidateIndexEvidence = evidence(candidateFile, candidateDoc.bytes, candidateCanonicalPath)
  const candidateDetailInputs = []
  const entries = Object.create(null)
  for (const [key, guide] of baseEntries) if (guide?.source !== 'opgg') entries[key] = guide
  const candidateApiDir = path.dirname(candidateFile)
  for (const { comp, index } of candidateOpggRows) {
    const detailFile = path.join(candidateApiDir, 'comps', `${comp.compId}.json`)
    const detailDoc = readJson(detailFile)
    const detail = detailDoc.value?.data
    if (!detail || detail.compId !== comp.compId || detail.source !== 'opgg') fail(`t153 OP.GG detail identity mismatch for ${comp.compId}`)
    const detailCanonicalPath = path.relative(ROOT, detailFile).split(path.sep).join('/')
    const detailEvidence = evidence(detailFile, detailDoc.bytes, detailCanonicalPath)
    const compSourcePath = `${candidateCanonicalPath}#/data/${index}`
    const guide = structuredGuide({ source: 'opgg', comp, detail, rowIndex: index, compIndexEvidence: candidateIndexEvidence, detailEvidence, compSourcePath })
    if (Object.hasOwn(entries, comp.compId)) fail(`duplicate guide key ${comp.compId}`)
    entries[comp.compId] = guide
    candidateDetailInputs.push(detailEvidence)
  }
  const outputEntries = Object.entries(entries)
  const finalSourceCounts = {
    datatft: outputEntries.filter(([, guide]) => guide.source === 'datatft').length,
    metatft: outputEntries.filter(([, guide]) => guide.source === 'metatft').length,
    opgg: outputEntries.filter(([, guide]) => guide.source === 'opgg').length,
  }
  if (finalSourceCounts.datatft !== 42 || finalSourceCounts.metatft !== 68 || finalSourceCounts.opgg !== 49 || outputEntries.length !== 159) fail(`candidate output counts mismatch: ${JSON.stringify(finalSourceCounts)} entries=${outputEntries.length}`)
  const coverage = {
    ...base._meta.coverage,
    currentExpected: 126,
    currentCovered: 126,
    currentStatus: 'structured',
    datatft: { ...base._meta.coverage.datatft, expected: 9, covered: 9, status: 'structured', strategyRows: 42, numericStrategiesPreserved: 33 },
    metatft: { ...base._meta.coverage.metatft, expected: 68, covered: 68, status: 'structured' },
    opgg: { expected: 49, covered: 49, snapshotIndexRows: 49, status: 'structured', note: '49 OP.GG comp/detail rows use exact t153 candidate compId keys; no name/unit fuzzy rekeying.' },
    guideSections: candidateGuideSectionCoverage(entries),
  }
  const baseEvidence = evidence(BASE_GUIDES_PATH, baseDoc.bytes, path.relative(ROOT, BASE_GUIDES_PATH).split(path.sep).join('/'))
  const output = {
    _meta: {
      ...base._meta,
      schemaVersion: base._meta.schemaVersion,
      generatedAt: new Date().toISOString(),
      mode: 'structured-source-assembly-with-t153-opgg-rekey',
      inputEvidence: {
        ...base._meta.inputEvidence,
        rekeyBase: baseEvidence,
        opggComps: candidateIndexEvidence,
        opggDetails: candidateDetailInputs,
      },
      coverage,
      limitation: 'MetaTFT/DataTFT entries are preserved byte-for-byte from t141; OP.GG entries are rebuilt only from t153 candidate comps and matching details. Missing source values remain blank; no fuzzy remapping or eligibility release.',
    },
    ...entries,
  }
  const temporary = `${OUTPUT}.tmp-${process.pid}`
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true })
  fs.writeFileSync(temporary, `${JSON.stringify(output, null, 2)}\n`, { flag: 'wx' })
  fs.renameSync(temporary, OUTPUT)
  const outputBytes = readBytes(OUTPUT)
  console.log(JSON.stringify({
    result: 'PASS',
    output: path.resolve(OUTPUT),
    bytes: outputBytes.length,
    sha256: sha256(outputBytes),
    base: { path: BASE_GUIDES_PATH, bytes: baseDoc.bytes.length, sha256: sha256(baseDoc.bytes) },
    candidateComps: { path: candidateFile, bytes: candidateDoc.bytes.length, sha256: sha256(candidateDoc.bytes), rows: candidateRows.length, sources: candidateCounts },
    candidateOpggKeys: candidateOpggRows.map(({ comp }) => comp.compId),
    oldOpggCount: oldOpggEntries.length,
    t153OpggCovered: finalSourceCounts.opgg,
    currentCoverage: '126/126',
    entries: outputEntries.length,
    guideSectionCoverage: coverage.guideSections,
  }, null, 2))
}

if (CANDIDATE_OPGG_SOURCE) {
  runCandidateOpggRekey()
} else {
  if (!SOURCE_ROOT) fail('set KIMI_DATATFT_SOURCE_DIR to the captured t96 data/datatft directory')
  if (!KEYMAP_PATH) fail('set KIMI_T149_KEYMAP to the t112 keymap.json path')

const compsFile = path.join(EXTRA, 'datatft-comps.json')
const compsDoc = readJson(compsFile)
if (!Array.isArray(compsDoc.value)) fail(`${compsFile} must be an array`)

const mergedFile = path.join(SOURCE_ROOT, 'merged.json')
const teamsFile = path.join(SOURCE_ROOT, 'teams.json')
const tipsFile = path.join(SOURCE_ROOT, 'tips.json')
const mergedDoc = readJson(mergedFile)
const teamsDoc = readJson(teamsFile)
const tipsDoc = readJson(tipsFile)
const keymapDoc = readJson(KEYMAP_PATH)
const opggCompsFile = path.join(EXTRA, 'opgg-comps.json')
const opggCompsDoc = readJson(opggCompsFile)
const snapshotCompsFile = path.join(SNAPSHOT_ROOT, 'api', 'comps.json')
const snapshotCompsDoc = readJson(snapshotCompsFile)
const opggRows = opggCompsDoc.value
const snapshotRows = snapshotCompsDoc.value?.data
const metatftRows = Array.isArray(snapshotRows) ? snapshotRows.map((comp, index) => ({ comp, index })).filter(({ comp }) => comp?.source === 'metatft') : []
const mergedRows = mergedDoc.value?.comps
const keymapRows = keymapDoc.value?.rows
const teams = teamsDoc.value?.list
if (!Array.isArray(mergedRows)) fail(`${mergedFile} is missing comps[]`)
if (!Array.isArray(teams)) fail(`${teamsFile} is missing list[]`)
if (!Array.isArray(keymapRows)) fail(`${KEYMAP_PATH} is missing rows[]`)
if (!Array.isArray(opggRows)) fail(`${opggCompsFile} must be an array`)
if (!Array.isArray(snapshotRows)) fail(`${snapshotCompsFile} is missing data[]`)
if (opggRows.length !== 48) fail(`expected 48 canonical OP.GG rows, got ${opggRows.length}`)
if (metatftRows.length !== 68) fail(`expected 68 MetaTFT rows in ${snapshotCompsFile}, got ${metatftRows.length}`)

const mergedById = new Map()
for (const row of mergedRows) {
  if (!Number.isInteger(row?.datatftId) || !Number.isInteger(row?.strategyId)) continue
  if (mergedById.has(row.datatftId)) fail(`duplicate datatftId ${row.datatftId} in merged source`)
  mergedById.set(row.datatftId, row)
}

const keymapById = new Map()
for (const row of keymapRows) {
  if (!Number.isInteger(row?.datatftId) || typeof row?.datatftCompId !== 'string') continue
  if (keymapById.has(row.datatftId)) fail(`duplicate datatftId ${row.datatftId} in t112 keymap`)
  if (row.datatftCompId !== `datatft_${row.datatftId}`) fail(`non-canonical t112 key for ${row.datatftId}`)
  keymapById.set(row.datatftId, row.datatftCompId)
}

const currentExtraById = new Map()
for (const comp of compsDoc.value) {
  const match = typeof comp?.compId === 'string' ? /^datatft_(\d+)$/.exec(comp.compId) : null
  if (!match) fail(`invalid DataTFT extra compId ${JSON.stringify(comp?.compId)}`)
  const id = Number(match[1])
  if (!Number.isSafeInteger(id) || currentExtraById.has(id)) fail(`duplicate/invalid DataTFT extra id ${match[1]}`)
  currentExtraById.set(id, comp)
}

// Only the exact t112 mapping is allowed to claim a current compId. Other t96
// strategies remain keyed by their raw DataTFT numeric id; no name/unit fuzzy join.
for (const [id, comp] of currentExtraById) {
  if (keymapById.get(id) !== comp.compId) fail(`t112 keymap does not exactly map current extra ${comp.compId}`)
  if (!mergedById.has(id)) fail(`t96 merged source is missing mapped DataTFT id ${id}`)
}

const generatedAt = new Date().toISOString()
const entries = Object.create(null)
const strategyInputs = []
let mappedCount = 0
let unmappedCount = 0
const unmappedDataTftIds = []
const sectionFields = { core: 'core', open: 'open', early: 'earlyDesc', mid: 'midDesc', final: 'finalDesc' }

for (const row of mergedRows) {
  const id = row?.datatftId
  const strategyId = row?.strategyId
  if (!Number.isInteger(id) || !Number.isInteger(strategyId)) fail('invalid row identity in merged source')
  const strategyPath = path.join(SOURCE_ROOT, 'strategy', `${strategyId}.json`)
  const strategyDoc = readJson(strategyPath)
  const strategy = strategyDoc.value
  if (strategy?.id !== id || strategy?.data?.id !== id) {
    fail(`strategy identity mismatch for datatftId=${id}, strategyId=${strategyId}`)
  }
  const data = strategy.data
  const mappedCompId = keymapById.get(id) || null
  const extraComp = currentExtraById.get(id)
  if (mappedCompId && extraComp?.compId !== mappedCompId) fail(`current extra differs from keymap at ${id}`)
  const compId = mappedCompId || String(id)
  const strategyRef = `tft基米助手全面接手-20261204/后端/t96-datatft抓取-20261219/data/datatft/strategy/${strategyId}.json`
  const sourcePaths = Object.fromEntries(Object.entries(sectionFields).map(([section, field]) => [
    section, `${strategyRef}#/data/${field}`,
  ]))
  const sections = Object.fromEntries(Object.entries(sectionFields).map(([section, field]) => [
    section, typeof data[field] === 'string' ? data[field] : null,
  ]))
  const dataTftSections = dataTftGuideSections(data, strategyRef)
  const guide = {
    source: 'datatft',
    compId,
    title: typeof row.title === 'string' ? row.title : (typeof extraComp?.title === 'string' ? extraComp.title : String(id)),
    derived: true,
    sections,
    guideSections: dataTftSections.guideSections,
    equips: Array.isArray(data.equips) ? structuredClone(data.equips) : null,
    tips: Array.isArray(data.tips) ? structuredClone(data.tips) : null,
    sourceFields: { ...sourcePaths, guideSections: dataTftSections.sourceFields },
    provenance: {
      strategyId,
      sourceFetchedAt: typeof strategy.fetchedAt === 'string' ? strategy.fetchedAt : null,
      sourceUrl: typeof data.teamUrl === 'string' ? data.teamUrl : null,
      strategy: evidence(strategyPath, strategyDoc.bytes, `tft基米助手全面接手-20261204/后端/t96-datatft抓取-20261219/data/datatft/strategy/${strategyId}.json`),
      merged: evidence(mergedFile, mergedDoc.bytes, 'tft基米助手全面接手-20261204/后端/t96-datatft抓取-20261219/data/datatft/merged.json'),
      mapping: mappedCompId ? {
        key: mappedCompId,
        sourcePath: 'tft基米助手全面接手-20261204/后端/t112-键双写-20261219/keymap.json',
        sha256: sha256(keymapDoc.bytes),
      } : null,
    },
  }
  if (Object.hasOwn(entries, compId)) fail(`duplicate guide key ${compId}`)
  entries[compId] = guide
  strategyInputs.push({ id, strategyId, bytes: strategyDoc.bytes.length, sha256: sha256(strategyDoc.bytes), mappedCompId })
  if (mappedCompId) mappedCount++
  else { unmappedCount++; unmappedDataTftIds.push(id) }
}

const opggDetailInputs = []
const opggCompIds = new Set()
const opggCompIndexEvidence = evidence(opggCompsFile, opggCompsDoc.bytes, 'data/extra/opgg-comps.json')
for (const [rowIndex, comp] of opggRows.entries()) {
  if (typeof comp?.compId !== 'string' || opggCompIds.has(comp.compId)) fail(`invalid/duplicate OP.GG compId at row ${rowIndex}`)
  opggCompIds.add(comp.compId)
  const detailPath = path.join(EXTRA, 'details', 'opgg', `${comp.compId}.json`)
  const detailDoc = readJson(detailPath)
  const detail = detailDoc.value?.data
  if (!detail || detail.compId !== comp.compId) fail(`OP.GG detail identity mismatch at ${comp.compId}`)
  const detailEvidence = evidence(detailPath, detailDoc.bytes, `data/extra/details/opgg/${comp.compId}.json`)
  const compSourcePath = `data/extra/opgg-comps.json#/index/${rowIndex}`
  const guide = structuredGuide({ source: 'opgg', comp, detail, rowIndex, compIndexEvidence: opggCompIndexEvidence, detailEvidence, compSourcePath })
  if (Object.hasOwn(entries, comp.compId)) fail(`duplicate guide key ${comp.compId}`)
  entries[comp.compId] = guide
  opggDetailInputs.push(detailEvidence)
}

const metaDetailInputs = []
const metaCompIds = new Set()
const metaCompIndexEvidence = evidence(snapshotCompsFile, snapshotCompsDoc.bytes, `data/snapshots/${SNAPSHOT_ID}/api/comps.json`)
for (const { comp, index } of metatftRows) {
  if (typeof comp?.compId !== 'string' || metaCompIds.has(comp.compId)) fail(`invalid/duplicate MetaTFT compId at row ${index}`)
  metaCompIds.add(comp.compId)
  const detailPath = path.join(SNAPSHOT_ROOT, 'api', 'comps', `${comp.compId}.json`)
  const detailDoc = readJson(detailPath)
  const detail = detailDoc.value?.data
  if (!detail || (Number.isInteger(comp.id) && detail.id !== comp.id)) fail(`MetaTFT detail identity mismatch at ${comp.compId}`)
  const detailEvidence = evidence(detailPath, detailDoc.bytes, `data/snapshots/${SNAPSHOT_ID}/api/comps/${comp.compId}.json`)
  const compSourcePath = `data/snapshots/${SNAPSHOT_ID}/api/comps.json#/data/${index}`
  const guide = structuredGuide({ source: 'metatft', comp, detail, rowIndex: index, compIndexEvidence: metaCompIndexEvidence, detailEvidence, compSourcePath })
  if (Object.hasOwn(entries, comp.compId)) fail(`duplicate guide key ${comp.compId}`)
  entries[comp.compId] = guide
  metaDetailInputs.push(detailEvidence)
}

const currentMergedFile = path.join(ROOT, 'data', 'datatft', 'merged.json')
let currentMergedObservation = null
if (fs.existsSync(currentMergedFile)) {
  const currentDoc = readJson(currentMergedFile)
  const currentIds = new Set((currentDoc.value?.comps ?? []).map((row) => row?.datatftId).filter(Number.isInteger))
  const expectedIds = [...currentExtraById.keys()].sort((a, b) => a - b)
  currentMergedObservation = {
    path: 'data/datatft/merged.json',
    bytes: currentDoc.bytes.length,
    sha256: sha256(currentDoc.bytes),
    rows: Array.isArray(currentDoc.value?.comps) ? currentDoc.value.comps.length : null,
    mappedDataTftIdsAbsentFromAwsMerged: expectedIds.filter((id) => !currentIds.has(id)),
    usedAsMappingSource: false,
  }
}

const guideSectionCoverage = Object.fromEntries(['datatft', 'opgg', 'metatft'].map((source) => [source, {
  guides: 0,
  totalFields: 0,
  populatedFields: 0,
  emptyFields: 0,
  byHeading: Object.fromEntries(GUIDE_SECTION_HEADERS.map((h) => [h, 0])),
}]))
for (const guide of Object.values(entries)) {
  const source = guide.source
  if (!Object.hasOwn(guideSectionCoverage, source)) continue
  if (source === 'datatft' && !guide.provenance.mapping) continue
  if (!Array.isArray(guide.guideSections) || guide.guideSections.length !== GUIDE_SECTION_HEADERS.length) fail(`${source} ${guide.compId} has malformed guideSections`)
  const sourceCoverage = guideSectionCoverage[source]
  sourceCoverage.guides++
  sourceCoverage.totalFields += GUIDE_SECTION_HEADERS.length
  for (let index = 0; index < GUIDE_SECTION_HEADERS.length; index++) {
    const section = guide.guideSections[index]
    if (section.h !== GUIDE_SECTION_HEADERS[index] || typeof section.body !== 'string' || Array.from(section.body).length > 120) {
      fail(`${source} ${guide.compId} guide section contract failed at ${GUIDE_SECTION_HEADERS[index]}`)
    }
    if (section.body) {
      sourceCoverage.byHeading[section.h]++
      sourceCoverage.populatedFields++
    }
  }
}
for (const sourceCoverage of Object.values(guideSectionCoverage)) sourceCoverage.emptyFields = sourceCoverage.totalFields - sourceCoverage.populatedFields

const coverage = {
  guideSections: guideSectionCoverage,
  currentExpected: 125,
  currentCovered: 68 + 48 + mappedCount,
  currentStatus: 68 + 48 + mappedCount === 125 ? 'structured' : 'partial',
  metatft: { expected: 68, covered: metaDetailInputs.length, status: metaDetailInputs.length === 68 ? 'structured' : 'partial' },
  opgg: { expected: 48, covered: opggDetailInputs.length, snapshotIndexRows: snapshotRows.filter((comp) => comp?.source === 'opgg').length, status: opggDetailInputs.length === 48 ? 'structured' : 'partial', note: '48 detail-backed OP.GG comp rows from data/extra/opgg-comps.json; snapshot comp index is recorded as a separate observation.' },
  datatft: { expected: currentExtraById.size, covered: mappedCount, status: mappedCount === currentExtraById.size ? 'structured' : 'partial', strategyRows: strategyInputs.length, numericStrategiesPreserved: unmappedCount },
}
if (coverage.datatft.expected !== 9 || coverage.datatft.covered !== 9 || coverage.opgg.covered !== 48 || coverage.metatft.covered !== 68) {
  fail(`source coverage mismatch: ${JSON.stringify(coverage)}`)
}
if (Object.keys(entries).length !== 158) fail(`expected 158 total guide entries (125 current + 33 numeric DataTFT strategies), got ${Object.keys(entries).length}`)

const output = {
  _meta: {
    schemaVersion: 1,
    generatedAt,
    mode: 'structured-source-assembly',
    sourceData: {
      teamsJson: { ...evidence(teamsFile, teamsDoc.bytes, 'tft基米助手全面接手-20261204/后端/t96-datatft抓取-20261219/data/datatft/teams.json'), count: teams.length, data: structuredClone(teamsDoc.value) },
      tipsJson: { ...evidence(tipsFile, tipsDoc.bytes, 'tft基米助手全面接手-20261204/后端/t96-datatft抓取-20261219/data/datatft/tips.json'), count: Array.isArray(tipsDoc.value?.list) ? tipsDoc.value.list.length : null, data: structuredClone(tipsDoc.value) },
    },
    inputEvidence: {
      datatftExtraComps: evidence(compsFile, compsDoc.bytes, 'data/extra/datatft-comps.json'),
      t96Merged: evidence(mergedFile, mergedDoc.bytes, 'tft基米助手全面接手-20261204/后端/t96-datatft抓取-20261219/data/datatft/merged.json'),
      t112Keymap: evidence(KEYMAP_PATH, keymapDoc.bytes, 'tft基米助手全面接手-20261204/后端/t112-键双写-20261219/keymap.json'),
      opggComps: opggCompIndexEvidence,
      opggDetails: opggDetailInputs,
      metatftComps: { ...metaCompIndexEvidence, snapshotId: SNAPSHOT_ID, rows: metaDetailInputs.length },
      metatftDetails: metaDetailInputs,
      currentAwsMerged: currentMergedObservation,
      strategyFiles: strategyInputs,
    },
    coverage,
    strategyCounts: { total: strategyInputs.length, mappedToCurrentComp: mappedCount, preservedByNumericId: unmappedCount, unmappedDataTftIds },
    limitation: '三源均为结构化数据组装，不声称原站长文；没有来源字段的攻略段落留空，不构成资格或来源验证放行。',
  },
  ...entries,
}

fs.mkdirSync(EXTRA, { recursive: true })
const temporary = `${OUTPUT}.tmp-${process.pid}`
fs.writeFileSync(temporary, `${JSON.stringify(output, null, 2)}\n`, { flag: 'wx' })
fs.renameSync(temporary, OUTPUT)
console.log(JSON.stringify({ output: path.relative(ROOT, OUTPUT), bytes: fs.statSync(OUTPUT).size, sha256: sha256(readBytes(OUTPUT)), entries: Object.keys(entries).length, coverage, strategyCounts: output._meta.strategyCounts, awsMergedMissing: currentMergedObservation?.mappedDataTftIdsAbsentFromAwsMerged ?? null }))
}
