import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { collectOpgg, permittedUrl, OPGG_STATS_API } from '../server/opgg.mjs'
import { OPGG_URLS } from '../server/opgg-model.mjs'
import { applyDatatft } from '../server/datatft-apply.mjs'

const load = async name => JSON.parse(await fs.promises.readFile(new URL(`../server/fixtures/opgg/${name}.json`, import.meta.url)))
const rec = await load('recommended')
const lookup = await load('lookups')
const desktop = await load('desktop-list')
const detail = await load('desktop-detail')
const buildup = await load('desktop-build-up')
const oneRec = { ...rec, comps: [rec.comps[0]] }
const oneStats = { ...desktop, data: [desktop.data[0]] }
const chunk = 'https://s-stats-platform-cdn.op.gg/app-router/_next/static/chunks/test.js'
const action = '705512845752d981b8615faffd84575bd437eb168c'
const js = `let e=(0,a.createServerReference)("${action}",a.callServer,void 0,a.findSourceMapURL,"getTftTierListCompDetailAction");`
const html = data => `<script src="${chunk}"></script><script>self.__next_f.push(${JSON.stringify([1, '1:' + JSON.stringify(['$', 'client', null, { data }]) + '\n'])})</script>`
const now = () => Date.parse('2026-12-04T17:20:00Z')
const realStatsPath = new URL('../../tft基米助手全面接手-20261204/后端/isolated-run-2026-12-05T02-10-33-562Z/http/000.body', import.meta.url)

let realFetchCalls = 0
const originalFetch = globalThis.fetch
test.before(() => {
  globalThis.fetch = () => { realFetchCalls++; throw new Error('network is forbidden in this test') }
})
test.after(() => { globalThis.fetch = originalFetch })

const replay = (overrides = {}) => {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init })
    if (Object.hasOwn(overrides, url)) return overrides[url](url, init)
    if (url === OPGG_STATS_API) return Response.json(oneStats)
    if (url.includes('/statistics/build-up?')) return Response.json(buildup)
    if (url.startsWith('https://tft-api.op.gg/api/v4/decks/')) return Response.json(detail)
    if (url === OPGG_URLS.recommended) return new Response(html(oneRec))
    return new Response('down', { status: 503 })
  }
  return { calls, fetchImpl }
}

test('real preserved stats list alone is a verified opgg-stats source; detail/build-up stay unknown and contribute nothing', async t => {
  if (!fs.existsSync(realStatsPath)) {
    t.skip(`preserved original missing: ${realStatsPath.pathname}`)
    return
  }
  const body = fs.readFileSync(realStatsPath)
  const calls = []
  const r = await collectOpgg({
    lookup, now,
    fetchImpl: async url => {
      calls.push(url)
      if (url === OPGG_STATS_API) return new Response(body, { headers: { 'content-type': 'application/json' } })
      if (url === OPGG_URLS.recommended) return new Response(html(oneRec))
      return new Response('down', { status: 503 })
    },
  })
  assert.equal(r.eligibility.stats.state, 'verified')
  assert.equal(r.eligibility.stats.family, 'opgg-stats')
  assert.deepEqual(r.eligibility.stats.issues, [])
  assert.equal(r.doc.sources.stats.accepted, 48)
  assert.equal(r.comps.length, 48)
  assert.equal(r.bindings.stats.comps.length, 48)
  assert.equal(r.eligibility.detail.state, 'unknown')
  assert.equal(r.eligibility.buildUp.state, 'unknown')
  assert.equal(r.bindings.detail.details.length, 0)
  assert.equal(r.bindings.buildUp.details.length, 0)
  assert.equal(r.doc.sources.recommended.accepted, 0)
  assert.equal(r.doc.counts.recommended, 0)
  assert.ok(calls.length >= 1 && realFetchCalls === 0, 'injected fetch only; global fetch is untouched')
})

test('recommended family is explicitly unknown with zero contribution, originals kept, and no source-label laundering', async () => {
  const { calls, fetchImpl } = replay()
  const r = await collectOpgg({ lookup, now, fetchImpl })
  assert.equal(r.eligibility.recommended.state, 'unknown')
  assert.ok(r.eligibility.recommended.issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/formal-release-proof'))
  assert.equal(r.doc.sources.recommended.status, 'unknown')
  assert.equal(r.doc.sources.recommended.accepted, 0)
  assert.equal(r.doc.counts.recommended, 0)
  assert.deepEqual(r.bindings.recommended, { comps: [], details: [] })
  assert.equal(r.rejected.recommended.reason, 'OPGG_RECOMMENDED_NO_FORMAL_PROOF')
  assert.ok(r.eligibility.recommended.evidence.length > 0, 'original page evidence is retained')
  assert.ok(calls.some(c => c.url === OPGG_URLS.recommended))
  assert.equal(realFetchCalls, 0)
  for (const comp of r.comps) assert.ok(!(comp.sourceMeta?.patchRef || []).includes('opgg-recommended'))
})

test('verified stats + detail + build-up are generation-bound, keep original values, and bind every record to a verified family', async () => {
  const { calls, fetchImpl } = replay()
  const r = await collectOpgg({ lookup, now, fetchImpl })
  assert.equal(r.eligibility.stats.state, 'verified')
  assert.equal(r.eligibility.detail.state, 'verified')
  assert.equal(r.eligibility.buildUp.state, 'verified')
  assert.equal(r.doc.counts.comps, 1)
  assert.equal(r.doc.counts.details, 1)
  assert.equal(r.bindings.detail.details.length, 1)
  assert.equal(r.bindings.buildUp.details.length, 1)
  const comp = r.comps[0]
  assert.deepEqual(comp.sourceMeta.patchRef, ['opgg-stats'])
  assert.equal(comp.sourceMeta.patch, desktop.metadata.generation.patch)
  assert.equal(comp.sourceMeta.runId, desktop.metadata.generation.runId)
  const applied = r.details.get(comp.compId)
  assert.deepEqual(applied.sourceMeta.patchRef, ['opgg-detail', 'opgg-build-up'])
  assert.equal(applied.sourceMeta.detailTransport, 'desktop-v4')
  const detailCall = calls.find(c => c.url.startsWith('https://tft-api.op.gg/api/v4/decks/') && !c.url.includes('/statistics/'))
  assert.ok(detailCall.url.includes(`version=${desktop.metadata.generation.artifactVersion}`))
  assert.ok(detailCall.url.includes(`runId=${desktop.metadata.generation.runId}`))
  assert.ok(detailCall.url.includes('region=global') && detailCall.url.includes('window=72'))
  assert.equal(realFetchCalls, 0)
})

test('detail generation/ID conflicts are rejected and never applied', async () => {
  for (const [mutate, expectedState] of [
    [d => { d.metadata.generation.runId = '20261204T000000Z' }, 'unknown'],
    [d => { d.metadata.generation.patch = '19.1a' }, 'rejected'],
    [d => { d.data.id = 'f'.repeat(32) }, 'unknown'],
  ]) {
    const broken = structuredClone(detail)
    mutate(broken)
    const r = await collectOpgg({
      lookup, now,
      fetchImpl: async url => {
        if (url === OPGG_STATS_API) return Response.json(oneStats)
        if (url.includes('/statistics/build-up?')) return Response.json(buildup)
        if (url.startsWith('https://tft-api.op.gg/api/v4/decks/')) return Response.json(broken)
        if (url === OPGG_URLS.recommended) return new Response(html(oneRec))
        return new Response('down', { status: 503 })
      },
    })
    assert.equal(r.eligibility.detail.state, expectedState, `detail conflict -> ${expectedState}`)
    assert.ok(r.eligibility.detail.issues.some(i => ['SOURCE_BINDING_MISMATCH', 'VERSION_IDENTITY_CONFLICT', 'PATCH_CONFLICT'].includes(i.code)))
    assert.equal(r.bindings.detail.details.length, 0)
    assert.equal(r.rejected.detail.reason, 'OPGG_DETAIL_NOT_VERIFIED')
    assert.equal(r.doc.sources.detail.accepted, 0)
    const comp = r.comps[0]
    assert.deepEqual(comp.sourceMeta.patchRef, ['opgg-stats'])
    const applied = r.details.get(comp.compId)
    assert.ok(!applied || !(applied.sourceMeta?.patchRef || []).includes('opgg-detail'))
  }
})

test('a polluted stats family is rejected whole, not silently filtered into a clean subset', async () => {
  const polluted = structuredClone(oneStats)
  polluted.metadata.generation.patch = 'pbe'
  const r = await collectOpgg({
    lookup, now,
    fetchImpl: async url => {
      if (url === OPGG_STATS_API) return Response.json(polluted)
      if (url === OPGG_URLS.recommended) return new Response(html(oneRec))
      return new Response('down', { status: 503 })
    },
  })
  assert.equal(r.eligibility.stats.state, 'rejected')
  assert.ok(r.eligibility.stats.issues.some(i => i.code === 'SOURCE_PBE'))
  assert.equal(r.comps.length, 0)
  assert.equal(r.doc.sources.stats.accepted, 0)
  assert.equal(r.doc.counts.stats, 0)
  assert.equal(r.rejected.stats.reason, 'OPGG_SOURCE_NOT_VERIFIED')
  assert.ok(r.rejected.stats.evidenceIds.length > 0)
})

test('an undisclosed patch stays unknown and cannot default to a passing source', async () => {
  const noPatch = structuredClone(oneStats)
  delete noPatch.metadata.generation.patch
  delete noPatch.metadata.active.patch
  const r = await collectOpgg({
    lookup, now,
    fetchImpl: async url => {
      if (url === OPGG_STATS_API) return Response.json(noPatch)
      if (url === OPGG_URLS.recommended) return new Response(html(oneRec))
      return new Response('down', { status: 503 })
    },
  })
  assert.equal(r.eligibility.stats.state, 'unknown')
  assert.equal(r.eligibility.stats.patchInfo.status, 'unknown')
  assert.equal(r.comps.length, 0)
  assert.equal(r.doc.sources.stats.accepted, 0)
})

test('the public OP.GG query is fixed and rejects arbitrary PBE/other-set generation entry before any request', () => {
  assert.throws(() => permittedUrl(`${OPGG_STATS_API}&tier=DIAMOND`), /filter rejected/)
  assert.throws(() => permittedUrl('https://tft-api.op.gg/api/v4/decks/32f0afd95790ef3e45974c096d0edbcc?region=global&window=72&version=set19-v27-pbe&runId=20261204T134327Z'), /generation rejected/)
  assert.throws(() => permittedUrl('https://tft-api.op.gg/api/v4/decks?region=global&window=72&version=set19-v27&runId=20261204T134327Z'), /filter rejected/)
})

const makeDatatftRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 't36-datatft-'))
  fs.mkdirSync(path.join(root, 'data/datatft/strategy'), { recursive: true })
  fs.writeFileSync(path.join(root, 'data/datatft/teams.json'), JSON.stringify({ list: [{ id: 1, title: 'T', heros: [{ key: 'Ashe', id: 'TFT19_Ashe' }] }] }))
  fs.writeFileSync(path.join(root, 'data/datatft/strategy/1.json'), JSON.stringify({ data: { core: 'x', tips: [] } }))
  return root
}
const capture = (root, url, observed) => {
  const id = `c${Math.random().toString(36).slice(2)}`
  const body = Buffer.from('{}')
  const digest = crypto.createHash('sha256').update(body).digest('hex')
  const bodyPath = `evidence/${id}.json`
  fs.mkdirSync(path.join(root, 'data/datatft/evidence'), { recursive: true })
  fs.writeFileSync(path.join(root, 'data/datatft', bodyPath), body)
  return {
    id, sha256: digest, bytes: body.length,
    capturedAt: '2026-12-04T00:00:00Z', httpStatus: 200,
    request: { method: 'POST', url, identity: {} },
    response: { status: 200, bodyPath, bodySha256: digest, bodyBytes: body.length }, observed,
  }
}
const writeEvidence = (root, captures) => fs.writeFileSync(path.join(root, 'data/datatft/source-evidence.json'), JSON.stringify({ schemaVersion: 1, captures }))

test('dataTFT without independent HTTP evidence is blocked before any comps/details mutation, with visible reasons', () => {
  const root = makeDatatftRoot()
  const comps = [], details = new Map()
  const r = applyDatatft({ comps, details, lk: {}, root })
  assert.equal(r.blocked, true)
  assert.equal(r.added, 0)
  assert.equal(r.guided, 0)
  assert.equal(comps.length, 0)
  assert.equal(details.size, 0)
  assert.equal(r.doc.success, false)
  assert.equal(r.doc.reason, 'DATATFT_SOURCE_UNPROVEN')
  assert.deepEqual([...r.doc.families].sort(), ['datatft-guide', 'datatft-list', 'datatft-positions', 'datatft-tips'])
  assert.deepEqual(Object.keys(r.bindings).sort(), ['datatft-guide', 'datatft-list', 'datatft-positions', 'datatft-tips'])
  assert.deepEqual(Object.keys(r.patchRefs).sort(), ['datatft-guide', 'datatft-list', 'datatft-positions', 'datatft-tips'])
  assert.ok(r.doc.rejected['datatft-list'].issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/evidence'))
  assert.equal(r.doc.eligibility['datatft-tips'].state, 'unknown')
  assert.ok(r.doc.rejected['datatft-tips'].issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/evidence'))
})

test('dataTFT unknown/polluted families are rejected whole and never partially merged', () => {
  const root = makeDatatftRoot()
  writeEvidence(root, [
    capture(root, 'https://api.datatft.com/team/list', { '/season': 19 }),
    capture(root, 'https://api.datatft.com/team/findTips', { '/season': 19 }),
    capture(root, 'https://api.datatft.com/team/strategy', { '/id': '1' }),
    capture(root, 'https://api.datatft.com/data/explore', { '/version': '19.1' }),
  ])
  const comps = [], details = new Map()
  const r = applyDatatft({ comps, details, lk: {}, root })
  assert.equal(r.blocked, true)
  assert.equal(r.added, 0)
  assert.equal(comps.length, 0)
  assert.equal(details.size, 0)
  for (const family of ['datatft-list', 'datatft-guide', 'datatft-positions']) {
    assert.equal(r.doc.eligibility[family].state, 'unknown')
    assert.ok(r.doc.eligibility[family].issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/formal-release-proof'))
  }
  assert.equal(r.doc.rejected['datatft-tips'].reason, 'DATATFT_SOURCE_NOT_VERIFIED')
  assert.equal(r.doc.eligibility['datatft-tips'].state, 'unknown')
  assert.ok(r.doc.eligibility['datatft-tips'].issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/formal-release-proof'))

  const pollutedRoot = makeDatatftRoot()
  writeEvidence(pollutedRoot, [capture(pollutedRoot, 'https://api.datatft.com/team/list', { '/season': 19, '/patch': 'pbe' })])
  const comps2 = [], details2 = new Map()
  const polluted = applyDatatft({ comps: comps2, details: details2, lk: {}, root: pollutedRoot })
  assert.equal(polluted.blocked, true)
  assert.equal(polluted.doc.eligibility['datatft-list'].state, 'rejected')
  assert.ok(polluted.doc.eligibility['datatft-list'].issues.some(i => i.code === 'SOURCE_PBE'))
  assert.equal(comps2.length, 0)
  assert.equal(details2.size, 0)
  assert.ok(polluted.doc.rejected['datatft-list'].evidenceIds.length > 0)
})

test('a missing data/datatft directory stays null and is not reported as a completed source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 't36-empty-'))
  assert.equal(applyDatatft({ comps: [], details: new Map(), lk: {}, root }), null)
})

// t65：只提取实际 observedMeta 完整唯一函数；受控doc不是新raw投影，不运行scrape或网络。
const t65ScrapeText = fs.readFileSync(new URL('../server/scrape.mjs', import.meta.url), 'utf8')
async function t65ObservedProjection(text = t65ScrapeText) {
  const begin = 'function observedMeta(', end = 'function metaObservedFor('
  assert.equal(text.split(begin).length, 2, 'observedMeta must occur exactly once')
  assert.equal(text.split(end).length, 2, 'metaObservedFor must occur exactly once')
  const start = text.indexOf(begin), finish = text.indexOf(end)
  assert.ok(start >= 0 && finish > start)
  const actual = text.slice(start, finish)
  assert.match(actual, /^function observedMeta\(family, doc\) \{/)
  assert.match(actual, /return observed\n\}\n\n$/)
  const module = await import(`data:text/javascript;base64,${Buffer.from(actual + '\nexport default observedMeta\n').toString('base64')}`)
  return module.default
}
function t65Doc(family, resolved, present = true) {
  return { tft_set: 'TFTSet19', queue_id: 1100,
    ...(present ? { resolved_patch: resolved } : {}),
    ...(family === 'metatft-stats' ? { cluster_id: 430, results: [{ cluster: '' }] }
      : family === 'metatft-units' ? { results: [{ unit: 'T65_Control_Unit' }] }
        : { results: [{ itemName: 'T65_Control_Item' }] }),
  }
}
for (const family of ['metatft-stats', 'metatft-units', 'metatft-items']) test(`t65 actual observedMeta ${family} preserves own resolved_patch object and types`, async () => {
  const observedMeta = await t65ObservedProjection()
  const values = [{ patch: '19.1', b_patch_version: 'c' }, { patch: '19.1', b_patch_version: 3 },
    { patch: 19.1, b_patch_version: false }, { patch: null, b_patch_version: ['c'] },
    { patch: '19.1' }, { patch: '19.1', b_patch_version: null }, { patch: '19.1', b_patch_version: '' },
    '19.1c', 3, false, ['19.1c'], null]
  for (const value of values) {
    const doc = t65Doc(family, structuredClone(value)), before = structuredClone(doc)
    const actual = observedMeta(family, doc)
    assert.ok(Object.hasOwn(actual, '/resolved_patch'), family + ': own projection exists')
    assert.deepEqual(actual['/resolved_patch'], value)
    assert.equal(typeof actual['/resolved_patch'], typeof value)
    if (value !== null && typeof value === 'object') assert.strictEqual(actual['/resolved_patch'], doc.resolved_patch)
    assert.deepEqual(doc, before)
  }
  const absent = t65Doc(family, undefined, false), before = structuredClone(absent)
  const actual = observedMeta(family, absent)
  assert.equal(Object.hasOwn(actual, '/resolved_patch'), false, 'missing must not manufacture key')
  assert.deepEqual(absent, before)
})
test('t65 actual observedMeta family calls do not inherit stats c into units/items/pool/detail/ranking', async () => {
  const observedMeta = await t65ObservedProjection()
  assert.deepEqual(observedMeta('metatft-stats', t65Doc('metatft-stats', { patch: '19.1', b_patch_version: 'c' }))['/resolved_patch'], { patch: '19.1', b_patch_version: 'c' })
  const own = { 'metatft-units': { patch: '19.1', b_patch_version: 'a' }, 'metatft-items': { patch: '19.2', b_patch_version: 'b' } }
  for (const [family, value] of Object.entries(own)) {
    const doc = t65Doc(family, value), before = structuredClone(doc)
    assert.deepEqual(observedMeta(family, doc)['/resolved_patch'], value)
    assert.equal(Object.hasOwn(observedMeta(family, t65Doc(family, undefined, false)), '/resolved_patch'), false)
    assert.deepEqual(doc, before)
  }
  for (const family of ['metatft-pool', 'metatft-detail', 'metatft-ranking']) {
    const doc = { tft_set: 'TFTSet19', queue_id: 1100, resolved_patch: { patch: '19.1', b_patch_version: 'c' } }, before = structuredClone(doc)
    assert.equal(Object.hasOwn(observedMeta(family, doc), '/resolved_patch'), false, family + ': no new projection scope')
    assert.deepEqual(doc, before)
  }
})
test('t65 actual observedMeta units/items projection omission is observable counterfactual', async () => {
  const begin = "  if (family === 'metatft-units' || family === 'metatft-items') {"
  const start = t65ScrapeText.indexOf(begin), end = t65ScrapeText.indexOf("  if (family === 'metatft-detail')", start)
  assert.ok(start >= 0 && end > start)
  const segment = t65ScrapeText.slice(start, end)
  const line = "    put('/resolved_patch', doc?.resolved_patch)\n"
  assert.equal(segment.split(line).length, 2, 'actual units/items projection line must exist uniquely')
  const mutantText = t65ScrapeText.slice(0, start) + segment.replace(line, '') + t65ScrapeText.slice(end)
  const actual = await t65ObservedProjection(), omitted = await t65ObservedProjection(mutantText)
  for (const family of ['metatft-units', 'metatft-items']) {
    const doc = t65Doc(family, { patch: '19.1', b_patch_version: 'c' }), before = structuredClone(doc)
    assert.deepEqual(actual(family, doc)['/resolved_patch'], doc.resolved_patch)
    assert.equal(Object.hasOwn(omitted(family, doc), '/resolved_patch'), false)
    assert.deepEqual(doc, before)
  }
})
