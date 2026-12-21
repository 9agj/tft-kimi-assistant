import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { parseFlight, resolveFlight, extractPage, parseAction, actionIdFromChunk, permittedUrl, createRequester, collectOpgg, OPGG_STATS_API } from './opgg.mjs'
import { OPGG_URLS } from './opgg-model.mjs'
const load = async name => JSON.parse(await fs.readFile(new URL(`./fixtures/opgg/${name}.json`, import.meta.url)))
const rec = await load('recommended'), lookup = await load('lookups'), desktop = await load('desktop-list')
const detail = await load('desktop-detail'), buildup = await load('desktop-build-up')
const action = '705512845752d981b8615faffd84575bd437eb168c'
const chunk = 'https://s-stats-platform-cdn.op.gg/app-router/_next/static/chunks/test.js'
const js = `let e=(0,a.createServerReference)("${action}",a.callServer,void 0,a.findSourceMapURL,"getTftTierListCompDetailAction");`
const html = data => `<script src="${chunk}"></script><script>self.__next_f.push(${JSON.stringify([1, '1:' + JSON.stringify(['$', 'client', null, { data }]) + '\n'])})</script>`
const now = () => Date.parse('2026-12-04T17:20:00Z')
const oneRec = { ...rec, comps: [rec.comps[0]] }
const oneStats = { ...desktop, data: [desktop.data[0]] }

test('Flight safely parses split frames, preload records and UTF-8 length-prefixed strings', () => {
  const t = '中文\n换行', wire = `:HL["/preload"]\na:T${Buffer.byteLength(t).toString(16)},${t}b:{"text":"$a"}\n`
  const rows = parseFlight(wire)
  assert.equal(resolveFlight('$b', rows).text, t)
  assert.throws(() => parseFlight('1:Tff,x'), /truncated/)
  assert.throws(() => parseFlight('1:{broken}\n'), /invalid Flight JSON/)
  assert.throws(() => parseFlight('1:{}\n1:{}'), /duplicate/)
})
test('Flight property references traverse React wire props and reject cycles/prototype access', () => {
  const rows = parseFlight('a:["$","X",null,{"payload":{"nested":{"value":19}}}]\nb:{"x":"$a:props:payload:nested:value"}\n')
  assert.deepEqual(resolveFlight('$b', rows), { x: 19 })
  assert.throws(() => resolveFlight('$1', new Map([['1', '$1']])), /cyclic/)
  assert.throws(() => resolveFlight('$a:__proto__', rows), /unsafe/)
  assert.throws(() => resolveFlight('$ff', rows), /missing/)
})
test('page extraction requires one precise component and never executes page code', () => {
  globalThis.__opggExecuted = false
  const data = extractPage(html(oneRec) + '<script>globalThis.__opggExecuted=true</script>', 'recommended')
  assert.equal(data.data.patch, '19.1'); assert.equal(globalThis.__opggExecuted, false)
  assert.throws(() => extractPage('<html>challenge</html>', 'stats'), /no Flight/)
  assert.throws(() => extractPage(html(oneRec) + html(oneRec).replace('1:', '2:'), 'recommended'), /component count|duplicate/)
})
test('named action identification is exact and unambiguous', () => {
  assert.equal(actionIdFromChunk(js), action)
  assert.equal(actionIdFromChunk(js.replace('getTftTierListCompDetailAction', 'sendTftTelemetryAction')), null)
  assert.throws(() => actionIdFromChunk(js + js.replace(action, 'a'.repeat(40))), /ambiguous/)
  assert.equal(parseAction('0:{"a":"$@1"}\n1:{"comp":{"id":42}}\n').comp.id, 42)
})
test('origins, paths, methods and fixed statistical dimensions are closed', () => {
  assert.equal(permittedUrl(OPGG_STATS_API).hostname, 'tft-api.op.gg')
  assert.ok(permittedUrl(`https://tft-api.op.gg/api/v4/decks/${desktop.data[0].id}?region=global&window=72&version=set19-v27&runId=20261204T134327Z`))
  assert.equal(permittedUrl(OPGG_URLS.recommended).pathname, '/zh-cn/tft/challenger-picks')
  for (const url of ['http://op.gg/zh-cn/tft/challenger-picks', 'https://op.gg.evil/zh-cn/tft/challenger-picks', 'https://op.gg/zh-cn/tft/tier-list', 'https://tft-api.op.gg/api/v4/pbe/decks', OPGG_STATS_API + '&tier=DIAMOND', chunk + '?inject=1']) assert.throws(() => permittedUrl(url))
})
test('HTTP errors, declared/stream size limits and request/time budgets retain errors', async () => {
  const q = createRequester({ fetchImpl: async () => new Response('blocked', { status: 403 }), now })
  await assert.rejects(q.request(OPGG_STATS_API), /HTTP 403/)
  assert.equal(q.evidence[0].status, 403)
  const limited = createRequester({ fetchImpl: async () => new Response('12345'), maxBody: 4, now })
  await assert.rejects(limited.request(OPGG_STATS_API), /body limit/)
  const declared = createRequester({ fetchImpl: async () => new Response('x', { headers: { 'content-length': '10' } }), maxBody: 4, now })
  await assert.rejects(declared.request(OPGG_STATS_API), /exceeds 4/)
  let n = 0
  const budget = createRequester({ fetchImpl: async () => new Response('x'), now: () => ++n * 1000, totalMs: 1 })
  await assert.rejects(budget.request(OPGG_STATS_API), /budget/)
})
test('both families operate independently and retain generation-locked detail evidence', async () => {
  let active = 0, maximum = 0
  const fetchImpl = async url => {
    active++; maximum = Math.max(active, maximum)
    await new Promise(resolve => setTimeout(resolve, 1)); active--
    if (url === OPGG_STATS_API) return Response.json(oneStats)
    if (url.includes('/statistics/build-up?')) return Response.json(buildup)
    if (url.startsWith('https://tft-api.op.gg/api/v4/decks/')) return Response.json(detail)
    if (url === OPGG_URLS.recommended) return new Response(html(oneRec))
    throw new Error('unexpected request ' + url)
  }
  const r = await collectOpgg({ lookup, fetchImpl, now })
  assert.equal(r.doc.counts.comps, 1); assert.equal(r.doc.sources.stats.detailCoverage.full, 1)
  assert.equal(r.doc.sources.recommended.status, 'unknown'); assert.equal(r.doc.sources.recommended.accepted, 0); assert.ok(maximum <= 2)
  assert.equal(r.evidence.length, 4)
})
test('unproven recommended family reports unknown and never posts detail', async () => {
  const response42 = structuredClone(rec.initialCompDetail); response42.comp.id = rec.comps[1].id
  const calls = []
  const r = await collectOpgg({ lookup, now, fetchImpl: async (url, init) => {
    calls.push({ url, init })
    if (url === OPGG_STATS_API) return new Response('upstream down', { status: 503 })
    if (url === chunk) return new Response(js)
    if (init.method === 'POST') {
      assert.equal(init.headers['Next-Action'], action)
      assert.deepEqual(JSON.parse(init.body), ['zh-cn', 42, rec.revision])
      return new Response('0:{"a":"$@1"}\n1:' + JSON.stringify(response42) + '\n')
    }
    return new Response(html(rec))
  } })
  assert.equal(r.doc.sources.stats.status, 'unavailable'); assert.equal(r.doc.counts.recommended, 0)
  assert.equal(r.doc.sources.recommended.status, 'unknown'); assert.equal(r.doc.sources.recommended.accepted, 0)
  assert.equal(r.details.size, 0)
  assert.ok(r.doc.sources.stats.errors[0].error.includes('HTTP 503'))
  assert.equal(r.rejected.recommended.reason, 'OPGG_RECOMMENDED_NO_FORMAL_PROOF')
  // The shared rule keeps recommended unknown, so the legacy POST branch is unreachable:
  // the handler above remains as a wire guard, and zero POSTs is the migrated contract.
  assert.equal(calls.filter(c => c.init.method === 'POST').length, 0)
})
test('two failed upstream families keep empty explicit result, not fabricated fresh rows', async () => {
  const r = await collectOpgg({ lookup, now, fetchImpl: async () => new Response('error', { status: 502 }) })
  assert.equal(r.comps.length, 0); assert.equal(r.details.size, 0)
  assert.equal(r.doc.sources.stats.status, 'unavailable'); assert.equal(r.doc.sources.recommended.status, 'unavailable')
  assert.equal(r.doc.requests.failures, 2)
})
