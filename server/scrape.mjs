import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { requireSet, transformComps, transformDetail, transformCatalog, deriveUnitItems, filterApprovedInputs, SET } from './model.mjs'
import { transformAugmentRanking, emptyAugmentRanking, AUGMENT_RANKING_URL } from './augment-ranking.mjs'
import { applyDatatft } from './datatft-apply.mjs'
import { collectOpgg } from './opgg.mjs'
import { appendOpgg, summarizeDetailCoverage } from './opgg-model.mjs'
import { currentPatch, publicGroup, cleanIdentity } from '../shared/feed-policy.mjs'
import { publicLineups, readDataTft } from './public-lineups.mjs'
import { assessSourceEligibility, assessAcquisition, assertSnapshotEligibility, EligibilityError } from '../shared/snapshot-eligibility.mjs'
import { loadLookupEvidence, crossCheckLookup } from './lookup-cross-check.mjs'
import { SNAPSHOT_LIMITS, verifySnapshotAt } from './snapshot-validation.mjs'

const ROOT = process.env.KIMI_ROOT ?? '/opt/tft-kimi'
const BASE = 'https://api-hc.metatft.com'
const POOL_URL = `${BASE}/tft-comps-api/comps_data?queue=1100`
const STATS_URL = `${BASE}/tft-comps-api/comps_stats?queue=1100&patch=current&days=1&permit_filter_adjustment=true`
const UNITS_URL = `${BASE}/tft-stat-api/units?queue=1100&patch=current&days=1&permit_filter_adjustment=true`
const ITEMS_URL = `${BASE}/tft-stat-api/items?queue=1100&patch=current&days=1&permit_filter_adjustment=true`
const DETAIL_URL = (clusterId, compId) => `${BASE}/tft-comps-api/comp_details?queue=1100&cluster_id=${clusterId}&comp=${compId}`
const POLICY = 's19-live-crosscheck-v2'
const DETAIL_FACETS = ['counters', 'final_level', 'item', 'trends', 'positioning', 'positioningCandidates',
  'options', 'early_options', 'builds', 'opggGuide', 'guides', 'boardObjects']
const DATATFT_FAMILIES = ['datatft-list', 'datatft-guide', 'datatft-positions', 'datatft-tips']
const OPGG_FAMILIES = ['opgg-stats', 'opgg-detail', 'opgg-build-up', 'opgg-recommended']

const hash = b => crypto.createHash('sha256').update(b).digest('hex')
const wrap = data => ({ success: true, data })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const iso = value => new Date(value).toISOString()
const stamp = (now) => iso(typeof now === 'function' ? now() : now)
const unique = list => [...new Set(list.filter(Boolean))]
const byteLength = value => Buffer.byteLength(JSON.stringify(value))

async function atomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
  await fs.rename(tmp, file)
}

async function shaFile(file) {
  return hash(await fs.readFile(file))
}

function queryIdentity(url) {
  return Object.fromEntries(new URL(url).searchParams)
}

async function get(url, binary = false, { fetchImpl = fetch, retries = 2 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetchImpl(url, {
        headers: { 'User-Agent': 'tft-kimi-assistant/1.0 (S19 reference data)', Accept: binary ? 'image/*' : 'application/json' },
        signal: AbortSignal.timeout(35000),
      })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      if (binary) return Buffer.from(await r.arrayBuffer())
      return JSON.parse(await r.text())
    } catch (e) {
      if (attempt >= retries) throw new Error(`${url}: ${e.message}`)
      await sleep(2500 * (attempt + 1))
    }
  }
}

async function fetchCaptured(url, { fetchImpl = fetch, retries = 2, method = 'GET', body, headers = {}, now = Date.now } = {}) {
  const startedAt = stamp(now)
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetchImpl(url, {
        method, redirect: 'error',
        headers: { 'User-Agent': 'tft-kimi-assistant/1.0 (S19 reference data)', Accept: 'application/json', ...headers },
        ...(body === undefined ? {} : { body }),
        signal: AbortSignal.timeout(35000),
      })
      const bytes = Buffer.from(await r.arrayBuffer())
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return { doc: JSON.parse(bytes.toString('utf8')), bytes, status: r.status, contentType: r.headers?.get?.('content-type') ?? null, startedAt, finishedAt: stamp(now) }
    } catch (e) {
      if (attempt >= retries) throw new Error(`${url}: ${e.message}`)
      await sleep(2500 * (attempt + 1))
    }
  }
}

function evidenceOf(family, url, capture, observed, method = 'GET') {
  return {
    id: `${family}-${capture.bytes ? hash(capture.bytes).slice(0, 16) : 'none'}`,
    sha256: hash(capture.bytes),
    bytes: capture.bytes.length,
    capturedAt: capture.finishedAt,
    httpStatus: capture.status,
    request: { method, url, identity: queryIdentity(url) },
    observed,
  }
}

function observedMeta(family, doc) {
  const observed = {}
  const put = (pointer, value) => { if (value !== undefined) observed[pointer] = value }
  put('/tft_set', doc?.tft_set)
  put('/queue_id', doc?.queue_id)
  if (family === 'metatft-pool') {
    put('/cluster_id', doc?.cluster_id)
    put('/results/data/tft_set', doc?.results?.data?.tft_set)
    put('/results/data/cluster_id', doc?.results?.data?.cluster_id)
    for (const [id, row] of Object.entries(doc?.results?.data?.cluster_details ?? {})) {
      put(`/results/data/cluster_details/${id}/Cluster`, row?.Cluster)
    }
  }
  if (family === 'metatft-stats') {
    put('/cluster_id', doc?.cluster_id)
    put('/resolved_patch', doc?.resolved_patch)
    ;(doc?.results ?? []).forEach((row, index) => put(`/results/${index}/cluster`, row?.cluster))
  }
  if (family === 'metatft-units' || family === 'metatft-items') {
    put('/resolved_patch', doc?.resolved_patch)
    const field = family === 'metatft-units' ? 'unit' : 'itemName'
    ;(doc?.results ?? []).forEach((row, index) => put(`/results/${index}/${field}`, row?.[field]))
  }
  if (family === 'metatft-detail') {
    put('/cluster_id', doc?.cluster_id)
    put('/results/cluster', doc?.results?.cluster)
    ;(doc?.results?.itemNames ?? []).forEach((row, index) => {
      put(`/results/itemNames/${index}/itemNames`, row?.itemNames)
      ;(row?.units ?? []).forEach((unit, unitIndex) => put(`/results/itemNames/${index}/units/${unitIndex}/units`, unit?.units))
    })
  }
  if (family === 'metatft-ranking') {
    put('/tier_list_set', doc?.tier_list_set)
    put('/rankingSet', doc?.rankingSet)
    ;(doc?.content?.content?.tierList ?? []).forEach((group, groupIndex) => {
      ;(group?.content ?? []).forEach((item, itemIndex) => put(`/content/content/tierList/${groupIndex}/content/${itemIndex}/id`, item?.id))
    })
  }
  if (family === 'lookup') {
    const metadata = doc?._metadata ?? {}
    for (const key of ['set', 'patch', 'release', 'manifest', 'coreHash', 'seededFrom']) {
      put(`/_metadata/${key}`, metadata[key])
    }
  }
  return observed
}

function metaObservedFor(family, doc) {
  return observedMeta(family, doc)
}

function assess(family, captures, converterFacts, relatedSources) {
  return assessSourceEligibility({ family, captures, converterFacts, ...(relatedSources ? { relatedSources } : {}) })
}

function compRefs(comp) {
  if (Array.isArray(comp?.sourceMeta?.patchRef) && comp.sourceMeta.patchRef.length) return comp.sourceMeta.patchRef
  const id = String(comp?.compId ?? '')
  if (id.startsWith('opgg_')) return ['opgg-stats']
  if (id.startsWith('datatft_')) return ['datatft-list', 'datatft-guide', 'datatft-positions']
  return ['metatft-pool', 'metatft-stats']
}

function detailRefs(detail, compId) {
  if (Array.isArray(detail?.sourceMeta?.patchRef) && detail.sourceMeta.patchRef.length) return detail.sourceMeta.patchRef
  if (String(compId).startsWith('opgg_')) return ['opgg-detail', 'opgg-build-up']
  if (String(compId).startsWith('datatft_')) return ['datatft-list', 'datatft-guide', 'datatft-positions']
  return ['metatft-detail']
}

function recordsWithLookup(records, defaultRefs) {
  const sourceIds = new Set()
  const rows = {}
  for (const [key, refs] of records) {
    const ids = unique([...(refs?.length ? refs : defaultRefs), 'lookup'])
    rows[key] = ids
    ids.forEach(id => sourceIds.add(id))
  }
  return { sourceIds: [...sourceIds], records: rows }
}

function bindingsFor(docs, comps, details, datatft) {
  const bindings = {
    'api/seasons.json': { sourceIds: [] },
    'api/meta.json': { sourceIds: [] },
    'api/opgg.json': { sourceIds: [] },
    'api/lookups.json': { sourceIds: ['lookup'] },
  }
  bindings['api/comps.json'] = recordsWithLookup(comps.map(comp => [comp.compId, compRefs(comp)]), [])
  bindings['api/units.json'] = recordsWithLookup((docs.units ?? []).map(row => [row.unit, ['metatft-units']]), [])
  bindings['api/items.json'] = recordsWithLookup((docs.items ?? []).map(row => [row.itemName, ['metatft-items']]), [])
  bindings['api/augments.json'] = recordsWithLookup((docs.augmentGroups ?? []).flatMap(group => (group.content ?? []).map(item => [item.id, ['lookup']])), [])
  bindings['api/augmentRanking.json'] = recordsWithLookup((docs.ranking?.groups ?? []).flatMap(group => (group.content ?? []).map(item => [item.id, ['metatft-ranking']])), [])
  bindings['api/unitItems.json'] = recordsWithLookup([
    ...Object.keys(docs.unitItems?.units ?? {}).map(id => [`units:${id}`, ['metatft-detail']]),
    ...Object.keys(docs.unitItems?.itemNames ?? {}).map(id => [`itemNames:${id}`, ['metatft-detail']]),
  ], [])
  const detailRecords = []
  for (const [compId, detail] of details) {
    const refs = detailRefs(detail, compId)
    detailRecords.push([compId, refs])
    for (const facet of DETAIL_FACETS) {
      const value = detail?.[facet]
      if (value === undefined || value === null) continue
      if (Array.isArray(value) && value.length === 0) continue
      if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue
      const facetRefs = Array.isArray(value?.sourceMeta?.patchRef) && value.sourceMeta.patchRef.length ? value.sourceMeta.patchRef : refs
      detailRecords.push([`${compId}#/${facet}`, facetRefs])
    }
  }
  for (const [key, refs] of detailRecords) {
    const compId = key.split('#')[0]
    const file = `api/comps/${compId}.json`
    const ids = unique([...refs, 'lookup'])
    bindings[file] ??= { sourceIds: [], records: {} }
    bindings[file].sourceIds = unique([...bindings[file].sourceIds, ...ids])
    bindings[file].records[key] = ids
  }
  if (datatft) {
    const rows = []
    for (const compId of Object.keys(datatft.guides ?? {})) rows.push([compId, ['datatft-list', 'datatft-guide']])
    for (const comp of datatft.extraComps ?? []) rows.push([comp.compId, ['datatft-list', 'datatft-guide', 'datatft-positions']])
    bindings['api/datatft.json'] = recordsWithLookup(rows, [])
  }
  return bindings
}

// 资格派生会替换 meta.eligibility。草稿与定稿分开编码，定稿字节同时用于摘要和落盘。
export function encodeSnapshotDocuments(documents) {
  const buffers = new Map()
  const files = []
  for (const [name, doc] of documents) {
    const bytes = Buffer.from(JSON.stringify(doc))
    buffers.set(name, bytes)
    files.push({ path: `api/${name}`, size: bytes.length, sha256: hash(bytes) })
  }
  return { buffers, files }
}

function snapshotInput(manifest, documents, buffers) {
  const fileFacts = {}
  for (const [name, bytes] of buffers) fileFacts[`api/${name}`] = { size: bytes.length, sha256: hash(bytes) }
  return { manifest, documents: Object.fromEntries([...documents].map(([name, doc]) => [`api/${name}`, doc])), fileFacts }
}

// Draft and final documents differ by the summary itself. Never use the result
// of validating a guessed summary to overwrite a contradictory declaration.
// Acquisition families whose captures are mandatory for a publishable candidate. Optional
// families (catalog/detail/ranking/opgg/datatft) may legitimately come back none or partial and
// are reported rather than fatal, so a missing optional upstream never blocks the snapshot.
const ACQUISITION_REQUIRED_FAMILIES = ['metatft-pool', 'metatft-stats', 'metatft-units', 'metatft-items']

// The publish-side validator caps manifest.json at 1 MiB, while a family such as
// metatft-detail inlines one observed-digest map per captured document. Keep the full audit
// rows in meta.json (a document) and put pointer-only evidence in the manifest so the gate
// still sees every family's state/captureComplete/issues without the payload.
function compactAcquisitionEvidence(evidence) {
  if (!Array.isArray(evidence)) return evidence
  return evidence.map(item => item && typeof item === 'object'
    ? { id: item.id, bytes: item.bytes, capturedAt: item.capturedAt, httpStatus: item.httpStatus }
    : item)
}

function compactAcquisition(rows) {
  return rows.map(row => ({ ...row, evidence: compactAcquisitionEvidence(row.evidence) }))
}

export async function finalizeSnapshotEligibility(manifest, documents, acquisition = []) {
  const { deriveSnapshotEligibility } = await import('../shared/snapshot-eligibility.mjs')
  // 19c acquisition gate: rejected families, or a mandatory family without a complete capture,
  // fail with the same EligibilityError contract the eligibility gate already uses.
  const blocked = acquisition.filter(row => row.state === 'rejected'
    || (ACQUISITION_REQUIRED_FAMILIES.includes(row.family) && row.captureComplete !== true))
  if (blocked.length) {
    const issues = blocked.flatMap(row => row.issues.length ? row.issues
      : [{ code: 'ACQUISITION_INCOMPLETE', family: row.family, detail: 'mandatory acquisition family has no complete capture' }])
    throw new EligibilityError({ status: 'blocked', coverage: { acquired: 0, total: acquisition.length }, issues })
  }
  manifest.acquisition = compactAcquisition(acquisition)
  const meta = documents.get('meta.json')
  if (meta) meta.acquisition = acquisition
  const draft = encodeSnapshotDocuments(documents)
  manifest.files = draft.files
  const derived = deriveSnapshotEligibility(snapshotInput(manifest, documents, draft.buffers))
  if (derived.status !== 'eligible' || derived.issues.length) throw new EligibilityError(derived)
  const { schemaVersion, policy, status, coverage, sources, bindings } = derived
  manifest.eligibility = { schemaVersion, policy, status, coverage }
  documents.get('meta.json').eligibility = { ...manifest.eligibility, sources, bindings }
  const final = encodeSnapshotDocuments(documents)
  manifest.files = final.files
  assertSnapshotEligibility(snapshotInput(manifest, documents, final.buffers))
  return final.buffers
}

export async function collectIcons(lk, { download = get, cdnDir = path.join(ROOT, 'android/assets/cdn/file/metatft'), wait = sleep, log = console.log } = {}) {
  let downloaded = 0, failed = 0
  const tasks = []
  for (const [cat, records] of [['champions', lk.units], ['items', lk.items], ['traits', lk.traits], ['augments', lk.augments]]) {
    for (const record of records) {
      const canonical = record.apiName.toLowerCase()
      const original = path.join(cdnDir, cat, `${canonical}.png`)
      const exists = await fs.stat(original).then(s => s.size > 100).catch(() => false)
      const name = exists || cat === 'champions' ? canonical : String(record.icon ?? '').split('/').at(-1).replace(/\.(?:tex|png).*$/i, '').toLowerCase()
      if (!name || !/^[a-z0-9_-]+$/.test(name)) continue
      const file = path.join(cdnDir, cat, `${name}.png`)
      record.localIcon = `/cdn/file/metatft/${cat}/${name}.png`
      tasks.push(async () => {
        try { if ((await fs.stat(file)).size > 100) return } catch {}
        try {
          const data = await download(`https://cdn.metatft.com/file/metatft/${cat}/${name}.png`, true)
          if (data.length < 100 || !(data[0] === 0x89 && data[1] === 0x50)) throw new Error('Invalid PNG')
          await atomic(file, data)
          downloaded++
        } catch { failed++ }
        await wait(80)
      })
    }
  }
  const work = async () => { for (;;) { const task = tasks.shift(); if (!task) return; await task() } }
  await Promise.all([work(), work(), work()])
  log(`Icons: ${downloaded} downloaded, ${failed} unresolved`)
  return { downloaded, failed }
}

// 定时发布只认实际落盘的包，不能仅凭生成时的内存对象切换 current。
export async function publishVerifiedSnapshot(dataDir, manifest, lookupEvidenceRoot) {
  const { version } = manifest
  if (typeof version !== 'string' || !SNAPSHOT_LIMITS.version.test(version)) throw new Error('Invalid snapshot version')
  const target = `snapshots/${version}`
  const root = path.join(dataDir, target)
  const result = await verifySnapshotAt({ root, layout: 'snapshot', lookupEvidenceRoot })
  if (result.status !== 'eligible') throw new EligibilityError(result)
  if (result.recalc.status !== 'verified' || !result.bundle?.checked
    || result.version !== version || result.manifest.bundle.sha256 !== manifest.bundle.sha256) {
    throw new EligibilityError({ issues: [{ code: 'CONTENT_BINDING_MISMATCH', path: 'manifest/bundle' }] })
  }
  const next = path.join(dataDir, `current.${crypto.randomUUID()}.next`)
  await fs.symlink(target, next)
  try {
    await fs.rename(next, path.join(dataDir, 'current'))
  } catch (error) {
    await fs.unlink(next)
    throw error
  }
}

export async function runScrape(options = {}) {
  const root = options.root ?? ROOT
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  const log = options.log ?? console.log
  const icons = options.icons ?? true
  const retries = options.retries ?? 2
  const zipImpl = options.zipImpl ?? ((cwd) => execFileSync('zip', ['-q', '-r', '-9', 'data.zip', 'api'], { cwd }))
  const dataDir = path.join(root, 'data')
  const stateFile = path.join(dataDir, 'scrape-status.json')
  const started = Date.now()
  const warnings = []
  const fetchedAt = stamp(now)

  await fs.mkdir(dataDir, { recursive: true })
  await atomic(stateFile, { running: true, startedAt: iso(started), set: SET })

  try {
    const modelSha = await shaFile(fileURLToPath(new URL('./model.mjs', import.meta.url)))
    const augmentSha = await shaFile(fileURLToPath(new URL('./augment-ranking.mjs', import.meta.url)))
    const opggSha = await shaFile(fileURLToPath(new URL('./opgg.mjs', import.meta.url)))
    const datatftSha = await shaFile(fileURLToPath(new URL('./datatft-apply.mjs', import.meta.url)))
    const modelConverter = [{ id: 'server/model.mjs', version: 't37', sha256: modelSha }]
    const augmentConverter = [{ id: 'server/augment-ranking.mjs', version: 't37', sha256: augmentSha }]
    const opggConverter = [{ id: 'server/opgg.mjs', version: 't37', sha256: opggSha }]
    const datatftConverter = [{ id: 'server/datatft-apply.mjs', version: 't37', sha256: datatftSha }]

    // A missing/broken seal fails here, before any transform or network fallback.
    const lookupEvidenceRoot = options.lookupEvidenceRoot ?? process.env.KIMI_LOOKUP_EVIDENCE_ROOT ?? path.join(dataDir, 'lookup-evidence')
    const checkedLookup = crossCheckLookup(await loadLookupEvidence(lookupEvidenceRoot))
    // 冻结资格口径（lookup-cross-check / snapshot-eligibility）只封存并验证 DataTFT 19.1c 四表；
    // 用户已确认 DataTFT 阵容榜单真实版本为 19.1c，按来源真实版本记录，不冒充 19.2b。
    // 外层仍拒绝其它非当期版本。
    const lookupPatch = checkedLookup.crossCheck.target?.patch
    if (!currentPatch(lookupPatch) && lookupPatch !== '19.1c') {
      throw new EligibilityError({ issues: [{ code: 'PATCH_CONFLICT', path: 'lookup/target/patch' }] })
    }
    const lk = requireSet(checkedLookup.lookup), crossCheck = checkedLookup.crossCheck
    // The declared cross-check must be exactly what the sealed evidence alone recomputes: the
    // document transforms below append comps-level cascades to the live report, so snapshot the
    // evidence-only result here and declare that frozen copy instead of the mutated object.
    const declaredCrossCheck = structuredClone(crossCheck)
    const sources = { lookup: { ...checkedLookup.qualification, converters: checkedLookup.converterFacts, crossCheck: declaredCrossCheck } }
    log(JSON.stringify({ event: 'lookup-cross-check', counts: crossCheck.counts, providers: crossCheck.providers }))

    const poolCapture = await fetchCaptured(POOL_URL, { fetchImpl, retries, now })
    const rawComps = requireSet(poolCapture.doc)
    const poolEvidence = evidenceOf('metatft-pool', POOL_URL, poolCapture, metaObservedFor('metatft-pool', rawComps))
    sources['metatft-pool'] = assess('metatft-pool', [poolEvidence], modelConverter)

    const statsCapture = await fetchCaptured(STATS_URL, { fetchImpl, retries, now })
    const stats = requireSet(statsCapture.doc)
    const statsEvidence = evidenceOf('metatft-stats', STATS_URL, statsCapture, metaObservedFor('metatft-stats', stats))
    sources['metatft-stats'] = assess('metatft-stats', [statsEvidence], modelConverter, sources)
    sources['metatft-catalog'] = assess('metatft-catalog', [], modelConverter)

    const unitsCapture = await fetchCaptured(UNITS_URL, { fetchImpl, retries, now })
    const unitsRaw = requireSet(unitsCapture.doc)
    const unitsEvidence = evidenceOf('metatft-units', UNITS_URL, unitsCapture, metaObservedFor('metatft-units', unitsRaw))
    sources['metatft-units'] = assess('metatft-units', [unitsEvidence], modelConverter, sources)

    const itemsCapture = await fetchCaptured(ITEMS_URL, { fetchImpl, retries, now })
    const itemsRaw = requireSet(itemsCapture.doc)
    const itemsEvidence = evidenceOf('metatft-items', ITEMS_URL, itemsCapture, metaObservedFor('metatft-items', itemsRaw))
    sources['metatft-items'] = assess('metatft-items', [itemsEvidence], modelConverter, sources)

    let rankingCapture = null
    let rankingDoc = null
    try {
      rankingCapture = await captureRanking({ fetchImpl, retries, now })
      rankingDoc = rankingCapture.doc
    } catch (error) {
      warnings.push('Augment ranking fetch failed: ' + error.message)
    }
    const rankingEvidence = rankingCapture
      ? [evidenceOf('metatft-ranking', AUGMENT_RANKING_URL, rankingCapture, metaObservedFor('metatft-ranking', rankingDoc))]
      : []
    sources['metatft-ranking'] = assess('metatft-ranking', rankingEvidence, augmentConverter, sources)

    const approved = filterApprovedInputs({ lookup: lk, crossCheck, pool: rawComps, units: unitsRaw, items: itemsRaw,
      ...(rankingDoc ? { ranking: rankingDoc } : {}) })

    let opgg = null
    try {
      opgg = await collectOpgg({ lookup: lk, crossCheck, fetchImpl, now, timeoutMs: options.opggTimeoutMs, totalMs: options.opggTotalMs })
    } catch (error) {
      warnings.push('OPGG collect failed: ' + error.message)
    }
    // OP.GG 推荐榜当前为 19.1（用户要求在公开参考中如实展示 19.1，不隐藏）；
    // 正式 19.2 快照只收录当期 feed，推荐榜由 public-lineups 独立展示。
    const opggRecommended = opgg?.doc?.sources?.recommended ?? null
    const keepOpggRecommended = !opggRecommended || currentPatch(opggRecommended.sourceMeta?.patch)
    if (opggRecommended && !keepOpggRecommended) {
      const contributed = (opggRecommended.accepted ?? 0)
        + (Array.isArray(opggRecommended.records?.comps) ? opggRecommended.records.comps.length : 0)
        + (Array.isArray(opggRecommended.records?.details) ? opggRecommended.records.details.length : 0)
        + (Array.isArray(opggRecommended.records?.buildUp) ? opggRecommended.records.buildUp.length : 0)
      if (contributed > 0) {
        throw new EligibilityError({ issues: [{ code: 'PATCH_CONFLICT', path: 'opgg/recommended' }] })
      }
      delete opgg.doc.sources.recommended
      if (opgg.doc.counts) opgg.doc.counts.recommended = 0
      warnings.push(`OPGG recommended patch ${opggRecommended.sourceMeta?.patch ?? 'unknown'} is public-only; excluded from snapshot`)
    }
    const opggEligibility = opgg?.eligibility ?? {}
    const opggMap = [['opgg-stats', 'stats'], ['opgg-detail', 'detail'], ['opgg-build-up', 'buildUp'], ['opgg-recommended', 'recommended']]
    for (const [family, key] of opggMap) {
      if (family === 'opgg-recommended' && opggRecommended && !keepOpggRecommended) continue
      sources[family] = opggEligibility[key] ?? assess(family, [], opggConverter)
    }

    let comps = []
    if (sources['metatft-pool'].state === 'verified' && sources['metatft-stats'].state === 'verified') {
      comps = transformComps(approved.pool, stats, lk)
    } else {
      warnings.push('MetaTFT comps withheld: pool/stats not verified')
    }

    const detailCaptures = []
    const rawDetails = new Map()
    for (const comp of comps) {
      const url = DETAIL_URL(comp.clusterId, comp.id)
      try {
        const capture = await fetchCaptured(url, { fetchImpl, retries, now })
        rawDetails.set(comp.compId, capture.doc)
        detailCaptures.push(evidenceOf('metatft-detail', url, capture, metaObservedFor('metatft-detail', capture.doc)))
      } catch (error) {
        throw error
      }
      await sleep(options.detailDelay ?? 1100)
    }
    sources['metatft-detail'] = assess('metatft-detail', detailCaptures, modelConverter, sources)

    const details = new Map()
    if (sources['metatft-detail'].state === 'verified') {
      for (const comp of comps) {
        const raw = rawDetails.get(comp.compId)
        if (!raw) continue
        const accepted = filterApprovedInputs({ lookup: lk, crossCheck, detail: raw, detailId: comp.compId }).detail
        details.set(comp.compId, transformDetail(accepted, comp, lk))
      }
    } else if (detailCaptures.length) {
      warnings.push('MetaTFT details withheld: metatft-detail not verified')
    }

    let applied = null
    try {
      applied = applyDatatft({ comps, details, lk, root })
    } catch (error) {
      warnings.push('dataTFT merge skipped: ' + error.message)
    }
    const datatftEligibility = applied?.eligibility ?? {}
    for (const family of DATATFT_FAMILIES) {
      sources[family] = datatftEligibility[family] ?? assess(family, [], datatftConverter)
    }
    if (applied?.blocked) warnings.push('dataTFT blocked: source families not verified; 0 mutation')

    const units = sources['metatft-units'].state === 'verified' ? transformCatalog(approved.units, lk, 'units') : []
    const items = sources['metatft-items'].state === 'verified' ? transformCatalog(approved.items, lk, 'items') : []

    let ranking
    if (sources['metatft-ranking'].state === 'verified' && rankingDoc) {
      try {
        ranking = transformAugmentRanking(approved.ranking, lk, fetchedAt)
      } catch (error) {
        warnings.push('Augment ranking transform failed: ' + error.message)
        ranking = emptyAugmentRanking()
      }
    } else {
      ranking = emptyAugmentRanking()
    }

    // No _latest lookup, filename-derived CDN URL, or old PBE asset reuse.
    // The sealed dataTFT projection retains only its own source icon fields.
    if (icons) log('Icons: no unbound PBE/CDN fallback; sealed lookup URLs only')

    const unitItems = deriveUnitItems([...details.values()])
    if (opgg) {
      appendOpgg(comps, details, opgg)
      warnings.push(...(opgg.doc.warnings ?? []))
    }
    const deliverable = comps.filter(comp => details.has(comp.compId))
    if (deliverable.length !== comps.length) {
      warnings.push(`Comps without a detail file were withheld: ${comps.length - deliverable.length}`)
      for (const comp of comps) if (!details.has(comp.compId)) details.delete(comp.compId)
    }
    comps = deliverable

    const sourceProvenance = {
      opgg: {
        fetchedAt: opgg?.doc?.fetchedAt ?? fetchedAt,
        counts: opgg?.doc?.counts ?? { comps: 0, details: 0, recommended: 0, stats: 0, unmappedEntities: 0 },
        sources: Object.fromEntries(Object.entries(opgg?.doc?.sources ?? {}).map(([kind, source]) => [kind, {
          status: source.status, accepted: source.accepted, excluded: source.excluded, endpoint: source.endpoint,
          sourceUpdatedAt: source.sourceUpdatedAt, sourceMeta: source.sourceMeta, detailCoverage: source.detailCoverage,
        }])),
      },
    }

    const augmentGroups = ['Silver', 'Gold', 'Prismatic'].map((rarity, index) => ({
      label: ['银色强化', '金色强化', '棱彩强化'][index], color: ['#9a9996', '#b38a35', '#967aaa'][index],
      content: (lk.augments ?? []).filter(a => a.rarity === rarity).map(a => ({ id: a.apiName, type: 'augment' })),
    }))
    const seenAugments = new Set()
    let duplicateAugments = 0
    for (const group of augmentGroups) {
      group.content = group.content.filter(row => {
        if (seenAugments.has(row.id)) { duplicateAugments++; return false }
        seenAugments.add(row.id)
        return true
      })
    }
    if (duplicateAugments) warnings.push(`Duplicate augment rows removed: ${duplicateAugments}`)

    const version = `${new Date(now()).toISOString().replace(/[-:]/g, '').slice(0, 15)}-${rawComps.results?.data?.cluster_id ?? 's19'}`
    const snapshot = path.join(dataDir, 'snapshots', version)

    const datatftDoc = applied ? (() => {
      const doc = { ...applied.doc, extraComps: applied.doc.extraComps ?? applied.doc.extra ?? [] }
      delete doc.extra
      return doc
    })() : null

    const opggDoc = opgg ? {
      ...opgg.doc,
      sources: {
        recommended: opgg.doc.sources?.recommended ?? null,
        stats: opgg.doc.sources?.stats ?? null,
      },
    } : null

    const counts = {
      comps: comps.length, details: details.size,
      units: (lk.units ?? []).filter(u => u.shopUnit).length, unitRecords: (lk.units ?? []).length,
      unitStats: units.length, items: (lk.items ?? []).length, itemStats: items.length,
      traits: (lk.traits ?? []).length, augments: (lk.augments ?? []).length,
    }
    const detailCoverage = summarizeDetailCoverage(details.values())

    // 19c: assess every family's acquisition on the same capture records the eligibility rules
    // consume. Optional families fall back to the sub-module evidence already collected above.
    const acquisitionInputs = [
      ['metatft-pool', [poolEvidence]],
      ['metatft-stats', [statsEvidence]],
      ['metatft-catalog', []],
      ['metatft-units', [unitsEvidence]],
      ['metatft-items', [itemsEvidence]],
      ['metatft-ranking', rankingEvidence],
      ['metatft-detail', detailCaptures],
    ]
    for (const [family, key] of opggMap) {
      if (family === 'opgg-recommended' && opggRecommended && !keepOpggRecommended) continue
      acquisitionInputs.push([family, opggEligibility[key]?.evidence ?? []])
    }
    for (const family of DATATFT_FAMILIES) acquisitionInputs.push([family, datatftEligibility[family]?.evidence ?? []])
    const acquisitions = acquisitionInputs.map(([family, captures]) => assessAcquisition({ family, captures }))
    log(JSON.stringify({ event: 'acquisition', families: acquisitions.map(row => ({ family: row.family, state: row.state })) }))

    const documents = new Map()
    documents.set('seasons.json', wrap([{ season: 'S19', queue: 'RANKED_TFT' }]))
    documents.set('lookups.json', wrap(lk))
    documents.set('comps.json', wrap(comps))
    documents.set('units.json', wrap(units))
    documents.set('items.json', wrap(items))
    documents.set('augments.json', wrap(augmentGroups))
    documents.set('augmentRanking.json', wrap(ranking))
    documents.set('unitItems.json', wrap(unitItems))
    documents.set('opgg.json', wrap(opggDoc ?? {
      schemaVersion: 1, set: SET, fetchedAt, sources: { recommended: null, stats: null },
      counts: { comps: 0, details: 0, recommended: 0, stats: 0, unmappedEntities: 0 }, requests: { count: 0, failures: 0, bytes: 0 }, warnings,
    }))
    if (datatftDoc) documents.set('datatft.json', datatftDoc)
    for (const [compId, detail] of details) documents.set(`comps/${compId}.json`, wrap(detail))

    const bindings = bindingsFor({ units, items, augmentGroups, ranking, unitItems }, comps, details, datatftDoc)
    // t19-F01：文档转换（transformComps/详情/opgg 的 filterApprovedInputs 与 checkSelectedBoard）会把
    // LOOKUP_REFERENCE_UNRESOLVED 追加进 live crossCheck.cascades；而声明面必须是「仅封存原件可复算」的
    // 报告（发布门逐字段 sameValue 复算，复算侧 facts.cascades 恒为 []，见 server/lookup-cross-check.mjs:549），
    // 所以转换期产生的 cascades 不能塞回 crossCheck，否则 crossCheck 与复算结果不等、门会红。
    // 落盘口径：crossCheck 保持 evidence-only；转换期的完整 cascades 单独落 meta.transformCascades，
    // 逐条 clone 冻结，供审计与 t65 之外的对账使用（fields/rows 仍存于 crossCheck，全列表不丢）。
    const transformCascades = crossCheck.cascades.map(entry => structuredClone(entry))
    const meta = {
      set: SET, season: 'S19', queue: 'RANKED_TFT', patch: stats.resolved_patch?.patch ?? null,
      source: 'MetaTFT', fetchedAt, refreshHours: 4,
      augmentRankingAvailable: ranking.isCurrentSet === true,
      augmentRankingReferenceAvailable: ranking.ratedIds > 0,
      augmentRankingSet: ranking.rankingSet,
      sourceProvenance,
      warnings,
      eligibility: { schemaVersion: 1, policy: POLICY, sources, bindings },
    }
    // 落盘位置：finalizeSnapshotEligibility 会用派生值整体替换 meta.eligibility.sources，所以 live 层
    // 不能挂在 sources 下；作为 meta 顶层字段随 meta.json 一起归档（digest 在 finalize 内统一重算）。
    meta.transformCascades = transformCascades
    meta.transformCascadeCount = transformCascades.length
    documents.set('meta.json', meta)

    const manifest = {
      version, set: SET, season: 'S19', queue: 'RANKED_TFT', patch: stats.resolved_patch?.patch ?? null,
      source: 'MetaTFT', fetchedAt, sourceProvenance,
      sourceUpdatedAt: rawComps.updated ? iso(rawComps.updated) : fetchedAt,
      sourceTimeRole: 'source-updated',
      refreshHours: 4, schedule: '00:05,04:05,08:05,12:05,16:05,20:05 Asia/Shanghai',
      transformCascadeCount: transformCascades.length,
      durationSeconds: Math.round((Date.now() - started) / 1000),
      counts, detailCoverage,
      augmentRankingAvailable: ranking.isCurrentSet === true,
      augmentRankingReferenceAvailable: ranking.ratedIds > 0,
      augmentRankingSet: ranking.rankingSet,
      warnings,
      eligibility: { schemaVersion: 1, policy: POLICY },
      files: [],
      bundle: { path: `snapshots/${version}/data.zip`, size: 1, sha256: '0'.repeat(64) },
    }

    const buffers = await finalizeSnapshotEligibility(manifest, documents, acquisitions)

    // Never reuse a previously published directory, even on two runs in the same second.
    await fs.mkdir(path.dirname(snapshot), { recursive: true })
    await fs.mkdir(snapshot)
    await fs.mkdir(path.join(snapshot, 'api', 'comps'), { recursive: true })
    for (const [name, bytes] of buffers) {
      const file = path.join(snapshot, 'api', name)
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, bytes)
    }
    await zipImpl(snapshot)
    const zipBytes = await fs.readFile(path.join(snapshot, 'data.zip'))
    manifest.bundle = { path: `snapshots/${version}/data.zip`, size: zipBytes.length, sha256: hash(zipBytes) }
    const computed = assertSnapshotEligibility(snapshotInput(manifest, documents, buffers))
    await atomic(path.join(snapshot, 'manifest.json'), manifest)

    await publishVerifiedSnapshot(dataDir, manifest, lookupEvidenceRoot)
    await atomic(stateFile, { running: false, ok: true, ...manifest, files: undefined, bundle: undefined })
    const saved = (await fs.readdir(path.join(dataDir, 'snapshots'))).sort().reverse()
    for (const old of saved.slice(4)) await fs.rm(path.join(dataDir, 'snapshots', old), { recursive: true, force: true })
    log(JSON.stringify({ version, counts: manifest.counts, detailCoverage: manifest.detailCoverage, durationSeconds: manifest.durationSeconds, zipBytes: zipBytes.length, warnings }, null, 2))
    return { version, manifest, status: computed.status, coverage: computed.coverage, issues: computed.issues, acquisition: acquisitions, snapshot, documents }
  } catch (error) {
    await atomic(stateFile, {
      running: false, ok: false, set: SET, failedAt: stamp(now),
      error: error.message, code: error.code ?? null,
      issues: error.issues ?? error.eligibility?.issues ?? null,
      durationSeconds: Math.round((Date.now() - started) / 1000),
    })
    throw error
  }
}

async function captureRanking(options) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const capture = await fetchCaptured(AUGMENT_RANKING_URL, options)
    const doc = capture.doc
    if (doc?.tft_set === SET && doc.tier_list_set === SET && [1100, '1100'].includes(doc.queue_id)
      && (doc.patch == null || typeof doc.patch === 'string') && cleanIdentity(doc, doc.patch ?? null)) return capture
  }
  throw new Error('RANKING_SOURCE_REJECTED')
}

// 公开榜单、强化来源与正式包分别落盘。单源通过不能授予整包资格。
export async function refreshSources(options = {}) {
  const { root = ROOT, fetchImpl = fetch, now = Date.now, rankings = readDataTft } = options
  const dir = path.join(root, 'data')
  const rejected = []
  const cooldown = path.join(dir, 'datatft-retry.json')
  let datatft = { until: 0, failures: 0 }
  async function guardedRankings() {
    try {
      const saved = JSON.parse(await fs.readFile(cooldown, 'utf8'))
      if (!Number.isSafeInteger(saved.until) || !Number.isSafeInteger(saved.failures)) throw new Error('INVALID_STATE')
      datatft = { until: saved.until, failures: saved.failures, code: [403,429,42000].includes(saved.code) ? saved.code : null }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (datatft.until > now()) throw new Error('COOLDOWN')
    try {
      const group = await rankings()
      if (!publicGroup(group) || group.source !== 'datatft') throw new Error('INVALID_GROUP')
      datatft = { until: 0, failures: 0 }
      await atomic(cooldown, datatft)
      return group
    } catch (error) {
      const failures = Math.min(datatft.failures + 1, 4)
      const code = [403, 429, 42000].includes(error.code) ? error.code : null
      const wait = error.retryAfter
      const specified = /^\d+$/.test(wait) ? now() + Number(wait) * 1000 : Date.parse(wait)
      const until = Math.max(now() + Math.min(24, 4 * 2 ** (failures - 1)) * 3600000,
        Number.isSafeInteger(specified) ? specified : 0)
      datatft = { code, until, failures }
      await atomic(cooldown, datatft)
      throw error
    }
  }
  const collect = publicLineups(fetchImpl, now, guardedRankings, (kind, reason) => rejected.push({ kind, reason }), { scheduled: true })
  const [groups, ranking] = await Promise.all([
    collect().then(rows => rows.filter(publicGroup)),
    captureRanking({ fetchImpl, now, retries: 1 }).then(async capture => {
      const family = 'metatft-ranking'
      const evidence = evidenceOf(family, AUGMENT_RANKING_URL, capture, observedMeta(family, capture.doc))
      const converter = { id: 'server/augment-ranking.mjs', version: 't37', sha256: await shaFile(fileURLToPath(new URL('./augment-ranking.mjs', import.meta.url))) }
      const result = assess(family, [evidence], [converter])
      if (result.state !== 'verified') throw new Error('RANKING_SOURCE_REJECTED')
      return { evidence, doc: capture.doc }
    }).catch(error => {
      rejected.push({ kind: 'metatft-ranking', reason: error.message === 'RANKING_SOURCE_REJECTED' ? 'INVALID_SOURCE' : 'UNAVAILABLE' })
      return null
    }),
  ])
  const accepted = []
  for (const group of groups) {
    if (byteLength([...accepted, group]) <= 1024 * 1024) accepted.push(group)
    else rejected.push({ kind: group.kind ?? group.source, reason: 'SIZE_LIMIT' })
  }
  await atomic(path.join(dir, 'public-lineups.json'), accepted)
  await atomic(path.join(dir, 'ranking-source.json'), ranking ?? { available: false })
  const report = {
    at: stamp(now), rejected, datatft, ranking: ranking?.evidence.sha256 ?? null,
    groups: accepted.map(({ source, kind, patch, revision, entries }) => ({ source, kind, patch, revision, count: entries.length })),
    snapshot: 'blocked',
  }
  try {
    const result = await runScrape(options)
    report.snapshot = result.status
    report.version = result.version
  } catch (error) {
    report.snapshotError = error.code ?? error.name
    report.snapshotIssue = error.issues?.[0]?.code ?? (error.path?.endsWith('/lookup-evidence.json') ? 'LOOKUP_EVIDENCE_MISSING' : 'SNAPSHOT_FAILED')
  }
  await atomic(path.join(dir, 'source-status.json'), report)
  return report
}

async function main() {
  if (process.argv[2] !== '--refresh-sources') return runScrape()
  const report = await refreshSources()
  console.log(JSON.stringify(report))
  if (report.snapshot !== 'eligible') process.exitCode = report.groups.length ? 2 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch(e => {
  console.error(e.stack)
  process.exitCode = 1
})
