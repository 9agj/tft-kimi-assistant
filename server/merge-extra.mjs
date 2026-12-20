#!/usr/bin/env node
/**
 * merge-extra.mjs — scrape 后处理钩子：把 opgg + datatft 的「已核验附加件」合进最新快照，
 * 重算 manifest(files/bundle) 与 data.zip，再原子切换 data/current。
 *
 * 设计要点（写进 ops/README.md）：
 * 1. 不改 server/scrape.mjs 主逻辑；只在其产出快照之后追加数据。
 * 2. opgg 的 transformDesktopStats 需要原始 stats payload 与 patch 绑定的 generation，
 *    无法从 api/opgg.json（已是转换产物）反推；datatft 同理需要 data/datatft 抓取原件。
 *    因此钩子维护 data/extra/ 作为「已知良好附加件」的持久层，按 t98 的 126 版结构回放：
 *      data/extra/opgg.json, datatft.json           —— API 文档（/api/opgg.json, /api/datatft.json）
 *      data/extra/opgg-comps.json, datatft-comps.json —— comps 附加条目（source=opgg / datatft）
 *      data/extra/details/opgg/*.json, details/datatft/*.json —— 对应详情文档
 *    刷新方式：替换上述文件即生效（钩子只读不写，除 --bootstrap 时从当前快照提取一次）。
 * 3. 幂等：先剔除快照里已有的 opgg/datatft 条目（含 scrape 自带 applyDatatft 产出的 15 套），
 *    再整体写入附加件；重复运行结果字节一致。
 * 4. 原子性：data.zip / manifest.json 先写 .tmp 再 rename；current 先指向 current.next 再 rename。
 */
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { execFileSync } from 'child_process'
import { projectRosterEquipment } from './roster-equipment.mjs'

const ROOT = process.env.KIMI_ROOT || '/root/tft-kimi'
const EXTRA = path.join(ROOT, 'data', 'extra')
const arg = process.argv.indexOf('--snapshot')
const BOOTSTRAP = process.argv.includes('--bootstrap')
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const writeJson = (f, o) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f) }
const log = (m) => console.log(`[merge-extra] ${m}`)
const OPGG_ID_MAP_FILE = process.env.OPGG_ID_MAP_FILE || path.join(EXTRA, 'opgg-id-map.json')
const OPGG_ID_MAP_SOURCE_SHA256 = 'bf4e53227abb7d368a82c32fbf1b6c9d7d6187c4ebca73eaed9f5e2a3cf358d7'
const OPGG_ID_MAP_ENTRIES_SHA256 = 'b92c766a8ad7fcc8ad3930b2e8f9b26e1abe71d6d550c93ab1f35a2b30bbb0a5'
const OPGG_ID = /^opgg_19_(?:recommended_[1-9]\d*|stats_[a-f0-9]{32})$/
const ID_MAP_FILE = process.env.ID_MAP_FILE || path.join(EXTRA, 'idmap.json')
const GUIDES_EXTRA_FILE = process.env.GUIDES_EXTRA_FILE || path.join(EXTRA, 'guides-extra.json')
const GUIDE_HEADERS = ['开局', '核心装', '中期', '后期', '站位', '变阵', '克制', '运营']

function readIdMap() {
  if (!fs.existsSync(OPGG_ID_MAP_FILE)) throw new Error(`缺少有 SHA 证据的 OP.GG id map: ${OPGG_ID_MAP_FILE}`)
  const doc = readJson(OPGG_ID_MAP_FILE)
  if (doc?.schema !== 't110-opgg-id-map-v1' || doc?.source?.sha256 !== OPGG_ID_MAP_SOURCE_SHA256) {
    throw new Error(`OP.GG id map evidence identity mismatch: ${OPGG_ID_MAP_FILE}`)
  }
  const map = doc.renamedIds
  if (!map || typeof map !== 'object' || Array.isArray(map) || Object.keys(map).length !== 49) {
    throw new Error(`OPGG id map must contain exactly 49 renamedIds: ${OPGG_ID_MAP_FILE}`)
  }
  for (const [from, to] of Object.entries(map)) {
    if (!/^opgg_[a-f0-9]{12}$/.test(from) || typeof to !== 'string' || !OPGG_ID.test(to)) {
      throw new Error(`Invalid OPGG id map entry: ${from} -> ${to}`)
    }
  }
  const entries = JSON.stringify(Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b))))
  if (crypto.createHash('sha256').update(entries).digest('hex') !== OPGG_ID_MAP_ENTRIES_SHA256 ||
      new Set(Object.values(map)).size !== 49) {
    throw new Error(`OPGG id map does not match the SHA-backed 49-entry evidence: ${OPGG_ID_MAP_FILE}`)
  }
  return Object.freeze({ ...map })
}

function readTftIdMap() {
  if (!fs.existsSync(ID_MAP_FILE)) throw new Error(`缺少 t111 hero/item idmap: ${ID_MAP_FILE}`)
  const bytes = fs.readFileSync(ID_MAP_FILE)
  const doc = JSON.parse(bytes.toString('utf8'))
  for (const kind of ['hero', 'item']) {
    if (!doc?.[kind] || typeof doc[kind] !== 'object' || Array.isArray(doc[kind])) {
      throw new Error(`t111 idmap 缺少 ${kind} 对象: ${ID_MAP_FILE}`)
    }
    for (const [id, row] of Object.entries(doc[kind])) {
      if (!row || typeof row !== 'object' || typeof row.name !== 'string' || !row.name ||
          typeof row.apiName !== 'string' || !row.apiName) {
        throw new Error(`t111 idmap ${kind}/${id} 缺少 name/apiName: ${ID_MAP_FILE}`)
      }
    }
  }
  const index = (rows) => {
    const byId = new Map(Object.entries(rows))
    const byKey = new Map()
    for (const [id, row] of byId) {
      byKey.set(row.apiName, { id, ...row })
      byKey.set(row.apiName.toLowerCase(), { id, ...row })
    }
    return { byId, byKey }
  }
  return Object.freeze({
    hero: index(doc.hero), item: index(doc.item),
    generatedAt: doc.generatedAt ?? null,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  })
}

function readGuidesExtra() {
  if (!fs.existsSync(GUIDES_EXTRA_FILE)) {
    return { entries: {}, meta: null, file: GUIDES_EXTRA_FILE, missing: true }
  }
  const document = readJson(GUIDES_EXTRA_FILE)
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error(`攻略补充文件必须是对象: ${GUIDES_EXTRA_FILE}`)
  }
  const entries = Object.fromEntries(Object.entries(document).filter(([key, value]) =>
    key !== '_meta' && value && typeof value === 'object' && !Array.isArray(value)))
  return { entries, meta: document._meta ?? null, file: GUIDES_EXTRA_FILE, missing: false }
}

function guideSections(entry) {
  const raw = Array.isArray(entry?.guideSections)
    ? entry.guideSections
    : Array.isArray(entry?.sections) ? entry.sections : []
  const byHeader = new Map(raw.map((section) => [section?.h, section?.body]))
  return GUIDE_HEADERS.map((h) => ({
    h,
    body: typeof byHeader.get(h) === 'string' ? byHeader.get(h) : '',
  }))
}

function normalizedGuide(entry, comp, reason = null) {
  const source = typeof entry?.source === 'string' ? entry.source : (comp?.source ?? 'unknown')
  const provenance = entry?.provenance && typeof entry.provenance === 'object' ? entry.provenance : null
  const title = typeof entry?.title === 'string' && entry.title.length > 0
    ? entry.title
    : (typeof comp?.title === 'string' && comp.title.length > 0 ? comp.title : comp?.compId ?? '')
  const guide = {
    title,
    sections: guideSections(entry),
    derived: entry?.derived === true,
    source,
    fetchedAt: provenance?.sourceFetchedAt ?? provenance?.fetchedAt ?? entry?.fetchedAt ?? null,
    sourceFields: entry?.sourceFields ?? null,
  }
  if (provenance) guide.provenance = provenance
  if (reason || entry?.unverified === true) guide.unverified = reason || entry.unverified
  return guide
}

function mergeGuideIntoComp(record, entry, missingReason = null) {
  const normalized = normalizedGuide(entry, record, missingReason)
  const previous = record?.guide && typeof record.guide === 'object' && !Array.isArray(record.guide)
    ? record.guide : null
  // Keep the historical dataTFT fields (core/open/early/mid/final/tips/equips)
  // while adding the shared eight-section projection consumed by the new tab.
  if (record.source === 'datatft' && previous) {
    normalized.title = previous.title || normalized.title
    return { ...previous, ...normalized }
  }
  return normalized
}

function guideEntryFor(record, entries) {
  const id = record?.compId
  if (typeof id !== 'string') return null
  return entries[id] ?? entries[record?.sourceId] ?? null
}

function applyGuidesExtra(records, guideDocument) {
  const missing = []
  const withGuides = records.map(({ record, legacyCompId }) => {
    const entry = guideEntryFor(record, guideDocument.entries)
    const next = { ...record, guide: mergeGuideIntoComp(record, entry, entry ? null : 'guides-extra entry missing') }
    if (!entry) missing.push({ compId: record.compId, source: record.source ?? null, reason: next.guide.unverified })
    return { record: next, legacyCompId }
  })
  const guidesExtra = {}
  for (const { record } of withGuides) {
    const entry = guideEntryFor(record, guideDocument.entries)
    if (entry && record.source !== 'datatft') guidesExtra[record.compId] = normalizedGuide(entry, record)
  }
  return { records: withGuides, guidesExtra, missing }
}

function scalar(value, field, compId) {
  if (Array.isArray(value)) {
    if (value.length !== 1) throw new Error(`矛盾 ${field}: ${compId} 需要标量，实际 ${value.length} 项`)
    value = value[0]
  }
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new Error(`矛盾 ${field}: ${compId} 需要 string/null，不能从对象猜档位`)
  }
  return value ?? null
}

function names(value, compId) {
  if (value === undefined || value === null) return []
  const source = Array.isArray(value) ? value : [value]
  return source.map((entry) => {
    if (typeof entry === 'string' && entry.length > 0) return { name: entry, type: 'source' }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        typeof entry.name !== 'string' || entry.name.length === 0 ||
        (entry.type !== undefined && !['trait', 'unit', 'source'].includes(entry.type))) {
      throw new Error(`invalid name entry for ${compId}`)
    }
    return { ...entry, ...(entry.type === undefined ? { type: 'source' } : {}) }
  })
}

function list(value, field, compId) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error(`矛盾 ${field}: ${compId} 需要数组`)
  return value
}

function requiredList(value, field, compId) {
  if (!Array.isArray(value)) throw new Error(`缺失或矛盾 ${field}: ${compId} 需要数组原件`)
  return value
}

function idMapVariant(value) {
  if (value === undefined || value === null) return []
  const raw = String(value)
  const variants = [raw, raw.toLowerCase()]
  // A few legacy lookup rows place the set number before the champion name;
  // accept that spelling without changing the raw roster identity.
  const movedSet = raw.match(/^DA_19_(.+)$/i)
  if (movedSet) variants.push(`DA_${movedSet[1]}19`, `da_${movedSet[1]}19`)
  const movedSuffix = raw.match(/^(DA_.+?)19_(.+)$/i)
  if (movedSuffix) variants.push(`${movedSuffix[1]}${movedSuffix[2]}19`, `${movedSuffix[1].toLowerCase()}${movedSuffix[2].toLowerCase()}19`)
  return [...new Set(variants)]
}

function resolveMapped(kind, value, idMap) {
  const index = idMap[kind]
  for (const variant of idMapVariant(value)) {
    const byId = index.byId.get(variant)
    if (byId) return { id: variant, ...byId }
    const byKey = index.byKey.get(variant)
    if (byKey) return byKey
  }
  return null
}

function noteUnmapped(unmapped, kind, value, pathName, compId) {
  if (value === undefined || value === null || value === '') return
  unmapped.push({ kind, id: value, path: pathName, compId, reason: 'idmap-miss' })
}

function mappedDetail(kind, value, idMap, unmapped, pathName, compId) {
  const row = resolveMapped(kind, value, idMap)
  if (!row) {
    noteUnmapped(unmapped, kind, value, pathName, compId)
    return { id: value, name: String(value) }
  }
  const detail = { id: value, name: row.name }
  if (row.iconUrl) detail.iconUrl = row.iconUrl
  return detail
}

function enrichItemRecord(record, idMap, unmapped, compId, pathName) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record
  const out = { ...record }
  const hero = resolveMapped('hero', out.unit, idMap)
  if (hero) {
    out.name = hero.name
    if (hero.iconUrl) out.iconUrl = hero.iconUrl
  } else if (out.unit !== undefined) {
    noteUnmapped(unmapped, 'hero', out.unit, `${pathName}.unit`, compId)
  }
  if (Array.isArray(out.items)) {
    out.itemDetails = out.items.map((id, index) => mappedDetail('item', id, idMap, unmapped, `${pathName}.items[${index}]`, compId))
  }
  return out
}

function enrichGuide(guide, idMap, unmapped, compId) {
  if (!guide || typeof guide !== 'object' || Array.isArray(guide)) return guide
  const out = { ...guide }
  if (Array.isArray(out.equips)) {
    out.equips = out.equips.map((entry, entryIndex) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
      const next = { ...entry }
      const hero = resolveMapped('hero', next.heroId, idMap)
      if (hero) {
        next.name = hero.name
        if (hero.iconUrl) next.iconUrl = hero.iconUrl
      } else if (next.heroId !== undefined) {
        noteUnmapped(unmapped, 'hero', next.heroId, `guide.equips[${entryIndex}].heroId`, compId)
      }
      const rawIds = Array.isArray(next.equips) ? next.equips.flatMap(plan => Array.isArray(plan) ? plan : [plan]) : []
      if (rawIds.length) {
        next.itemDetails = rawIds.map((id, itemIndex) => mappedDetail('item', id, idMap, unmapped,
          `guide.equips[${entryIndex}].equips[${itemIndex}]`, compId))
      }
      return next
    })
  }
  return out
}

function rawEquipmentRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record
  const { name: _displayName, iconUrl: _displayIcon, itemDetails: _itemDetails, ...raw } = record
  return raw
}

function enrichCompRecord(record, idMap, compId) {
  const unmapped = []
  const out = { ...record }
  if (Array.isArray(out.units)) {
    out.unitNames = out.units.map((id, index) => {
      const row = resolveMapped('hero', id, idMap)
      if (!row) {
        noteUnmapped(unmapped, 'hero', id, `units[${index}]`, compId)
        return { id, name: String(id) }
      }
      const unit = { id, name: row.name }
      if (row.iconUrl) unit.iconUrl = row.iconUrl
      return unit
    })
  }
  if (Array.isArray(out.items)) {
    out.items = out.items.map((record, index) => enrichItemRecord(record, idMap, unmapped, compId, `items[${index}]`))
  }
  if (Array.isArray(out.builds)) {
    out.buildDetails = out.builds.map((build, index) => {
      if (!build || typeof build !== 'object' || !Array.isArray(build.buildName)) return build
      const next = { ...build }
      next.itemDetails = build.buildName.map((id, itemIndex) => mappedDetail('item', id, idMap, unmapped,
        `builds[${index}].buildName[${itemIndex}]`, compId))
      return next
    })
  }
  if (out.guide) out.guide = enrichGuide(out.guide, idMap, unmapped, compId)
  return { record: out, unmapped }
}

function normalizeComp(input, idMap, tftIdMap, detailData = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid comp record')
  const legacyCompId = input.compId
  const source = input.source
  if (typeof legacyCompId !== 'string' || legacyCompId.length === 0) throw new Error('compId must be a non-empty string')
  let compId = legacyCompId
  let sourceTier = input.sourceTier ?? detailData?.sourceTier
  let sourceTierRank = input.sourceTierRank ?? detailData?.sourceTierRank
  if (source === 'opgg') {
    if (Object.hasOwn(idMap, legacyCompId)) compId = idMap[legacyCompId]
    else if (!Object.values(idMap).includes(legacyCompId)) {
      throw new Error(`缺少有证据的 OP.GG canonical compId: ${legacyCompId}; 提供 OPGG_ID_MAP_FILE`)
    }
    if (sourceTier && typeof sourceTier === 'object' && !Array.isArray(sourceTier)) {
      const raw = sourceTier
      if (raw.tier !== null && raw.tier !== undefined && typeof raw.tier !== 'string') throw new Error(`矛盾 sourceTier.tier: ${compId}`)
      if (raw.rank !== null && raw.rank !== undefined && typeof raw.rank !== 'number') throw new Error(`矛盾 sourceTier.rank: ${compId}`)
      if (raw.rank !== null && raw.rank !== undefined && sourceTierRank !== null && sourceTierRank !== undefined && raw.rank !== sourceTierRank) {
        throw new Error(`矛盾 sourceTierRank: ${compId}`)
      }
      sourceTier = raw.tier ?? null
      sourceTierRank = raw.rank ?? sourceTierRank ?? null
    }
  }
  if (source === 'opgg' && !OPGG_ID.test(compId ?? '')) throw new Error(`Invalid OP.GG canonical compId: ${legacyCompId}`)
  const name = names(input.name ?? detailData?.name, compId)
  if (!name.length) throw new Error(`缺少阵容 name: ${legacyCompId}`)
  const fallbackTitle = typeof detailData?.title === 'string' && detailData.title.length > 0 ? detailData.title : name[0]?.name
  const title = typeof input.title === 'string' && input.title.length > 0 ? input.title : fallbackTitle
  if (typeof title !== 'string' || !title) throw new Error(`缺少阵容 title: ${legacyCompId}`)
  const items = requiredList(input.items ?? detailData?.items, 'items', compId)
  const position = requiredList(input.position ?? detailData?.position, 'position', compId)
  const units = requiredList(input.units ?? detailData?.units, 'units', compId)
  const output = {
    ...input, compId, title, name,
    tier: scalar(input.tier ?? detailData?.tier ?? (source === 'opgg' ? sourceTier : null), 'tier', compId),
    sourceTier: scalar(sourceTier, 'sourceTier', compId),
    position, items,
  }
  if (source === 'opgg') {
    output.sourceTierRank = sourceTierRank === null || sourceTierRank === undefined
      ? null : Number.isFinite(sourceTierRank) ? sourceTierRank : (() => { throw new Error(`矛盾 sourceTierRank: ${compId}`) })()
    output.cell = requiredList(input.cell ?? detailData?.cell, 'cell', compId)
  }
  // t109 items are unit-keyed recommendations, not observed equipment or roster
  // occurrences. t131 binds only a unique unchanged roster identity; its helper
  // ignores source unitOrdinal/build-array order and reports ambiguous cases.
  // Recompute on every pass; never keep a stale or pre-normalized projection.
  const records = (items.length ? items : source === 'metatft'
    ? list(input.builds, 'builds', compId).map(build => ({ ...build, items: build.buildName })) : [])
    .map(rawEquipmentRecord)
  const projection = projectRosterEquipment({ units, records })
  output.unitInstances = projection.unitInstances
  output.equipmentProjection = {
    basis: 'unique-source-unit-identity', semantics: 'recommendations-not-observed-equipment',
    assignments: projection.assignments, diagnostics: projection.diagnostics, sourceRecords: projection.sourceRecords,
  }
  const enriched = enrichCompRecord(output, tftIdMap, compId)
  return { record: enriched.record, legacyCompId, unmapped: enriched.unmapped }
}

function normalizeDetailDocument(doc, comp, tftIdMap, unmapped = []) {
  if (!doc || typeof doc !== 'object' || !doc.data || typeof doc.data !== 'object' || Array.isArray(doc.data)) {
    throw new Error(`详情缺少 data: ${comp.compId}`)
  }
  // These are the same comp's list fields, not detail item/positioning statistics.
  // Preserve raw source IDs/tokens; only additive display metadata is mapped.
  const enriched = enrichCompRecord(doc.data, tftIdMap, comp.compId)
  const data = { ...enriched.record }
  unmapped.push(...enriched.unmapped)
  if (data.guide) data.guide = enrichGuide(data.guide, tftIdMap, unmapped, comp.compId)
  for (const field of ['compId', 'source', 'title', 'name', 'tier', 'sourceTier', 'position', 'items', 'unitInstances', 'equipmentProjection', 'unitNames', 'buildDetails']) {
    if (comp[field] !== undefined) data[field] = comp[field]
    else delete data[field]
  }
  if (comp.source === 'opgg') {
    data.sourceTierRank = comp.sourceTierRank
    data.cell = comp.cell
  }
  return { ...doc, data }
}

function detailSource(api, comp, legacyCompId) {
  const candidates = [...new Set([comp.compId, legacyCompId].filter(Boolean))]
  for (const id of candidates) {
    const file = path.join(api, 'comps', `${id}.json`)
    if (fs.existsSync(file)) return { file, id }
  }
  throw new Error(`缺少详情原件: ${comp.compId}`)
}

function extraDetailSource(source, compId, idMap) {
  const detailDir = path.join(EXTRA, 'details', source)
  const canonicalId = source === 'opgg' ? idMap[compId] ?? compId : compId
  for (const id of [...new Set([canonicalId, compId])]) {
    const file = path.join(detailDir, `${id}.json`)
    if (fs.existsSync(file)) return { file, id }
  }
  throw new Error(`缺少附加详情原件: ${source}/${canonicalId}`)
}

function detailData(file, compId) {
  const doc = readJson(file)
  if (!doc || typeof doc !== 'object' || !doc.data || typeof doc.data !== 'object' || Array.isArray(doc.data)) {
    throw new Error(`详情缺少 data: ${compId}`)
  }
  return doc.data
}


function snapshotDir() {
  if (arg > 0) return path.resolve(process.argv[arg + 1])
  const cur = path.join(ROOT, 'data', 'current')
  return fs.realpathSync(cur)
}

function bootstrap(snap) {
  const api = path.join(snap, 'api')
  fs.mkdirSync(path.join(EXTRA, 'details', 'opgg'), { recursive: true })
  fs.mkdirSync(path.join(EXTRA, 'details', 'datatft'), { recursive: true })
  const comps = readJson(path.join(api, 'comps.json'))
  const idMap = readIdMap()
  const tftIdMap = readTftIdMap()
  const normalized = comps.data.map((c) => {
    const source = detailSource(api, c, c.compId)
    return normalizeComp(c, idMap, tftIdMap, detailData(source.file, c.compId))
  })
  const opgg = normalized.filter(({ record }) => record.source === 'opgg')
  const datatft = normalized.filter(({ record }) => record.source === 'datatft')
  if (opgg.length !== 49 || datatft.length !== 9) throw new Error(`bootstrap 期望 opgg 49 / datatft 9，实际 ${opgg.length} / ${datatft.length}`)
  writeJson(path.join(EXTRA, 'opgg-comps.json'), opgg.map(({ record }) => record))
  writeJson(path.join(EXTRA, 'datatft-comps.json'), datatft.map(({ record }) => record))
  for (const [kind, list] of [['opgg', opgg], ['datatft', datatft]]) {
    for (const { record, legacyCompId } of list) {
      const source = detailSource(api, record, legacyCompId)
      const detail = normalizeDetailDocument(readJson(source.file), record, tftIdMap, [])
      const dst = path.join(EXTRA, 'details', kind, record.compId + '.json')
      writeJson(dst, detail)
    }
    log(`bootstrap ${kind}: ${list.length} 条 + 详情 ${list.length} 件`)
  }
  fs.copyFileSync(path.join(api, 'opgg.json'), path.join(EXTRA, 'opgg.json'))
  fs.copyFileSync(path.join(api, 'datatft.json'), path.join(EXTRA, 'datatft.json'))
  log(`bootstrap 文档: opgg.json ${fs.statSync(path.join(EXTRA, 'opgg.json')).size}B / datatft.json ${fs.statSync(path.join(EXTRA, 'datatft.json')).size}B`)
  return { opgg: opgg.length, datatft: datatft.length }
}

function merge(snap) {
  const api = path.join(snap, 'api')
  const compsFile = path.join(api, 'comps.json')
  const doc = readJson(compsFile)
  const idMap = readIdMap()
  const tftIdMap = readTftIdMap()
  const unmapped = []
  const before = doc.data.length
  const beforeOpgg = doc.data.filter((c) => c.source === 'opgg').length
  const beforeDatatft = doc.data.filter((c) => c.source === 'datatft').length
  const extraOpgg = readJson(path.join(EXTRA, 'opgg-comps.json')).map((c) => {
    const source = extraDetailSource('opgg', c.compId, idMap)
    const normalized = normalizeComp(c, idMap, tftIdMap, detailData(source.file, c.compId))
    unmapped.push(...normalized.unmapped)
    return normalized
  })
  const extraDatatft = readJson(path.join(EXTRA, 'datatft-comps.json')).map((c) => {
    const source = extraDetailSource('datatft', c.compId, idMap)
    const normalized = normalizeComp(c, idMap, tftIdMap, detailData(source.file, c.compId))
    unmapped.push(...normalized.unmapped)
    return normalized
  })
  const kept = doc.data.filter(c => c.source !== 'opgg' && c.source !== 'datatft').map(c => {
    const source = detailSource(api, c, c.compId)
    const normalized = normalizeComp(c, idMap, tftIdMap, detailData(source.file, c.compId))
    unmapped.push(...normalized.unmapped)
    return normalized
  })
  if (extraOpgg.length !== 49 || extraDatatft.length !== 9) {
    throw new Error(`附加件条数变化: opgg ${extraOpgg.length}/49, datatft ${extraDatatft.length}/9`)
  }
  let records = [...kept, ...extraDatatft, ...extraOpgg]
  const guideDocument = readGuidesExtra()
  const guideResult = applyGuidesExtra(records, guideDocument)
  records = guideResult.records
  const ids = new Set()
  const detailsPlan = records.map(({ record, legacyCompId }) => {
    if (ids.has(record.compId)) throw new Error(`compId 冲突: ${record.compId}`)
    ids.add(record.compId)
    let file
    if (record.source === 'opgg' || record.source === 'datatft') {
      const detailDir = path.join(EXTRA, 'details', record.source)
      const candidates = [...new Set([record.compId, legacyCompId].filter(Boolean))]
      const sourceId = candidates.find(id => fs.existsSync(path.join(detailDir, `${id}.json`)))
      if (!sourceId) throw new Error(`缺少附加详情原件: ${record.compId}`)
      file = path.join(detailDir, `${sourceId}.json`)
    } else file = detailSource(api, record, legacyCompId).file
    const detailUnmapped = []
    const detail = normalizeDetailDocument(readJson(file), record, tftIdMap, detailUnmapped)
    unmapped.push(...detailUnmapped)
    return { id: record.compId, doc: detail }
  })
  doc.data = records.map(({ record }) => record) // metatft → datatft → opgg
  const uniqueUnmapped = [...new Map(unmapped.map(row => [
    `${row.kind}|${String(row.id)}|${row.path}|${row.compId}|${row.reason}`, row,
  ])).values()].sort((a, b) => `${a.compId}|${a.path}|${a.kind}|${a.id}`.localeCompare(`${b.compId}|${b.path}|${b.kind}|${b.id}`))
  doc.idMap = {
    schema: 't111-idmap-v1', source: path.relative(ROOT, ID_MAP_FILE), sha256: tftIdMap.sha256,
    heroEntries: tftIdMap.hero.byId.size, itemEntries: tftIdMap.item.byId.size,
    records: doc.data.length, unmapped: uniqueUnmapped,
  }
  writeJson(compsFile, doc)
  for (const item of detailsPlan) writeJson(path.join(api, 'comps', `${item.id}.json`), item.doc)

  // 附加 API 文档
  fs.copyFileSync(path.join(EXTRA, 'opgg.json'), path.join(api, 'opgg.json'))
  fs.copyFileSync(path.join(EXTRA, 'datatft.json'), path.join(api, 'datatft.json'))

  // t112: dataTFT 攻略按 compId 双写——extra 内嵌 guide 补写 datatft_<id> 键；
  // 同时镜像 extraComps 供资格校验器读取，extra 保留兼容前端。
  const datatftFile = path.join(api, 'datatft.json')
  const datatftDoc = readJson(datatftFile)
  if (!datatftDoc.guides || typeof datatftDoc.guides !== 'object' || Array.isArray(datatftDoc.guides)) {
    datatftDoc.guides = {}
  }
  for (const [guideId, guide] of Object.entries(datatftDoc.guides)) {
    datatftDoc.guides[guideId] = enrichGuide(guide, tftIdMap, unmapped, guideId)
  }
  const extraComps = Array.isArray(datatftDoc.extra) ? datatftDoc.extra : []
  const enrichedExtraComps = extraComps.map((c) => c && typeof c === 'object'
    ? { ...c, ...(c.guide ? { guide: enrichGuide(c.guide, tftIdMap, unmapped, c.compId) } : {}) }
    : c)
  let guideAdded = 0
  for (const c of enrichedExtraComps) {
    if (!c || typeof c.compId !== 'string' || !c.guide || datatftDoc.guides[c.compId]) continue
    const numericId = Number(c.compId.replace(/^datatft_/, ''))
    const guide = c.guide
    datatftDoc.guides[c.compId] = {
      datatftId: Number.isSafeInteger(numericId) ? numericId : undefined,
      title: c.name,
      tier: c.tier,
      score: c.score,
      playRate: c.playRate,
      top4: c.top4,
      won: c.won,
      place: c.place,
      ...guide,
    }
    guideAdded++
  }
  datatftDoc.extraComps = enrichedExtraComps
  // Keep the source-native dataTFT guides authoritative; metatft/opgg entries
  // from guides-extra are additive and live in a separate keyed namespace.
  datatftDoc.guidesExtra = guideResult.guidesExtra
  datatftDoc.counts = { ...(datatftDoc.counts || {}), guides: Object.keys(datatftDoc.guides).length, extra: enrichedExtraComps.length, guidesExtra: Object.keys(guideResult.guidesExtra).length }
  fs.writeFileSync(datatftFile, JSON.stringify(datatftDoc, null, 1) + '\n')
  log(`datatft guides +${guideAdded} 个 datatft_ 键；guides 共 ${Object.keys(datatftDoc.guides).length}；guidesExtra ${Object.keys(guideResult.guidesExtra).length} 条；extraComps ${enrichedExtraComps.length} 条`)

  // Remove superseded source detail filenames after all canonical replacements exist.
  // Names come from this directory listing, never from a concatenated unchecked id.
  let removed = 0
  for (const file of fs.readdirSync(path.join(api, 'comps'))) {
    if (!/^(datatft_|opgg_).*\.json$/.test(file)) continue
    if (!ids.has(file.slice(0, -5))) { fs.unlinkSync(path.join(api, 'comps', file)); removed++ }
  }
  const details = fs.readdirSync(path.join(api, 'comps')).filter((f) => /^comp_|^opgg_|^datatft_/.test(f))
  log(`comps ${before} (metatft ${kept.length} / opgg ${beforeOpgg} / datatft ${beforeDatatft}) → ${doc.data.length} (opgg 49 + datatft 9)；清理被替代来源详情 ${removed} 件；详情共 ${details.length} 件`)

  // 重算 files 与 bundle
  const files = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else {
        const rel = path.relative(snap, p)
        if (rel === path.join('api', 'manifest.json')) continue // api/manifest.json 是根 manifest 的镜像，不进 files[]
        files.push({ path: rel, size: fs.statSync(p).size, bytes: fs.statSync(p).size, sha256: sha256(p) })
      }
    }
  }
  walk(api)
  files.sort((a, b) => a.path.localeCompare(b.path))
  // 确定性打包：先把 api/ 全部 mtime 归一（1980-01-01，DOS zip 时间戳下限），再 zip -X
  const zipPath = path.join(snap, 'data.zip')
  fs.rmSync(zipPath, { force: true })
  // api/manifest.json 是根 manifest 的镜像，含 bundle 自身的 sha（自指），不进 zip 以免每次运行字节漂移
  fs.rmSync(path.join(api, 'manifest.json'), { force: true })
  execFileSync('find', ['api', '-exec', 'touch', '-h', '-t', '198001010000.00', '{}', '+'], { cwd: snap })
  execFileSync('zip', ['-q', '-X', '-r', '-9', 'data.zip', 'api'], { cwd: snap })
  const manifestFile = path.join(snap, 'manifest.json')
  const manifest = readJson(manifestFile)
  const zipAbs = path.join(snap, 'data.zip')
  manifest.files = files
  manifest.bundle = { path: path.relative(path.join(ROOT, 'data'), zipAbs), size: fs.statSync(zipAbs).size, sha256: sha256(zipAbs) }
  if (manifest.counts && typeof manifest.counts === 'object') manifest.counts.comps = doc.data.length
  writeJson(manifestFile, manifest)
  fs.copyFileSync(manifestFile, path.join(api, 'manifest.json')) // 镜像到 api/，与 scrape.mjs 产物布局一致
  const guideCoverage = {
    entries: Object.keys(guideDocument.entries).length,
    comps: records.length,
    withGuide: records.filter(({ record }) => record.guide && record.guide.unverified === undefined).length,
    missing: guideResult.missing,
    bySource: Object.fromEntries([...new Set(records.map(({ record }) => record.guide?.source ?? record.source ?? 'unknown'))].map((source) => [
      source,
      records.filter(({ record }) => (record.guide?.source ?? record.source ?? 'unknown') === source && record.guide && record.guide.unverified === undefined).length,
    ])),
    file: path.relative(ROOT, guideDocument.file),
    fileSha256: fs.existsSync(guideDocument.file) ? sha256(guideDocument.file) : null,
  }
  log(`guides-extra entries=${guideCoverage.entries} withGuide=${guideCoverage.withGuide}/${guideCoverage.comps} missing=${guideCoverage.missing.length}`)
  log(`manifest files=${files.length} bundle=${manifest.bundle.size}B/${manifest.bundle.sha256.slice(0, 12)}… version=${manifest.version}`)
  return { version: manifest.version, comps: doc.data.length, files: files.length, bundle: manifest.bundle, apiBytes: files.reduce((s, f) => s + f.size, 0), guideCoverage }
}

function switchCurrent(snap) {
  const cur = path.join(ROOT, 'data', 'current')
  const next = cur + '.next'
  fs.rmSync(next, { force: true })
  fs.symlinkSync(path.relative(path.join(ROOT, 'data'), path.resolve(snap)), next)
  fs.rmSync(cur, { force: true })
  fs.renameSync(next, cur)
  log(`current → ${fs.readlinkSync(cur)}`)
}

const snap = snapshotDir()
if (BOOTSTRAP) bootstrap(snap)
const result = merge(snap)
if (process.argv.includes('--no-switch')) log('跳过 current 切换（--no-switch）')
else switchCurrent(snap)
console.log(JSON.stringify({ ok: true, snapshot: path.basename(snap), ...result }))
