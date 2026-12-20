// Q2′ adapter: verified sealed bytes -> source observations -> the shared pure gate.
// No network, downloaded code execution, decryption, inferred aliases, or qualification shortcut.
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { auditMetaLookupReferences, convertDataTftS19, CONVERTER_VERSION } from './datatft-lookups.mjs'
import { extractLookupMetadata } from './opgg.mjs'
import { assessSourceEligibility } from '../shared/snapshot-eligibility.mjs'

export const CROSS_CHECK_VERSION = 'lookup-crosscheck-adapter-v1'
export const TABLES = Object.freeze(['units', 'items', 'traits', 'augments'])
const PROVIDERS = ['datatft', 'metatft', 'opgg']
const own = (o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k)
const object = o => o !== null && typeof o === 'object' && !Array.isArray(o)
const clone = o => structuredClone(o)
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const esc = s => String(s).replaceAll('~', '~0').replaceAll('/', '~1')
const ref = (artifactId, pointer) => ({ artifactId, pointer })
const failure = message => { throw new Error(`LOOKUP_CROSSCHECK_INVALID: ${message}`) }
const cell = (raw, refs, scope) => ({ state: raw === undefined ? 'missing' : raw === null ? 'null'
  : raw === '' || Array.isArray(raw) && !raw.length ? 'empty' : 'value',
  ...(raw === undefined ? {} : { raw: clone(raw) }), refs, ...(scope ? { scope } : {}) })
const scope = key => ({ meaning: key, unit: key === 'cost' ? 'gold' : key === 'stats.range' ? 'hexes' : 'scalar',
  level: 'base', state: 'base', patch: '19.1c' })
const NUMERIC = ['cost', ...['armor', 'magicResist', 'mana', 'initialMana', 'range', 'attackSpeed'].map(k => `stats.${k}`)]
const at = (value, pointer) => pointer.split('/').slice(1).reduce((v, k) =>
  v != null && own(v, k.replaceAll('~1', '/').replaceAll('~0', '~')) ? v[k.replaceAll('~1', '/').replaceAll('~0', '~')] : undefined, value)
const identityFields = ['traitApiNames', 'composition', 'associatedTraits', 'rarity', 'category', 'role', 'form']
const channelPointers = ['/channel', '/release', '/queue', '/queue_id', '/patch', '/_metadata/patch',
  '/_metadata/channel', '/_metadata/release', '/_metadata/seededFrom', '/seededFrom']
const pbe = value => typeof value === 'string' && /_latest|(?:^|[./_?&=-])pbe(?:[./_?&=-]|$)/i.test(value)
const metaEndpoints = {
  'metatft-pool': '/tft-comps-api/comps_data', 'metatft-stats': '/tft-comps-api/comps_stats',
  'metatft-detail': '/tft-comps-api/comp_details', 'metatft-units': '/tft-stat-api/units',
  'metatft-items': '/tft-stat-api/items', 'metatft-ranking': '/tft-stat-api/augments_tiers',
}

// The source consumer, not the order in which captures were listed, fixes the quality codebook.
const consumerSHA = '80a477d6d58c931ae94107c981a31b74324bd4e5a2eb5899eb642c92a2df9723'
// The served desktop-shell.json is the only place the raw module's path and the 19.1c version are
// published, so its bytes are sealed too: a swapped shell that keeps every relationship intact
// must not pass as the same parent.
const shellSHA = '441c80dfbf7265d75a7a709429e980f299043a0d65db040a9b1f1d017b85c8e0'
const dataRoles = {
  'datatft-config': ['001', /^\/desktop-shell\.json$/],
  'datatft-module': ['003', /^\/assets\/data-cn-[\w-]+\.js$/],
  'datatft-consumer': ['006', /^\/assets\/h5-standalone-80a477d6d58c931a\.js$/],
  'datatft-bootstrap': ['009', /^\/assets\/bootstrap-[\w-]+\.js$/],
}
const opggPaths = { A01: '/zh-cn/tft/set/19', A02: '/zh-cn/tft/tools/team-builder', A03: '/zh-cn/tft/meta-trends/comps' }
const metaRoles = { '001': 'metatft-pool', '002': 'metatft-stats', '003': 'metatft-units', '004': 'metatft-items', '006': 'metatft-ranking' }
function captureUrl(record) {
  if (!object(record) || typeof record.id !== 'string' || record.method !== 'GET' || !PROVIDERS.includes(record.provider)) failure('invalid capture method/provider')
  const url = new URL(record.url)
  if (pbe(decodeURIComponent(url.href)) || pbe(record.path) || record.path === 'MetaTFT/005.body') failure(`PBE lookup forbidden: ${record.id}`)
  const { provider, role, format } = record
  const slot = record.id.slice(provider.length + 1)
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port || record.url !== url.href
    || record.id !== `${provider}-${slot}` || !Number.isFinite(Date.parse(record.capturedAt))
    || new Set(url.searchParams.keys()).size !== url.searchParams.size) failure(`invalid HTTP identity: ${record.id}`)
  const valid = provider === 'datatft' ? ['datatft.com', 'www.datatft.com'].includes(url.hostname) && !url.search
    && own(dataRoles, role) && dataRoles[role][0] === slot && dataRoles[role][1].test(url.pathname)
    && record.path === `dataTFT/${slot}.body` && format === (role === 'datatft-config' ? 'json' : 'text')
    : provider === 'metatft' ? url.hostname === 'api-hc.metatft.com' && url.pathname === metaEndpoints[role] && format === 'json'
      && /^\d{3}$/.test(slot) && role === (Number(slot) >= 7 ? 'metatft-detail' : metaRoles[slot]) && record.path === `MetaTFT/${slot}.body`
      : url.hostname === 'op.gg' && !url.search && own(opggPaths, slot) && url.pathname === opggPaths[slot]
        && role === 'opgg-basic' && format === 'html' && record.path === `opgg/${slot}.bin`
  if (!valid) failure(`capture role/endpoint mismatch: ${record.id}`)
  return url
}

/** Fail before JSON parsing if the supplied original body commitment does not match. */
export function parseSealedCapture(record, bytes) {
  if (!object(record) || !Buffer.isBuffer(bytes) || !Number.isSafeInteger(record.bytes) || record.bytes < 1
    || !/^[a-f0-9]{64}$/.test(record.sha256 ?? '') || bytes.length !== record.bytes || hash(bytes) !== record.sha256) {
    failure(`original bytes/SHA mismatch: ${record?.id ?? 'missing-id'}`)
  }
  if (record.status !== 200 || record.bodyComplete !== true || record.truncated === true) failure(`incomplete HTTP body: ${record.id}`)
  const url = captureUrl(record)
  const json = record.format === 'json'
  const doc = json ? JSON.parse(bytes.toString('utf8')) : bytes.toString('utf8')
  if (json && channelPointers.some(pointer => pbe(at(doc, pointer)))) failure(`PBE lookup forbidden: ${record.id}`)
  const observed = json ? { '': clone(doc) } : {}
  return { record: clone(record), doc, bytes: Buffer.from(bytes), evidence: {
    id: record.id, sha256: record.sha256, bytes: record.bytes, capturedAt: record.capturedAt, httpStatus: record.status,
    request: { method: record.method, url: record.url, identity: Object.fromEntries(url.searchParams) }, observed,
  } }
}

async function sealedFile(root, item) {
  if (!object(item) || typeof item.path !== 'string' || path.isAbsolute(item.path)
    || item.path.split(/[\\/]/).some(p => p === '..' || !p)) failure('invalid sealed relative path')
  const file = path.resolve(root, item.path), actual = await fs.realpath(file)
  if (!actual.startsWith(`${await fs.realpath(root)}${path.sep}`)) failure('sealed path escapes root')
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.isSymbolicLink()) failure(`nonregular sealed input: ${item.path}`)
  const bytes = await fs.readFile(file)
  if (bytes.length !== item.bytes || hash(bytes) !== item.sha256) failure(`sealed file commitment mismatch: ${item.path}`)
  return bytes
}

function validateManifest(manifest) {
  if (!object(manifest) || manifest.schemaVersion !== 1 || !Array.isArray(manifest.captures)) failure('invalid seal manifest')
  const ids = new Set(), paths = new Set(), urls = new Set(), roles = new Map()
  for (const row of manifest.captures) {
    const url = captureUrl(row)
    url.searchParams.sort()
    if (ids.has(row.id)) failure(`duplicate capture id: ${row.id}`)
    if (paths.has(row.path)) failure(`duplicate capture path: ${row.path}`)
    if (urls.has(url.href)) failure(`duplicate capture URL: ${url.href}`)
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 1 || !/^[a-f0-9]{64}$/.test(row.sha256 ?? '')
      || row.status !== 200 || row.bodyComplete !== true || row.truncated === true) failure(`invalid capture commitment: ${row.id}`)
    ids.add(row.id); paths.add(row.path); urls.add(url.href)
    roles.set(row.role, [...(roles.get(row.role) ?? []), row])
    if (row.provider === 'metatft') {
      const expected = row.role === 'metatft-detail' ? ['queue', 'cluster_id', 'comp']
        : row.role === 'metatft-ranking' ? [] : row.role === 'metatft-pool' ? ['queue']
          : ['queue', 'patch', 'days', 'permit_filter_adjustment']
      if ([...url.searchParams.keys()].some(k => !expected.includes(k))
        || expected.some(k => !url.searchParams.has(k))
        || (row.role !== 'metatft-ranking' && url.searchParams.get('queue') !== '1100')
        || (expected.includes('patch') && (url.searchParams.get('patch') !== 'current' || url.searchParams.get('days') !== '1'
          || url.searchParams.get('permit_filter_adjustment') !== 'true'))
        || (expected.includes('comp') && ['comp', 'cluster_id'].some(key => !/^\d+$/.test(url.searchParams.get(key))))) failure(`invalid MetaTFT request identity: ${row.id}`)
    }
  }
  for (const role of Object.keys(dataRoles)) if (roles.get(role)?.length !== 1) failure(`capture role count mismatch: ${role}`)
  if (roles.get('datatft-consumer')[0].sha256 !== consumerSHA) failure('dataTFT consumer codebook mismatch')
  for (const [entry, filename] of [[manifest.decoded, 'current-decoded.json'], [manifest.decoderReceipt, 'aws-processing-receipt.json'],
    [manifest.decoder, 'process-current-v2.aws.py']]) {
    if (!object(entry) || entry.path !== `dataTFT/${filename}` || paths.has(entry.path)
      || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || !/^[a-f0-9]{64}$/.test(entry.sha256 ?? '')) failure('invalid sealed metadata identity')
    paths.add(entry.path)
  }
  if (manifest.decoded.id !== 'datatft-decoded' || manifest.decoder.id !== manifest.decoder.path
    || !Array.isArray(manifest.decoded.parentIds) || manifest.decoded.parentIds.length !== 2
    || manifest.decoded.parentIds[0] !== roles.get('datatft-module')[0].id
    || manifest.decoded.parentIds[1] !== roles.get('datatft-bootstrap')[0].id) failure('invalid decoded parent identity')
  return manifest
}

// Recheck both when loading the seal and when accepting the in-memory bytes at the public boundary.
function verifyParents(captures, parentIds, decoder, decodedBytes) {
  const byRole = role => {
    const matches = captures.filter(c => c.record.role === role)
    if (matches.length !== 1) failure(`capture role count mismatch: ${role}`)
    return matches[0]
  }
  const config = byRole('datatft-config'), consumer = byRole('datatft-consumer')
  const module = byRole('datatft-module'), bootstrap = byRole('datatft-bootstrap')
  if (!decoder || !Array.isArray(parentIds) || parentIds[0] !== module.record.id || parentIds[1] !== bootstrap.record.id
    || decoder.moduleBody !== path.basename(module.record.path) || decoder.bootstrapBody !== path.basename(bootstrap.record.path)
    || module.record.sha256 !== decoder.moduleSha256 || bootstrap.record.sha256 !== decoder.bootstrapSha256
    || decodedBytes.length !== decoder.plaintextBytes || hash(decodedBytes) !== decoder.plaintextSha256
    || decoder.ciphertextRoundtripIdentical !== true || config.record.sha256 !== shellSHA || !config.doc?.gameData?.path
    || new URL(config.doc.gameData.path, config.record.url).href !== module.record.url
    || !bootstrap.doc.includes(`import("./${path.basename(module.record.url)}")`)
    || consumer.record.sha256 !== consumerSHA || !consumer.doc.includes('"/desktop-shell.json"')
    || new URL('/desktop-shell.json', consumer.record.url).href !== config.record.url
    || new URL(bootstrap.record.url).origin !== new URL(module.record.url).origin) {
    failure('decoded table does not bind the frozen raw module/bootstrap/config/consumer receipt')
  }
  return { config, consumer, module, bootstrap }
}

/** Explicit on-disk seal, never the old data/current lookup or a remote _latest. */
export async function loadLookupEvidence(root) {
  if (typeof root !== 'string' || !root) failure('lookup evidence root is required')
  const manifest = validateManifest(JSON.parse(await fs.readFile(path.join(root, 'lookup-evidence.json'), 'utf8')))
  const captures = []
  for (const row of manifest.captures) captures.push(parseSealedCapture(row, await sealedFile(root, row)))
  const decodedBytes = await sealedFile(root, manifest.decoded)
  const receiptBytes = await sealedFile(root, manifest.decoderReceipt)
  const decoderBytes = await sealedFile(root, manifest.decoder)
  const receipt = JSON.parse(receiptBytes.toString('utf8'))
  const { config } = verifyParents(captures, manifest.decoded.parentIds, receipt.decoder, decodedBytes)
  const converterFacts = [{ id: manifest.decoder.id, version: 'sealed-current-v2', sha256: hash(decoderBytes) }]
  for (const [id, version, file] of [
    ['server/lookup-cross-check.mjs', CROSS_CHECK_VERSION, new URL('./lookup-cross-check.mjs', import.meta.url)],
    ['server/datatft-lookups.mjs', CONVERTER_VERSION, new URL('./datatft-lookups.mjs', import.meta.url)],
    ['server/opgg.mjs', 'lookup-static-v1', new URL('./opgg.mjs', import.meta.url)],
  ]) converterFacts.push({ id, version, sha256: hash(await fs.readFile(file)) })
  return { captures, decoder: receipt.decoder, decoded: { id: manifest.decoded.id, doc: JSON.parse(decodedBytes.toString('utf8')), rawBytes: decodedBytes,
    bytes: decodedBytes.length, sha256: hash(decodedBytes), parentIds: [...manifest.decoded.parentIds, config.record.id], converterId: manifest.decoder.id },
  converterFacts }
}

function derived(id, doc, parentIds, converterId) {
  const bytes = Buffer.from(JSON.stringify(doc))
  return { id, kind: 'derived-json', sha256: hash(bytes), bytes: bytes.length, parentIds, converterId, observed: { '': clone(doc) } }
}
function addIdentity(providers, provider, artifactId, doc, pointers) {
  for (const p of pointers) if (at(doc, p) !== undefined) providers[provider].identityRefs.push(ref(artifactId, p))
}
// Q1 identity is read from the response's own body only. A response whose own identity fact is
// missing is recorded and contributes no identity ref, so no summary, sibling response or later
// statistic can stand in for the fact it did not observe.
const q1Core = {
  pool: ['/tft_set', '/queue_id', '/cluster_id', '/results/data/cluster_id', '/results/data/tft_set'],
  stats: ['/tft_set', '/queue_id', '/resolved_patch', '/cluster_id'],
  units: ['/tft_set', '/queue_id', '/resolved_patch'],
  items: ['/tft_set', '/queue_id', '/resolved_patch'],
  ranking: ['/tft_set', '/queue_id', '/tier_list_set'],
  detail: ['/tft_set', '/queue_id', '/cluster_id', '/results/cluster'],
}
// Q1 root check: the identity facts a response reports about itself must agree with the request
// that produced it. A body fact that contradicts its own request (wrong cluster/comp/queue/set)
// is not that response's identity: it keeps the raw value for audit but neither votes nor
// contributes an identity ref, exactly like a fact the response never observed.
const q1RequestKey = {
  '/tft_set': 'tft_set', '/queue_id': 'queue', '/cluster_id': 'cluster_id', '/results/cluster': 'comp',
  '/results/data/cluster_id': 'cluster_id', '/results/data/tft_set': 'tft_set',
}
const q1RequestValue = (record, pointer) => {
  const key = q1RequestKey[pointer]
  if (!key || typeof record?.url !== 'string') return undefined
  const params = new URL(record.url).searchParams
  return params.has(key) ? params.get(key) : undefined
}
const q1Same = (observed, requested) => observed === requested || String(observed) === String(requested)
function q1Identity(doc, role, record) {
  return (q1Core[role] ?? []).map(pointer => {
    const raw = at(doc, pointer)
    if (raw === undefined) return { pointer, state: 'missing' }
    const requested = q1RequestValue(record, pointer)
    if (requested !== undefined && !q1Same(raw, requested)) {
      return { pointer, state: 'mismatch', raw: clone(raw), request: requested }
    }
    return { pointer, state: 'present', raw: clone(raw) }
  })
}
// Every derived artifact names sealed ancestors only; an edge that lost its parent or its
// signature fails before any body is read for identity.
function assertSealChain(artifacts, edges) {
  const byId = new Map(artifacts.map(artifact => [artifact.id, artifact]))
  for (const { from, to } of edges) {
    const child = byId.get(from), parent = byId.get(to)
    if (!child || !parent || !/^[a-f0-9]{64}$/.test(parent.sha256 ?? '') || !child.parentIds.includes(to))
      failure(`sealed derived parent chain is unbound: ${from} <- ${to}`)
  }
  for (const artifact of artifacts.filter(a => a.kind === 'derived-json')) {
    if (!artifact.parentIds.length || artifact.parentIds.some(id => !byId.has(id))) failure(`sealed derived parent is missing: ${artifact.id}`)
  }
}
function normalize(id, aliases) { return aliases.find(a => a.from === id)?.to ?? id }
function observation(provider, rawId, entityKind, refs, fields, aliases) {
  return { provider, rawId, canonicalId: normalize(rawId, aliases), entityKind, refs, fields }
}

// Keep the audit's token indexes and original IDs. Diagnostic facets and malformed
// rows never become votes. The shared kernel alone decides Q1 for each response.
function metaProjection(lookup, { record, doc, evidence }) {
  const identity = ['/tft_set', '/queue_id', '/resolved_patch', '/tier_list_set', '/cluster_id',
    '/results/data/cluster_id', '/results/data/tft_set', '/results/cluster']
  const source = { id: record.id, doc }, role = record.role.slice('metatft-'.length)
  const auditInput = role === 'pool' ? { comps: source } : role === 'detail'
    ? { details: [{ ...source, compId: evidence.request.identity.comp }] } : { [role]: source }
  const audit = auditMetaLookupReferences(lookup, auditInput)
  // The audit's own shape issues are re-derived with their family by projectMetaReferences; this list holds
  // only the page-level ones found below, so the same issue is never reported twice.
  const pageShapeIssues = []
  const refs = audit.references
  // A reference the page adds itself carries its family and facet so the projection can locate it.
  const add = (kind, pointer, family, facet) => refs.push({ kind, id: at(doc, pointer), pointer,
    ...(family === undefined ? {} : { family }), ...(facet === undefined ? {} : { facet }) })
  if (role === 'stats') doc.results.forEach((_, i) => identity.push(`/results/${i}/cluster`))
  if (role === 'units' || role === 'items') for (const r of refs) identity.push(r.pointer)
  if (role === 'ranking') (doc.content?.content?.tierList ?? []).forEach((group, i) => (group.content ?? []).forEach((r, j) => {
    const pointer = `/content/content/tierList/${i}/content/${j}`
    identity.push(`${pointer}/id`, `${pointer}/type`)
    if (r.type === 'augment') add('augments', `${pointer}/id`, 'ranking', 'tierList')
  }))
  if (role === 'pool') for (const [id, row] of Object.entries(doc.results?.data?.cluster_details ?? {})) {
    const p = `/results/data/cluster_details/${esc(id)}`
    identity.push(`${p}/Cluster`)
    for (const key of Object.keys(row.build_items ?? {})) add('items', `${p}/build_items/${esc(key)}/itemNames`, 'pool', 'build_items')
    ;(row.top_itemNames ?? []).forEach((_, i) => add('items', `${p}/top_itemNames/${i}/itemNames`, 'pool', 'top_itemNames'))
  }
  if (role === 'detail') {
    for (const [array, key, table] of [['unit_stats', 'unit', 'units'], ['traits', 'trait', 'traits']]) {
      const rows = doc.results?.[array], p = `/results/${array}`
      if (!Array.isArray(rows)) pageShapeIssues.push({ pointer: p, reason: 'Expected array', family: `detail:${record.id}`, facet: array })
      else rows.forEach((_, i) => add(table, `${p}/${i}/${key}`, `detail:${record.id}`, array))
    }
  }
  return { projection: projectMetaReferences(lookup, refs, audit.families, pageShapeIssues), identity }
}

// One index per lookup table, keyed by the apiName a reference points at and valued with the
// pointers of every row that claims it. Several rows for one apiName stay separate candidates.
function metaLookupIndexes(lookup) {
  const indexes = new Map(TABLES.map(table => [table, new Map()]))
  for (const table of TABLES) {
    const rows = Array.isArray(lookup?.[table]) ? lookup[table] : []
    rows.forEach((row, i) => {
      const apiName = row?.apiName
      if (typeof apiName !== 'string' || apiName === '') return
      if (!indexes.get(table).has(apiName)) indexes.get(table).set(apiName, [])
      indexes.get(table).get(apiName).push(`/${table}/${i}`)
    })
  }
  return indexes
}

/** Same vocabulary as the audit: an empty ID is invalid, one candidate resolves, many conflict, none is missing. */
function metaResolve(indexes, table, id) {
  const candidates = typeof id === 'string' && id !== '' ? indexes.get(table)?.get(id) ?? [] : []
  const status = typeof id !== 'string' || id === '' ? 'invalid-id'
    : candidates.length === 1 ? 'resolved' : candidates.length ? 'conflict' : 'missing'
  return { status, candidates: [...candidates] }
}

/**
 * Pure projection of one meta page's references. Groups every referenced ID by `table:rawId`, keeps
 * the audit's `status` and `candidates` untouched (and derives them from the sealed lookup for the
 * references a page adds itself), and records one occurrence per pointing slot with its family,
 * facet and component so a later gate can name the exact meta table, slot and row. Resolved
 * references keep the earlier byte shape; unresolved ones gain the audit's fields instead of
 * disappearing.
 */
export function projectMetaReferences(lookup, refs, families = {}, extraShapeIssues = []) {
  const indexes = metaLookupIndexes(lookup)
  const familyOf = new Map()
  for (const [name, family] of Object.entries(families ?? {})) {
    for (const row of family?.references ?? []) familyOf.set(row, name)
  }
  const shapeIssues = []
  for (const [name, family] of Object.entries(families ?? {})) {
    for (const issue of family?.shapeIssues ?? []) shapeIssues.push({ pointer: issue.pointer, reason: issue.reason, family: name })
  }
  for (const issue of extraShapeIssues) shapeIssues.push(issue)
  const invalidParents = new Set(shapeIssues.map(issue => issue.pointer.slice(0, issue.pointer.lastIndexOf('/'))))
  const groups = new Map()
  for (const row of refs) {
    const { kind: table, id: rawId, pointer, tokenIndex, originalId, facet, compId, nameIndex, nameType } = row
    const family = row.family ?? familyOf.get(row) ?? null
    if (typeof rawId !== 'string' || !rawId.trim()) {
      shapeIssues.push({ pointer, reason: 'Missing/invalid ID', family, facet: facet ?? null, compId: compId ?? null })
      continue
    }
    if (invalidParents.has(pointer.slice(0, pointer.lastIndexOf('/'))) && pointer.startsWith('/results/itemNames/')) continue
    // status is a pure function of (table, rawId) in both paths, so the first occurrence decides the group.
    const evidence = typeof row.status === 'string' ? { status: row.status, candidates: [...(row.candidates ?? [])] }
      : metaResolve(indexes, table, rawId)
    const key = `${table}:${rawId}`
    if (!groups.has(key)) groups.set(key, { table, rawId, sourcePointer: pointer, tokenIndex, ...evidence, family, occurrences: [] })
    groups.get(key).occurrences.push({ pointer, tokenIndex, originalId, family, facet: facet ?? null, compId: compId ?? null,
      ...(nameIndex === undefined ? {} : { nameIndex }), ...(nameType === undefined ? {} : { nameType }) })
  }
  return { references: [...groups.values()], shapeIssues }
}

/**
 * Pure: every unresolved reference on a projected meta page becomes one locatable diagnostic, so a
 * gate reports the exact meta table, family, facet and slot instead of silently dropping it. A page
 * whose references all resolve and whose rows keep their shape reports `clean` with no entries.
 * The vocabulary covers all four audit statuses; `invalid-id` stays listed even when the projection
 * turns such a row into a shape issue first, so no status can disappear without a report.
 */
export function diagnoseMetaPage(projection) {
  const locator = entry => ({
    table: entry.table,
    rawId: entry.rawId,
    family: entry.family ?? null,
    sourcePointer: entry.sourcePointer,
    candidates: [...(entry.candidates ?? [])],
    tokenIndex: entry.tokenIndex ?? null,
    occurrences: (entry.occurrences ?? []).map(occurrence => ({ pointer: occurrence.pointer,
      tokenIndex: occurrence.tokenIndex ?? null, facet: occurrence.facet ?? null, compId: occurrence.compId ?? null })),
  })
  const missing = [], conflicts = [], invalidIds = []
  for (const entry of projection?.references ?? []) {
    if (entry.status === 'missing') missing.push({ code: 'META_REFERENCE_MISSING', ...locator(entry) })
    else if (entry.status === 'conflict') conflicts.push({ code: 'META_REFERENCE_CONFLICT', ...locator(entry) })
    else if (entry.status === 'invalid-id') invalidIds.push({ code: 'META_REFERENCE_INVALID_ID', ...locator(entry) })
  }
  const shapeIssues = (projection?.shapeIssues ?? []).map(issue => ({ code: 'META_PAGE_SHAPE', pointer: issue.pointer,
    reason: issue.reason, family: issue.family ?? null,
    ...(issue.facet === undefined ? {} : { facet: issue.facet }),
    ...(issue.compId === undefined ? {} : { compId: issue.compId }) }))
  const references = projection?.references?.length ?? 0
  const unresolved = missing.length + conflicts.length + invalidIds.length
  return {
    status: unresolved || shapeIssues.length ? 'needs-review' : 'clean',
    counts: { references, resolved: references - unresolved, missing: missing.length,
      conflict: conflicts.length, invalidId: invalidIds.length, shapeIssues: shapeIssues.length },
    missing, conflicts, invalidIds, shapeIssues,
  }
}

/** Input captures are parseSealedCapture results; the seal loader supplies the existing decoder commitment. */
export function buildLookupFacts({ captures, decoded, decoder, converterFacts }) {
  if (!Array.isArray(captures) || !decoded?.doc || !Array.isArray(converterFacts)) failure('missing verified input')
  // Re-verify at this public boundary too: a caller cannot edit parsed docs after sealing.
  captures = captures.map(c => parseSealedCapture(c.record, c.bytes))
  if (!Buffer.isBuffer(decoded.rawBytes) || decoded.rawBytes.length !== decoded.bytes || hash(decoded.rawBytes) !== decoded.sha256) failure('decoded original commitment mismatch')
  decoded = { ...decoded, doc: JSON.parse(decoded.rawBytes.toString('utf8')) }
  const providers = Object.fromEntries(PROVIDERS.map(p => [p, { state: 'unknown', issues: [], identityRefs: [] }]))
  const artifacts = captures.map(c => ({ id: c.record.id, kind: 'http-body', sha256: c.record.sha256,
    bytes: c.record.bytes, parentIds: [], observed: clone(c.evidence.observed) }))
  const aliases = [], observations = Object.fromEntries(TABLES.map(t => [t, []]))
  const { config, consumer, module, bootstrap } = verifyParents(captures, decoded.parentIds, decoder, decoded.rawBytes)
  if (decoded.parentIds.length !== 3 || decoded.parentIds[2] !== config.record.id) failure('missing dataTFT raw parent')
  if (config.doc?.platforms?.tft?.versions?.['19'] !== '19.1c') failure('dataTFT original version is not 19.1c')
  addIdentity(providers, 'datatft', config.record.id, config.doc, ['/platforms/tft/versions/19'])
  artifacts.push({ id: decoded.id, kind: 'derived-json', sha256: decoded.sha256, bytes: decoded.bytes,
    parentIds: clone(decoded.parentIds), converterId: decoded.converterId, observed: { '': clone(decoded.doc) } })
  const aliasMap = config.doc?.gameData?.seasonRules?.['19']?.heroAliases
  for (const [from, to] of Object.entries(aliasMap ?? {})) aliases.push({ from, to,
    basis: ref(config.record.id, `/gameData/seasonRules/19/heroAliases/${esc(from)}`) })
  const { lookup, report } = convertDataTftS19(decoded.doc, { config: config.doc })
  const projectionId = 'datatft-projection'
  artifacts.push(derived(projectionId, lookup, [decoded.id, config.record.id, consumer.record.id], 'server/datatft-lookups.mjs'))
  // The sealed parent chain of the derived table: raw module/bootstrap/shell bytes -> decoded
  // table -> projection, with the consumer that fixed the codebook as a verified, retained parent.
  const sealEdges = [
    { from: decoded.id, to: module.record.id }, { from: decoded.id, to: bootstrap.record.id },
    { from: decoded.id, to: config.record.id }, { from: projectionId, to: decoded.id },
    { from: projectionId, to: config.record.id }, { from: projectionId, to: consumer.record.id },
  ]
  const traceByTarget = new Map(report.fields.filter(f => f.sourcePointer).map(f => [f.target, f]))
  const proofRefs = []
  // Retain the decoded scalar independently of its normalized comparison cell. Missing paths are
  // intentionally absent from observed, never materialized as null/empty or zero.
  const sourceCell = pointer => {
    const raw = at(decoded.doc, pointer), sourceRef = ref(decoded.id, pointer)
    if (raw !== undefined) proofRefs.push(sourceRef)
    return { ...cell(raw, [sourceRef]), type: raw === undefined ? 'missing' : raw === null ? 'null' : Array.isArray(raw) ? 'array' : typeof raw }
  }
  for (const row of report.rows) {
    const [table, indexText] = (row.normalizedPointer ?? '').split('/').slice(1)
    if (!TABLES.includes(table)) continue
    const output = lookup[table][Number(indexText)], source = row.raw, fields = {}
    const kind = table === 'units' ? row.table === 'summons19' ? 'board-object' : 'unit'
      : table === 'items' ? 'item' : table === 'traits' ? 'trait' : 'augment'
    fields.$output = cell(output, [ref(projectionId, row.normalizedPointer)])
    for (const key of NUMERIC) {
      const value = key.split('.').reduce((v, k) => v?.[k], output)
      if (value !== undefined) fields[key] = cell(value, [ref(projectionId, `${row.normalizedPointer}/${key.replaceAll('.', '/')}`)], scope(key))
    }
    for (const key of identityFields) if (own(output, key)) fields[key] = cell(output[key], [ref(projectionId, `${row.normalizedPointer}/${key}`)])
    // Every projected value remains disclosed even when it has no independent comparison field.
    for (const key of Object.keys(output)) if (key !== 'apiName' && !own(fields, key) && key !== 'stats') {
      fields[key] = cell(output[key], [ref(projectionId, `${row.normalizedPointer}/${esc(key)}`)])
    }
    const rawId = table === 'augments' ? source.hexId : source.key
    const entry = observation('datatft', rawId, kind,
      [ref(decoded.id, `${row.pointer}/${table === 'augments' ? 'hexId' : 'key'}`)], fields, aliases)
    const originals = {}
    if (row.table === 'heros19') {
      for (const field of [...NUMERIC, 'role', 'shopUnit']) {
        const trace = traceByTarget.get(`${row.normalizedPointer}/${field.replaceAll('.', '/')}`)
        if (trace) originals[field] = sourceCell(trace.sourcePointer)
      }
      originals.raceIds = sourceCell(`${row.pointer}/raceIds`)
      originals.jobIds = sourceCell(`${row.pointer}/jobIds`)
    }
    if (table === 'items') for (const field of ['formula', 'traitId']) originals[field] = sourceCell(`${row.pointer}/${field}`)
    if (table === 'augments') {
      const trace = traceByTarget.get(`${row.normalizedPointer}/rarity`)
      if (trace?.sourceConsumer) {
        if (trace.sourceConsumer.sha256 !== consumer.record.sha256 || trace.sourceConsumer.captureId !== 'dataTFT/006') failure('consumer does not match rarity codebook')
        originals.rarity = { group: trace.sourceGroupIndex, sourcePointer: trace.sourcePointer, artifactId: decoded.id,
          consumerId: consumer.record.id, byteSpans: trace.sourceConsumer.byteSpans }
      }
    }
    if (Object.keys(originals).length) entry.originals = originals
    observations[table].push(entry)
  }
  const metaPages = [], metaQ1 = []
  for (const capture of captures.filter(c => c.record.provider === 'metatft')) {
    const { doc, record } = capture
    const role = record.role.slice('metatft-'.length), q1 = q1Identity(doc, role, record)
    // 缺失与不匹配都不投票：missing 列出所有未通过 Q1 根校的指针，issues 逐条留下原因。
    const failed = q1.filter(fact => fact.state !== 'present')
    const missing = failed.map(fact => fact.pointer)
    const metaQ1Issues = failed.map(fact => ({ code: 'LOOKUP_IDENTITY_MISMATCH', pointer: fact.pointer, state: fact.state,
      observed: fact.state === 'mismatch' ? clone(fact.raw) : null, request: fact.state === 'mismatch' ? fact.request : null }))
    const { projection, identity } = metaProjection(lookup, capture)
    const entry = { id: record.id, role, artifactId: record.id, vote: failed.length === 0, facts: q1, missing, issues: metaQ1Issues }
    metaQ1.push(entry)
    if (entry.vote) addIdentity(providers, 'metatft', record.id, doc, identity)
    const id = `${record.id}-references`
    artifacts.push(derived(id, projection, [record.id], 'server/lookup-cross-check.mjs'))
    // The artifact body stays the projection; the page adds the locatable diagnosis of it.
    metaPages.push({ artifactId: id, ...projection, diagnostics: diagnoseMetaPage(projection) })
    proofRefs.push(ref(id, '/shapeIssues'))
    projection.references.forEach((r, i) => {
      proofRefs.push(ref(id, `/references/${i}/sourcePointer`))
      if (r.tokenIndex !== undefined) proofRefs.push(ref(id, `/references/${i}/tokenIndex`))
      observations[r.table].push(observation('metatft', r.rawId,
        r.table === 'units' ? 'unit' : r.table === 'items' ? 'item' : r.table === 'traits' ? 'trait' : 'augment',
        [ref(id, `/references/${i}/rawId`)], {}, aliases))
    })
  }
  const opggPages = []
  for (const capture of captures.filter(c => c.record.provider === 'opgg' && c.record.format === 'html')) {
    const extracted = extractLookupMetadata(capture.doc)
    const id = `${capture.record.id}-flight`
    const artifact = derived(id, extracted.document, [capture.record.id], 'server/opgg.mjs')
    artifacts.push(artifact)
    const doc = extracted.document
    proofRefs.push(ref(id, '/extraction'))
    for (const block of extracted.blocks) {
      const identity = block.identityPointers.map(p => ref(id, p))
      providers.opgg.identityRefs.push(...identity)
      for (const r of block.rows) {
        const fields = {}
        for (const [key, pointer] of Object.entries(r.numericPointers)) fields[key] = cell(at(doc, pointer), [ref(id, pointer)], scope(key))
        for (const [key, pointer] of Object.entries(r.identityPointers)) fields[key] = cell(at(doc, pointer), [ref(id, pointer)])
        const entry = observation('opgg', at(doc, r.idPointer), r.entityKind, [ref(id, r.idPointer)], fields, aliases)
        for (const [key, pointer] of Object.entries(r.uncovered ?? {})) {
          const source = ref(id, pointer)
          proofRefs.push(source)
          ;(entry.uncovered ??= {})[key] = { ...cell(at(doc, pointer), [source]), reason: 'unresolved-page-id' }
        }
        observations[r.table].push(entry)
      }
      opggPages.push({ artifactId: id, pointer: block.pointer, tables: block.tables, identityPointers: block.identityPointers, slots: block.rows.length,
        uniqueIds: new Set(block.rows.map(r => `${r.table}:${at(doc, r.idPointer)}`)).size })
    }
  }
  // A derived table whose sealed parent edge was removed, replaced or mismatched stops here,
  // before any consumer reads a body to decide identity.
  assertSealChain(artifacts, sealEdges)
  // Report only the actual leaves needed by the rule. Commitments above still describe
  // complete raw HTTP bodies / complete static derived documents, never these small maps.
  const referenced = new Map(artifacts.map(a => [a.id, new Set()]))
  const keep = r => { if (referenced.has(r.artifactId)) referenced.get(r.artifactId).add(r.pointer) }
  for (const p of Object.values(providers)) p.identityRefs.forEach(keep)
  aliases.forEach(a => keep(a.basis))
  proofRefs.forEach(keep)
  for (const rows of Object.values(observations)) for (const row of rows) {
    row.refs.forEach(keep)
    for (const field of Object.values(row.fields)) field.refs.forEach(keep)
  }
  for (const artifact of artifacts) {
    const full = artifact.observed[''], small = {}
    for (const pointer of referenced.get(artifact.id)) {
      const value = at(full, pointer)
      if (value === undefined) failure(`unresolved extracted pointer: ${artifact.id}${pointer}`)
      small[pointer] = clone(value)
    }
    artifact.observed = small
  }
  const compactCaptures = captures.map(c => ({ ...clone(c.evidence),
    observed: clone(artifacts.find(a => a.id === c.record.id).observed) }))
  return { facts: { schemaVersion: 1, ruleId: 'lookup-crosscheck-v1', target: { set: 'TFTSet19', patch: '19.1c' },
    providers, artifacts, aliases, observations, cascades: [] }, captures: compactCaptures,
  converterFacts: clone(converterFacts), diagnostics: { opggPages, metaPages, metaQ1, sealChain: sealEdges,
    mechanical: report.sourceCounts, sourceFields: report.fields, sourceEdges: report.edges } }
}

export function crossCheckLookup(input) {
  const built = buildLookupFacts(input)
  const qualification = assessSourceEligibility({ family: 'lookup', captures: built.captures,
    converterFacts: built.converterFacts, crossCheckFacts: built.facts })
  const crossCheck = qualification.crossCheck
  if (!crossCheck || !Array.isArray(crossCheck.rows) || !object(crossCheck.counts)) failure('shared cross-check report unavailable')
  const lookup = { units: [], items: [], traits: [], augments: [], _metadata: { set: 'TFTSet19' } }
  for (const row of crossCheck.rows) if (row.disposition === 'accepted') {
    if (!TABLES.includes(row.table) || !object(row.output) || row.output.apiName !== row.canonicalId) failure('invalid accepted output from shared gate')
    lookup[row.table].push(clone(row.output))
  }
  if (TABLES.some(t => !lookup[t].length) || qualification.state !== 'verified') {
    const error = new Error('LOOKUP_CROSSCHECK_INVALID: required table/provider/report is not qualified')
    error.crossCheck = crossCheck; error.issues = qualification.issues; throw error
  }
  return { lookup, crossCheck, qualification, captures: built.captures, converterFacts: built.converterFacts, diagnostics: built.diagnostics }
}
