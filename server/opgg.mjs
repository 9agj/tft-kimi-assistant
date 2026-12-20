import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { OPGG_URLS, transformRecommended, transformDesktopStats, applyDesktopDetail, appendOpgg } from './opgg-model.mjs'
import { assessSourceEligibility } from '../shared/snapshot-eligibility.mjs'
import { filterApprovedInputs } from './model.mjs'
export const OPGG_STATS_API = 'https://tft-api.op.gg/api/v4/decks?region=global&window=72'
const MAX_BODY = 8 * 1024 * 1024
const CDN = 'https://s-stats-platform-cdn.op.gg'
const ACTION_NAME = 'getTftTierListCompDetailAction'
const failure = message => { throw new Error(message) }

// Parse the published Flight wire representation as data only. No eval/vm/import.
export function parseFlight(input) {
  const bytes = Buffer.from(input)
  if (bytes.length > MAX_BODY) failure('OPGG Flight body exceeds 8MiB')
  const records = new Map()
  let offset = 0
  while (offset < bytes.length) {
    if (bytes[offset] === 10 || bytes[offset] === 13) { offset++; continue }
    const colon = bytes.indexOf(58, offset)
    if (colon < 0 || colon - offset > 16) failure('OPGG invalid Flight record header')
    const id = bytes.subarray(offset, colon).toString()
    if (!id && bytes[colon + 1] === 72) { const newline = bytes.indexOf(10, colon); offset = newline < 0 ? bytes.length : newline + 1; continue }
    if (!/^[a-f0-9]+$/.test(id)) failure(`OPGG invalid Flight record id at byte ${offset}: ${id.slice(0, 16)}`)
    let cursor = colon + 1, value
    if (bytes[cursor] === 84) { // T<hex UTF-8 byte length>, followed by raw text, possibly with newlines.
      const comma = bytes.indexOf(44, ++cursor)
      const lengthText = bytes.subarray(cursor, comma).toString()
      if (comma < 0 || !/^[a-f0-9]+$/.test(lengthText)) failure('OPGG invalid Flight text length')
      const length = Number.parseInt(lengthText, 16)
      if (length > MAX_BODY || comma + 1 + length > bytes.length) failure('OPGG truncated Flight text')
      value = bytes.subarray(comma + 1, comma + 1 + length).toString('utf8')
      offset = comma + 1 + length
    } else {
      const newline = bytes.indexOf(10, cursor), end = newline < 0 ? bytes.length : newline
      const line = bytes.subarray(cursor, end).toString().trim()
      offset = end + 1
      // Import, preload, diagnostics and errors are not business JSON.
      if (!/^(?:\{|\[|"|-?\d|true$|false$|null$)/.test(line)) continue
      try { value = JSON.parse(line) } catch (error) { failure(`OPGG invalid Flight JSON ${id}: ${error.message}`) }
    }
    if (records.has(id)) failure(`OPGG duplicate Flight record: ${id}`)
    records.set(id, value)
  }
  if (!records.size) failure('OPGG Flight has no JSON records')
  return records
}
export function resolveFlight(value, records, trail = new Set(), depth = 0) {
  if (depth > 100) failure('OPGG Flight reference nesting limit')
  if (typeof value === 'string') {
    if (value === '$undefined') return undefined
    if (value.startsWith('$$')) return value.slice(1)
    if (value.startsWith('$D')) return value.slice(2)
    const ref = value.match(/^\$(?:@)?([a-f0-9]+)((?::[^:]+)*)$/)
    if (!ref) return value
    const key = value
    if (trail.has(key)) failure(`OPGG cyclic Flight reference: ${key}`)
    if (!records.has(ref[1])) failure(`OPGG missing Flight reference: ${key}`)
    const next = new Set(trail); next.add(key)
    let target = records.get(ref[1])
    for (const part of ref[2].split(':').slice(1)) {
      if (['__proto__', 'prototype', 'constructor'].includes(part)) failure('OPGG unsafe Flight property reference')
      target = resolveReferenceContainer(target, records, next, depth + 1)
      // React element wire arrays become {props} in decoded Flight paths.
      if (part === 'props' && Array.isArray(target) && target[0] === '$' && target.length >= 4) { target = target[3]; continue }
      if (target === null || typeof target !== 'object' || !Object.hasOwn(target, part)) failure(`OPGG missing Flight property: ${key}`)
      target = target[part]
    }
    return resolveFlight(target, records, next, depth + 1)
  }
  if (Array.isArray(value)) return value.map(x => resolveFlight(x, records, trail, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveFlight(v, records, trail, depth + 1)]))
  return value
}
function resolveReferenceContainer(value, records, trail, depth) {
  return typeof value === 'string' && /^\$@?[a-f0-9]+(?::[^:]+)*$/.test(value) ? resolveFlight(value, records, trail, depth) : value
}
export function extractPage(html, kind) {
  if (Buffer.byteLength(html) > MAX_BODY) failure('OPGG HTML exceeds 8MiB')
  const frames = [], scripts = [], source = String(html)
  for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const src = match[1].match(/\bsrc="([^"]+)"/)?.[1]
    if (src) scripts.push(src.replaceAll('&amp;', '&'))
    const body = match[2]
    for (const m of body.matchAll(/self\.__next_f\.push\(/g)) {
      const start = m.index + m[0].length
      let quoted = false, escaped = false, nesting = 0, end = start
      for (; end < body.length; end++) {
        const c = body[end]
        if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false }
        else if (c === '"') quoted = true
        else if (c === '[' || c === '{') nesting++
        else if (c === ']' || c === '}') { if (--nesting === 0) { end++; break } }
      }
      let frame
      try { frame = JSON.parse(body.slice(start, end)) } catch (error) { failure(`OPGG invalid Flight frame: ${error.message}`) }
      if (frame[0] === 1 && typeof frame[1] === 'string') frames.push(frame[1])
    }
  }
  if (!frames.length) failure('OPGG page has no Flight frames')
  const records = parseFlight(frames.join('')), candidates = []
  function walk(node, depth = 0) {
    if (depth > 100) failure('OPGG page object nesting limit')
    if (!node || typeof node !== 'object') return
    if (kind === 'recommended' && node.data?.locale && Array.isArray(node.data?.comps) && node.data?.revision) candidates.push(node.data)
    if (kind === 'stats' && node.payload?.tables && node.payload?.value?.generation) candidates.push(node.payload)
    for (const value of Object.values(node)) walk(value, depth + 1)
  }
  for (const record of records.values()) walk(record)
  if (candidates.length !== 1) failure(`OPGG ${kind} component count ${candidates.length}, expected 1`)
  return { data: resolveFlight(candidates[0], records), scripts: [...new Set(scripts)] }
}
// Static lookup extraction is deliberately separate from the statistics requester/allowlist.
// Only already-sealed HTML is accepted here; no extra endpoint, action, or request budget.
export function extractLookupMetadata(html) {
  if (Buffer.byteLength(html) > MAX_BODY) failure('OPGG HTML exceeds 8MiB')
  const frames = [], selections = []
  let scriptIndex = 0
  for (const script of String(html).matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/dg)) {
    const bodyStart = script.indices[1][0]
    for (const match of script[1].matchAll(/self\.__next_f\.push\(/g)) {
      const start = match.index + match[0].length
      let quoted = false, escaped = false, nesting = 0, end = start
      for (; end < script[1].length; end++) {
        const c = script[1][end]
        if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false }
        else if (c === '"') quoted = true
        else if (c === '[' || c === '{') nesting++
        else if (c === ']' || c === '}') { if (--nesting === 0) { end++; break } }
      }
      const frame = JSON.parse(script[1].slice(start, end))
      if (frame[0] === 1 && typeof frame[1] === 'string') {
        selections.push({ scriptIndex, frameIndex: frames.length, start: bodyStart + start, end: bodyStart + end, offsetUnit: 'utf16-code-units' })
        frames.push(frame[1])
      }
    }
    scriptIndex++
  }
  if (!frames.length) failure('OPGG page has no Flight frames')
  const records = parseFlight(frames.join('')), document = { records: Object.fromEntries(records), extraction: { selections, blocks: [] }, relations: [] }
  const candidates = []
  function walk(node, pointer, depth = 0) {
    if (depth > 100) failure('OPGG lookup object nesting limit')
    if (!node || typeof node !== 'object') return
    if (!Array.isArray(node) && Array.isArray(node.champions) && Array.isArray(node.traits)
      && Array.isArray(node.items) && Array.isArray(node.augments) && (node.season === 19 || node.set === 19)) {
      candidates.push({ node, pointer, kind: 'planner' }); return
    }
    if (!Array.isArray(node) && node.tables && node.value?.generation && Array.isArray(node.tables.champions)) {
      candidates.push({ node, pointer, kind: 'payload' }); return
    }
    for (const [key, value] of Object.entries(node)) walk(value, `${pointer}/${key}`, depth + 1)
  }
  for (const [id, record] of records) walk(record, `/records/${id}`)
  const blocks = []
  const numberKeys = { cost: 'cost', armor: 'stats.armor', magicResist: 'stats.magicResist', mana: 'stats.mana',
    initialMana: 'stats.initialMana', range: 'stats.range', attackSpeed: 'stats.attackSpeed' }
  for (const candidate of candidates) {
    const value = JSON.parse(JSON.stringify(resolveFlight(candidate.node, records)))
    const parts = candidate.pointer.split('/').slice(1)
    let parent = document
    for (const key of parts.slice(0, -1)) parent = parent[key]
    parent[parts.at(-1)] = value
    const p = candidate.pointer, payload = candidate.kind === 'payload'
    const base = payload ? `${p}/tables` : p, tables = payload ? value.tables : value
    const identityPointers = payload ? [
      `${p}/value/generation/set`, `${p}/value/generation/patch`, `${p}/value/metadata/archived`,
      `${p}/value/metadata/active/set`, `${p}/value/metadata/active/patch`,
    ] : [Object.hasOwn(value, 'season') ? `${p}/season` : `${p}/set`, `${p}/version`,
      ...(Object.hasOwn(value, 'archived') ? [`${p}/archived`] : [])]
    const rows = []
    for (const [sourceTable, table, entityKind] of [
      ['champions', 'units', 'unit'], ['items', 'items', 'item'], ['traits', 'traits', 'trait'], ['augments', 'augments', 'augment'],
    ]) (tables[sourceTable] ?? []).forEach((row, index) => {
      const idField = typeof row?.apiName === 'string' ? 'apiName' : payload && typeof row?.key === 'string' ? 'key' : null
      // No name/key/image heuristic for the set overview's short identifiers.
      if (!idField) return
      const q = `${base}/${sourceTable}/${index}`, numericPointers = {}, identityFields = {}, uncovered = {}
      if (table === 'units') {
        if (Object.hasOwn(row, 'cost')) numericPointers.cost = `${q}/cost`
        const stats = payload ? row.combatStats : row.stats
        for (const [sourceKey, key] of Object.entries(numberKeys)) {
          const actual = payload && sourceKey === 'magicResist' ? 'magicResistance' : sourceKey
          if (sourceKey !== 'cost' && Object.hasOwn(stats ?? {}, actual)) numericPointers[key] = `${q}/${payload ? 'combatStats' : 'stats'}/${actual}`
        }
        const traitIds = payload ? (row.traits ?? []).map(t => tables.traits?.[t.trait]?.key)
          : (row.traits ?? []).map(t => t.key)
        if (traitIds.length && traitIds.every(id => typeof id === 'string')) {
          document.relations.push({ sourcePointer: `${q}/traits`, traitApiNames: [...new Set(traitIds)].sort() })
          identityFields.traitApiNames = `/relations/${document.relations.length - 1}/traitApiNames`
        }
      }
      if (table === 'items') {
        const key = payload ? 'components' : 'compositions'
        if (Array.isArray(row[key]) && row[key].every(v => typeof v === 'string')) identityFields.composition = `${q}/${key}`
        if (Array.isArray(row.associatedTraits) && row.associatedTraits.length) {
          // `associatedTraits` mixes canonical Set19 trait keys with page-local short codes. Vote only
          // values that already are canonical keys; keep short codes and their pointer as an uncovered
          // relation instead of guessing a mapping (docs §1.2 forbids name and prefix/suffix heuristics).
          const canonical = new Set((tables.traits ?? []).map(t => t?.key).filter(key => typeof key === 'string'))
          if (row.associatedTraits.every(value => typeof value === 'string' && canonical.has(value))) identityFields.associatedTraits = `${q}/associatedTraits`
          else uncovered.associatedTraits = `${q}/associatedTraits`
        }
      }
      if (table === 'augments' && ['silver', 'gold', 'prism', 'prismatic'].includes(row.tier)) {
        document.relations.push({ sourcePointer: `${q}/tier`, rarity: { silver: 'Silver', gold: 'Gold', prism: 'Prismatic', prismatic: 'Prismatic' }[row.tier] })
        identityFields.rarity = `/relations/${document.relations.length - 1}/rarity`
      }
      rows.push({ table, entityKind, idPointer: `${q}/${idField}`, numericPointers, identityPointers: identityFields,
        ...(Object.keys(uncovered).length ? { uncovered } : {}) })
    })
    if (!payload) for (const [key, row] of Object.entries(value.boardTokenAssets ?? {})) {
      if (typeof row?.id === 'string' && key === row.id) rows.push({ table: 'units', entityKind: 'board-object',
        idPointer: `${p}/boardTokenAssets/${key}/id`, numericPointers: {}, identityPointers: {} })
    }
    blocks.push({ pointer: p, identityPointers, rows })
    document.extraction.blocks.push({ pointer: p, kind: candidate.kind })
  }
  return { document: JSON.parse(JSON.stringify(document)), blocks }
}
export function parseAction(body) {
  const records = parseFlight(body)
  const result = records.get('0')?.a
  if (!result) failure('OPGG action result reference missing')
  return resolveFlight(result, records)
}
export function actionIdFromChunk(js) {
  const ids = [...js.matchAll(/createServerReference\)\("([a-f0-9]{40,64})",[^;\n]*?"getTftTierListCompDetailAction"\)/g)].map(m => m[1])
  const unique = [...new Set(ids)]
  if (unique.length > 1) failure('OPGG ambiguous recommendation action identifiers')
  return unique[0] ?? null
}
export function permittedUrl(input) {
  const url = new URL(input)
  if (url.protocol !== 'https:' || url.username || url.password || url.port) failure('OPGG URL protocol/authority rejected')
  if (url.origin === 'https://op.gg' && Object.values(OPGG_URLS).some(v => new URL(v).pathname === url.pathname)) return url
  if (url.origin === 'https://tft-api.op.gg' && /^\/api\/v4\/decks(?:\/[a-f0-9]{32}(?:\/statistics\/build-up)?)?$/.test(url.pathname)) {
    const expected = url.pathname === '/api/v4/decks' ? ['region', 'window'] : ['region', 'window', 'version', 'runId']
    if ([...url.searchParams.keys()].length !== expected.length || expected.some(k => !url.searchParams.has(k)) || url.searchParams.get('region') !== 'global' || url.searchParams.get('window') !== '72' || url.hash) failure('OPGG API filter rejected')
    if (expected.length > 2) {
      const version = url.searchParams.get('version'), runId = url.searchParams.get('runId')
      // The public query is fixed; an arbitrary PBE/other-set generation entry is rejected
      // before any request, not filtered after the transform.
      if (!/^set19-[\w-]+$/.test(version) || /pbe/i.test(version) || !/^\d{8}T\d{6}Z$/.test(runId)) failure('OPGG API generation rejected')
    }
    return url
  }
  if (url.origin === CDN && /^\/app-router\/_next\/static\/chunks\/[\w-]+\.js$/.test(url.pathname) && !url.search && !url.hash) return url
  failure(`OPGG URL outside source allowlist: ${url.origin}${url.pathname}`)
}
export function createRequester({ fetchImpl = fetch, onResponse, now = () => Date.now(), timeoutMs = 35000, maxBody = MAX_BODY, totalMs = 300000 } = {}) {
  const start = now(), evidence = []
  let requestCount = 0, totalBytes = 0
  async function requestCaptured(input, init = {}) {
    const url = permittedUrl(input)
    if (++requestCount > 256 || now() - start >= totalMs) failure('OPGG fetch request/time budget exhausted')
    if (init.method && init.method !== 'POST') failure('OPGG unexpected request method')
    if (init.method === 'POST' && url.href !== OPGG_URLS.recommended) failure('OPGG action endpoint rejected')
    const began = new Date(now()).toISOString()
    let response, body, record
    const signal = AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, totalMs - (now() - start))))
    try {
      response = await fetchImpl(url.href, { ...init, redirect: 'error', signal,
        headers: { 'User-Agent': 'tft-kimi-assistant/1.0 (S19 reference data)', Accept: 'text/html,application/json,*/*', ...init.headers } })
      if (!response.ok) { await response.body?.cancel(); failure(`HTTP ${response.status}`) }
      const declared = Number(response.headers.get('content-length'))
      if (declared > maxBody) { await response.body?.cancel(); failure(`OPGG response body exceeds ${maxBody} bytes`) }
      const parts = []; let size = 0
      for await (const part of response.body) {
        size += part.length; totalBytes += part.length
        if (size > maxBody || totalBytes > 64 * 1024 * 1024) { failure('OPGG response/total body limit exceeded') }
        parts.push(part)
      }
      body = Buffer.concat(parts)
      record = { endpoint: url.href, method: init.method ?? 'GET', startedAt: began, finishedAt: new Date(now()).toISOString(),
        status: response.status, bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex'), contentType: response.headers.get('content-type') }
      return { text: body.toString('utf8'), record }
    } catch (error) {
      record = { endpoint: url.href, method: init.method ?? 'GET', startedAt: began, failedAt: new Date(now()).toISOString(), status: response?.status ?? null, error: error.message }
      throw new Error(`${url.href}: ${error.message}`, { cause: error })
    } finally {
      evidence.push(record)
      if (onResponse) await onResponse(record, body)
    }
  }
  async function request(input, init = {}) {
    return (await requestCaptured(input, init)).text
  }
  return { request, requestCaptured, evidence }
}
async function twoWorkers(rows, task) {
  let index = 0
  const worker = async () => { for (;;) { const i = index++; if (i >= rows.length) return; await task(rows[i], i) } }
  await Promise.all([worker(), worker()])
}
async function discoverAction(scripts, request) {
  const candidates = [...new Set(scripts)].filter(s => s.startsWith(CDN + '/app-router/_next/static/chunks/')).reverse()
  if (candidates.length > 48) failure('OPGG action discovery chunk limit exceeded')
  // Sequential probing stops once the exact named action is found in a page-referenced chunk.
  for (const url of candidates) {
    const id = actionIdFromChunk(await request(url))
    if (id) return { id, chunk: url, name: ACTION_NAME }
  }
  failure('OPGG named recommendation detail action missing from page chunks')
}
const OPGG_LEAF_POINTERS = [
  '/metadata/generation/set', '/metadata/generation/patch', '/metadata/generation/artifactVersion', '/metadata/generation/runId',
  '/metadata/generation/population/scope', '/metadata/generation/archived',
  '/metadata/active/set', '/metadata/active/patch', '/metadata/active/artifactVersion', '/metadata/active/runId',
]
const atPointer = (value, pointer) => pointer.split('/').slice(1).reduce((node, key) => (node == null ? undefined : node[key]), value)
let opggConverterCache
function opggConverters() {
  if (!opggConverterCache) opggConverterCache = [{ id: 'opgg-model', version: 't36',
    sha256: crypto.createHash('sha256').update(readFileSync(new URL('./opgg-model.mjs', import.meta.url))).digest('hex') }]
  return opggConverterCache
}
function opggObserved(kind, raw) {
  const observed = {}
  for (const pointer of OPGG_LEAF_POINTERS) {
    const value = atPointer(raw, pointer)
    if (value !== undefined) observed[pointer] = value
  }
  if (kind === 'opgg-stats' && Array.isArray(raw?.data)) raw.data.forEach((row, index) => { if (row?.id !== undefined) observed[`/data/${index}/id`] = row.id })
  if (kind === 'opgg-detail' && raw?.data?.id !== undefined) observed['/data/id'] = raw.data.id
  if (kind === 'opgg-recommended' && raw?.revision !== undefined) observed['/revision'] = raw.revision
  return observed
}
function opggEvidence(family, record, raw, deckId) {
  return {
    id: deckId ? `${family}:${deckId}:${record.sha256.slice(0, 16)}` : `${family}:${record.sha256.slice(0, 16)}`,
    source: record.endpoint,
    request: { url: record.endpoint, method: record.method, identity: Object.fromEntries(new URL(record.endpoint).searchParams) },
    capturedAt: record.finishedAt,
    httpStatus: record.status,
    bytes: record.bytes,
    sha256: record.sha256,
    observed: opggObserved(family, raw),
  }
}
const stateOf = assessment => assessment.state === 'verified' ? 'ok' : assessment.state
export async function collectOpgg({ lookup, crossCheck, fetchImpl, onResponse, now = () => Date.now(), timeoutMs, totalMs } = {}) {
  const fetchedAt = new Date(now()).toISOString(), { request, requestCaptured, evidence } = createRequester({ fetchImpl, onResponse, now, timeoutMs, totalMs })
  const sourceStates = {}, results = {}, warnings = []
  const eligibility = {}, rejected = {}, bindings = {
    stats: { comps: [], details: [] }, detail: { comps: [], details: [] },
    buildUp: { comps: [], details: [] }, recommended: { comps: [], details: [] },
  }
  const converters = opggConverters()
  const unavailable = (key, family, endpoint, error) => {
    const assessment = assessSourceEligibility({ family, captures: [], converterFacts: converters })
    eligibility[key] = assessment
    rejected[key] = { reason: 'OPGG_SOURCE_UNAVAILABLE', issues: assessment.issues, evidenceIds: [] }
    sourceStates[key] = { status: 'unavailable', endpoint, fetchedAt, sourceUpdatedAt: null, sourceMeta: null, accepted: 0, excluded: null,
      issues: assessment.issues, rejected: 0, detailCoverage: { available: 0 }, errors: [{ endpoint, error }], eligibility: assessment,
      records: { comps: [], details: [] } }
    warnings.push(`OPGG ${family} unavailable: ${error}`)
  }
  const notVerified = (key, endpoint, assessment) => {
    eligibility[key] = assessment
    rejected[key] = { reason: 'OPGG_SOURCE_NOT_VERIFIED', issues: assessment.issues, evidenceIds: assessment.evidence.map(e => e.id) }
    sourceStates[key] = { status: stateOf(assessment), endpoint, fetchedAt, sourceUpdatedAt: null, sourceMeta: null, accepted: 0, excluded: null,
      issues: assessment.issues, rejected: 0, detailCoverage: { available: 0 }, errors: [], eligibility: assessment,
      records: { comps: [], details: [] } }
    warnings.push(`OPGG ${assessment.family}: source ${assessment.state}; 0 contributed`)
  }
  // Recommended: the page is fetched and preserved, but the shared rule has no independent
  // formal proof, so the whole family stays unknown with zero contribution. The verified
  // branch is kept for a future rule change and is not exercised by the current rules.
  try {
    const { text, record } = await requestCaptured(OPGG_URLS.recommended)
    const page = extractPage(text, 'recommended')
    const assessment = assessSourceEligibility({ family: 'opgg-recommended', captures: [opggEvidence('opgg-recommended', record, page.data)], converterFacts: converters })
    if (assessment.state !== 'verified') {
      eligibility.recommended = assessment
      rejected.recommended = { reason: 'OPGG_RECOMMENDED_NO_FORMAL_PROOF', issues: assessment.issues, evidenceIds: assessment.evidence.map(e => e.id) }
      sourceStates.recommended = { status: stateOf(assessment), endpoint: OPGG_URLS.recommended, fetchedAt, sourceUpdatedAt: null,
        sourceMeta: { set: 19, patch: page.data.patch ?? null, revision: page.data.revision ?? null, provider: 'TFT Labs', normalizationVersion: null },
        accepted: 0, excluded: null, issues: assessment.issues, rejected: 0, detailCoverage: { available: 0 }, errors: [],
        eligibility: assessment, records: { comps: [], details: [] } }
      warnings.push(`OPGG recommended: source ${assessment.state} (no independent formal proof); 0 contributed`)
    } else {
      const data = page.data, docs = new Map(), detailErrors = []
      if (data.initialCompDetail) docs.set(data.initialCompDetail.comp?.id, data.initialCompDetail)
      const remaining = data.comps.filter(c => !docs.has(c.id))
      let action
      if (remaining.length) {
        try { action = await discoverAction(page.scripts, request) }
        catch (error) { detailErrors.push({ endpoint: OPGG_URLS.recommended, error: error.message }) }
        if (action) await twoWorkers(remaining, async row => {
          try {
            const body = await request(OPGG_URLS.recommended, { method: 'POST', headers: { 'Next-Action': action.id,
              'Content-Type': 'text/plain;charset=UTF-8', Accept: 'text/x-component', Origin: 'https://op.gg', Referer: OPGG_URLS.recommended },
              body: JSON.stringify([data.locale, row.id, data.revision]) })
            docs.set(row.id, parseAction(body))
          } catch (error) { detailErrors.push({ id: row.id, endpoint: OPGG_URLS.recommended, error: error.message }) }
        })
      }
      const result = transformRecommended(data, docs, lookup, fetchedAt)
      for (const comp of result.comps) {
        comp.sourceMeta = { ...comp.sourceMeta, patchRef: ['opgg-recommended'] }
        bindings.recommended.comps.push(comp.compId)
      }
      for (const [compId, detail] of result.details) {
        detail.sourceMeta = { ...detail.sourceMeta, patchRef: ['opgg-recommended'] }
        bindings.recommended.details.push(compId)
      }
      results.recommended = result
      sourceStates.recommended = { status: detailErrors.length ? 'partial' : 'ok', endpoint: OPGG_URLS.recommended, fetchedAt,
        sourceUpdatedAt: result.sourceUpdatedAt ?? null, sourceMeta: result.sourceMeta, accepted: result.comps.length,
        excluded: result.rejected.length, issues: result.issues, rejected: result.rejected,
        detailCoverage: { available: result.details.size, full: [...result.details.values()].filter(d => d.coverage?.detail === 'generation-locked').length,
          positioningComplete: [...result.details.values()].filter(d => d.positioningComplete).length, level: 'editorial' },
        errors: detailErrors, eligibility: assessment, records: { comps: [...bindings.recommended.comps], details: [...bindings.recommended.details] },
        ...(action ? { action } : {}) }
    }
  } catch (error) {
    unavailable('recommended', 'opgg-recommended', OPGG_URLS.recommended, error.message)
  }

  // Stats list: assess the single source key before transforming it. The list transform is
  // not allowed to drop PBE members and then relabel the remainder.
  let statsAssessment
  try {
    const { text, record } = await requestCaptured(OPGG_STATS_API)
    const raw = JSON.parse(text)
    statsAssessment = assessSourceEligibility({ family: 'opgg-stats', captures: [opggEvidence('opgg-stats', record, raw)], converterFacts: converters })
    eligibility.stats = statsAssessment
    if (statsAssessment.state !== 'verified') {
      notVerified('stats', OPGG_STATS_API, statsAssessment)
    } else {
      const result = crossCheck
        ? filterApprovedInputs({ lookup, crossCheck, opggStats: raw, transformStats: transformDesktopStats, fetchedAt }).opggStatsResult
        : transformDesktopStats(raw, lookup, fetchedAt)
      const detailRaw = new Map(), buildUpRaw = new Map(), detailErrors = [], buildUpErrors = []
      await twoWorkers(result.comps, async comp => {
        const query = new URLSearchParams({ region: 'global', window: '72', version: comp.sourceMeta.artifactVersion, runId: comp.sourceMeta.runId })
        const url = `https://tft-api.op.gg/api/v4/decks/${comp.sourceId}`
        try {
          const { text: detailText, record: detailRecord } = await requestCaptured(`${url}?${query}`)
          detailRaw.set(comp.compId, { raw: JSON.parse(detailText), record: detailRecord })
        } catch (error) { detailErrors.push({ id: comp.id, endpoint: url, error: error.message }) }
        try {
          const { text: buildText, record: buildRecord } = await requestCaptured(`${url}/statistics/build-up?${query}`)
          buildUpRaw.set(comp.compId, { raw: JSON.parse(buildText), record: buildRecord })
        } catch (error) { buildUpErrors.push({ id: comp.id, endpoint: `${url}/statistics/build-up`, error: error.message }) }
      })
      const detailAssessment = assessSourceEligibility({ family: 'opgg-detail',
        captures: [...detailRaw.values()].map(item => opggEvidence('opgg-detail', item.record, item.raw, item.record.endpoint.match(/\/([a-f0-9]{32})\?/)?.[1])),
        relatedSources: { 'opgg-stats': statsAssessment }, converterFacts: converters })
      const buildUpAssessment = assessSourceEligibility({ family: 'opgg-build-up',
        captures: [...buildUpRaw.values()].map(item => opggEvidence('opgg-build-up', item.record, item.raw, item.record.endpoint.match(/\/([a-f0-9]{32})\/statistics/)?.[1])),
        relatedSources: { 'opgg-stats': statsAssessment }, converterFacts: converters })
      eligibility.detail = detailAssessment
      eligibility.buildUp = buildUpAssessment
      if (detailAssessment.state !== 'verified') rejected.detail = { reason: 'OPGG_DETAIL_NOT_VERIFIED', issues: detailAssessment.issues, evidenceIds: detailAssessment.evidence.map(e => e.id) }
      if (buildUpAssessment.state !== 'verified') rejected.buildUp = { reason: 'OPGG_BUILD_UP_NOT_VERIFIED', issues: buildUpAssessment.issues, evidenceIds: buildUpAssessment.evidence.map(e => e.id) }
      // applyDesktopDetail consumes the detail and build-up documents together; a half-verified
      // pair is not contributed (each family still keeps its own assessment above).
      const canApplyDetails = detailAssessment.state === 'verified' && buildUpAssessment.state === 'verified'
      for (const comp of result.comps) {
        comp.sourceMeta = { ...comp.sourceMeta, patchRef: ['opgg-stats'] }
        bindings.stats.comps.push(comp.compId)
        if (!canApplyDetails) continue
        const detail = detailRaw.get(comp.compId), builds = buildUpRaw.get(comp.compId)
        if (!detail || !builds) continue
        try {
          const approved = crossCheck ? filterApprovedInputs({ lookup, crossCheck, detailId: comp.compId,
            opggDetail: detail.raw, opggBuildUp: builds.raw }) : { opggDetail: detail.raw, opggBuildUp: builds.raw }
          applyDesktopDetail(comp, result.details.get(comp.compId), approved.opggDetail, approved.opggBuildUp, lookup, result.issues)
          const applied = result.details.get(comp.compId)
          approved.checkSelectedBoard?.(applied, result.issues)
          applied.sourceMeta = { ...applied.sourceMeta, patchRef: ['opgg-detail', 'opgg-build-up'] }
          bindings.detail.details.push(comp.compId)
          bindings.buildUp.details.push(comp.compId)
        } catch (error) { detailErrors.push({ id: comp.id, endpoint: `https://tft-api.op.gg/api/v4/decks/${comp.sourceId}`, error: error.message }) }
      }
      results.stats = result
      const partial = result.rejected.length > 0 || result.issues.some(i => i.reason !== 'case-normalized') || detailErrors.length > 0
        || buildUpErrors.length > 0 || !canApplyDetails || detailRaw.size < result.comps.length
      sourceStates.stats = { status: partial ? 'partial' : 'ok', endpoint: OPGG_STATS_API, fetchedAt, sourceUpdatedAt: result.sourceUpdatedAt ?? null,
        sourceMeta: result.sourceMeta, accepted: result.comps.length, excluded: result.rejected.length, issues: result.issues, rejected: result.rejected,
        detailCoverage: { available: result.details.size, full: [...result.details.values()].filter(d => d.coverage?.detail === 'generation-locked').length,
          positioningComplete: [...result.details.values()].filter(d => d.positioningComplete).length, level: 'generation-locked-with-explicit-list-only-errors' },
        errors: [...detailErrors, ...buildUpErrors], eligibility: statsAssessment,
        records: { comps: [...bindings.stats.comps], details: [...bindings.detail.details] } }
      sourceStates.detail = { status: detailAssessment.state === 'verified' ? (detailRaw.size === result.comps.length ? 'ok' : 'partial') : stateOf(detailAssessment),
        endpoint: 'https://tft-api.op.gg/api/v4/decks/<deckId>', fetchedAt, sourceUpdatedAt: null, sourceMeta: null,
        accepted: bindings.detail.details.length, excluded: result.comps.length - bindings.detail.details.length,
        issues: detailAssessment.issues, rejected: 0, detailCoverage: { available: detailRaw.size }, errors: detailErrors,
        eligibility: detailAssessment, records: { comps: [], details: [...bindings.detail.details] } }
      sourceStates.buildUp = { status: buildUpAssessment.state === 'verified' ? (buildUpRaw.size === result.comps.length ? 'ok' : 'partial') : stateOf(buildUpAssessment),
        endpoint: 'https://tft-api.op.gg/api/v4/decks/<deckId>/statistics/build-up', fetchedAt, sourceUpdatedAt: null, sourceMeta: null,
        accepted: bindings.buildUp.details.length, excluded: result.comps.length - bindings.buildUp.details.length,
        issues: buildUpAssessment.issues, rejected: 0, detailCoverage: { available: buildUpRaw.size }, errors: buildUpErrors,
        eligibility: buildUpAssessment, records: { comps: [], details: [...bindings.buildUp.details] } }
      if (partial) warnings.push(`OPGG stats: ${result.comps.length} accepted, ${result.rejected.length} excluded, ${result.issues.length} mapping issues, ${detailErrors.length + buildUpErrors.length} request errors`)
    }
  } catch (error) {
    unavailable('stats', 'opgg-stats', OPGG_STATS_API, error.message)
  }

  const comps = [], details = new Map()
  if (results.stats) appendOpgg(comps, details, results.stats)
  if (results.recommended) appendOpgg(comps, details, results.recommended)
  const doc = { schemaVersion: 1, set: 'TFTSet19', fetchedAt, sources: sourceStates,
    counts: { comps: comps.length, details: details.size, recommended: results.recommended?.comps.length ?? 0,
      stats: results.stats?.comps.length ?? 0, unmappedEntities: Object.values(results).flatMap(r => r.issues).filter(i => i.reason === 'unmapped').length },
    requests: { count: evidence.length, failures: evidence.filter(e => e.error).length, bytes: evidence.reduce((n, e) => n + (e.bytes ?? 0), 0) }, warnings }
  return { comps, details, doc, evidence, eligibility, bindings, rejected }
}
