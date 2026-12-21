// T29 / s19-live-crosscheck-v2. Browser-safe pure rules: no imports, I/O, hashing or clock.
// SHA/size facts and identity projections MUST originate in the adapter's same bytes.
export const SOURCE_RULES = Object.freeze({
  lookup: 'lookup-crosscheck-v1',
  'metatft-pool': 'metatft-pool-1100-v1',
  'metatft-stats': 'metatft-stats-1100-v1',
  'metatft-catalog': 'metatft-catalog-unproven-v1',
  'metatft-units': 'metatft-units-1100-v1',
  'metatft-items': 'metatft-items-1100-v1',
  'metatft-detail': 'metatft-detail-1100-v1',
  'metatft-ranking': 'metatft-ranking-1100-v1',
  'opgg-stats': 'opgg-stats-ranked-all-v1',
  'opgg-detail': 'opgg-detail-generation-v1',
  'opgg-build-up': 'opgg-build-up-generation-v1',
  'opgg-recommended': 'opgg-recommended-unproven-v1',
  'datatft-list': 'datatft-list-unproven-v1',
  'datatft-guide': 'datatft-guide-unproven-v1',
  'datatft-positions': 'datatft-positions-unproven-v1',
})
const POLICY = 's19-live-crosscheck-v2'
const HEX = /^[a-f0-9]{64}$/
const CORE = ['seasons', 'lookups', 'comps', 'units', 'items', 'augments', 'unitItems', 'meta'].map(x => `api/${x}.json`)
const FIXED = [...CORE, 'api/augmentRanking.json', 'api/opgg.json', 'api/datatft.json']
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const text = x => typeof x === 'string' && x.length > 0
const integer = x => Number.isSafeInteger(x) && x > 0
const escape = x => String(x).replace(/~/g, '~0').replace(/\//g, '~1')
const clone = x => Array.isArray(x) ? x.map(clone) : object(x) ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, clone(v)])) : x
const canonical = x => JSON.stringify(Array.isArray(x) ? x.map(x => JSON.parse(canonical(x) ?? 'null')) : object(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, JSON.parse(canonical(x[k]) ?? 'null')])) : x)
const equal = (a, b) => canonical(a) === canonical(b)
const unique = xs => [...new Set(xs)]
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x))
const issue = (issues, code, path, recordId) => {
  const row = { code, ...(path !== undefined ? { path } : {}), ...(recordId !== undefined ? { recordId } : {}) }
  if (!issues.some(x => equal(x, row))) issues.push(row)
}
function leaves(value, path, visit) {
  if (object(value) || Array.isArray(value)) for (const [k, v] of Object.entries(value)) leaves(v, `${path}/${escape(k)}`, visit)
  else visit(value, path)
}
function at(e, pointer) {
  const observed = e?.observed
  if (!object(observed)) return undefined
  if (own(observed, pointer)) return observed[pointer]
  for (const [prefix, value] of Object.entries(observed)) if (pointer.startsWith(`${prefix}/`)) {
    let v = value
    for (const part of pointer.slice(prefix.length + 1).split('/')) {
      const key = part.replace(/~1/g, '/').replace(/~0/g, '~')
      if (v === null || typeof v !== 'object' || !own(v, key)
        || Array.isArray(v) && (!/^(?:0|[1-9][0-9]*)$/.test(key) || Number(key) >= v.length)) { v = undefined; break }
      v = v[key]
    }
    if (v !== undefined) return v
  }
  return undefined
}
function projected(e, pattern) {
  const rows = []
  if (!object(e?.observed)) return rows
  for (const [p, v] of Object.entries(e.observed)) leaves(v, p, (value, pointer) => {
    if (pattern.test(pointer)) rows.push([pointer, value])
  })
  return rows
}
const ranked = v => v === 1100 || v === '1100'
const numericId = v => (typeof v === 'string' && /^\d+$/.test(v)) || (Number.isSafeInteger(v) && v >= 0)
const pbeValue = v => typeof v === 'string' && /(?:^|[._/-])pbe(?:$|[._/-])/i.test(v)
// 仅作额外拒绝条件，不能据此授予正式资格或补写子版本。
export const currentPatch = value => value === '19.2' || value === '19.2b'

const feedIdentity = new Set(['patch', 'release', 'seededFrom', 'queue', 'queue_id', 'channel', 'compId', 'version', 'currentPatch', 'set', 'tft_set', 'season', 'url'])
export function feedConflict(value) {
  const pending = [[value, false]]
  while (pending.length) {
    const [node, requestIdentity] = pending.pop()
    if (!node || typeof node !== 'object') continue
    for (const [key, item] of Object.entries(node)) {
      if (feedIdentity.has(key) && typeof item === 'string'
        && /_latest|(?:^|[\s./_?&=-])pbe(?:$|[\s./_?&=-])/i.test(item)) return 'SOURCE_PBE'
      if ((key === 'patch' || key === 'currentPatch') && !currentPatch(item)
        && !(requestIdentity && key === 'patch' && item === 'current')) return 'PATCH_CONFLICT'
      if (key === 'patchInfo' && item && ((item.base != null && item.base !== '19.2')
        || (item.sub != null && item.sub !== 'b'))) return 'PATCH_CONFLICT'
      if (key === 'b_patch_version' && item != null && item !== '' && item !== 'b') return 'PATCH_CONFLICT'
      if ((key === 'version' || key === 'release' || key === 'seededFrom') && typeof item === 'string'
        && /^(?:rls-)?19\./.test(item) && !/^(?:rls-)?19\.2b?(?:\.|$)/.test(item)) return 'PATCH_CONFLICT'
      if (item && typeof item === 'object') pending.push([item, key === 'identity'])
    }
  }
  return null
}

function identityIssues(value, pointer, issues) {
  const key = pointer.split('/').at(-1)
  if (['set', 'tft_set', 'rankingSet', 'tier_list_set', 'catalogSet', 'season'].includes(key)) {
    if (value === null) issue(issues, 'SOURCE_UNKNOWN', pointer)
    else if (![19, 'TFTSet19', 'S19'].includes(value) && value !== 'Unknown') issue(issues, 'SOURCE_NON_S19', pointer)
  }
  if (['queue', 'queue_id', 'channel', 'patch', 'release', 'seededFrom', 'compId'].includes(key) && pbeValue(value)) issue(issues, 'SOURCE_PBE', pointer)
  if (['patch', 'release'].includes(key) && typeof value === 'string') {
    const m = value.match(/^(?:rls-)?(\d+)\./)
    if (m && m[1] !== '19') issue(issues, 'SOURCE_NON_S19', pointer)
  }
  if (key === 'compId' && typeof value === 'string') {
    const m = value.match(/^comp_(\d+)_/)
    if (m && m[1] !== '19') issue(issues, 'SOURCE_NON_S19', pointer)
  }
}
function safeUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const u = new URL(value)
    if (u.protocol !== 'https:' || u.username || u['pass' + 'word'] || u.hash || !u.hostname.includes('.') || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[)/i.test(u.hostname)) return null
    for (const key of u.searchParams.keys()) if (/token|secret|pass(?:word)|cookie|authorization|signature|proxy|api.?key/i.test(key)) return null
    return u
  } catch { return null }
}
function allowedPointer(family, p) {
  if (typeof p !== 'string' || !/^\/(?:[^~]|~[01])+$/.test(p)) return false
  if (family === 'lookup') return /^\/_metadata\/(set|patch|release|manifest|coreHash|seededFrom)$/.test(p)
  if (family.startsWith('metatft-')) return /^\/(tft_set|queue_id|cluster_id|resolved_patch|patch|tier_list_set|rankingSet)$/.test(p)
    || /^\/results\/data\/(tft_set|cluster_id)$/.test(p)
    || /^\/results\/data\/cluster_details\/\d+\/Cluster$/.test(p)
    || /^\/results\/\d+\/(cluster|unit|itemName)$/.test(p)
    || p === '/results/cluster'
    || /^\/content\/content\/tierList\/\d+\/content\/\d+\/id$/.test(p)
    || /^\/results\/itemNames\/\d+\/(itemNames|units\/\d+\/units)$/.test(p)
  if (family.startsWith('opgg-')) return /^\/metadata\/(generation|active)(?:\/(set|patch|artifactVersion|runId|revision|archived|population(?:\/(scope|tiers|phase))?))?$/.test(p)
    || /^\/data(?:\/\d+)?\/id$/.test(p) || /^\/(set|patch|revision|channel|deckId|population|generation|active)$/.test(p)
  if (family.startsWith('datatft-')) return /^\/(season|version|patch|queue|channel|id|revision)$/.test(p)
  return false
}
function checkEvidence(e, family, issues) {
  if (!object(e)) { issue(issues, 'ELIGIBILITY_INVALID', '/evidence'); return }
  if (!text(e.id) || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(e.id) || !HEX.test(e.sha256 ?? '') || !integer(e.bytes) || typeof e.capturedAt !== 'string'
    || !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(e.capturedAt)
    || !Number.isInteger(e.httpStatus) || e.httpStatus < 100 || e.httpStatus > 599) issue(issues, 'ELIGIBILITY_INVALID', '/evidence')
  const u = safeUrl(e.request?.url)
  if (!u || !['GET', 'POST'].includes(e.request?.method) || !object(e.request?.identity)) issue(issues, 'ELIGIBILITY_INVALID', '/evidence/request')
  else {
    // Public identity is the actual query, not caller-invented request labels.
    const query = Object.fromEntries(u.searchParams)
    if ([...u.searchParams.keys()].some(k => u.searchParams.getAll(k).length !== 1) || !equal(query, e.request.identity)) issue(issues, 'SOURCE_BINDING_MISMATCH', '/evidence/request/identity')
  }
  if (family === 'cross-check') {
    if (!object(e.observed) || Object.keys(e.observed).some(p => !xcPointer(p))) issue(issues, 'ELIGIBILITY_INVALID', '/evidence/observed')
    return
  }
  if (!object(e.observed) || !Object.keys(e.observed).length) { issue(issues, 'SOURCE_UNKNOWN', '/evidence/observed'); return }
  for (const [p, v] of Object.entries(e.observed)) {
    if (!allowedPointer(family, p)) issue(issues, 'ELIGIBILITY_INVALID', p)
    if (p === '/resolved_patch' && (!object(v) || Object.keys(v).some(k => !['patch', 'b_patch_version'].includes(k)))) issue(issues, 'ELIGIBILITY_INVALID', p)
    // A repeated ancestor/descendant projection cannot disagree about raw JSON.
    for (const [q, w] of Object.entries(e.observed)) if (p !== q && p.startsWith(`${q}/`) && !equal(at({ observed: { [q]: w } }, p), v)) issue(issues, 'SOURCE_BINDING_MISMATCH', p)
    leaves(v, p, (value, pointer) => {
      if (!allowedPointer(family, pointer) && !/^\/resolved_patch\/(patch|b_patch_version)$/.test(pointer)
        && !/^\/metadata\/(generation|active)\/population\/tiers\/\d+$/.test(pointer)) issue(issues, 'ELIGIBILITY_INVALID', pointer)
      if (value !== null && !['string', 'boolean', 'number'].includes(typeof value)) issue(issues, 'ELIGIBILITY_INVALID', pointer)
      identityIssues(value, pointer, issues)
    })
  }
}
function convertersChecked(converters, issues) {
  if (!Array.isArray(converters) || !converters.length) { issue(issues, 'SOURCE_UNKNOWN', '/converters'); return [] }
  const seen = new Set()
  for (const c of converters) {
    if (!object(c) || !text(c.id) || !text(c.version) || !HEX.test(c.sha256 ?? '') || seen.has(`${c.id}\0${c.version}`)) issue(issues, 'ELIGIBILITY_INVALID', '/converters')
    seen.add(`${c?.id}\0${c?.version}`)
  }
  return clone(converters)
}
function patchFrom(evidence, issues) {
  const candidates = []
  for (const e of evidence) for (const pointer of ['/resolved_patch', '/patch', '/_metadata/patch', '/metadata/generation/patch', '/generation/patch']) {
    const raw = at(e, pointer)
    let base = null, sub = null
    if (typeof raw === 'string') {
      const m = raw.match(/^(19\.\d+)([abc])?$/)
      if (m) { base = m[1]; sub = m[2] ?? null }
    } else if (object(raw) && typeof raw.patch === 'string') {
      const m = raw.patch.match(/^(19\.\d+)([abc])?$/)
      if (m) {
        base = m[1]; sub = m[2] ?? null
        if (raw.b_patch_version === 'a' || raw.b_patch_version === 'b' || raw.b_patch_version === 'c') {
          if (sub !== null && sub !== raw.b_patch_version) issue(issues, 'PATCH_CONFLICT', pointer)
          sub = raw.b_patch_version
        } else if (own(raw, 'b_patch_version') && raw.b_patch_version !== null && raw.b_patch_version !== '') issue(issues, 'SOURCE_UNKNOWN', `${pointer}/b_patch_version`)
      }
    }
    if (base !== null) candidates.push({ base, sub, basis: { evidenceId: e.id, pointer } })
  }
  const bases = unique(candidates.map(x => x.base)), subs = unique(candidates.map(x => x.sub).filter(x => x !== null))
  if (bases.length > 1 || subs.length > 1) issue(issues, 'PATCH_CONFLICT', '/patchInfo')
  const basis = candidates.map(x => x.basis)
  if (issues.some(x => x.code === 'PATCH_CONFLICT')) return { status: 'conflict', base: null, sub: null, basis }
  if (!candidates.length) return { status: 'unknown', base: null, sub: null, basis: [] }
  return { status: subs.length ? 'exact' : 'base-only', base: bases[0], sub: subs[0] ?? null, basis }
}
export function formatPatchLabel(info) {
  if (info?.status === 'conflict') return '补丁冲突'
  if (!/^19\.\d+$/.test(info?.base ?? '')) return '补丁未披露'
  if (info.status === 'exact' && ['a', 'b', 'c'].includes(info.sub)) return `${info.base}${info.sub}`
  if (info.status === 'base-only' && info.sub === null) return `${info.base} · 子版本未披露`
  return '补丁未披露'
}
// ------------------------------------------------------------------ t74 抓取资格（19c）

// s19-acquisition-v1：本文件的 assessAcquisition 与 android/src/com/kimi/tft/SnapshotEligibility.assessAcquisition
// 逐行镜像。只吃 evidence 与来源自证指针，不读 crossCheckFacts、不判表完整度，也不改 assessSourceEligibility 的
// state：抓取完成 ≠ 快照合格，数据完整性/交叉核对/构建验收各自独立判定。规则细节见设计 §1.2。
const ACQUISITION_RULE = 's19-acquisition-v1'
const ACQ_SET_POINTERS = ['/tft_set', '/set', '/_season', '/season', '/rankingSet', '/tier_list_set', '/catalogSet', '/_metadata/set', '/metadata/generation/set']
const acquisitionSetObserved = e => ACQ_SET_POINTERS.some(p => [19, 'TFTSet19', 'S19'].includes(at(e, p)))
const acquisitionBasis = (kind, evidenceId, pointer) => ({ kind, evidenceId: evidenceId ?? null, pointer })
const acquisitionIssues = issues => xcIssueSort(issues).map(x => ({ ...x }))
// 「当前」必须可指认到具体证据字段，不能是调用方声称的 latest：metatft 的 patch=current 是抓取自身 resolved
// patch 的已登记别名，opgg 的 active==generation 是来源自证的当前代次。
function acquisitionCurrentBasis(e, family, setObserved) {
  const basis = []
  const identity = object(e?.request?.identity) ? e.request.identity : {}
  if (family.startsWith('metatft-') && setObserved && identity.patch === 'current' && ranked(at(e, '/queue_id'))) basis.push(acquisitionBasis('source-current', e.id, '/request/identity/patch'))
  if (family.startsWith('opgg-') && setObserved) {
    const generation = at(e, '/metadata/generation'), active = at(e, '/metadata/active')
    if (object(generation) && object(active) && active.archived === false && ['set', 'patch', 'artifactVersion', 'runId'].every(k => equal(active[k], generation[k]))) basis.push(acquisitionBasis('source-current', e.id, '/metadata/active'))
  }
  return basis
}
function acquisitionResult({ family, issues, complete, target, setConfirmed, state, patch, basis, evidence }) {
  return {
    family: family ?? '',
    ruleId: ACQUISITION_RULE,
    state,
    captureComplete: complete,
    targetDataFetchComplete: target,
    setConfirmed,
    version: { status: patch.status, base: patch.base ?? null, sub: patch.sub ?? null },
    basis,
    issues: acquisitionIssues(issues),
    evidence,
  }
}
export function assessAcquisition(input) {
  const raw = []
  if (!object(input)) {
    issue(raw, 'ELIGIBILITY_INVALID', '/input')
    return acquisitionResult({ family: '', issues: raw, complete: false, target: false, setConfirmed: false, state: 'rejected', patch: { status: 'unknown', base: null, sub: null }, basis: [], evidence: [] })
  }
  const family = typeof input?.family === 'string' ? input.family : ''
  const captures = Array.isArray(input?.captures) ? input.captures : []
  const evidence = [], currentBasis = []
  let complete = true, setConfirmed = false
  if (!captures.length) { complete = false; issue(raw, 'ACQUISITION_INCOMPLETE', '/evidence') }
  for (const capture of captures) {
    const before = raw.length
    checkEvidence(capture, family, raw)
    const invalid = raw.slice(before).some(x => x.code === 'ELIGIBILITY_INVALID' || x.code === 'SOURCE_BINDING_MISMATCH')
    const observed = object(capture?.observed) ? capture.observed : null
    const hasObserved = !!observed && Object.keys(observed).length > 0
    const ok200 = Number.isInteger(capture?.httpStatus) && capture.httpStatus === 200
    const id = text(capture?.id) ? capture.id : null
    // 不完整/失败的抓取不能记成功：非 200、缺体、绑定与请求不符都退回「未取得」。
    if (invalid || !hasObserved || !ok200) { complete = false; issue(raw, 'ACQUISITION_INCOMPLETE', `/evidence/${escape(id ?? '')}`) }
    evidence.push(JSON.parse(canonical(capture)))
    if (hasObserved && acquisitionSetObserved(capture)) setConfirmed = true
    currentBasis.push(...acquisitionCurrentBasis(capture, family, hasObserved))
  }
  const hasPbe = raw.some(x => x.code === 'SOURCE_PBE'), hasLive = evidence.some(e => ranked(at(e, '/queue_id')))
  if (hasPbe && hasLive) issue(raw, 'SOURCE_MIXED', '/evidence')
  const patch = patchFrom(evidence, raw)
  const merged = []
  if (patch.status === 'exact' && patch.base === '19.1' && patch.sub === 'c') for (const x of patch.basis) merged.push(acquisitionBasis('explicit-baseline', x.evidenceId, x.pointer))
  merged.push(...currentBasis)
  const basis = merged.filter((x, i, xs) => xs.findIndex(y => equal(y, x)) === i)
  const rejected = raw.some(x => ['SOURCE_PBE', 'SOURCE_NON_S19', 'SOURCE_MIXED', 'PATCH_CONFLICT', 'ELIGIBILITY_INVALID', 'SOURCE_BINDING_MISMATCH'].includes(x.code))
  const versionOk = basis.length > 0
  if (complete && !rejected && !setConfirmed) issue(raw, 'ACQUISITION_SET_UNCONFIRMED', '/set')
  if (complete && !rejected && !versionOk) issue(raw, 'ACQUISITION_VERSION_UNKNOWN', '/version')
  const target = complete && !rejected && setConfirmed && versionOk
  const state = rejected ? 'rejected' : !complete ? 'none' : target ? 'complete' : 'partial'
  return acquisitionResult({ family, issues: raw, complete, target, setConfirmed, state, patch, basis, evidence })
}

const poolIds = e => projected(e, /^\/results\/data\/cluster_details\/\d+\/Cluster$/).map(([p, v]) => [p.split('/')[4], v])
function sourceEvidence(s, family) {
  if (s?.state !== 'verified' || s.family !== family || s.ruleId !== SOURCE_RULES[family] || !Array.isArray(s.evidence)) return []
  // Only independent parents are consumed here. Recompute instead of trusting state:true.
  if (!['lookup', 'metatft-pool', 'opgg-stats'].includes(family)) return []
  const checked = assessSourceEligibility({ family, captures: s.evidence, converterFacts: s.converters, crossCheckFacts: s.crossCheck })
  if (family === 'lookup' && (s.method !== checked.method || !equal(s.crossCheck, checked.crossCheck))) return []
  return checked.state === 'verified' ? checked.evidence : []
}
// Q1 的阵容身份也用于基础核对。详情自身的 lookup 前置只在来源门检查。
function metaClusterIdentity(family, e, u, parents, issues) {
  if (family === 'metatft-pool') {
    if (!numericId(at(e, '/cluster_id')) || at(e, '/results/data/cluster_id') !== at(e, '/cluster_id') || at(e, '/results/data/tft_set') !== 'TFTSet19') issue(issues, 'SOURCE_BINDING_MISMATCH', '/results/data')
    const rows = poolIds(e)
    if (!rows.length) issue(issues, 'SOURCE_UNKNOWN', '/results/data/cluster_details')
    for (const [id, value] of rows) if (!numericId(value) || String(value) !== id) issue(issues, 'SOURCE_BINDING_MISMATCH', `/results/data/cluster_details/${id}/Cluster`)
  }
  if (family === 'metatft-stats' || family === 'metatft-detail') {
    const pools = parents.filter(p => at(p, '/cluster_id') === at(e, '/cluster_id'))
    if (!numericId(at(e, '/cluster_id')) || !pools.length) issue(issues, 'SOURCE_BINDING_MISMATCH', '/cluster_id')
    const ids = new Set(pools.flatMap(p => poolIds(p).map(([id]) => id)))
    if (family === 'metatft-stats') {
      const rows = projected(e, /^\/results\/\d+\/cluster$/)
      if (!rows.length) issue(issues, 'SOURCE_UNKNOWN', '/results')
      const values = rows.map(([, v]) => v)
      // 002 的汇总、未归类和池成员都是字符串。数字只参与重号诊断，不能因此取得资格。
      const keys = values.filter(v => typeof v === 'string' || numericId(v)).map(String)
      if (unique(keys).length !== keys.length || !values.includes('')) issue(issues, 'SOURCE_BINDING_MISMATCH', '/results')
      for (const [p, value] of rows) if (typeof value !== 'string' || (value !== '' && value !== '-1' && !ids.has(value))) issue(issues, 'SOURCE_BINDING_MISMATCH', p)
    } else {
      if (!numericId(at(e, '/results/cluster')) || !ids.has(String(at(e, '/results/cluster'))) || !u || u.searchParams.get('cluster_id') !== String(at(e, '/cluster_id')) || u.searchParams.get('comp') !== String(at(e, '/results/cluster'))) issue(issues, 'SOURCE_BINDING_MISMATCH', '/results/cluster')
    }
  }
}
const META_ENDPOINTS = {
  'metatft-pool': '/tft-comps-api/comps_data', 'metatft-stats': '/tft-comps-api/comps_stats',
  'metatft-units': '/tft-stat-api/units', 'metatft-items': '/tft-stat-api/items',
  'metatft-detail': '/tft-comps-api/comp_details', 'metatft-ranking': '/tft-stat-api/augments_tiers',
}
const META_ROWS = {
  'metatft-units': { table: 'units', pattern: /^\/results\/(?:0|[1-9]\d*)\/unit$/ },
  'metatft-items': { table: 'items', pattern: /^\/results\/(?:0|[1-9]\d*)\/itemName$/ },
  'metatft-ranking': { table: 'augments', pattern: /^\/content\/content\/tierList\/(?:0|[1-9]\d*)\/content\/(?:0|[1-9]\d*)\/id$/ },
}
// Q1/Q4 与基础表共用原始行身份。保留行路径，不能只凭同一响应中的 ID 集合投票。
function metaRowIdentity(family, e, issues) {
  const spec = META_ROWS[family]
  if (!spec) return null
  const rows = projected(e, spec.pattern), ids = rows.map(([, id]) => id)
  if (!ids.length || ids.some(id => !text(id)) || unique(ids).length !== ids.length) issue(issues, 'SOURCE_UNKNOWN', '/results/identities')
  if (family === 'metatft-ranking' && at(e, '/tier_list_set') !== 'TFTSet19') issue(issues, at(e, '/tier_list_set') == null ? 'SOURCE_UNKNOWN' : 'SOURCE_NON_S19', '/tier_list_set')
  return { table: spec.table, ids: new Map(rows) }
}
function metaPredicate(family, e, related, issues) {
  const endpoint = META_ENDPOINTS[family]
  const u = safeUrl(e.request?.url)
  if (!u || e.request.method !== 'GET' || u.hostname !== 'api-hc.metatft.com' || u.pathname !== endpoint) issue(issues, 'SOURCE_UNKNOWN', '/request/url')
  const allowedQuery = family === 'metatft-ranking' ? [] : family === 'metatft-detail' ? ['queue', 'cluster_id', 'comp'] : ['queue', 'patch', 'days', 'permit_filter_adjustment', 'tft_set']
  if (u) {
    if ([...u.searchParams.keys()].some(k => !allowedQuery.includes(k))) issue(issues, 'SOURCE_UNKNOWN', '/request/identity')
    if (family !== 'metatft-ranking' && u.searchParams.get('queue') !== '1100') issue(issues, pbeValue(u.searchParams.get('queue')) ? 'SOURCE_PBE' : 'SOURCE_UNKNOWN', '/request/identity/queue')
    if (family !== 'metatft-ranking') {
      // Allowed public query values are part of the request identity. `current` is the
      // permitted alias for the capture's own resolved patch, never a/b evidence; pbe,
      // non-19 and unprovable values are bypasses of the same class as their responses.
      const qPatch = u.searchParams.get('patch'), qSet = u.searchParams.get('tft_set')
      if (qPatch !== null && qPatch !== 'current') {
        if (pbeValue(qPatch)) issue(issues, 'SOURCE_PBE', '/request/identity/patch')
        else if (/^(?:rls-)?19\./.test(qPatch)) { /* explicit 19.x request: patchInfo still comes from evidence only */ }
        else if (/^(?:rls-)?\d+\./.test(qPatch)) issue(issues, 'SOURCE_NON_S19', '/request/identity/patch')
        else issue(issues, 'SOURCE_UNKNOWN', '/request/identity/patch')
      }
      if (qSet !== null && qSet !== 'TFTSet19') issue(issues, 'SOURCE_NON_S19', '/request/identity/tft_set')
    }
    if (family === 'metatft-ranking' && u.search) issue(issues, 'SOURCE_UNKNOWN', '/request/identity')
  }
  if (at(e, '/tft_set') !== 'TFTSet19') issue(issues, at(e, '/tft_set') == null ? 'SOURCE_UNKNOWN' : 'SOURCE_NON_S19', '/tft_set')
  if (!ranked(at(e, '/queue_id'))) issue(issues, pbeValue(at(e, '/queue_id')) ? 'SOURCE_PBE' : 'SOURCE_UNKNOWN', '/queue_id')
  const parents = family === 'metatft-stats' || family === 'metatft-detail'
    ? Object.values(related).flatMap(s => sourceEvidence(s, 'metatft-pool')) : []
  metaClusterIdentity(family, e, u, parents, issues)
  if (family === 'metatft-detail' && !Object.values(related).some(s => sourceEvidence(s, 'lookup').length)) issue(issues, 'SOURCE_UNKNOWN', '/relatedSources/lookup')
  metaRowIdentity(family, e, issues)
}
function generation(e) {
  return Object.fromEntries(['set', 'patch', 'artifactVersion', 'runId'].map(k => [k, at(e, `/metadata/generation/${k}`)]))
}
function opggPredicate(family, e, related, issues) {
  const u = safeUrl(e.request?.url)
  const match = u?.pathname.match(/^\/api\/v4\/decks(?:\/([a-f0-9]{32})(\/statistics\/build-up)?)?$/)
  if (!u || u.hostname !== 'tft-api.op.gg' || e.request.method !== 'GET' || !match) { issue(issues, 'SOURCE_UNKNOWN', '/request/url'); return }
  const isList = family === 'opgg-stats', buildup = family === 'opgg-build-up'
  if ((isList && match[1]) || (!isList && !match[1]) || (!!match[2] !== buildup)) issue(issues, 'SOURCE_BINDING_MISMATCH', '/request/url')
  const allowed = isList ? ['region', 'window'] : ['region', 'window', 'version', 'runId']
  if ([...u.searchParams.keys()].some(k => !allowed.includes(k)) || u.searchParams.get('region') !== 'global' || u.searchParams.get('window') !== '72') issue(issues, 'SOURCE_UNKNOWN', '/request/identity')
  const g = generation(e)
  const full = g.set === 19 && text(g.patch) && text(g.artifactVersion) && text(g.runId)
  const population = at(e, '/metadata/generation/population/scope'), archived = at(e, '/metadata/generation/archived'), rawPopulation = at(e, '/metadata/generation/population')
  if (isList || family === 'opgg-detail') {
    if (!full || population !== 'ranked-all' || archived !== false) issue(issues, 'SOURCE_UNKNOWN', '/metadata/generation')
    for (const k of ['set', 'patch', 'artifactVersion', 'runId']) if (at(e, `/metadata/active/${k}`) === undefined || at(e, `/metadata/active/${k}`) !== g[k]) {
      issue(issues, 'SOURCE_BINDING_MISMATCH', `/metadata/active/${k}`)
      if (at(e, `/metadata/active/${k}`) !== undefined) issue(issues, k === 'patch' ? 'PATCH_CONFLICT' : 'VERSION_IDENTITY_CONFLICT', `/metadata/active/${k}`)
    }
  }
  const ids = isList ? projected(e, /^\/data\/\d+\/id$/).map(([, id]) => id) : [buildup ? match[1] : at(e, '/data/id')]
  if (!ids.length || ids.some(id => typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) || unique(ids).length !== ids.length) issue(issues, 'SOURCE_BINDING_MISMATCH', '/data/id')
  if (!isList) {
    if (u.searchParams.get('version') !== g.artifactVersion || u.searchParams.get('runId') !== g.runId || (!buildup && at(e, '/data/id') !== match[1])) issue(issues, 'SOURCE_BINDING_MISMATCH', '/request/identity')
    const parents = Object.values(related).flatMap(s => sourceEvidence(s, 'opgg-stats')).filter(p => {
      const pg = generation(p)
      return ['artifactVersion', 'runId'].every(k => text(g[k]) && pg[k] === g[k]) && (g.patch === undefined || pg.patch === g.patch) && (g.set === undefined || pg.set === g.set) && projected(p, /^\/data\/\d+\/id$/).some(([, id]) => id === match[1])
    })
    if (!parents.length) issue(issues, 'SOURCE_BINDING_MISMATCH', '/relatedSources/opgg-stats')
    else if (buildup) {
      // A build-up may leave generation fields to the proven parent stats relation, but
      // fields it does disclose must agree; active/generation conflicts stay explicit.
      if (archived !== undefined && archived !== false) issue(issues, 'SOURCE_UNKNOWN', '/metadata/generation/archived')
      if (rawPopulation !== undefined && (!object(rawPopulation) || rawPopulation.scope !== 'ranked-all')) issue(issues, 'SOURCE_UNKNOWN', '/metadata/generation/population/scope')
      const parentGeneration = generation(parents[0])
      for (const k of ['set', 'patch', 'artifactVersion', 'runId']) {
        const value = at(e, `/metadata/active/${k}`), expected = g[k] !== undefined ? g[k] : parentGeneration[k]
        if (value !== undefined && value !== expected) {
          issue(issues, 'SOURCE_BINDING_MISMATCH', `/metadata/active/${k}`)
          issue(issues, k === 'patch' ? 'PATCH_CONFLICT' : 'VERSION_IDENTITY_CONFLICT', `/metadata/active/${k}`)
        }
      }
    }
  }
}
export function assessSourceEligibility({ family, captures = [], relatedSources = {}, converterFacts = [], crossCheckFacts } = {}) {
  const issues = [], known = typeof family === 'string' && own(SOURCE_RULES, family)
  if (!known) issue(issues, 'SOURCE_UNKNOWN', '/family')
  const evidence = Array.isArray(captures) ? clone(captures) : []
  if (!Array.isArray(captures) || !evidence.length) issue(issues, 'SOURCE_UNKNOWN', '/evidence')
  const converters = convertersChecked(converterFacts, issues)
  if (family === 'lookup' && crossCheckFacts !== undefined) return crossCheckAssessment(crossCheckFacts, evidence, converters, issues)
  const ids = new Set()
  for (const e of evidence) {
    checkEvidence(e, typeof family === 'string' ? family : '', issues)
    if (ids.has(e?.id)) issue(issues, 'ELIGIBILITY_INVALID', '/evidence/id')
    ids.add(e?.id)
    if (e?.httpStatus !== 200 || !known || !object(e?.observed)) continue
    if (family === 'lookup' || family.includes('unproven') || ['metatft-catalog', 'opgg-recommended'].includes(family) || family.startsWith('datatft-')) issue(issues, 'SOURCE_UNKNOWN', '/formal-release-proof')
    else if (family.startsWith('metatft-')) metaPredicate(family, e, object(relatedSources) ? relatedSources : {}, issues)
    else opggPredicate(family, e, object(relatedSources) ? relatedSources : {}, issues)
  }
  // A source key is one identity version, not a bag of unrelated successful requests.
  for (const pointer of ['/tft_set', '/cluster_id', '/metadata/generation/runId', '/metadata/generation/artifactVersion']) {
    const values = evidence.map(e => at(e, pointer)).filter(v => v !== undefined)
    if (values.some(v => !equal(v, values[0]))) {
      issue(issues, 'VERSION_IDENTITY_CONFLICT', pointer)
      issue(issues, 'SOURCE_BINDING_MISMATCH', pointer)
    }
  }
  const patchInfo = patchFrom(evidence, issues)
  const hasPbe = issues.some(x => x.code === 'SOURCE_PBE')
  const hasLive = evidence.some(e => ranked(at(e, '/queue_id')) || at(e, '/metadata/generation/population/scope') === 'ranked-all')
  if (hasPbe && hasLive) issue(issues, 'SOURCE_MIXED', '/evidence')
  let state = 'verified'
  if (issues.some(x => ['SOURCE_PBE', 'SOURCE_NON_S19', 'SOURCE_MIXED', 'PATCH_CONFLICT', 'ELIGIBILITY_INVALID'].includes(x.code))) state = 'rejected'
  else if (issues.length) state = 'unknown'
  else if (evidence.some(e => e.httpStatus !== 200)) { state = 'unavailable'; issue(issues, 'SOURCE_UNKNOWN', '/evidence/httpStatus') }
  return { family: typeof family === 'string' ? family : '', ruleId: known ? family === 'lookup' ? 'lookup-release-unproven-v1' : SOURCE_RULES[family] : 'unknown', state, issues, evidence, converters, patchInfo }
}

// Q2′ / lookup-crosscheck-v1. Scope码表与Java镜像相同；不做I/O、hash或时钟。
const XC_PROVIDERS = ['datatft', 'metatft', 'opgg']
const XC_TABLES = ['units', 'items', 'traits', 'augments']
const XC_NUMERIC = Object.freeze({ cost: 'gold', 'stats.armor': 'scalar', 'stats.magicResist': 'scalar', 'stats.mana': 'scalar', 'stats.initialMana': 'scalar', 'stats.range': 'hexes', 'stats.attackSpeed': 'scalar' })
const XC_IDENTITY = ['traitApiNames', 'composition', 'associatedTraits', 'rarity', 'category', 'role', 'form']
const xcPointer = p => typeof p === 'string' && (p === '' || /^\/(?:[^~]|~[01])*$/.test(p))
const xcList = x => Array.isArray(x) ? x : []
// 只允许冻结过的单跳别名，仍须逐条核对本份配置里的真实指针和值。
const XC_ALIASES = new Map([['DA_Ahri19', 'DA_19_Ahri'], ['DA_SeraphineIndie19', 'DA_Seraphine19_Indie']])
const XC_ID_POINTERS = ['/channel', '/release', '/queue', '/queue_id', '/patch', '/_metadata/patch', '/_metadata/channel', '/_metadata/release', '/seededFrom']
const xcIssueSort = xs => xs.sort((a, b) => {
  for (const k of ['code', 'path', 'recordId', 'sourceId']) if ((a[k] ?? '') !== (b[k] ?? '')) return (a[k] ?? '') < (b[k] ?? '') ? -1 : 1
  return 0
})
function xcDelete(row, path) {
  const parts = path.split('.'); let value = row
  for (const part of parts.slice(0, -1)) { value = value?.[part]; if (!object(value)) return }
  if (object(value)) delete value[parts.at(-1)]
}
function xcDecimal(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || (Number.isInteger(raw) && !Number.isSafeInteger(raw))) return null
    const s = String(raw)
    if (/e/i.test(s)) {
      const [a, e] = s.toLowerCase().split('e'), sign = a[0] === '-' ? '-' : '', digits = a.replace('-', '').replace('.', ''), point = a.replace('-', '').split('.')[0].length + Number(e)
      return xcDecimal(sign + (point <= 0 ? '0.' + '0'.repeat(-point) + digits : point >= digits.length ? digits + '0'.repeat(point - digits.length) : digits.slice(0, point) + '.' + digits.slice(point)))
    }
    return xcDecimal(s)
  }
  if (typeof raw !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) return null
  const neg = raw[0] === '-', [whole, fraction = ''] = raw.replace(/^-/, '').split('.'), f = fraction.replace(/0+$/, '')
  return (neg && (whole !== '0' || f) ? '-' : '') + whole + (f ? '.' + f : '')
}
// 先验证独立的池，再核 stats/detail。不能依赖 identityRefs 或 captures 的排列顺序。
function xcMetaRoots(good, captures, issues) {
  const pools = [], members = new Map(), rows = new Map()
  for (const id of good) {
    const e = captures.get(id), u = safeUrl(e.request.url)
    if (!equal(Object.fromEntries(u.searchParams), e.request.identity) || new Set(u.searchParams.keys()).size !== u.searchParams.size) good.delete(id)
  }
  for (const [family, endpoint] of Object.entries(META_ENDPOINTS)) {
    for (const id of good) {
      const e = captures.get(id), u = safeUrl(e.request.url)
      if (u.pathname !== endpoint) continue
      const errors = []
      metaClusterIdentity(family, e, u, pools, errors)
      const identity = metaRowIdentity(family, e, errors)
      if (errors.length) {
        good.delete(id)
        for (const i of errors) issue(issues, i.code, i.path, id)
      } else if (family === 'metatft-pool') {
        pools.push(e)
        members.set(id, new Set(poolIds(e).map(([key]) => key)))
      } else if (identity) rows.set(id, identity)
    }
  }
  return { members, rows }
}
function crossCheckLookup(facts, evidence, converters, issues) {
  const fail = (path, code = 'LOOKUP_CROSSCHECK_INVALID') => issue(issues, code, path)
  const f = object(facts) ? facts : {}, artifacts = Array.isArray(f.artifacts) ? clone(f.artifacts) : [], byId = new Map(), captures = new Map(evidence.map(e => [e?.id, e]))
  if (f.schemaVersion !== 1 || f.ruleId !== 'lookup-crosscheck-v1' || !equal(f.target, { set: 'TFTSet19', patch: '19.1c' }) || !object(f.providers) || !object(f.observations) || !Array.isArray(f.aliases) || !Array.isArray(f.cascades) || !artifacts.length) fail('/crossCheck')
  for (const e of evidence) checkEvidence(e, 'cross-check', issues)
  if (new Set(evidence.map(e => e?.id)).size !== evidence.length) fail('/evidence/id')
  for (const a of artifacts) {
    if (!object(a) || !text(a.id) || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(a.id) || byId.has(a.id) || !text(a.sha256) || !HEX.test(a.sha256) || !integer(a.bytes) || !object(a.observed) || !Array.isArray(a.parentIds) || unique(a.parentIds).length !== a.parentIds.length || !['http-body', 'derived-json'].includes(a.kind)) { fail('/crossCheck/artifacts'); continue }
    byId.set(a.id, a)
    for (const [p, v] of Object.entries(a.observed)) {
      if (!xcPointer(p)) fail('/crossCheck/artifacts/' + a.id + '/observed')
      for (let i = p.indexOf('/'); i !== -1; i = p.indexOf('/', i + 1)) {
        const q = p.slice(0, i)
        if (own(a.observed, q) && !equal(at({ observed: { [q]: a.observed[q] } }, p), v)) fail('/crossCheck/artifacts/' + a.id + '/observed')
      }
    }
    if (a.kind === 'http-body') {
      const e = captures.get(a.id)
      if (a.parentIds.length || !e || e.sha256 !== a.sha256 || e.bytes !== a.bytes || !equal(e.observed, a.observed)) fail('/crossCheck/artifacts/' + a.id)
    } else if (!a.parentIds.length || !text(a.converterId) || !converters.some(c => c?.id === a.converterId)) fail('/crossCheck/artifacts/' + a.id)
  }
  for (const e of evidence) if (!byId.has(e?.id)) fail('/crossCheck/artifacts/' + (e?.id ?? 'null'))
  const ancestry = (id, seen = []) => {
    const a = byId.get(id)
    if (!a || seen.includes(id)) { fail('/crossCheck/artifacts/' + (id ?? 'null')); return [] }
    return a.kind === 'http-body' ? [id] : unique(a.parentIds.flatMap(p => ancestry(p, [...seen, id])))
  }
  for (const a of artifacts) ancestry(a?.id)
  const refValue = r => object(r) && xcPointer(r.pointer) && byId.has(r.artifactId) ? at(byId.get(r.artifactId), r.pointer) : undefined
  const refsChecked = (refs, value, path, missing = false) => {
    if (!Array.isArray(refs) || !refs.length || refs.some(r => !object(r) || !xcPointer(r.pointer) || !byId.has(r.artifactId) || (missing ? refValue(r) !== undefined : !equal(refValue(r), value)))) { fail(path, 'LOOKUP_REFERENCE_UNRESOLVED'); return false }
    return true
  }
  const providerHost = (p, id) => {
    const u = safeUrl(captures.get(id)?.request?.url), h = u?.hostname
    return p === 'datatft' ? h === 'www.datatft.com' || h === 'datatft.com' : p === 'metatft' ? h === 'api-hc.metatft.com' || h === 'api.metatft.com' : h === 'op.gg' || h === 'tft-api.op.gg'
  }
  const qualified = {}, exactRoots = {}, providerResults = {}, patchBasis = []
  let metaRoots
  for (const p of XC_PROVIDERS) {
    const declared = f.providers?.[p], refs = Array.isArray(declared?.identityRefs) ? clone(declared.identityRefs) : [], pi = [], roots = new Map()
    if (!object(declared) || !Array.isArray(declared.identityRefs)) fail('/crossCheck/providers/' + p)
    for (const r of refs) {
      const value = refValue(r)
      if (value === undefined) { fail('/crossCheck/providers/' + p + '/identityRefs', 'LOOKUP_REFERENCE_UNRESOLVED'); continue }
      for (const id of ancestry(r.artifactId)) {
        if (!providerHost(p, id)) { fail('/crossCheck/providers/' + p + '/identityRefs'); continue }
        if (!roots.has(id)) roots.set(id, [])
        roots.get(id).push([r, value])
      }
    }
    const good = new Set(), exact = new Set(); let rejected = false, unavailable = false
    // 即使漏列 identityRefs，也不能抹去原捕获中明确的 PBE 通道。
    for (const [id, e] of captures) if (providerHost(p, id)) {
      for (const ptr of XC_ID_POINTERS) if (pbeValue(at(e, ptr))) { issue(pi, 'SOURCE_PBE', ptr); rejected = true }
      for (const [key, v] of Object.entries(e?.request?.identity ?? {})) if (pbeValue(v)) { issue(pi, 'SOURCE_PBE', '/request/identity/' + escape(key)); rejected = true }
    }
    for (const [id, values] of roots) {
      let set = false, patch = false, archived = false, responseQueue = false, tierSet = false, config = false
      const e = captures.get(id), request = safeUrl(e?.request?.url)
      if (e?.httpStatus !== 200) { unavailable = true; continue }
      for (const [r, v] of values) {
        const k = r.pointer.split('/').at(-1)
        if (['set', 'season', 'tft_set', 'patch', 'version', 'currentPatch', 'channel', 'release', 'queue', 'queue_id', 'archived'].includes(k) && pbeValue(v)) { issue(pi, 'SOURCE_PBE', r.pointer); rejected = true }
        if (['set', 'season', 'tft_set'].includes(k)) {
          if ([19, 'TFTSet19', 'S19'].includes(v)) set = true
          else if (v !== null && v !== 'Unknown') { issue(pi, 'SOURCE_NON_S19', r.pointer); rejected = true }
        }
        if (k === 'archived') { if (v === false) archived = true; else if (v === true) { issue(pi, 'LOOKUP_ID_CONFLICT', r.pointer); rejected = true } }
        if (r.pointer === '/queue_id' && r.artifactId === id) responseQueue = ranked(v)
        if (r.pointer === '/tier_list_set' && r.artifactId === id) tierSet = v === 'TFTSet19'
        if (p === 'datatft' && r.artifactId === id && r.pointer === '/platforms/tft/versions/19') {
          if (v === '19.1c') { set = true; patch = true; config = true; patchBasis.push({ evidenceId: r.artifactId, pointer: r.pointer }) }
          else { if (pbeValue(v)) issue(pi, 'SOURCE_PBE', r.pointer); issue(pi, 'PATCH_CONFLICT', r.pointer); rejected = true }
        }
        if (['patch', 'version', 'currentPatch'].includes(k)) {
          const exact = v === '19.1c' || (object(v) && v.patch === '19.1' && v.b_patch_version === 'c')
          if (exact) { if (p !== 'metatft') patch = true }
          else if (typeof v === 'string' && /^19\.\d+[abc]?$/.test(v) && !(p === 'metatft' && v === '19.1')) { issue(pi, 'PATCH_CONFLICT', r.pointer); rejected = true }
        }
        if (p === 'metatft' && r.artifactId === id && r.pointer === '/resolved_patch') {
          if (object(v) && v.patch === '19.1' && v.b_patch_version === 'c') patch = true
          else if (object(v) && typeof v.patch === 'string' && (v.patch !== '19.1' || (v.b_patch_version != null && v.b_patch_version !== '' && v.b_patch_version !== 'c'))) { issue(pi, 'PATCH_CONFLICT', r.pointer); rejected = true }
        }
      }
      const metaEndpoint = Object.values(META_ENDPOINTS).includes(request?.pathname)
      const metaRequestSet = !request?.searchParams.has('tft_set') || request?.searchParams.get('tft_set') === 'TFTSet19'
      const ranking = request?.pathname === '/tft-stat-api/augments_tiers'
      const queryKeys = request?.pathname === '/tft-comps-api/comp_details' ? ['queue', 'cluster_id', 'comp'] : ['queue', 'patch', 'days', 'permit_filter_adjustment', 'tft_set']
      const metaRequestQueue = ranking ? tierSet && !request.search : request?.searchParams.get('queue') === '1100' && [...request.searchParams.keys()].every(k => queryKeys.includes(k))
      const metaSet = values.some(([r, v]) => r.artifactId === id && r.pointer === '/tft_set' && v === 'TFTSet19')
      const qp = request?.searchParams.get('patch')
      const queryPatch = qp == null || qp === 'current' || /^(?:rls-)?19\./.test(qp)
      if (patch) exact.add(id)
      if (set && e.request?.method === 'GET' && (p === 'metatft' ? request?.hostname === 'api-hc.metatft.com' && metaSet && responseQueue && metaEndpoint && metaRequestSet && metaRequestQueue && queryPatch : p === 'datatft' ? config : patch && archived)) good.add(id)
    }
    if (p === 'metatft') metaRoots = xcMetaRoots(good, captures, pi)
    if (!good.size && !rejected) issue(pi, 'SOURCE_UNKNOWN', '/crossCheck/providers/' + p)
    qualified[p] = rejected ? new Set() : good
    exactRoots[p] = rejected ? new Set() : exact
    providerResults[p] = { state: rejected ? 'rejected' : good.size ? 'usable' : unavailable ? 'unavailable' : 'unknown', issues: xcIssueSort(pi), identityRefs: refs }
  }
  if (!qualified.datatft.size) { fail('/crossCheck/providers/datatft', 'SOURCE_UNKNOWN'); for (const i of providerResults.datatft.issues) if (['SOURCE_PBE', 'SOURCE_NON_S19', 'PATCH_CONFLICT'].includes(i.code)) issue(issues, i.code, i.path) }
  const canVote = (table, o, r, root) => {
    if (!qualified[o.provider].has(root)) return false
    if (o.provider !== 'metatft') return true
    const rows = metaRoots.rows.get(root), members = metaRoots.members.get(root)
    if (!rows && !members) return true
    // 派生引用必须沿同一行回到其 HTTP 祖先，不能借同一响应里别的行。
    const pointer = r.artifactId === root ? r.pointer : /^\/references\/(?:0|[1-9]\d*)\/rawId$/.test(r.pointer)
      ? at(byId.get(r.artifactId), r.pointer.replace(/rawId$/, 'sourcePointer')) : null
    if (typeof pointer !== 'string') return false
    if (rows) {
      if (rows.table !== table || o.entityKind !== table.slice(0, -1) || rows.ids.get(pointer) !== o.rawId) return false
      return table !== 'augments' || at(captures.get(root), pointer.slice(0, -2) + 'type') === 'augment'
    }
    const member = pointer.match(/^\/results\/data\/cluster_details\/(\d+)\//)
    return !!member && members.has(member[1])
  }
  // 字段与 ID 共用本次观测已核准的根，避免字段重新遍历未通过的引用。
  const voteRoots = new Map()
  const cellCovered = (o, cell, exact = false) => {
    const roots = voteRoots.get(o)
    return xcList(cell?.refs).some(r => byId.has(r?.artifactId) && ancestry(r.artifactId).some(root => roots.has(root) && (!exact || exactRoots[o.provider].has(root))))
  }
  const aliases = Array.isArray(f.aliases) ? clone(f.aliases) : [], aliasMap = new Map()
  for (const a of aliases) {
    const proof = a?.basis
    if (!object(a) || !text(a.from) || !text(a.to) || XC_ALIASES.get(a.from) !== a.to || aliasMap.has(a.from)
      || !qualified.datatft.has(proof?.artifactId) || proof.pointer !== '/gameData/seasonRules/19/heroAliases/' + escape(a.from)
      || refValue(proof) !== a.to) fail('/crossCheck/aliases', 'LOOKUP_ALIAS_INVALID')
    else aliasMap.set(a.from, a.to)
  }
  for (const to of aliasMap.values()) if (aliasMap.has(to)) fail('/crossCheck/aliases', 'LOOKUP_ALIAS_INVALID')
  const rows = [], counts = {}, normalized = {}
  for (const table of XC_TABLES) {
    const input = f.observations?.[table], groups = new Map(); normalized[table] = Array.isArray(input) ? clone(input) : []
    if (!Array.isArray(input)) fail('/crossCheck/observations/' + table)
    for (const [i, o] of normalized[table].entries()) {
      const path = '/crossCheck/observations/' + table + '/' + i
      if (!object(o) || !XC_PROVIDERS.includes(o.provider) || !text(o.rawId) || !text(o.canonicalId) || !['unit', 'board-object', 'item', 'trait', 'augment'].includes(o.entityKind) || !object(o.fields)) { fail(path); continue }
      const validId = refsChecked(o.refs, o.rawId, path + '/refs')
      const id = aliasMap.get(o.rawId) ?? o.rawId
      for (const [field, cell] of Object.entries(o.fields)) {
        if (!object(cell) || !['value', 'missing', 'null', 'empty'].includes(cell.state) || cell.state === 'value' && (!own(cell, 'raw') || cell.raw === null || cell.raw === '' || Array.isArray(cell.raw) && !cell.raw.length) || cell.state === 'missing' && own(cell, 'raw') || cell.state === 'null' && cell.raw !== null || cell.state === 'empty' && !(cell.raw === '' || Array.isArray(cell.raw) && !cell.raw.length)) fail(path + '/fields/' + field)
        else refsChecked(cell.refs, cell.raw, path + '/fields/' + field, cell.state === 'missing')
      }
      if (!groups.has(id)) groups.set(id, [])
      const roots = new Set()
      if (validId) for (const r of o.refs) for (const root of ancestry(r.artifactId)) {
        if (canVote(table, o, r, root)) roots.add(root)
      }
      voteRoots.set(o, roots)
      groups.get(id).push({ o, mismatch: o.canonicalId !== id, usable: roots.size > 0 })
    }
    counts[table] = { candidates: groups.size, accepted: 0, excluded: 0, hiddenFields: 0 }
    for (const id of [...groups.keys()].sort()) {
      const all = groups.get(id), active = all.filter(x => x.usable), d = active.filter(x => x.o.provider === 'datatft'), ri = [], matched = XC_PROVIDERS.filter(p => active.some(x => x.o.provider === p)), notCovered = XC_PROVIDERS.filter(p => !matched.includes(p))
      for (const p of notCovered) { const row = { code: 'LOOKUP_NOT_COVERED', path: '/crossCheck/' + table + '/' + id, recordId: id, sourceId: p }; ri.push(row) }
      const expectedKind = table === 'units' ? ['unit', 'board-object'] : [table.slice(0, -1)]
      if (d.length !== 1 || !matched.includes('datatft') || matched.length < 2) issue(ri, 'LOOKUP_INSUFFICIENT_MATCH', '/crossCheck/' + table + '/' + id, id)
      if (active.some(x => x.mismatch) || active.some(x => !expectedKind.includes(x.o.entityKind)) || unique(active.map(x => x.o.entityKind)).length > 1 || d.length > 1) issue(ri, 'LOOKUP_ID_CONFLICT', '/crossCheck/' + table + '/' + id, id)
      const fields = {}
      // Identity is a first-class trace, not merely a gate on the projected output.
      // Keep the original value and its runtime type alongside the comparison state so
      // a string such as "0.85" can never be mistaken for the numeric projection 0.85.
      for (const field of XC_IDENTITY) {
        const cells = active.map(x => ({ provider: x.o.provider, cell: x.o.fields[field], covered: cellCovered(x.o, x.o.fields[field]) }))
          .filter(x => object(x.cell))
        const refs = cells.flatMap(x => xcList(x.cell.refs))
        const values = cells.filter(x => x.covered && x.cell.state === 'value')
        const normalized = values.map(x => Array.isArray(x.cell.raw) ? [...x.cell.raw].sort() : x.cell.raw)
        const conflict = normalized.some(v => !equal(v, normalized[0]))
        const dataTft = values.filter(x => x.provider === 'datatft')
        const matchedProviders = unique(values.map(x => x.provider))
        const hasD = d.length === 1 && dataTft.length === 1
        let state = 'missing'
        const fi = []
        if (conflict) {
          state = 'conflict'
          issue(fi, 'LOOKUP_ID_CONFLICT', '/crossCheck/' + table + '/' + id + '/' + field, id)
          issue(ri, 'LOOKUP_ID_CONFLICT', '/crossCheck/' + table + '/' + id + '/' + field, id)
        } else if (!values.length) {
          state = 'missing'
        } else if (!hasD) {
          state = 'uncovered'
          issue(fi, 'LOOKUP_NOT_COVERED', '/crossCheck/' + table + '/' + id + '/' + field, id)
        } else if (matchedProviders.length >= 2) {
          state = 'checked'
        } else {
          state = 'unchecked'
          issue(fi, 'LOOKUP_FIELD_UNCHECKED', '/crossCheck/' + table + '/' + id + '/' + field, id)
        }
        const trace = (dataTft[0] ?? values[0])?.cell
        const report = { state, refs, issues: xcIssueSort(fi) }
        if (trace?.state === 'value') {
          report.rawValue = clone(trace.raw)
          report.rawType = Array.isArray(trace.raw) ? 'array' : trace.raw === null ? 'null' : typeof trace.raw
        }
        fields[field] = report
      }
      const outputCell = d[0]?.o.fields.$output
      let output = object(outputCell?.raw) ? clone(outputCell.raw) : null
      if (d.length === 1 && (!output || output.apiName !== id || outputCell.state !== 'value' || !cellCovered(d[0].o, outputCell))) { fail('/crossCheck/' + table + '/' + id + '/$output'); issue(ri, 'LOOKUP_ID_CONFLICT', '/crossCheck/' + table + '/' + id, id) }
      if (d.length === 1 && output) {
        // 显示行和每个可比较字段都必须回到同一份 dataTFT 投影。
        for (const field of [...Object.keys(XC_NUMERIC), ...XC_IDENTITY]) {
          const value = field.split('.').reduce((v, k) => v?.[k], output), cell = d[0].o.fields[field]
          if (value !== undefined && (!object(cell) || !equal(cell.raw, value) || !cellCovered(d[0].o, cell))) fail('/crossCheck/' + table + '/' + id + '/$output/' + field)
        }
        if (d[0].o.entityKind === 'board-object' && (output.cost === 99 || output.shopUnit === true || own(output, 'stats'))) fail('/crossCheck/' + table + '/' + id + '/$output')
      }
      const keys = unique(active.flatMap(x => Object.keys(x.o.fields))).filter(k => k !== '$output' && !XC_IDENTITY.includes(k)).sort()
      for (const field of keys) {
        const cells = active.map(x => ({ provider: x.o.provider, exact: cellCovered(x.o, x.o.fields[field], true), cell: x.o.fields[field] })).filter(x => object(x.cell)), refs = cells.flatMap(x => xcList(x.cell.refs)), fi = [], groups = new Map()
        const validScope = s => object(s) && own(XC_NUMERIC, field) && equal(s, { meaning: field, unit: XC_NUMERIC[field], level: 'base', state: 'base', patch: '19.1c' })
        for (const x of cells) if (x.exact && x.cell.state === 'value' && validScope(x.cell.scope) && xcDecimal(x.cell.raw) !== null) {
          const key = canonical(x.cell.scope); if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push({ provider: x.provider, value: xcDecimal(x.cell.raw) })
        }
        const dc = d[0]?.o.fields[field], hasD = d.length === 1 && cellCovered(d[0].o, dc, true) && dc?.state === 'value' && (!own(XC_NUMERIC, field) || xcDecimal(dc.raw) !== null && validScope(dc.scope))
        const conflict = [...groups.values()].some(g => unique(g.map(x => x.value)).length > 1)
        const checked = [...groups.values()].some(g => unique(g.map(x => x.provider)).length >= 2)
        let state = conflict ? 'hidden-conflict' : checked && hasD ? 'checked' : hasD ? 'unchecked' : 'missing'
        if (conflict) { issue(fi, 'LOOKUP_FIELD_CONFLICT', '/crossCheck/' + table + '/' + id + '/' + field, id); counts[table].hiddenFields++; if (output) xcDelete(output, field) }
        else if (state === 'unchecked') issue(fi, 'LOOKUP_FIELD_UNCHECKED', '/crossCheck/' + table + '/' + id + '/' + field, id)
        else if (state === 'missing' && output && own(XC_NUMERIC, field)) xcDelete(output, field)
        // 数值字段同样分开保留「原值+类型」与「小数投影/比较结果」：原件里的 "0.85"
        // 字符串必须仍是字符串，xcDecimal 的结果只参与比较，绝不覆盖原值。
        const rawCell = d.length === 1 && object(dc) && dc.state === 'value' ? dc : cells.map(x => x.cell).find(x => x.state === 'value')
        const fieldReport = { state, refs, issues: xcIssueSort(fi) }
        if (object(rawCell)) {
          fieldReport.rawValue = clone(rawCell.raw)
          fieldReport.rawType = Array.isArray(rawCell.raw) ? 'array' : rawCell.raw === null ? 'null' : typeof rawCell.raw
        }
        fields[field] = fieldReport
      }
      const excluded = ri.some(x => ['LOOKUP_ID_CONFLICT', 'LOOKUP_INSUFFICIENT_MATCH'].includes(x.code))
      const row = { key: table + ':' + id, table, canonicalId: id, disposition: excluded ? 'excluded' : 'accepted', matchedSources: matched, notCoveredSources: notCovered, issues: xcIssueSort(ri), fields }
      if (!excluded && output) row.output = output
      counts[table][excluded ? 'excluded' : 'accepted']++; rows.push(row)
    }
    if (!counts[table].accepted) fail('/crossCheck/counts/' + table, 'SOURCE_UNKNOWN')
  }
  const cascades = Array.isArray(f.cascades) ? clone(f.cascades) : []
  const accepted = Object.fromEntries(XC_TABLES.map(t => [t, new Set(rows.filter(r => r.table === t && r.disposition === 'accepted').map(r => r.canonicalId))]))
  for (const r of rows.filter(r => r.output)) for (const [field, target] of Object.entries({ traitApiNames: 'traits', associatedTraits: 'traits', composition: 'items', ...(r.table === 'traits' ? { units: 'units' } : {}) })) {
    if (!Array.isArray(r.output[field])) continue
    const ids = r.output[field].map(x => typeof x === 'string' ? x : x?.unit), bad = unique(ids.filter(id => !accepted[target].has(id)))
    if (!bad.length) continue
    delete r.output[field]
    if (field === 'traitApiNames') delete r.output.traits
    const c = { path: 'api/lookups.json', recordId: r.key + '#/' + field, issue: { code: 'LOOKUP_REFERENCE_UNRESOLVED', path: 'api/lookups.json/data/' + r.table + '/' + r.canonicalId + '/' + field, recordId: r.canonicalId }, causedBy: bad.map(id => target + ':' + id).sort() }
    if (!cascades.some(x => equal(x, c))) cascades.push(c)
  }
  for (const c of cascades) if (!object(c) || !apiPath(c.path) || !text(c.recordId) || !object(c.issue) || !text(c.issue.code) || !Array.isArray(c.causedBy) || !c.causedBy.length || c.causedBy.some(k => typeof k !== 'string' || !/^(units|items|traits|augments):.+$/.test(k) || rows.some(r => r.key === k && r.disposition === 'accepted'))) fail('/crossCheck/cascades')
  const report = { schemaVersion: 1, ruleId: 'lookup-crosscheck-v1', target: { set: 'TFTSet19', patch: '19.1c' }, providers: providerResults, artifacts, aliases, observations: normalized, rows, counts, cascades }
  // assess可消费尚无结论的facts；声明复验则精确比较完整报告，不信自填counts/state/output。
  for (const key of ['rows', 'counts']) if (own(f, key) && !equal(f[key], report[key])) fail('/crossCheck/' + key)
  if (own(f, 'rows') && !equal(f.providers, providerResults)) fail('/crossCheck/providers')
  const patchInfo = patchBasis.length ? { status: 'exact', base: '19.1', sub: 'c', basis: patchBasis } : { status: 'unknown', base: null, sub: null, basis: [] }
  return { report, patchInfo }
}
function crossCheckAssessment(facts, evidence, converters, issues) {
  const { report, patchInfo } = crossCheckLookup(facts, evidence, converters, issues)
  let state = issues.some(i => ['LOOKUP_CROSSCHECK_INVALID', 'LOOKUP_ALIAS_INVALID', 'LOOKUP_REFERENCE_UNRESOLVED', 'ELIGIBILITY_INVALID', 'SOURCE_PBE', 'SOURCE_NON_S19', 'PATCH_CONFLICT'].includes(i.code)) ? 'rejected' : issues.length ? 'unknown' : 'verified'
  return { family: 'lookup', ruleId: SOURCE_RULES.lookup, method: 'cross-check', state, issues: xcIssueSort(issues), evidence, converters, patchInfo, crossCheck: report }
}
function crossCheckActual(p, data, sources, issues) {
  const lookup = sources.lookup
  if (lookup?.family !== 'lookup' || lookup.method !== 'cross-check' || !lookup.crossCheck) return
  const rows = lookup.crossCheck.rows.filter(r => r.disposition === 'accepted'), sets = Object.fromEntries(XC_TABLES.map(t => [t, new Set(rows.filter(r => r.table === t).map(r => r.canonicalId))]))
  if (p === 'api/lookups.json') for (const table of XC_TABLES) {
    const expected = rows.filter(r => r.table === table), actual = data?.[table]
    if (!Array.isArray(actual) || new Set(actual.map(r => r?.apiName)).size !== actual.length || !sameSet(actual.map(r => r?.apiName), expected.map(r => r.canonicalId))) issue(issues, 'CONTENT_BINDING_MISMATCH', p + '/data/' + table)
    for (const row of Array.isArray(actual) ? actual : []) if (!expected.some(r => r.canonicalId === row?.apiName && equal(r.output, row))) issue(issues, 'CONTENT_BINDING_MISMATCH', p + '/data/' + table, row?.apiName)
  }
  // 区分阵容里的羁绊激活档位、图鉴里的译名和真正的业务 ID。
  const comp = p === 'api/comps.json' || p.startsWith('api/comps/') || p === 'api/datatft.json'
  const scalar = new Map([['unit', 'units'], ['units', 'units'], ['itemName', 'items'], ['itemNames', 'items'], ['hexId', 'augments'], ['trait', 'traits'], ['metadataId', 'units']])
  const lists = new Map([['traitApiNames', 'traits'], ['associatedTraits', 'traits'], ['composition', 'items'], ['units', 'units'], ['items', 'items'], ['augments', 'augments'], ['buildName', 'items'], ['stars', 'units'], ['stars_4', 'units'], ['augmentPriority', 'augments']])
  const check = (table, id, path) => {
    if (table && typeof id === 'string' && !sets[table].has(id)) issue(issues, 'CONTENT_BINDING_MISMATCH', path, id)
  }
  const visit = (v, path, hint) => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        const child = path + '/' + i
        if (typeof x === 'string') check(hint === 'activated' ? 'traits' : hint, hint === 'activated' ? x.replace(/_\d+$/, '') : x, child)
        else visit(x, child)
      })
      return
    }
    if (!object(v)) return
    for (const [k, x] of Object.entries(v)) {
      if (['eligibility', '_metadata', 'sourceProvenance', '_dataTFT', 'diagnostics', 'warnings'].includes(k)) continue
      const next = path + '/' + escape(k)
      check(scalar.get(k), x, next)
      if (k === 'name' && comp) check(v.type === 'unit' ? 'units' : v.type === 'trait' ? 'traits' : null, x, next)
      if (k === 'id' && (p === 'api/augments.json' || p === 'api/augmentRanking.json') && /\/content\/\d+$/.test(path)) check('augments', x, next)
      if ((k === 'unit_list' || k === 'units_list') && typeof x === 'string') for (const id of x.split('&')) check('units', id, next)
      if (object(x) && (k === 'positioningCandidates' || (p === 'api/unitItems.json' && (k === 'units' || k === 'itemNames')))) {
        for (const id of Object.keys(x)) check(k === 'itemNames' ? 'items' : 'units', id, next + '/' + escape(id))
      }
      visit(x, next, k === 'traits' && comp ? 'activated' : lists.get(k))
    }
  }
  visit(data, p + '/data')
}

function apiPath(p) {
  return typeof p === 'string' && (FIXED.includes(p) || /^api\/comps\/[a-zA-Z0-9_-]+\.json$/.test(p))
}
const wrapper = (doc, p, issues) => {
  if (!object(doc) || doc.success !== true || !own(doc, 'data')) { issue(issues, 'ELIGIBILITY_INVALID', p); return undefined }
  return doc.data
}
function contentScan(value, p, issues) {
  if (!object(value) && !Array.isArray(value)) return
  for (const [k, v] of Object.entries(value)) {
    const next = `${p}/${escape(k)}`
    if (['eligibility', 'warnings', 'diagnostics', 'archives'].includes(k)) continue
    identityIssues(v, next, issues)
    if (['queue', 'queue_id'].includes(k) && v !== null && ![1100, '1100', 'RANKED_TFT', 'ranked'].includes(v) && !pbeValue(v)) issue(issues, 'SOURCE_UNKNOWN', next)
    contentScan(v, next, issues)
  }
}
function patchRefs(row, p, issues, required) {
  const raw = row?.sourceMeta?.patchRef
  if (raw === undefined && !required) return []
  const refs = typeof raw === 'string' ? [raw] : raw
  if (!Array.isArray(refs) || !refs.length || refs.some(x => !text(x)) || unique(refs).length !== refs.length) { issue(issues, 'CONTENT_BINDING_MISMATCH', `${p}/sourceMeta/patchRef`); return [] }
  return refs
}
const INHERITED_PATCH = Symbol('inheritedPatch')
function patchBase(value) {
  const m = typeof value === 'string' ? value.match(/^(?:rls-)?(19\.\d+)([abc])?$/) : null
  return m ? { base: m[1], sub: m[2] ?? null } : null
}
function checkDisplayPatch(record, sources, issues) {
  // sourceMeta.patch stays a descriptive field: only a parseable explicit value is
  // cross-checked, never used as eligibility evidence or added to refs/sourceIds.
  if (record.row?.[INHERITED_PATCH]) return
  const display = patchBase(record.row?.sourceMeta?.patch)
  if (!display) return
  const infos = record.refs.map(id => sources[id]?.patchInfo).filter(info => info?.status === 'exact' || info?.status === 'base-only')
  if (!infos.length) return
  const compatible = infos.some(info => info.base === display.base && (info.status !== 'exact' || display.sub === null || display.sub === info.sub))
  if (compatible) return
  const path = `${record.path}/sourceMeta/patch`
  issue(issues, 'PATCH_CONFLICT', path, record.id)
  issue(issues, 'CONTENT_BINDING_MISMATCH', path, record.id)
}
const DETAIL_FACETS = ['counters', 'final_level', 'item', 'trends', 'positioning', 'positioningCandidates', 'options', 'early_options', 'builds', 'opggGuide', 'guides', 'boardObjects']
const nonempty = v => Array.isArray(v) ? v.length > 0 : object(v) ? Object.keys(v).length > 0 : v !== null && v !== undefined && v !== ''
function inventory(p, data, issues) {
  const rows = []
  const add = (id, row, path, required = true) => {
    if (!text(id) || rows.some(r => r.id === id)) issue(issues, 'CONTENT_BINDING_MISMATCH', path, typeof id === 'string' ? id : undefined)
    else rows.push({ id, row, path, refs: patchRefs(row, path, issues, required) })
  }
  if (p === 'api/comps.json' || p === 'api/units.json' || p === 'api/items.json') {
    if (!Array.isArray(data)) { issue(issues, 'ELIGIBILITY_INVALID', p); return rows }
    data.forEach((row, i) => add(p === 'api/comps.json' ? row?.compId : p === 'api/units.json' ? row?.unit : row?.itemName, row, `${p}/data/${i}`))
  } else if (/^api\/comps\//.test(p)) {
    const id = p.slice('api/comps/'.length, -5)
    if (!object(data) || (data.compId !== undefined && data.compId !== id)) issue(issues, 'CONTENT_BINDING_MISMATCH', p, id)
    add(id, data, `${p}/data`)
    for (const facet of DETAIL_FACETS) if (nonempty(data?.[facet])) {
      // Array facets use the detail's ref unless the facet carries its own sourceMeta.
      const value = data[facet]
      add(`${id}#/${facet}`, value?.sourceMeta ? value : { sourceMeta: data.sourceMeta, [INHERITED_PATCH]: true }, `${p}/data/${facet}`)
    }
  } else if (p === 'api/augments.json' || p === 'api/augmentRanking.json') {
    const groups = p === 'api/augments.json' ? data : data?.groups
    if (!Array.isArray(groups)) { issue(issues, 'ELIGIBILITY_INVALID', p); return rows }
    groups.forEach((group, i) => {
      if (!Array.isArray(group?.content)) issue(issues, 'ELIGIBILITY_INVALID', `${p}/groups/${i}`)
      else group.content.forEach((row, j) => add(row?.id, row?.sourceMeta ? row : { sourceMeta: data?.sourceMeta }, `${p}/groups/${i}/content/${j}`, p !== 'api/augments.json'))
    })
    if (p === 'api/augmentRanking.json' && (!Number.isSafeInteger(data?.ratedIds) || data.ratedIds !== rows.length)) issue(issues, 'CONTENT_BINDING_MISMATCH', `${p}/ratedIds`)
  } else if (p === 'api/unitItems.json') {
    if (!object(data?.units) || !object(data?.itemNames)) issue(issues, 'ELIGIBILITY_INVALID', p)
    for (const key of ['units', 'itemNames']) for (const [id, row] of Object.entries(data?.[key] ?? {})) add(`${key}:${id}`, row, `${p}/data/${key}/${escape(id)}`)
  } else if (p === 'api/datatft.json') {
    // Invalid collections are recorded once and skipped; other collections/issues still run.
    const guides = object(data?.guides) ? data.guides : undefined
    const extra = Array.isArray(data?.extraComps) ? data.extraComps : undefined
    if (guides === undefined || extra === undefined) issue(issues, 'ELIGIBILITY_INVALID', p)
    if (guides !== undefined) for (const [id, row] of Object.entries(guides)) add(id, row, `${p}/guides/${escape(id)}`)
    if (extra !== undefined) for (const [i, row] of extra.entries()) add(row?.compId, row, `${p}/extraComps/${i}`)
  }
  return rows
}
function checkRecordSource(p, record, source, issues) {
  const fail = () => issue(issues, 'SOURCE_BINDING_MISMATCH', p, record.id)
  const [baseId, facet] = record.id.split('#/')
  if (source.family === 'lookup') return
  if (facet && source.family.startsWith('metatft-') && source.family !== 'metatft-detail') { fail(); return }
  if (facet && source.family.startsWith('opgg-') && !['opgg-detail', 'opgg-build-up', 'opgg-recommended'].includes(source.family)) { fail(); return }
  if (p === 'api/comps.json' || /^api\/comps\//.test(p)) {
    const m = baseId.match(/^comp_19_(\d+)_(\d+)_ranked$/)
    if (m && source.family.startsWith('metatft-')) {
      const okay = source.evidence.some(e => {
        if (source.family === 'metatft-pool') return String(at(e, '/cluster_id')) === m[1] && poolIds(e).some(([id]) => id === m[2])
        if (source.family === 'metatft-stats') return String(at(e, '/cluster_id')) === m[1] && projected(e, /^\/results\/\d+\/cluster$/).some(([, id]) => String(id) === m[2])
        if (source.family === 'metatft-detail') return String(at(e, '/cluster_id')) === m[1] && String(at(e, '/results/cluster')) === m[2]
        return false
      })
      if (!okay) fail()
    } else if (source.family.startsWith('opgg-')) {
      const deck = record.row?.sourceId ?? baseId.match(/([a-f0-9]{32})$/)?.[1]
      if (!text(deck) || !source.evidence.some(e => at(e, '/data/id') === deck || projected(e, /^\/data\/\d+\/id$/).some(([, id]) => id === deck) || safeUrl(e.request.url)?.pathname.includes(`/${deck}/`))) fail()
    } else if (!source.family.startsWith('datatft-')) fail()
  }
  if (p === 'api/units.json' || p === 'api/items.json' || p === 'api/augmentRanking.json') {
    const family = p === 'api/units.json' ? 'metatft-units' : p === 'api/items.json' ? 'metatft-items' : 'metatft-ranking'
    if (source.family !== family) { fail(); return }
    const pattern = family === 'metatft-units' ? /^\/results\/\d+\/unit$/ : family === 'metatft-items' ? /^\/results\/\d+\/itemName$/ : /^\/content\/content\/tierList\/\d+\/content\/\d+\/id$/
    if (!source.evidence.some(e => projected(e, pattern).some(([, id]) => id === record.id))) fail()
  }
  if (p === 'api/unitItems.json') {
    if (source.family !== 'metatft-detail') fail()
    else {
      const unit = record.id.startsWith('units:')
      const id = record.id.slice(record.id.indexOf(':') + 1)
      const pattern = unit ? /^\/results\/itemNames\/\d+\/units\/\d+\/units$/ : /^\/results\/itemNames\/\d+\/itemNames$/
      if (!source.evidence.some(e => projected(e, pattern).some(([, value]) => value === id))) fail()
    }
  }
  if (p === 'api/datatft.json' && !source.family.startsWith('datatft-')) fail()
}
function sourceStatusDocument(data, p, sources, issues) {
  if (data?.schemaVersion !== 1 || data?.set !== 'TFTSet19' || !object(data?.sources) || !object(data?.counts)) { issue(issues, 'ELIGIBILITY_INVALID', p); return }
  const allowed = ['schemaVersion', 'set', 'fetchedAt', 'sources', 'counts', 'requests', 'warnings']
  if (Object.keys(data).some(k => !allowed.includes(k))) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
  for (const kind of ['recommended', 'stats']) {
    const state = data.sources[kind]
    if (!object(state) || !Number.isSafeInteger(state.accepted) || state.accepted < 0 || !['ok', 'partial', 'unavailable', 'unknown', 'rejected'].includes(state.status)) { issue(issues, 'ELIGIBILITY_INVALID', `${p}/sources/${kind}`); continue }
    const verified = Object.values(sources).some(s => s.family === `opgg-${kind}` && s.state === 'verified')
    if ((!verified || ['unavailable', 'unknown', 'rejected'].includes(state.status)) && (state.accepted !== 0 || data.counts[kind] !== 0)) issue(issues, 'SOURCE_BINDING_MISMATCH', `${p}/sources/${kind}`)
    if (['unknown', 'rejected'].includes(state.status) && !Array.isArray(state.issues)) issue(issues, 'ELIGIBILITY_INVALID', `${p}/sources/${kind}/issues`)
  }
  for (const key of Object.keys(data.sources)) if (!['recommended', 'stats'].includes(key)) issue(issues, 'CONTENT_BINDING_MISMATCH', `${p}/sources/${escape(key)}`)
}
function recomputeSources(declared, issues) {
  const sources = Object.create(null)
  if (!object(declared)) { issue(issues, 'ELIGIBILITY_MISSING', 'api/meta.json/eligibility/sources'); return sources }
  const order = ['lookup', 'metatft-pool', 'metatft-stats', 'metatft-catalog', 'metatft-units', 'metatft-items', 'metatft-ranking', 'opgg-stats', 'opgg-detail', 'opgg-build-up', 'metatft-detail', 'opgg-recommended', 'datatft-list', 'datatft-guide', 'datatft-positions']
  const entries = Object.entries(declared).sort((a, b) => (order.indexOf(a[1]?.family) + 1 || 99) - (order.indexOf(b[1]?.family) + 1 || 99))
  const converterHashes = new Map(), evidenceHashes = new Map()
  for (const [id, raw] of entries) {
    if (!text(id) || !object(raw)) { issue(issues, 'ELIGIBILITY_INVALID', `api/meta.json/eligibility/sources/${escape(id)}`); continue }
    const computed = assessSourceEligibility({ family: raw.family, captures: raw.evidence, converterFacts: raw.converters, relatedSources: sources, crossCheckFacts: raw.crossCheck })
    sources[id] = computed
    if (computed.method === 'cross-check' && id !== 'lookup') issue(issues, 'SOURCE_BINDING_MISMATCH', 'api/meta.json/eligibility/sources', id)
    if (raw.ruleId !== computed.ruleId || !own(SOURCE_RULES, raw.family ?? '')) issue(issues, 'SOURCE_UNKNOWN', `api/meta.json/eligibility/sources/${escape(id)}/ruleId`)
    for (const field of ['state', 'issues', 'patchInfo', ...(computed.method ? ['method', 'crossCheck'] : [])]) if (!equal(raw[field], computed[field])) issue(issues, field === 'patchInfo' ? 'PATCH_CONFLICT' : 'ELIGIBILITY_INVALID', `api/meta.json/eligibility/sources/${escape(id)}/${field}`)
    for (const c of computed.converters) {
      if (!object(c)) continue
      const key = `${c.id}\0${c.version}`
      if (converterHashes.has(key) && converterHashes.get(key) !== c.sha256) issue(issues, 'SOURCE_BINDING_MISMATCH', '/converters', id)
      converterHashes.set(key, c.sha256)
    }
    for (const e of computed.evidence) {
      if (!object(e)) continue
      if (evidenceHashes.has(e.id) && !equal(evidenceHashes.get(e.id), e)) issue(issues, 'SOURCE_BINDING_MISMATCH', '/evidence', id)
      evidenceHashes.set(e.id, e)
    }
  }
  return sources
}
export const SNAPSHOT_BOOTSTRAP_PATHS = Object.freeze([...CORE])
// Shared scheduling primitives: the full path keeps its original call/issue order.
function bindingHeader(p, bindings, issues) {
  const b = bindings[p]
  if (!object(b) || !Array.isArray(b.sourceIds) || unique(b.sourceIds).length !== b.sourceIds.length || b.sourceIds.some(id => !text(id))) { issue(issues, 'SOURCE_BINDING_MISMATCH', p); return null }
  return b
}
function checkControlBinding(p, b, issues) {
  if (b.sourceIds.length || b.records !== undefined) issue(issues, 'SOURCE_BINDING_MISMATCH', p)
}
function checkFileSources(p, b, sources, used, issues) {
  for (const id of b.sourceIds) {
    used.add(id)
    if (!sources[id] || sources[id].state !== 'verified') {
      issue(issues, 'SOURCE_BINDING_MISMATCH', p)
      for (const x of sources[id]?.issues ?? []) issues.push({ ...x, sourceId: id })
    }
  }
}
function checkLookupBinding(p, b, sources, issues) {
  if (b.records !== undefined || !b.sourceIds.length || b.sourceIds.some(id => sources[id]?.family !== 'lookup') || (sources.lookup?.method === 'cross-check' && !equal(b.sourceIds, ['lookup']))) issue(issues, 'SOURCE_BINDING_MISMATCH', p)
}
function recordBinding(p, recordId, records, b, issues) {
  const ids = records[recordId]
  if (!Array.isArray(ids) || !ids.length || unique(ids).length !== ids.length || ids.some(id => !b.sourceIds.includes(id))) { issue(issues, 'SOURCE_BINDING_MISMATCH', p, recordId); return null }
  return ids
}
function snapshotState({ manifest, documents, fileFacts } = {}, issues, bootstrap = false, draft = false) {
  const docs = object(documents) ? documents : {}, facts = object(fileFacts) ? fileFacts : {}
  const m = object(manifest) ? manifest : {}
  const meta = object(docs['api/meta.json']) ? docs['api/meta.json'] : {}
  const declaration = meta.eligibility
  for (const [p, value] of [['manifest/eligibility', m.eligibility], ['api/meta.json/eligibility', declaration]]) {
    if (!object(value)) issue(issues, 'ELIGIBILITY_MISSING', p)
    else if (value.schemaVersion !== 1 || value.policy !== POLICY) issue(issues, 'ELIGIBILITY_SCHEMA_UNSUPPORTED', p)
    else {
      // The production draft intentionally omits only the two values that are
      // computed from the complete document graph.  If either value is present,
      // it remains subject to the same strict validation as a final snapshot.
      if (own(value, 'status') && !['eligible', 'ineligible'].includes(value.status)) issue(issues, 'ELIGIBILITY_INVALID', p)
      else if (!draft && !own(value, 'status')) issue(issues, 'ELIGIBILITY_INVALID', p)
      if (own(value, 'coverage') && !['complete', 'partial'].includes(value.coverage)) issue(issues, 'ELIGIBILITY_INVALID', p)
      else if (!draft && !own(value, 'coverage')) issue(issues, 'ELIGIBILITY_INVALID', p)
    }
  }
  for (const [p, value] of [['manifest', m], ['api/meta.json', meta]]) {
    if (value.set !== 'TFTSet19' || value.season !== 'S19' || value.queue !== 'RANKED_TFT') issue(issues, 'ELIGIBILITY_INVALID', p)
    for (const key of ['set', 'season', 'queue', 'patch']) if (own(value, key)) identityIssues(value[key], `${p}/${key}`, issues)
  }
  if (!text(m.version) || !object(m.bundle) || m.bundle.path !== `snapshots/${m.version}/data.zip` || !integer(m.bundle.size) || !HEX.test(m.bundle.sha256 ?? '')) issue(issues, 'ELIGIBILITY_INVALID', 'manifest/bundle')
  const files = Array.isArray(m.files) ? m.files : []
  const paths = [], entries = Object.create(null)
  if (!files.length) issue(issues, 'ELIGIBILITY_INVALID', 'manifest/files')
  for (const f of files) {
    if (!object(f) || !apiPath(f.path) || !integer(f.size) || !HEX.test(f.sha256 ?? '') || paths.includes(f.path)) { issue(issues, 'CONTENT_BINDING_MISMATCH', 'manifest/files'); continue }
    paths.push(f.path); entries[f.path] = f
    if ((!bootstrap || CORE.includes(f.path)) && (!own(docs, f.path) || !object(facts[f.path]) || facts[f.path].size !== f.size || facts[f.path].sha256 !== f.sha256)) issue(issues, 'CONTENT_BINDING_MISMATCH', f.path)
  }
  for (const p of CORE) if (!paths.includes(p)) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
  for (const p of unique([...Object.keys(docs), ...Object.keys(facts)])) if (!paths.includes(p) || (bootstrap && !CORE.includes(p))) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
  const sources = recomputeSources(declaration?.sources, issues)
  const bindings = object(declaration?.bindings) ? clone(declaration.bindings) : {}
  if (!object(declaration?.bindings)) issue(issues, 'ELIGIBILITY_MISSING', 'api/meta.json/eligibility/bindings')
  const lookupIds = Object.keys(sources).filter(id => sources[id].family === 'lookup' && sources[id].state === 'verified')
  if (!lookupIds.length) issue(issues, 'SOURCE_UNKNOWN', 'api/lookups.json')
  return { m, meta, docs, facts, paths, entries, sources, bindings, lookupIds }
}
function checkSnapshotDocument(p, doc, state, used, compIds, issues) {
  const { sources, bindings, lookupIds } = state
  const control = ['api/meta.json', 'api/seasons.json', 'api/opgg.json'].includes(p)
  const data = p === 'api/meta.json' || p === 'api/datatft.json' ? doc : wrapper(doc, p, issues)
  if (p !== 'api/meta.json') contentScan(data, p, issues)
  if (p === 'api/seasons.json' && (!Array.isArray(data) || data.length !== 1 || data[0]?.season !== 'S19' || data[0]?.queue !== 'RANKED_TFT')) issue(issues, 'ELIGIBILITY_INVALID', p)
  if (p === 'api/lookups.json' && (!object(data?._metadata) || !['units', 'items', 'traits', 'augments'].every(k => Array.isArray(data?.[k]) && data[k].length))) issue(issues, 'ELIGIBILITY_INVALID', p)
  crossCheckActual(p, data, sources, issues)
  const rows = inventory(p, data, issues)
  if (p === 'api/comps.json') for (const r of rows) {
    compIds.add(r.id)
    if (!/^comp_19_\d+_\d+_ranked$/.test(r.id) && !/^opgg_19_recommended_[1-9][0-9]*$/.test(r.id) && !/^opgg_19_stats_[a-f0-9]{32}$/.test(r.id) && !/^datatft_[a-zA-Z0-9_-]+$/.test(r.id)) issue(issues, /_pbe$/i.test(r.id) ? 'SOURCE_PBE' : 'CONTENT_BINDING_MISMATCH', p, r.id)
  }
  const b = bindingHeader(p, bindings, issues)
  if (!b) return
  if (control) {
    checkControlBinding(p, b, issues)
    if (p === 'api/opgg.json') sourceStatusDocument(data, p, sources, issues)
    return
  }
  checkFileSources(p, b, sources, used, issues)
  if (p === 'api/lookups.json') {
    checkLookupBinding(p, b, sources, issues)
  } else {
    const records = object(b.records) ? b.records : {}
    if (!sameSet(Object.keys(records), rows.map(r => r.id))) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
    const union = new Set()
    for (const r of rows) {
      const ids = recordBinding(p, r.id, records, b, issues)
      if (!ids) continue
      for (const id of ids) {
        union.add(id)
        if (!sources[id] || sources[id].state !== 'verified') issue(issues, 'SOURCE_BINDING_MISMATCH', p, r.id)
        else checkRecordSource(p, r, sources[id], issues)
      }
      if (!lookupIds.some(id => ids.includes(id))) issue(issues, 'SOURCE_BINDING_MISMATCH', p, r.id)
      if (r.refs.some(id => !ids.includes(id) || sources[id]?.state !== 'verified')) issue(issues, 'CONTENT_BINDING_MISMATCH', `${r.path}/sourceMeta/patchRef`, r.id)
      checkDisplayPatch(r, sources, issues)
    }
    if (!sameSet([...union], b.sourceIds)) issue(issues, 'SOURCE_BINDING_MISMATCH', p)
    if (p === 'api/augmentRanking.json' && rows.length === 0) {
      if (data?.ratedIds !== 0 || data?.isCurrentSet !== false || b.sourceIds.length) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
    }
  }
}
function checkSnapshotClosure(state, used, compIds, issues) {
  const { paths, bindings, sources } = state
  for (const p of Object.keys(bindings)) if (!paths.includes(p)) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
  for (const p of paths) if (/^api\/comps\//.test(p) && !compIds.has(p.slice(10, -5))) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
  // Missing detail is not silently supplied by another snapshot.
  for (const id of compIds) if (!paths.includes(`api/comps/${id}.json`)) issue(issues, 'CONTENT_BINDING_MISMATCH', `api/comps/${id}.json`, id)
  for (const [id, source] of Object.entries(sources)) if (source.state !== 'verified' && used.has(id)) issue(issues, 'SOURCE_BINDING_MISMATCH', 'api/meta.json/eligibility/sources', id)
}
function sourceCoverage(sources) {
  if (Object.values(sources).some(s => s.method === 'cross-check' && (s.crossCheck.cascades.length || s.crossCheck.rows.some(r => r.disposition === 'excluded' || r.notCoveredSources.length || Object.values(r.fields).some(v => v.state !== 'checked'))))) return 'partial'
  const familySet = new Set(Object.values(sources).filter(s => s.state === 'verified').map(s => s.family))
  return Object.keys(SOURCE_RULES).every(f => familySet.has(f)) && Object.values(sources).every(s => s.state === 'verified') ? 'complete' : 'partial'
}
function checkSnapshotSummary(state, issues, coverage, bootstrap = false, draft = false) {
  const computedStatus = bootstrap ? 'eligible' : issues.length ? 'ineligible' : 'eligible'
  for (const [p, value] of [['manifest/eligibility', state.m.eligibility], ['api/meta.json/eligibility', state.meta.eligibility]]) {
    if (!object(value)) continue
    if ((!draft || own(value, 'status')) && value.status !== computedStatus) issue(issues, 'ELIGIBILITY_INVALID', p)
    if ((!draft || own(value, 'coverage')) && value.coverage !== coverage) issue(issues, 'ELIGIBILITY_INVALID', p)
  }
}
const dedupeIssues = issues => issues.filter((x, i) => issues.findIndex(y => equal(y, x)) === i)
function evaluateSnapshotEligibility(input, draft = false) {
  const issues = [], state = snapshotState(input, issues, false, draft)
  const used = new Set(), compIds = new Set()
  for (const p of state.paths) checkSnapshotDocument(p, state.docs[p], state, used, compIds, issues)
  checkSnapshotClosure(state, used, compIds, issues)
  const coverage = sourceCoverage(state.sources)
  // This is deliberately the last step: source/content checks establish the
  // candidate summary first, then any declared status/coverage is checked
  // against that candidate.  A contradictory declaration therefore becomes an
  // issue and the fixpoint is ineligible, never a hand-written eligible result.
  checkSnapshotSummary(state, issues, coverage, false, draft)
  const deduped = dedupeIssues(issues)
  return { schemaVersion: 1, policy: POLICY, status: deduped.length ? 'ineligible' : 'eligible', coverage, issues: deduped, sources: state.sources, bindings: state.bindings }
}
export function validateSnapshotEligibility(input = {}) {
  return evaluateSnapshotEligibility(input, false)
}
/**
 * Derive a final summary from a production draft without changing the input.
 * Drafts may omit only manifest/meta status or coverage; all fields that are
 * present still go through the same validation and declaration checks.
 */
export function deriveSnapshotEligibility(input = {}) {
  return evaluateSnapshotEligibility(input, true)
}
// Declaration checks cannot see unread bytes, actual rows, nonempty facets or patchRef.
function checkDeclaredBinding(p, state, used, issues) {
  const { bindings, sources, lookupIds } = state
  const b = bindingHeader(p, bindings, issues)
  if (!b) return
  if (['api/meta.json', 'api/seasons.json', 'api/opgg.json'].includes(p)) { checkControlBinding(p, b, issues); return }
  checkFileSources(p, b, sources, used, issues)
  if (p === 'api/lookups.json') { checkLookupBinding(p, b, sources, issues); return }
  // Same empty-record normalization as full validation; missing/null are not
  // universally invalid when actual rows will be empty.
  const records = object(b.records) ? b.records : {}, union = new Set()
  if (/^api\/comps\//.test(p)) {
    const cid = p.slice(10, -5)
    if (!own(records, cid) || Object.keys(records).some(id => id !== cid && !DETAIL_FACETS.some(facet => id === `${cid}#/${facet}`))) issue(issues, 'CONTENT_BINDING_MISMATCH', p)
  }
  for (const recordId of Object.keys(records)) {
    const ids = recordBinding(p, recordId, records, b, issues)
    if (!ids) continue
    for (const id of ids) {
      union.add(id)
      if (!sources[id] || sources[id].state !== 'verified') issue(issues, 'SOURCE_BINDING_MISMATCH', p, recordId)
    }
    if (!lookupIds.some(id => ids.includes(id))) issue(issues, 'SOURCE_BINDING_MISMATCH', p, recordId)
  }
  if (!sameSet([...union], b.sourceIds)) issue(issues, 'SOURCE_BINDING_MISMATCH', p)
}
function deepFreeze(value) {
  if (object(value) || Array.isArray(value)) {
    for (const item of Object.values(value)) deepFreeze(item)
    Object.freeze(value)
  }
  return value
}
const CONTEXT_TOKEN = Symbol('snapshotEligibilityContext')
let inspectContext
class SnapshotContext {
  #state
  static { inspectContext = value => object(value) && #state in value ? value.#state : null }
  constructor(token, state) {
    if (token !== CONTEXT_TOKEN) throw new TypeError('Invalid snapshot eligibility context')
    this.#state = deepFreeze(clone(state))
    Object.freeze(this)
  }
  get identity() { return this.#state.identity }
  get manifest() { return this.#state.manifest }
  get meta() { return this.#state.meta }
  get sources() { return this.#state.sources }
  get bindings() { return this.#state.bindings }
  get coverage() { return this.#state.coverage }
  get compIds() { return this.#state.compIds }
  get checkedPaths() { return this.#state.checkedPaths }
  get pendingPaths() { return this.#state.pendingPaths }
}
Object.freeze(SnapshotContext.prototype)
Object.freeze(SnapshotContext)
function createContext(state, compIds, coverage) {
  return new SnapshotContext(CONTEXT_TOKEN, {
    identity: { version: state.m.version, bundleSha256: state.m.bundle.sha256 },
    manifest: state.m, meta: state.meta, sources: state.sources, bindings: state.bindings,
    coverage, compIds: [...compIds], checkedPaths: SNAPSHOT_BOOTSTRAP_PATHS,
    pendingPaths: state.paths.filter(p => !CORE.includes(p)), entries: state.entries, lookupIds: state.lookupIds,
  })
}
export function validateSnapshotBootstrap(input) {
  const issues = [], state = snapshotState(object(input) ? input : {}, issues, true)
  const used = new Set(), compIds = new Set()
  for (const p of state.paths) checkDeclaredBinding(p, state, used, issues)
  for (const p of CORE) if (state.paths.includes(p)) checkSnapshotDocument(p, state.docs[p], state, used, compIds, issues)
  checkSnapshotClosure(state, used, compIds, issues)
  const coverage = sourceCoverage(state.sources)
  checkSnapshotSummary(state, issues, coverage, true)
  const checked = dedupeIssues(issues)
  return Object.freeze({ phase: 'bootstrap', status: checked.length ? 'rejected' : 'ready', issues: deepFreeze(checked), context: checked.length ? null : createContext(state, compIds, coverage) })
}
export function validateSnapshotDocument(input) {
  const args = object(input) ? input : {}, state = inspectContext(args.context)
  const path = typeof args.path === 'string' ? args.path : '', issues = []
  if (!state) issue(issues, 'ELIGIBILITY_INVALID', 'context')
  else if (!apiPath(path) || !own(state.entries, path)) issue(issues, 'CONTENT_BINDING_MISMATCH', path)
  else {
    const entry = state.entries[path], fact = args.fileFact
    if (!object(fact) || fact.size !== entry.size || fact.sha256 !== entry.sha256) issue(issues, 'CONTENT_BINDING_MISMATCH', path)
    else checkSnapshotDocument(path, args.document, state, new Set(), new Set(), issues)
  }
  const checked = dedupeIssues(issues)
  return Object.freeze({ phase: 'document', status: checked.length ? 'rejected' : 'verified', identity: state?.identity ?? null, path, issues: deepFreeze(checked) })
}
export class EligibilityError extends Error {
  constructor(result) {
    const code = result.issues[0]?.code ?? 'ELIGIBILITY_INVALID'
    super(code)
    this.name = 'EligibilityError'
    this.code = code
    this.issues = clone(result.issues)
  }
}
export function assertSnapshotEligibility(input) {
  const result = validateSnapshotEligibility(input)
  if (result.status !== 'eligible') throw new EligibilityError(result)
  return result
}
