import test, { after } from 'node:test'
import nativeAssert from 'node:assert/strict'
let assertionCount = 0
const assert = new Proxy(nativeAssert, {
  apply(target, context, args) { assertionCount++; return Reflect.apply(target, context, args) },
  get(target, key) {
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? (...args) => { assertionCount++; return Reflect.apply(value, target, args) } : value
  },
})
after(() => console.log(`t33_behavior_assertions=${assertionCount}`))
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  SOURCE_RULES, assessSourceEligibility, validateSnapshotEligibility, deriveSnapshotEligibility,
  assertSnapshotEligibility, EligibilityError, formatPatchLabel,
} from '../shared/snapshot-eligibility.mjs'

// Read ONLY the named historical originals. No live request or synthetic eligible pack.
const root = new URL('../', import.meta.url)
const archive = new URL('../tft基米助手全面接手-20261204/后端/t26-正式来源/', import.meta.url)
const old = new URL('../tft基米助手全面接手-20261204/后端/isolated-run-2026-12-04T17-35-16-066Z/', import.meta.url)
const vectors = JSON.parse(readFileSync(new URL('./fixtures/snapshot-eligibility-vectors.json', import.meta.url), 'utf8'))
const copy = value => structuredClone(value)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const originalCases = vectors.cases.filter(c => c.input)
const byId = Object.fromEntries(originalCases.map(c => [c.id, c]))
const computed = {}
function inputFor(c) {
  return { ...copy(c.input), relatedSources: Object.fromEntries((c.relatedCaseIds ?? []).map(id => [id, computed[id]])) }
}
for (const c of originalCases) computed[c.id] = assessSourceEligibility(inputFor(c))
const codes = result => result.issues.map(x => x.code)
function assessment(id, mutate) {
  const input = inputFor(byId[id]); mutate?.(input)
  return assessSourceEligibility(input)
}
function pointer(doc, path) {
  return path.slice(1).split('/').reduce((value, key) => value?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], doc)
}
function subset(actual, projection) {
  if (projection !== null && typeof projection === 'object' && !Array.isArray(projection)) {
    assert.equal(typeof actual, 'object')
    for (const [key, value] of Object.entries(projection)) subset(actual[key], value)
  } else assert.deepEqual(actual, projection)
}
for (const c of originalCases) test(`共同向量：${c.id}（历史单源，不是正式整包）`, () => {
  assert.equal(computed[c.id].state, c.expect.state, JSON.stringify(computed[c.id].issues))
  assert.equal(formatPatchLabel(computed[c.id].patchInfo), c.expect.patchLabel)
  const e = c.input.captures[0], n = c.id.slice(-3)
  const oldCapture = c.id.startsWith('historical-')
  const bytes = readFileSync(new URL(oldCapture ? `http/${n}.body` : `${n}.body`, oldCapture ? old : archive))
  assert.equal(bytes.length, e.bytes)
  assert.equal(sha(bytes), e.sha256)
  const raw = JSON.parse(bytes)
  for (const [p, v] of Object.entries(e.observed)) subset(pointer(raw, p), v)
  const req = oldCapture ? JSON.parse(readFileSync(new URL('requests.json', old), 'utf8'))[Number(n)] : JSON.parse(readFileSync(new URL(`${n}.request.json`, archive), 'utf8'))
  assert.equal(req.url ?? req.endpoint, e.request.url)
  assert.equal(req.finishedAt, e.capturedAt)
  assert.equal(req.status, e.httpStatus)
})
for (const c of vectors.cases.filter(c => c.mutation)) test(`共同隔离负向向量：${c.id}`, () => {
  const result = assessment(c.mutation.parent, x => {
    if (c.mutation.request) {
      // 请求级隔离 mutation：同步 URL 与公开 identity，其余字段保持历史原件。
      const url = new URL(x.captures[0].request.url)
      for (const [k, v] of Object.entries(c.mutation.request)) url.searchParams.set(k, v)
      x.captures[0].request.url = url.toString()
      x.captures[0].request.identity = Object.fromEntries(url.searchParams)
    } else x.captures[0].observed[c.mutation.pointer] = c.mutation.value
  })
  assert.notEqual(result.state, c.expect.notState)
  assert.ok(codes(result).includes(c.expect.code), JSON.stringify(result))
})
for (const c of vectors.patchCases) test(`共同 formatter 向量：${c.label}`, () => {
  const { label, ...input } = c
  assert.equal(formatPatchLabel(input), label)
})
test('raw resolved_patch 对象、数值队列及缺失/null分别保留，不修改输入', () => {
  const input = inputFor(byId['t26-016']), before = copy(input)
  const q = assessSourceEligibility(input)
  assert.deepEqual(input, before)
  assert.deepEqual(q.evidence[0].observed['/resolved_patch'], { patch: '19.1', b_patch_version: 'b' })
  assert.equal(typeof q.evidence[0].observed['/queue_id'], 'number')
  assert.equal(q.patchInfo.sub, 'b')
  assert.deepEqual(q.patchInfo.basis, [{ evidenceId: 't26-016', pointer: '/resolved_patch' }])
  const absent = assessment('t26-015', x => { delete x.captures[0].observed['/queue_id'] })
  const nil = assessment('t26-015', x => { x.captures[0].observed['/queue_id'] = null })
  assert.equal(Object.hasOwn(absent.evidence[0].observed, '/queue_id'), false)
  assert.equal(nil.evidence[0].observed['/queue_id'], null)
  assert.notEqual(absent.state, 'verified'); assert.notEqual(nil.state, 'verified')
})
test('1100 wire 比较只接受已证数值和字符串，不接受标签或parseInt', () => {
  assert.equal(assessment('t26-015', x => { x.captures[0].observed['/queue_id'] = '1100' }).state, 'verified')
  for (const value of ['RANKED_TFT', '1100junk', 1100.1, true, {}, null]) assert.notEqual(assessment('t26-015', x => { x.captures[0].observed['/queue_id'] = value }).state, 'verified')
  assert.notEqual(assessment('t26-015', x => {
    x.captures[0].request.url = x.captures[0].request.url.replace('1100', 'RANKED_TFT')
    x.captures[0].request.identity.queue = 'RANKED_TFT'
  }).state, 'verified')
})
test('父证据复算不得跨调用缓存同一对象，后续 PBE 污染须拒绝', () => {
  const input = copy(inputFor(byId['t26-016']))
  assert.equal(assessSourceEligibility(input).state, 'verified')
  input.relatedSources['t26-015'].evidence[0].observed['/queue_id'] = 'pbe'
  assert.notEqual(assessSourceEligibility(input).state, 'verified')
})
test('pool/stats逐条身份和关联核查，不能丢污染条目或借假verified父源', () => {
  assert.notEqual(assessment('t26-016', x => { x.relatedSources = {} }).state, 'verified')
  const mismatched = assessment('t26-016', x => { x.captures[0].observed['/results/2/cluster'] = '999999' })
  assert.ok(codes(mismatched).includes('SOURCE_BINDING_MISMATCH'))
  const fakeParent = copy(computed['t26-015']); fakeParent.evidence[0].observed['/queue_id'] = 'pbe'; fakeParent.state = 'verified'
  assert.notEqual(assessment('t26-016', x => { x.relatedSources = { fakeParent } }).state, 'verified')
  const mixed = assessment('t26-015', x => {
    const e = copy(x.captures[0]); e.id += '-pbe'; e.observed['/queue_id'] = 'pbe'; x.captures.push(e)
  })
  assert.ok(codes(mixed).includes('SOURCE_MIXED'))
})
test('lookup无正向规则；去掉pbe、换release、伪verified均不授权', () => {
  const changed = assessment('t26-001', x => {
    x.captures[0].observed['/_metadata/patch'] = '19.1b'
    x.captures[0].observed['/_metadata/release'] = 'rls-19.1.0.Set19.Shipping'
  })
  assert.equal(changed.state, 'unknown')
  assert.ok(codes(changed).includes('SOURCE_UNKNOWN'))
  const detail = copy(computed['t26-021'])
  assert.equal(detail.patchInfo.status, 'unknown')
  assert.ok(detail.issues.some(x => x.path === '/relatedSources/lookup'))
})
test('仅set19/live/revision的推荐与dataTFT仍unknown，不借统计资格', () => {
  const e = copy(byId['t26-015'].input.captures[0])
  e.request.url = 'https://tft.op.gg/api/recommended'; e.request.identity = {}
  e.observed = { '/set': 19, '/patch': '19.1b', '/channel': 'live', '/revision': 'r1' }
  assert.equal(assessSourceEligibility({ family: 'opgg-recommended', captures: [e], converterFacts: byId['t26-015'].input.converterFacts, relatedSources: computed }).state, 'unknown')
  e.request.url = 'https://www.datatft.com/api/list'; e.observed = { '/season': 'S19', '/patch': '19.1b', '/version': '19.1' }
  assert.equal(assessSourceEligibility({ family: 'datatft-list', captures: [e], converterFacts: byId['t26-015'].input.converterFacts }).state, 'unknown')
})
test('OPGG父子generation/deck/query及active冲突核查，不以v28补patch', () => {
  assert.notEqual(assessment('historical-opgg-002', x => { x.relatedSources = {} }).state, 'verified')
  assert.notEqual(assessment('historical-opgg-004', x => { x.captures[0].observed['/metadata/generation'].runId = 'other' }).state, 'verified')
  const conflict = assessment('historical-opgg-000', x => { x.captures[0].observed['/metadata/active'].patch = '19.1a' })
  assert.ok(codes(conflict).includes('PATCH_CONFLICT'))
  const missing = assessment('historical-opgg-004', x => { delete x.captures[0].observed['/metadata/generation'].patch })
  assert.equal(missing.patchInfo.status, 'unknown')
  assert.equal(missing.patchInfo.inheritedFrom, undefined)
  assert.notEqual(assessment('historical-opgg-000', x => {
    x.captures[0].request.url += '&queue=pbe'; x.captures[0].request.identity.queue = 'pbe'
  }).state, 'verified')
})
test('patch精度与正式资格独立；冲突保留所有basis，不按时间/cluster继承', () => {
  const base = assessment('t26-016', x => { x.captures[0].observed['/resolved_patch'] = { patch: '19.1' } })
  assert.equal(base.state, 'verified'); assert.equal(base.patchInfo.status, 'base-only')
  assert.equal(formatPatchLabel(base.patchInfo), '19.1 · 子版本未披露')
  const conflict = assessment('t26-016', x => {
    x.captures[0].observed['/patch'] = '19.1a'
  })
  assert.equal(conflict.state, 'rejected'); assert.equal(conflict.patchInfo.basis.length, 2)
  assert.ok(codes(conflict).includes('PATCH_CONFLICT'))
  const detail = assessment('t26-021', x => { x.relatedSources.stats = computed['t26-016'] })
  assert.equal(formatPatchLabel(detail.patchInfo), '补丁未披露')
})
test('Evidence/Converter错误字段、未知规则、敏感URL与missing raw不能伪放行', () => {
  for (const mutate of [
    x => { x.converterFacts = [] }, x => { x.converterFacts[0].sha256 = 'fake' },
    x => { x.captures[0].sha256 = 'A'.repeat(64) }, x => { x.captures[0].bytes = 0 },
    x => { x.captures[0].request.url = 'https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100&token=x' },
    x => { x.captures[0].request.identity = {} }, x => { x.captures[0].observed['/invented-proof'] = true },
    x => { x.captures[0].capturedAt = '2026-99-99' }, x => { x.captures[0].observed = {} },
    x => { x.captures[0].observed['/tft_set'] = null }, x => { x.family = 'made-up-rule' },
  ]) assert.notEqual(assessment('t26-015', mutate).state, 'verified')
  assert.notEqual(assessment('historical-opgg-000', x => { x.captures[0].observed['/metadata/generation'].arbitrary = 'not identity' }).state, 'verified')
})

// This is intentionally an INELIGIBLE NEGATIVE container to exercise independent
// package checks while the real lookup prerequisite is missing. NEVER assert eligible.
function negativePack() {
  const cid = 'comp_19_430_430001_ranked'
  const summary = { schemaVersion: 1, policy: 's19-live-v1', status: 'ineligible', coverage: 'partial' }
  const wrap = data => ({ success: true, data })
  const sources = { pool: copy(computed['t26-015']), stats: copy(computed['t26-016']), lookup: copy(computed['t26-001']), detail: copy(computed['t26-021']) }
  const bindings = {
    'api/meta.json': { sourceIds: [] }, 'api/seasons.json': { sourceIds: [] },
    'api/lookups.json': { sourceIds: ['lookup'] },
    'api/comps.json': { sourceIds: ['lookup', 'pool', 'stats'], records: { [cid]: ['lookup', 'pool', 'stats'] } },
    'api/units.json': { sourceIds: [], records: {} }, 'api/items.json': { sourceIds: [], records: {} },
    'api/augments.json': { sourceIds: [], records: {} }, 'api/unitItems.json': { sourceIds: [], records: {} },
    [`api/comps/${cid}.json`]: { sourceIds: ['lookup', 'detail'], records: { [cid]: ['lookup', 'detail'], [`${cid}#/positioning`]: ['lookup', 'detail'] } },
  }
  const documents = {
    'api/meta.json': { set: 'TFTSet19', season: 'S19', queue: 'RANKED_TFT', eligibility: { ...summary, sources, bindings } },
    'api/seasons.json': wrap([{ season: 'S19', queue: 'RANKED_TFT' }]),
    'api/lookups.json': wrap({ _metadata: { set: 'TFTSet19', patch: 'pbe', release: 'rls-19.1.Set19.Shipping.pbe' }, units: [{ apiName: 'DA_19_Ahri' }], items: [{ apiName: 'DA_AdaptiveHelm' }], traits: [{ apiName: 'DA_Example19' }], augments: [{ apiName: 'DA_TheDrop' }] }),
    'api/comps.json': wrap([{ compId: cid, units: ['DA_19_Ahri'], sourceMeta: { patchRef: 'stats', patch: '19.1b' } }]),
    'api/units.json': wrap([]), 'api/items.json': wrap([]), 'api/augments.json': wrap([]),
    'api/unitItems.json': wrap({ tft_set: 'TFTSet19', queue_id: 'ranked', units: {}, itemNames: {} }),
    [`api/comps/${cid}.json`]: wrap({ compId: cid, sourceMeta: { patchRef: 'detail' }, positioning: [{ unit: 'DA_19_Ahri', position: 1 }] }),
  }
  const manifest = { version: 'negative-branch-only', set: 'TFTSet19', season: 'S19', queue: 'RANKED_TFT', eligibility: summary, files: [], bundle: { path: 'snapshots/negative-branch-only/data.zip', size: 1, sha256: '0'.repeat(64) } }
  return refresh({ manifest, documents, fileFacts: {} })
}
function refresh(input) {
  input.manifest.files = Object.entries(input.documents).map(([path, doc]) => {
    const bytes = Buffer.from(JSON.stringify(doc)); return { path, size: bytes.length, sha256: sha(bytes) }
  })
  input.fileFacts = Object.fromEntries(input.manifest.files.map(({ path, ...fact }) => [path, fact]))
  return input
}
test('包级保全部问题、拒假eligible标签；assert抛code/issues且输入不变', () => {
  const input = negativePack(), before = copy(input)
  const result = validateSnapshotEligibility(input)
  assert.equal(result.status, 'ineligible'); assert.ok(codes(result).includes('SOURCE_PBE'))
  assert.deepEqual(input, before)
  assert.throws(() => assertSnapshotEligibility(input), error => error instanceof EligibilityError && typeof error.code === 'string' && error.issues.length > 1)
  input.manifest.eligibility.status = 'eligible'; input.documents['api/meta.json'].eligibility.status = 'eligible'; refresh(input)
  const fake = validateSnapshotEligibility(input)
  assert.equal(fake.status, 'ineligible'); assert.ok(codes(fake).includes('ELIGIBILITY_INVALID'))
})
test('包schema缺失/unsupported/unknown rule和伪source state各有归因', () => {
  const missing = negativePack(); delete missing.manifest.eligibility
  assert.ok(codes(validateSnapshotEligibility(missing)).includes('ELIGIBILITY_MISSING'))
  const unknown = negativePack(); unknown.manifest.eligibility.schemaVersion = 2
  assert.ok(codes(validateSnapshotEligibility(unknown)).includes('ELIGIBILITY_SCHEMA_UNSUPPORTED'))
  const bad = negativePack(); const s = bad.documents['api/meta.json'].eligibility.sources
  s.stats.ruleId = 'arbitrary'; s.lookup.state = 'verified'; s.detail.patchInfo = { ...copy(s.stats.patchInfo), inheritedFrom: 'stats' }; refresh(bad)
  const r = validateSnapshotEligibility(bad)
  assert.ok(r.issues.some(x => x.code === 'SOURCE_UNKNOWN' && x.path.endsWith('/ruleId')))
  assert.ok(r.issues.some(x => x.code === 'ELIGIBILITY_INVALID' && x.path.endsWith('/lookup/state')))
  assert.ok(r.issues.some(x => x.code === 'PATCH_CONFLICT' && x.path.endsWith('/detail/patchInfo')))
})
test('manifest/fileFacts/documents承诺不匹配、漏文件、额外路径、重复均拒绝', () => {
  for (const change of [
    p => { p.fileFacts['api/comps.json'].sha256 = 'f'.repeat(64) },
    p => { delete p.documents['api/comps.json'] },
    p => { p.documents['api/extra.json'] = { success: true, data: [] } },
    p => { p.manifest.files.push(copy(p.manifest.files[0])) },
    p => { p.manifest.files[0].path = '../outside.json' },
    p => { p.manifest.bundle.path = 'snapshots/other/data.zip' },
  ]) {
    const p = negativePack(); change(p)
    assert.ok(codes(validateSnapshotEligibility(p)).some(c => ['CONTENT_BINDING_MISMATCH', 'ELIGIBILITY_INVALID'].includes(c)))
  }
})
test('record漏/重/额外及错误source key、facet缺绑定在负包中独立检出', () => {
  const cid = 'comp_19_430_430001_ranked', path = 'api/comps.json'
  for (const change of [
    b => { delete b[path].records[cid] },
    b => { b[path].records.extra = ['stats'] },
    b => { b[path].records[cid].push('stats') },
    b => { b[path].sourceIds.push('missing') },
    b => { delete b[`api/comps/${cid}.json`].records[`${cid}#/positioning`] },
  ]) {
    const p = negativePack(); change(p.documents['api/meta.json'].eligibility.bindings); refresh(p)
    const result = validateSnapshotEligibility(p)
    assert.ok(codes(result).some(c => ['CONTENT_BINDING_MISMATCH', 'SOURCE_BINDING_MISMATCH'].includes(c)))
  }
  const p = negativePack(); p.documents[path].data.push(copy(p.documents[path].data[0])); refresh(p)
  assert.ok(validateSnapshotEligibility(p).issues.some(x => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'api/comps.json/data/1'))
})
test('实际输出PBE/non19身份不能以binding标签遮盖，普通说明PBE不误伤', () => {
  const p = negativePack(); p.documents['api/comps.json'].data[0].description = '历史PBE说明，不是当前身份'; refresh(p)
  assert.deepEqual(codes(validateSnapshotEligibility(p)), codes(validateSnapshotEligibility(negativePack())))
  p.documents['api/comps.json'].data[0].sourceMeta.queue = 'pbe'; refresh(p)
  assert.ok(validateSnapshotEligibility(p).issues.some(x => x.code === 'SOURCE_PBE' && x.path.includes('sourceMeta/queue')))
  p.documents['api/comps.json'].data[0].sourceMeta.set = 18; refresh(p)
  assert.ok(codes(validateSnapshotEligibility(p)).includes('SOURCE_NON_S19'))
})
test('不同正式a/b来源各自显示，不能误判SOURCE_MIXED', () => {
  const a = assessment('t26-019', x => { x.captures[0].observed['/resolved_patch'] = { patch: '19.1', b_patch_version: 'a' } })
  const b = computed['t26-020']
  assert.equal(a.state, 'verified'); assert.equal(b.state, 'verified')
  assert.equal(formatPatchLabel(a.patchInfo), '19.1a'); assert.equal(formatPatchLabel(b.patchInfo), '19.1b')
  assert.equal(codes(a).includes('SOURCE_MIXED'), false); assert.equal(codes(b).includes('SOURCE_MIXED'), false)
})
test('真正无评级为零业务行，不回S18/PBE参考榜', () => {
  const p = negativePack()
  p.documents['api/augmentRanking.json'] = { success: true, data: { rankingSet: 'Unknown', isCurrentSet: false, ratedIds: 0, groups: [{ label: 'S', content: [] }] } }
  p.documents['api/meta.json'].eligibility.bindings['api/augmentRanking.json'] = { sourceIds: [], records: {} }; refresh(p)
  assert.equal(validateSnapshotEligibility(p).issues.some(x => x.path === 'api/augmentRanking.json' && x.code === 'SOURCE_NON_S19'), false)
  p.documents['api/augmentRanking.json'].data.rankingSet = 'TFTSet18'; refresh(p)
  assert.ok(codes(validateSnapshotEligibility(p)).includes('SOURCE_NON_S19'))
})
test('纯核无Node/I/O/时钟导入；在浏览器式data URL模块中可加载', async () => {
  const source = readFileSync(new URL('../shared/snapshot-eligibility.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /(?:from\s*['"]node:|import\s*\(|\b(?:require|fetch|XMLHttpRequest)\s*\(|\bDate\s*[.(]|\bprocess\.)/)
  const isolated = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
  assert.equal(isolated.assessSourceEligibility(inputFor(byId['t26-015'])).state, 'verified')
  assert.equal(isolated.formatPatchLabel(computed['t26-016'].patchInfo), '19.1b')
  assert.equal(Object.keys(isolated.SOURCE_RULES).length, Object.keys(SOURCE_RULES).length)
  assert.equal(typeof fileURLToPath(root), 'string')
})
function metaQuery(id, params) {
  return assessment(id, x => {
    const url = new URL(x.captures[0].request.url)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    x.captures[0].request.url = url.toString()
    x.captures[0].request.identity = Object.fromEntries(url.searchParams)
  })
}
function recomputeSource(p, id, mutate) {
  const declared = p.documents['api/meta.json'].eligibility.sources
  const raw = declared[id], evidence = copy(raw.evidence)
  mutate(evidence)
  const next = assessSourceEligibility({
    family: raw.family, captures: evidence, converterFacts: raw.converters,
    relatedSources: Object.fromEntries(Object.entries(declared).filter(([key]) => key !== id)),
  })
  Object.assign(raw, { state: next.state, issues: next.issues, patchInfo: next.patchInfo, evidence })
  return next
}
function withDatatft(guides, extraComps) {
  const p = negativePack()
  p.documents['api/datatft.json'] = { guides, extraComps }
  p.documents['api/meta.json'].eligibility.bindings['api/datatft.json'] = { sourceIds: [], records: {} }
  return refresh(p)
}
function opggPack(cid) {
  const p = negativePack(), previous = 'comp_19_430_430001_ranked'
  const bindings = p.documents['api/meta.json'].eligibility.bindings
  p.documents['api/comps.json'].data[0].compId = cid
  bindings['api/comps.json'].records = { [cid]: ['lookup', 'pool', 'stats'] }
  const detail = p.documents[`api/comps/${previous}.json`]
  detail.data.compId = cid
  p.documents[`api/comps/${cid}.json`] = detail
  bindings[`api/comps/${cid}.json`] = { ...bindings[`api/comps/${previous}.json`], records: { [cid]: ['lookup', 'detail'], [`${cid}#/positioning`]: ['lookup', 'detail'] } }
  delete p.documents[`api/comps/${previous}.json`]
  delete bindings[`api/comps/${previous}.json`]
  return refresh(p)
}
const hasIdIssue = (input, cid, code) => validateSnapshotEligibility(input).issues.some(issue => issue.code === code && issue.path === 'api/comps.json' && issue.recordId === cid)
test('OP.GG推荐ID按正整数形状准入、stats仍32位小写hex；PBE后缀与非法形状各自归因', () => {
  for (const cid of ['opgg_19_recommended_1', 'opgg_19_recommended_638', 'opgg_19_recommended_12345678901234567890', `opgg_19_stats_${'0123456789abcdef'.repeat(2)}`])
    assert.equal(hasIdIssue(opggPack(cid), cid, 'CONTENT_BINDING_MISMATCH'), false, cid)
  for (const cid of ['opgg_19_recommended_0', 'opgg_19_recommended_00', 'opgg_19_recommended_01', 'opgg_19_recommended_-1', `opgg_19_recommended_${'a'.repeat(32)}`, 'opgg_19_stats_0123', `opgg_19_stats_${'A'.repeat(32)}`, `opgg_19_stats_${'a'.repeat(31)}`])
    assert.equal(hasIdIssue(opggPack(cid), cid, 'CONTENT_BINDING_MISMATCH'), true, cid)
  assert.equal(hasIdIssue(opggPack('opgg_19_recommended_1_pbe'), 'opgg_19_recommended_1_pbe', 'SOURCE_PBE'), true)
  const pack = opggPack('opgg_19_recommended_638'), result = validateSnapshotEligibility(pack)
  assert.equal(result.status, 'ineligible')
  assert.ok(codes(result).includes('SOURCE_PBE'))
  assert.ok(result.issues.some(i => i.code === 'SOURCE_BINDING_MISMATCH' && i.path === 'api/comps.json' && i.recordId === 'opgg_19_recommended_638'))
})
test('Meta共用端点允许query的patch/tft_set值参与身份核验，current与明确19.x不误判', () => {
  for (const id of ['t26-015', 't26-016', 't26-019', 't26-020']) {
    assert.ok(codes(metaQuery(id, { patch: 'pbe' })).includes('SOURCE_PBE'), id)
    assert.ok(codes(metaQuery(id, { patch: '18.2' })).includes('SOURCE_NON_S19'), id)
    assert.ok(codes(metaQuery(id, { tft_set: 'TFTSet18' })).includes('SOURCE_NON_S19'), id)
  }
  assert.ok(codes(metaQuery('t26-019', { patch: 'latest' })).includes('SOURCE_UNKNOWN'))
  assert.ok(codes(metaQuery('t26-019', { patch: 'rls-18.2.Set18' })).includes('SOURCE_NON_S19'))
  for (const id of ['t26-015', 't26-016', 't26-019', 't26-020']) {
    const control = metaQuery(id, { patch: 'current', tft_set: 'TFTSet19' })
    assert.equal(control.state, computed[id].state, id)
    assert.deepEqual(codes(control), codes(computed[id]), id)
    assert.deepEqual(control.patchInfo, computed[id].patchInfo, id)
  }
})
test('OP.GG build-up已披露generation/active必须核验，缺失字段由已证父stats generation补齐', () => {
  const gen = x => x.captures[0].observed['/metadata/generation']
  const archived = assessment('historical-opgg-004', x => { gen(x).archived = true })
  assert.notEqual(archived.state, 'verified')
  assert.ok(archived.issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/metadata/generation/archived'))
  const population = assessment('historical-opgg-004', x => { gen(x).population = { scope: 'unranked', tiers: null, phase: 'set-start' } })
  assert.notEqual(population.state, 'verified')
  assert.ok(population.issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/metadata/generation/population/scope'))
  const active = assessment('historical-opgg-004', x => {
    x.captures[0].observed['/metadata/active'] = { set: 19, patch: '19.1a', artifactVersion: 'set19-v28', runId: '20261204T154129Z' }
  })
  assert.notEqual(active.state, 'verified')
  assert.ok(active.issues.some(i => i.code === 'PATCH_CONFLICT' && i.path === '/metadata/active/patch'))
  assert.ok(active.issues.some(i => i.code === 'SOURCE_BINDING_MISMATCH' && i.path === '/metadata/active/patch'))
  // 真实父子正控：004 未披露 archived/population/active，由已证 000 的 generation 关系补齐。
  assert.equal(computed['historical-opgg-004'].state, 'verified')
  assert.equal(formatPatchLabel(computed['historical-opgg-004'].patchInfo), '19.1b')
  const positive = assessment('historical-opgg-004', x => {
    gen(x).archived = false
    gen(x).population = { scope: 'ranked-all', tiers: null, phase: 'set-start' }
    x.captures[0].observed['/metadata/active'] = { set: 19, patch: '19.1b', artifactVersion: 'set19-v28', runId: '20261204T154129Z' }
  })
  assert.equal(positive.state, 'verified')
  // 反证保持：无父源 unknown；set18 拒绝；list archived 仍 unknown。
  const orphan = assessment('historical-opgg-004', x => { delete x.relatedSources['historical-opgg-000'] })
  assert.ok(orphan.issues.some(i => i.code === 'SOURCE_BINDING_MISMATCH' && i.path === '/relatedSources/opgg-stats'))
  const set18 = assessment('historical-opgg-004', x => { gen(x).set = 18 })
  assert.ok(codes(set18).includes('SOURCE_NON_S19'))
  assert.ok(set18.issues.some(i => i.code === 'SOURCE_BINDING_MISMATCH' && i.path === '/relatedSources/opgg-stats'))
  const listArchived = assessment('historical-opgg-000', x => { gen(x).archived = true })
  assert.notEqual(listArchived.state, 'verified')
  assert.ok(listArchived.issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/metadata/generation'))
})
test('record显式sourceMeta.patch与patchRef实际来源补丁交叉，current/缺失/base-only不误伤', () => {
  const row = p => p.documents['api/comps.json'].data[0]
  const conflicts = p => validateSnapshotEligibility(p).issues.filter(i => i.code === 'PATCH_CONFLICT' && i.path === 'api/comps.json/data/0/sourceMeta/patch')
  assert.deepEqual(conflicts(negativePack()), [])
  const exact = negativePack(); row(exact).sourceMeta.patch = '19.1a'; refresh(exact)
  assert.deepEqual(conflicts(exact).map(i => i.recordId), ['comp_19_430_430001_ranked'])
  assert.ok(validateSnapshotEligibility(exact).issues.some(i => i.code === 'CONTENT_BINDING_MISMATCH' && i.path === 'api/comps.json/data/0/sourceMeta/patch'))
  const current = negativePack(); row(current).sourceMeta.patch = 'current'; refresh(current)
  assert.deepEqual(conflicts(current), [])
  const missing = negativePack(); delete row(missing).sourceMeta.patch; refresh(missing)
  assert.deepEqual(conflicts(missing), [])
  const baseOnly = negativePack()
  recomputeSource(baseOnly, 'stats', ev => { ev[0].observed['/resolved_patch'] = { patch: '19.1' } })
  row(baseOnly).sourceMeta.patch = '19.1b'; refresh(baseOnly)
  assert.deepEqual(conflicts(baseOnly), [])
  row(baseOnly).sourceMeta.patch = '19.2b'; refresh(baseOnly)
  assert.equal(conflicts(baseOnly).length, 1)
  const multi = negativePack(); row(multi).sourceMeta.patchRef = ['stats', 'pool']; row(multi).sourceMeta.patch = '19.1a'; refresh(multi)
  assert.equal(conflicts(multi).length, 1)
  row(multi).sourceMeta.patch = '19.1b'; refresh(multi)
  assert.deepEqual(conflicts(multi), [])
})
test('facet显式sourceMeta.patch与patchRef实际来源补丁交叉，兼容不误伤', () => {
  const cid = 'comp_19_430_430001_ranked', path = `api/comps/${cid}.json`
  const prep = p => {
    recomputeSource(p, 'detail', ev => { ev[0].observed['/resolved_patch'] = { patch: '19.1', b_patch_version: 'b' } })
    p.documents[path].data.guides = { sourceMeta: { patchRef: 'detail', patch: '19.1a' }, intro: 'x' }
    p.documents['api/meta.json'].eligibility.bindings[path].records[`${cid}#/guides`] = ['lookup', 'detail']
    return refresh(p)
  }
  const bad = prep(negativePack()), at = `${path}/data/guides/sourceMeta/patch`
  const issues = validateSnapshotEligibility(bad).issues
  assert.ok(issues.some(i => i.code === 'PATCH_CONFLICT' && i.path === at))
  assert.ok(issues.some(i => i.code === 'CONTENT_BINDING_MISMATCH' && i.path === at))
  const ok = prep(negativePack())
  ok.documents[path].data.guides.sourceMeta.patch = '19.1b'; refresh(ok)
  assert.equal(validateSnapshotEligibility(ok).issues.filter(i => i.code === 'PATCH_CONFLICT' && i.path === at).length, 0)
  assert.equal(validateSnapshotEligibility(ok).issues.filter(i => i.code === 'CONTENT_BINDING_MISMATCH' && i.path === at).length, 0)
})
test('dataTFT非法guides/extraComps登记ELIGIBILITY_INVALID后继续，assert统一EligibilityError', () => {
  const normal = validateSnapshotEligibility(withDatatft({}, []))
  assert.equal(normal.status, 'ineligible')
  assert.deepEqual(codes(normal), codes(validateSnapshotEligibility(negativePack())))
  const badExtra = validateSnapshotEligibility(withDatatft({}, {}))
  assert.ok(badExtra.issues.some(i => i.code === 'ELIGIBILITY_INVALID' && i.path === 'api/datatft.json'))
  const badGuides = validateSnapshotEligibility(withDatatft([], []))
  assert.ok(badGuides.issues.some(i => i.code === 'ELIGIBILITY_INVALID' && i.path === 'api/datatft.json'))
  assert.throws(() => assertSnapshotEligibility(withDatatft({}, {})), error =>
    error instanceof EligibilityError && typeof error.code === 'string' && error.issues.some(i => i.code === 'ELIGIBILITY_INVALID' && i.path === 'api/datatft.json'))
})
test('完整真实正式包正向门未执行：目前三份真实完整lookup均PBE', { skip: '缺真实合格完整正式S19 lookup；禁止synthetic整包或test-only proof补绿' }, () => {})

// t37：新增分层反例；旧测试全文保留。真实 lookup 缺正向规则，不制造 eligible/ready 包。
import * as staged from '../shared/snapshot-eligibility.mjs'
import { gunzipSync } from 'node:zlib'
const t37Core = ['seasons', 'lookups', 'comps', 'units', 'items', 'augments', 'unitItems', 'meta'].map(x => `api/${x}.json`)
const t37Cid = 'comp_19_430_430001_ranked'
const t37Detail = `api/comps/${t37Cid}.json`
const bootstrapInput = p => ({ manifest: p.manifest, documents: Object.fromEntries(t37Core.map(path => [path, p.documents[path]])), fileFacts: Object.fromEntries(t37Core.map(path => [path, p.fileFacts[path]])) })
const hasIssue = (r, code, path, recordId) => r.issues.some(i => i.code === code && i.path === path && (recordId === undefined || i.recordId === recordId))
function t37FullInputs() {
  const rows = [{ name: 'negative-original', input: negativePack() }]
  const variants = [
    ['missing-summary', p => { delete p.manifest.eligibility }],
    ['unsupported-schema', p => { p.manifest.eligibility.schemaVersion = 2 }],
    ['claimed-eligible', p => { p.manifest.eligibility.status = 'eligible'; p.documents['api/meta.json'].eligibility.status = 'eligible' }],
    ['bad-file-fact', p => { p.fileFacts['api/comps.json'].size++ }],
    ['missing-document', p => { delete p.documents[t37Detail] }],
    ['duplicate-entry', p => { p.manifest.files.push(copy(p.manifest.files[0])) }],
    ['extra-binding', p => { p.documents['api/meta.json'].eligibility.bindings['api/extra.json'] = { sourceIds: [] } }],
    ['missing-detail', p => { delete p.documents[t37Detail]; delete p.documents['api/meta.json'].eligibility.bindings[t37Detail]; refresh(p) }],
    ['extra-record', p => { p.documents['api/meta.json'].eligibility.bindings['api/comps.json'].records.extra = ['lookup'] }],
    ['bad-record-source', p => { p.documents['api/meta.json'].eligibility.bindings['api/comps.json'].records[t37Cid] = [] }],
    ['source-state-lie', p => { p.documents['api/meta.json'].eligibility.sources.lookup.state = 'verified' }],
    ['patch-conflict', p => { p.documents['api/comps.json'].data[0].sourceMeta.patch = '19.1a' }],
    ['facet-binding-missing', p => { delete p.documents['api/meta.json'].eligibility.bindings[t37Detail].records[`${t37Cid}#/positioning`] }],
    ['empty-records-normalized', p => { delete p.documents['api/meta.json'].eligibility.bindings['api/units.json'].records }],
    ['null-records-normalized', p => { p.documents['api/meta.json'].eligibility.bindings['api/items.json'].records = null }],
    ['content-pbe', p => { p.documents['api/comps.json'].data[0].sourceMeta.queue = 'pbe' }],
    ['content-non19', p => { p.documents['api/comps.json'].data[0].sourceMeta.set = 18 }],
    ['unrelated-unknown-source', p => { p.documents['api/meta.json'].eligibility.sources.unused = copy(computed['t26-001']) }],
  ]
  for (const [name, mutate] of variants) { const input = negativePack(); mutate(input); rows.push({ name, input }) }
  rows.push({ name: 'datatft-empty', input: withDatatft({}, []) }, { name: 'datatft-bad-guides', input: withDatatft([], []) }, { name: 'datatft-bad-extra', input: withDatatft({}, {}) })
  for (const cid of ['opgg_19_recommended_638', 'opgg_19_recommended_0', `opgg_19_stats_${'a'.repeat(32)}`, 'opgg_19_recommended_1_pbe']) rows.push({ name: cid, input: opggPack(cid) })
  return rows
}
// 由修前原核在 AWS 捕获的完整 JSON 结果，不复制一份资格算法。
const T37_OLD_FULL_GZIP = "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"

test('t37 完整旧结果逐字段兼容：sources/bindings/coverage/issues顺序/首code及输入不变', () => {
  const inputs = t37FullInputs(), before = copy(inputs)
  const actual = inputs.map(({ name, input }) => ({ name, result: validateSnapshotEligibility(input) }))
  assert.equal(typeof T37_OLD_FULL_GZIP, 'string', '修前完整结果尚未捕获；不是兼容通过')
  const golden = JSON.parse(gunzipSync(Buffer.from(T37_OLD_FULL_GZIP, 'base64')))
  const expected = golden.rows
  for (const row of expected) {
    row.result.sources = Object.assign(Object.create(null), Object.fromEntries(Object.entries(row.result.sources).map(([id, index]) => [id, golden.sourcePool[index]])))
    // Q2′有意升级policy；旧容器新增这两条拒绝，其他历史完整字段/顺序逐字保持。
    row.result.policy = 's19-live-crosscheck-v2'
    const { input } = inputs.find(v => v.name === row.name)
    if (input.manifest?.eligibility?.schemaVersion === 1 && input.manifest.eligibility.policy === 's19-live-v1') row.result.issues.unshift({ code: 'ELIGIBILITY_SCHEMA_UNSUPPORTED', path: 'manifest/eligibility' })
    if (input.documents['api/meta.json']?.eligibility?.policy === 's19-live-v1') {
      const afterManifest = row.result.issues[0]?.path === 'manifest/eligibility' ? 1 : 0
      row.result.issues.splice(afterManifest, 0, { code: 'ELIGIBILITY_SCHEMA_UNSUPPORTED', path: 'api/meta.json/eligibility' })
    }
  }
  assert.deepEqual(actual, expected)
  assert.deepEqual(inputs, before)
  for (const row of actual) assert.equal(row.result.status, 'ineligible', row.name)
})
test('t80 draft summary derives a fixpoint and preserves raw identity trace', () => {
  const input = negativePack()
  delete input.manifest.eligibility.status
  delete input.manifest.eligibility.coverage
  delete input.documents['api/meta.json'].eligibility.status
  delete input.documents['api/meta.json'].eligibility.coverage
  const before = copy(input)
  const derived = deriveSnapshotEligibility(input)
  assert.equal(derived.status, 'ineligible')
  assert.ok(['complete', 'partial'].includes(derived.coverage))
  assert.deepEqual(input, before)
  // 草案只省缺由文档图算出的两格；省缺本身不得变成 ELIGIBILITY_INVALID。
  assert.equal(hasIssue(derived, 'ELIGIBILITY_INVALID', 'manifest/eligibility'), false)
  assert.equal(hasIssue(derived, 'ELIGIBILITY_INVALID', 'api/meta.json/eligibility'), false)
  // 草案→两处回填→重算文件承诺→同一规则复核：状态、覆盖率与问题集等于草案（不动点）。
  const backfilled = copy(input)
  for (const declaration of [backfilled.manifest.eligibility, backfilled.documents['api/meta.json'].eligibility]) {
    declaration.status = derived.status
    declaration.coverage = derived.coverage
  }
  refresh(backfilled)
  const fixpoint = validateSnapshotEligibility(backfilled)
  assert.equal(fixpoint.status, derived.status)
  assert.equal(fixpoint.coverage, derived.coverage)
  assert.deepEqual(fixpoint.issues, derived.issues)
  // 逐身份字段可读：D 单源=unchecked，原值/类型/真实源指针原样保留。
  const cross = assessSourceEligibility(copy(xcCaseInput('real-positive'))).crossCheck
  const unit = cross.rows.find(r => r.key === 'units:DA_Kennen19'), augment = cross.rows.find(r => r.key === 'augments:DA_SilverDestiny')
  assert.equal(unit.fields.role.state, 'unchecked')
  assert.equal(unit.fields.role.rawValue, 'APTank')
  assert.equal(unit.fields.role.rawType, 'string')
  assert.equal(unit.fields.role.refs[0].artifactId, 'datatft-projection')
  assert.match(unit.fields.role.refs[0].pointer, /^\/units\/\d+\/role$/)
  assert.ok(unit.fields.role.issues.some(i => i.code === 'LOOKUP_FIELD_UNCHECKED' && i.path === '/crossCheck/units/DA_Kennen19/role'))
  // Meta 评级/tier 不是 rarity：D 的原值仍是 Silver，Metatft 观测根本不含 rarity/tier 字段。
  assert.equal(augment.fields.rarity.state, 'unchecked')
  assert.equal(augment.fields.rarity.rawValue, 'Silver')
  assert.equal(augment.fields.rarity.rawType, 'string')
  assert.deepEqual(augment.notCoveredSources, ['opgg'])
  assert.ok(augment.issues.some(i => i.code === 'LOOKUP_NOT_COVERED' && i.sourceId === 'opgg'))
  const metaAugments = xcVectors.baseInput.crossCheckFacts.observations.augments.filter(o => o.provider === 'metatft')
  assert.ok(metaAugments.length > 0)
  assert.ok(metaAugments.every(o => Object.keys(o.fields ?? {}).every(k => k !== 'rarity' && k !== 'tier')))
})
test('t80 数字字符串保留原值与类型，小数投影只参与比较', () => {
  const input = xcCaseInput('real-positive')
  const observation = input.crossCheckFacts.observations.units.find(o => o.provider === 'datatft' && o.canonicalId === 'DA_Kennen19')
  const cell = observation.fields['stats.attackSpeed'], pointer = cell.refs[0].pointer
  assert.equal(cell.raw, 0.65)
  assert.equal(observation.fields.$output.raw.stats.attackSpeed, 0.65)
  // 原件是字符串 "0.85"：原值与 $output 保原样，投影 0.85 只在比较时生效。
  cell.raw = '0.85'
  observation.fields.$output.raw.stats.attackSpeed = '0.85'
  input.crossCheckFacts.artifacts.find(a => a.id === cell.refs[0].artifactId).observed[pointer] = '0.85'
  const row = assessSourceEligibility(input).crossCheck.rows.find(r => r.key === 'units:DA_Kennen19')
  assert.equal(row.fields['stats.attackSpeed'].rawValue, '0.85')
  assert.equal(row.fields['stats.attackSpeed'].rawType, 'string')
  assert.ok(row.fields['stats.attackSpeed'].issues.some(i => i.code === 'LOOKUP_FIELD_CONFLICT' && i.path === '/crossCheck/units/DA_Kennen19/stats.attackSpeed'))
  assert.equal(row.fields['stats.attackSpeed'].state, 'hidden-conflict')
  assert.equal(Object.hasOwn(row.output.stats, 'attackSpeed'), false)
  // 未被改写字段仍保留数字原值，说明 trace 不是字符串化的投影。
  assert.equal(row.fields['stats.attackSpeed'].refs[0].pointer, pointer)
  const armor = row.fields['stats.armor']
  assert.equal(armor.rawValue, 45)
  assert.equal(armor.rawType, 'number')
})
test('t37 additive exports固定CORE8、只增runtime且常量不可改（t74 增 assessAcquisition）', () => {
  assert.deepEqual(Object.keys(staged).sort(), ['SOURCE_RULES', 'assessSourceEligibility', 'validateSnapshotEligibility', 'deriveSnapshotEligibility', 'assertSnapshotEligibility', 'EligibilityError', 'formatPatchLabel', 'SNAPSHOT_BOOTSTRAP_PATHS', 'validateSnapshotBootstrap', 'validateSnapshotDocument', 'assessAcquisition'].sort())
  assert.deepEqual(staged.SNAPSHOT_BOOTSTRAP_PATHS, t37Core)
  assert.equal(Object.isFrozen(staged.SNAPSHOT_BOOTSTRAP_PATHS), true)
  assert.throws(() => staged.SNAPSHOT_BOOTSTRAP_PATHS.push('api/datatft.json'), TypeError)
})
test('t37 bootstrap缺输入/真实PBE lookup/换标签仍rejected，不借ready或eligible正向', () => {
  const missing = staged.validateSnapshotBootstrap()
  assert.equal(missing.phase, 'bootstrap'); assert.equal(missing.status, 'rejected'); assert.equal(missing.context, null)
  assert.ok(hasIssue(missing, 'ELIGIBILITY_MISSING', 'manifest/eligibility'))
  const p = negativePack(), input = bootstrapInput(p), before = copy(input)
  const result = staged.validateSnapshotBootstrap(input)
  assert.deepEqual(input, before)
  assert.equal(result.status, 'rejected'); assert.equal(result.context, null)
  assert.ok(hasIssue(result, 'SOURCE_UNKNOWN', 'api/lookups.json'))
  assert.ok(result.issues.some(i => i.code === 'SOURCE_PBE'))
  p.manifest.eligibility.status = 'eligible'; p.documents['api/meta.json'].eligibility.status = 'eligible'
  p.documents['api/lookups.json'].data._metadata.patch = '19.1b'; p.documents['api/lookups.json'].data._metadata.release = 'rls-19.1.Set19.Shipping'
  refresh(p)
  const lie = staged.validateSnapshotBootstrap(bootstrapInput(p))
  assert.equal(lie.status, 'rejected'); assert.equal(lie.context, null)
  assert.ok(hasIssue(lie, 'SOURCE_UNKNOWN', 'api/lookups.json'))
})
test('t37 bootstrap精确8实际documents/facts，完整manifest保pending不造未读事实', () => {
  const p = negativePack(), result = staged.validateSnapshotBootstrap(bootstrapInput(p))
  assert.equal(hasIssue(result, 'CONTENT_BINDING_MISMATCH', t37Detail), false, '未读详情不应被当作缺实读facts')
  assert.equal(hasIssue(result, 'ELIGIBILITY_INVALID', t37Detail), false, '未读详情不应调用wrapper')
  for (const mutate of [
    input => { input.documents[t37Detail] = p.documents[t37Detail] },
    input => { input.fileFacts[t37Detail] = p.fileFacts[t37Detail] },
    input => { delete input.documents['api/units.json'] },
    input => { delete input.fileFacts['api/items.json'] },
  ]) { const input = bootstrapInput(negativePack()); mutate(input); const r = staged.validateSnapshotBootstrap(input); assert.ok(r.issues.some(i => i.code === 'CONTENT_BINDING_MISMATCH')) }
})
test('t37 bootstrap完整清单/bundle/CORE承诺与实际fact不一致分别检出', () => {
  for (const [path, code, mutate] of [
    ['manifest/files', 'CONTENT_BINDING_MISMATCH', p => { p.manifest.files.push(copy(p.manifest.files[0])) }],
    ['manifest/files', 'CONTENT_BINDING_MISMATCH', p => { p.manifest.files[0].path = '../escape.json' }],
    ['manifest/bundle', 'ELIGIBILITY_INVALID', p => { p.manifest.bundle.path = 'snapshots/other/data.zip' }],
    ['api/items.json', 'CONTENT_BINDING_MISMATCH', p => { p.fileFacts['api/items.json'].sha256 = 'f'.repeat(64) }],
    ['api/units.json', 'CONTENT_BINDING_MISMATCH', p => { p.manifest.files = p.manifest.files.filter(f => f.path !== 'api/units.json') }],
  ]) { const p = negativePack(); mutate(p); assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(p)), code, path), path) }
})
test('t37 bootstrap重算全部source，pending绑定unknown/伪verified/外加binding拒绝', () => {
  const p = negativePack(), binding = p.documents['api/meta.json'].eligibility.bindings[t37Detail]
  binding.sourceIds = ['unseen']; binding.records = { [t37Cid]: ['unseen'] }; refresh(p)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(p)), 'SOURCE_BINDING_MISMATCH', t37Detail))
  const fake = negativePack(); fake.documents['api/meta.json'].eligibility.sources.lookup.state = 'verified'; refresh(fake)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(fake)), 'ELIGIBILITY_INVALID', 'api/meta.json/eligibility/sources/lookup/state'))
  const extra = negativePack(); extra.documents['api/meta.json'].eligibility.bindings['api/extra.json'] = { sourceIds: [] }; refresh(extra)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(extra)), 'CONTENT_BINDING_MISMATCH', 'api/extra.json'))
  const cross = negativePack(), sources = cross.documents['api/meta.json'].eligibility.sources
  sources.other = copy(sources.pool); sources.other.evidence[0].sha256 = 'f'.repeat(64); refresh(cross)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(cross)), 'SOURCE_BINDING_MISMATCH', '/evidence', 'other'))
})
// t57：tuple 必须区分无 recordId 与具体 recordId；不能把别的源错误当新检查证据。
const t57Tuple = (code, path, recordId = null) => ({ code, path, recordId })
const t57Count = (issues, tuple) => issues.filter(i => i.code === tuple.code && i.path === tuple.path && (i.recordId ?? null) === tuple.recordId).length
function t57NovelIssue(baseline, actual, tuple) {
  assert.equal(t57Count(baseline.issues, tuple), 0, `基线已有目标tuple，不能归因：${JSON.stringify(tuple)}`)
  assert.equal(t57Count(actual.issues, tuple), 1, `变异必须新增精确tuple：${JSON.stringify(tuple)}`)
}
// 这些是测试控制，不是运行时开关。只在 data: 模块内删一个列名 helper 的检查；
// 正常 imported staged 模块/磁盘产品文件/来源规则始终不改。零 source.state override。
const t57Omissions = {
  'declared-detail-id': ['checkDeclaredBinding', "if (!own(records, cid) || Object.keys(records).some(id => id !== cid && !DETAIL_FACETS.some(facet => id === `${cid}#/${facet}`))) issue(issues, 'CONTENT_BINDING_MISMATCH', p)", ''],
  'declared-lookup': ['checkDeclaredBinding', "if (!lookupIds.some(id => ids.includes(id))) issue(issues, 'SOURCE_BINDING_MISMATCH', p, recordId)", ''],
  'record-duplicate': ['recordBinding', ' || unique(ids).length !== ids.length', ''],
  'declared-union': ['checkDeclaredBinding', "if (!sameSet([...union], b.sourceIds)) issue(issues, 'SOURCE_BINDING_MISMATCH', p)", ''],
  'document-records': ['checkSnapshotDocument', "if (!sameSet(Object.keys(records), rows.map(r => r.id))) issue(issues, 'CONTENT_BINDING_MISMATCH', p)", ''],
  'document-comp-id': ['inventory', "if (!object(data) || (data.compId !== undefined && data.compId !== id)) issue(issues, 'CONTENT_BINDING_MISMATCH', p, id)", ''],
  'document-patch-ref': ['checkSnapshotDocument', "if (r.refs.some(id => !ids.includes(id) || sources[id]?.state !== 'verified')) issue(issues, 'CONTENT_BINDING_MISMATCH', `${r.path}/sourceMeta/patchRef`, r.id)", ''],
  'document-content-scan': ['checkSnapshotDocument', "if (p !== 'api/meta.json') contentScan(data, p, issues)", ''],
}
async function t57LocalModule() {
  const original = readFileSync(new URL('../shared/snapshot-eligibility.mjs', import.meta.url), 'utf8')
  const omitted = process.env.T57_OMIT_CHECK
  let source = original
  if (omitted !== undefined) {
    assert.ok(Object.hasOwn(t57Omissions, omitted), '未知control不得被当作正常验证')
    const [name, anchor, replacement] = t57Omissions[omitted]
    const start = source.indexOf(`function ${name}(`), end = source.indexOf('\n}', start) + 2
    assert.ok(start >= 0 && end > start, '控制必须定位原helper')
    const body = source.slice(start, end)
    assert.equal(body.split(anchor).length - 1, 1, 'control锚点须在该helper唯一；零替换不算红灯')
    source = source.slice(0, start) + body.replace(anchor, replacement) + source.slice(end)
  }
  const injection = `
export function __t37UnqualifiedState(input) {
  const state = snapshotState(input, [], true)
  return createContext(state, new Set((input.documents['api/comps.json'].data || []).map(r => r.compId)), sourceCoverage(state.sources))
}
export function __t57RawDeclared(input, path) {
  const state = snapshotState(input, [], true), issues = []
  // issue自身会some去重。只在本地观测sink记录每次issue调用，不改变原helper或来源状态；
  // 此raw计数不是正式EligibilityResult.issues，正式dedupe契约仍由旧完整结果测试覆盖。
  Object.defineProperty(issues, 'some', { value: () => false })
  checkDeclaredBinding(path, state, new Set(), issues)
  return { issues, lookupIds: state.lookupIds, sourceStates: Object.fromEntries(Object.entries(state.sources).map(([id, source]) => [id, source.state])) }
}
`
  console.log('t57_helper_boundary=' + JSON.stringify({ formalDataClaim: false, bootstrapReady: false, sourceOverride: false, omitted: omitted ?? null, originalSha256: sha(original), isolatedSha256: sha(source + injection) }))
  return import(`data:text/javascript;base64,${Buffer.from(source + injection).toString('base64')}`)
}
test('t37 pending记录声明核精确facet/path、lookup依赖、源集合union，不提前核实际facet', async t => {
  const isolated = await t57LocalModule(), baselinePack = negativePack()
  const baseline = staged.validateSnapshotBootstrap(bootstrapInput(baselinePack))
  const rawBaseline = isolated.__t57RawDeclared(bootstrapInput(baselinePack), t37Detail)
  assert.equal(baseline.status, 'rejected'); assert.equal(baseline.context, null)
  assert.deepEqual(rawBaseline.lookupIds, [])
  assert.deepEqual(rawBaseline.sourceStates, { pool: 'verified', stats: 'verified', lookup: 'rejected', detail: 'unknown' })
  for (const [name, mutate] of [
    ['未知facet声明', b => { b.records[`${t37Cid}#/invented`] = ['lookup', 'detail'] }],
    ['跨comp facet声明', b => { b.records['other-comp#/positioning'] = ['lookup', 'detail'] }],
    ['缺base记录声明', b => { delete b.records[t37Cid] }],
  ]) await t.test(name, () => {
    const p = negativePack(); mutate(p.documents['api/meta.json'].eligibility.bindings[t37Detail]); refresh(p)
    const r = staged.validateSnapshotBootstrap(bootstrapInput(p))
    const raw = isolated.__t57RawDeclared(bootstrapInput(p), t37Detail)
    const tuple = t57Tuple('CONTENT_BINDING_MISMATCH', t37Detail)
    t57NovelIssue(baseline, r, tuple)
    t57NovelIssue(rawBaseline, raw, tuple)
  })
  // 真lookup不可接受时，公开结果已包含相同record tuple；只比较dedupe后的拒绝必然掩盖。
  // 以下只用原helper的issue调用次数（观测sink禁去重），不是正式issues/另一份算法，不把source改verified。
  await t.test('缺lookup依赖：原helper raw 3→2，省掉依赖检查必须失败', () => {
    const p = negativePack(); p.documents['api/meta.json'].eligibility.bindings[t37Detail].records[t37Cid] = ['detail']; refresh(p)
    const tuple = t57Tuple('SOURCE_BINDING_MISMATCH', t37Detail, t37Cid)
    assert.equal(t57Count(baseline.issues, tuple), 1, '明确承认公开基线tuple已被source失败占用')
    const raw = isolated.__t57RawDeclared(bootstrapInput(p), t37Detail)
    assert.equal(t57Count(rawBaseline.issues, tuple), 3, 'lookup/detail两个unverified + 无lookup依赖各一条')
    assert.equal(t57Count(raw.issues, tuple), 2, 'detail一个unverified + 无lookup依赖各一条')
  })
  await t.test('重复source：原recordBinding拒绝，raw 3→1，不以旧拒绝替代', () => {
    const p = negativePack(); p.documents['api/meta.json'].eligibility.bindings[t37Detail].records[t37Cid] = ['lookup', 'lookup']; refresh(p)
    const tuple = t57Tuple('SOURCE_BINDING_MISMATCH', t37Detail, t37Cid)
    const raw = isolated.__t57RawDeclared(bootstrapInput(p), t37Detail)
    assert.equal(t57Count(rawBaseline.issues, tuple), 3)
    assert.equal(t57Count(raw.issues, tuple), 1, '重复ids由recordBinding一次拒绝并停止该record；无该检查会继续产生三条')
  })
  await t.test('未使用source union：原helper raw 2→3，省掉union检查必须失败', () => {
    const p = negativePack(); p.documents['api/meta.json'].eligibility.bindings[t37Detail].sourceIds.push('stats'); refresh(p)
    const tuple = t57Tuple('SOURCE_BINDING_MISMATCH', t37Detail)
    const raw = isolated.__t57RawDeclared(bootstrapInput(p), t37Detail)
    assert.equal(t57Count(rawBaseline.issues, tuple), 2, '文件级lookup/detail两个真实失败')
    assert.equal(t57Count(raw.issues, tuple), 3, '另增一次stats不在records union；stats本身仍真实verified')
  })
  await t.test('pending不提前核未读实际facet', () => {
    const pending = negativePack(); delete pending.documents['api/meta.json'].eligibility.bindings[t37Detail].records[`${t37Cid}#/positioning`]; refresh(pending)
    const actual = staged.validateSnapshotBootstrap(bootstrapInput(pending))
    assert.equal(t57Count(actual.issues, t57Tuple('CONTENT_BINDING_MISMATCH', t37Detail)), 0)
  })
})
test('t37 CORE compIds与完整detail清单双向闭包；optional协同删项不虚称已识别', () => {
  const missing = negativePack(); missing.manifest.files = missing.manifest.files.filter(f => f.path !== t37Detail)
  delete missing.documents['api/meta.json'].eligibility.bindings[t37Detail]; refresh(missing)
  missing.manifest.files = missing.manifest.files.filter(f => f.path !== t37Detail)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(missing)), 'CONTENT_BINDING_MISMATCH', t37Detail, t37Cid))
  const orphan = negativePack(); orphan.documents['api/comps.json'].data = []; orphan.documents['api/meta.json'].eligibility.bindings['api/comps.json'] = { sourceIds: [], records: {} }; refresh(orphan)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(orphan)), 'CONTENT_BINDING_MISMATCH', t37Detail))
  const absentOptional = staged.validateSnapshotBootstrap(bootstrapInput(negativePack()))
  for (const path of ['api/opgg.json', 'api/datatft.json', 'api/augmentRanking.json']) assert.equal(absentOptional.issues.some(i => i.path === path), false, path + '不是必须声明；包仍因真实lookup拒绝')
})
test('t37 CORE实际wrapper/records/patch污染复用原检查，摘要不被干净标签放行', () => {
  const p = negativePack(); p.documents['api/comps.json'].data[0].sourceMeta.patch = '19.1a'; refresh(p)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(p)), 'PATCH_CONFLICT', 'api/comps.json/data/0/sourceMeta/patch', t37Cid))
  const bad = negativePack(); bad.documents['api/units.json'] = { success: false, data: [] }; refresh(bad)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(bad)), 'ELIGIBILITY_INVALID', 'api/units.json'))
  const mismatched = negativePack(); delete mismatched.documents['api/meta.json'].eligibility.bindings['api/comps.json'].records[t37Cid]; refresh(mismatched)
  assert.ok(hasIssue(staged.validateSnapshotBootstrap(bootstrapInput(mismatched)), 'CONTENT_BINDING_MISMATCH', 'api/comps.json'))
})
test('t37 document真实模块拒plain/spread/JSON/prototype/as-any上下文且不读其getter', () => {
  const p = negativePack(), fake = { identity: { version: p.manifest.version, bundleSha256: p.manifest.bundle.sha256 }, manifest: p.manifest, meta: p.documents['api/meta.json'], sources: p.documents['api/meta.json'].eligibility.sources }
  for (const context of [undefined, null, false, {}, fake, { ...fake }, JSON.parse(JSON.stringify(fake)), Object.create(fake), new Proxy(fake, {})]) {
    const r = staged.validateSnapshotDocument({ context, path: t37Detail, document: p.documents[t37Detail], fileFact: p.fileFacts[t37Detail] })
    assert.equal(r.status, 'rejected'); assert.equal(r.phase, 'document'); assert.equal(r.identity, null)
    assert.ok(hasIssue(r, 'ELIGIBILITY_INVALID', 'context'))
  }
  const context = { get identity() { assert.fail('伪context不应读getter') } }
  assert.equal(staged.validateSnapshotDocument({ context, path: t37Detail }).identity, null)
})
// 仅在 data: 隔离模块追加核内状态构造调用。无 source override/verified proof，
// 不返回bootstrap ready；只测context品牌/冻结和单文档局部性质，不签正式包。
async function t37UnqualifiedContext(pack = negativePack()) {
  const isolated = await t57LocalModule(), context = isolated.__t37UnqualifiedState(bootstrapInput(pack))
  console.log('t37_context_boundary=TEST_INTERNAL_UNQUALIFIED_STATE_ONLY_NOT_BOOTSTRAP_READY formalDataClaim=false')
  assert.equal(staged.validateSnapshotBootstrap(bootstrapInput(pack)).status, 'rejected')
  return { isolated, context, pack }
}
test('t37 context局部品牌/深clone冻结/constructor不可伪造/跨实例拒绝（非ready正向）', async () => {
  const { isolated, context, pack } = await t37UnqualifiedContext()
  assert.equal(Object.isFrozen(context), true); assert.equal(Object.isFrozen(context.manifest.files), true)
  assert.equal(Object.isFrozen(context.meta.eligibility.sources.lookup.evidence[0].observed), true)
  assert.deepEqual(context.checkedPaths, t37Core); assert.deepEqual(context.pendingPaths, [t37Detail])
  assert.equal(context.manifest.files.length, pack.manifest.files.length)
  const oldVersion = context.identity.version; pack.manifest.version = 'changed'; pack.documents['api/meta.json'].eligibility.sources.lookup.state = 'verified'
  assert.equal(context.identity.version, oldVersion); assert.notEqual(context.sources.lookup.state, 'verified')
  assert.throws(() => { context.manifest.files.pop() }, TypeError)
  assert.throws(() => new context.constructor(), TypeError)
  assert.throws(() => new context.constructor(Symbol(), {}), TypeError)
  for (const fake of [{ ...context }, JSON.parse(JSON.stringify(context)), structuredClone(context), Object.create(Object.getPrototypeOf(context)), new Proxy(context, {})]) {
    const r = isolated.validateSnapshotDocument({ context: fake, path: 'api/seasons.json' }); assert.equal(r.identity, null); assert.equal(r.status, 'rejected')
  }
  assert.equal(staged.validateSnapshotDocument({ context, path: 'api/seasons.json' }).identity, null, '另一个模块实例不是原context')
})
test('t37 document局部真实path/fact/wrapper/control核，verified不累计或升级（非正式资格）', async () => {
  const { isolated, context, pack } = await t37UnqualifiedContext()
  const docInput = path => ({ context, path, document: pack.documents[path], fileFact: pack.fileFacts[path] })
  const before = JSON.stringify(context.manifest), r = isolated.validateSnapshotDocument(docInput('api/seasons.json'))
  assert.equal(r.status, 'verified'); assert.deepEqual(r.identity, context.identity); assert.deepEqual(r.issues, [])
  assert.deepEqual(context.checkedPaths, t37Core); assert.deepEqual(context.pendingPaths, [t37Detail]); assert.equal(context.status, undefined)
  assert.equal(JSON.stringify(context.manifest), before)
  for (const path of ['../api/meta.json', 'api/extra.json', 'api/comps/not-declared.json']) assert.ok(hasIssue(isolated.validateSnapshotDocument({ ...docInput(path) }), 'CONTENT_BINDING_MISMATCH', path))
  for (const fileFact of [undefined, { ...pack.fileFacts['api/seasons.json'], size: 0 }, { ...pack.fileFacts['api/seasons.json'], sha256: 'f'.repeat(64) }]) assert.ok(hasIssue(isolated.validateSnapshotDocument({ ...docInput('api/seasons.json'), fileFact }), 'CONTENT_BINDING_MISMATCH', 'api/seasons.json'))
  assert.ok(hasIssue(isolated.validateSnapshotDocument({ ...docInput('api/seasons.json'), document: { success: false } }), 'ELIGIBILITY_INVALID', 'api/seasons.json'))
  assert.ok(hasIssue(isolated.validateSnapshotDocument({ ...docInput('api/seasons.json'), document: { success: true, data: [{ season: 'S18', queue: 'pbe' }] } }), 'SOURCE_PBE', 'api/seasons.json/0/queue'))
})
test('t37 document延迟实际facet/patchRef/record与全量同一检查（局部不签ready）', async t => {
  const { isolated, pack } = await t37UnqualifiedContext()
  const run = p => isolated.validateSnapshotDocument({ context: isolated.__t37UnqualifiedState(bootstrapInput(p)), path: t37Detail, document: p.documents[t37Detail], fileFact: p.fileFacts[t37Detail] })
  const baseline = run(pack)
  assert.equal(baseline.status, 'rejected', '局部负包仍因真实lookup/detail拒绝，不是正式ready')
  for (const [name, tuple, mutate] of [
    ['非空positioning缺记录', t57Tuple('CONTENT_BINDING_MISMATCH', t37Detail), p => { delete p.documents['api/meta.json'].eligibility.bindings[t37Detail].records[`${t37Cid}#/positioning`] }],
    ['实际compId与文件身份冲突', t57Tuple('CONTENT_BINDING_MISMATCH', t37Detail, t37Cid), p => { p.documents[t37Detail].data.compId = 'other' }],
    ['实际PBE内容', t57Tuple('SOURCE_PBE', `${t37Detail}/queue`), p => { p.documents[t37Detail].data.queue = 'pbe' }],
    ['新增非空guides缺记录', t57Tuple('CONTENT_BINDING_MISMATCH', t37Detail), p => { p.documents[t37Detail].data.guides = { intro: 'new nonempty facet' } }],
  ]) await t.test(name, () => {
    const p = copy(pack); mutate(p); refresh(p)
    const r = run(p)
    assert.equal(r.status, 'rejected')
    t57NovelIssue(baseline, r, tuple)
    // 全量仍必须有这个已独立定位的tuple；不再以同helper issues互相包含作oracle。
    t57NovelIssue(validateSnapshotEligibility(pack), validateSnapshotEligibility(p), tuple)
  })
  await t.test('patchRef局部边界：真实已核stats引用→missing，base/facet两个精确新tuple', () => {
    const local = copy(pack), binding = local.documents['api/meta.json'].eligibility.bindings[t37Detail]
    // stats沿历史原件真实重算为verified，不覆写source.state；此处只隔离引用边界。
    // detail/lookup及其拒绝照旧，stats用于facet本身还会被原family门拒绝；不造正式包。
    local.documents[t37Detail].data.sourceMeta.patchRef = 'stats'
    binding.sourceIds.push('stats')
    for (const ids of Object.values(binding.records)) ids.push('stats')
    refresh(local)
    const raw = isolated.__t57RawDeclared(bootstrapInput(local), t37Detail)
    assert.equal(raw.sourceStates.stats, 'verified'); assert.equal(raw.sourceStates.lookup, 'rejected'); assert.equal(raw.sourceStates.detail, 'unknown')
    const before = run(local), changed = copy(local)
    changed.documents[t37Detail].data.sourceMeta.patchRef = 'missing'; refresh(changed)
    const after = run(changed)
    assert.equal(before.status, 'rejected'); assert.equal(after.status, 'rejected')
    for (const [suffix, id] of [['', t37Cid], ['/positioning', `${t37Cid}#/positioning`]]) {
      const tuple = t57Tuple('CONTENT_BINDING_MISMATCH', `${t37Detail}/data${suffix}/sourceMeta/patchRef`, id)
      t57NovelIssue(before, after, tuple)
      t57NovelIssue(validateSnapshotEligibility(local), validateSnapshotEligibility(changed), tuple)
    }
    console.log('t57_patchref_boundary=REAL_HISTORICAL_STATS_REF_ONLY_NOT_DETAIL_QUALIFICATION formalDataClaim=false')
  })
})

// t65：受控补丁单元 oracle，不是 t60 raw 投影或正式 source/pack 证明。
// 每例自带独立完整预期；空 converters 故意保持 unknown/rejected，绝不造 verified 正例。
for (const c of vectors.patchAssessmentCases) test(`t65 JS patch assessment ${c.id}`, () => {
  const input = copy(c.input), before = copy(input)
  const actual = assessSourceEligibility(input)
  assert.deepEqual(actual, c.expect, c.id)
  assert.equal(formatPatchLabel(actual.patchInfo), c.label, c.id)
  assert.deepEqual(input, before, `${c.id}: input unchanged`)
  assert.notEqual(actual.state, 'verified', `${c.id}: controlled values are not formal proof`)
})
test('t65 formatter exact c 与独立 a/b/c 源精度互不合并', () => {
  for (const c of vectors.patchCases) {
    const { label, ...input } = c
    assert.equal(formatPatchLabel(input), label)
  }
  const separate = ['object-a', 'object-b', 'object-c'].map(id => {
    const c = vectors.patchAssessmentCases.find(x => x.id === id)
    const actual = assessSourceEligibility(copy(c.input))
    assert.deepEqual(actual.patchInfo, c.expect.patchInfo)
    assert.ok(!actual.issues.some(i => i.code === 'SOURCE_MIXED'))
    return actual.patchInfo.sub
  })
  assert.deepEqual(separate, ['a', 'b', 'c'])
})
// 用真实负包容器隔离 display 检查：原 lookup/PBE 等错误保留，控制来源永不签 verified。
function t65DisplayPack(sub, display, { baseOnly = false, facet = false } = {}) {
  const p = negativePack(), cid = 'comp_19_430_430001_ranked'
  const sources = p.documents['api/meta.json'].eligibility.sources
  const sourceId = facet ? 'detail' : 'stats', raw = sources[sourceId]
  const captures = copy(raw.evidence)
  captures[0].id = `t65-display-${sourceId}-${baseOnly ? 'base' : sub}-control`
  captures[0].observed['/resolved_patch'] = { patch: '19.1', ...(baseOnly ? {} : { b_patch_version: sub }) }
  const controlBytes = Buffer.from(JSON.stringify(captures[0].observed))
  captures[0].sha256 = sha(controlBytes); captures[0].bytes = controlBytes.length
  sources[sourceId] = assessSourceEligibility({ family: raw.family, captures, converterFacts: [], relatedSources: sources })
  assert.notEqual(sources[sourceId].state, 'verified')
  const sourceMeta = { patchRef: sourceId, ...(display === undefined ? {} : { patch: display }) }
  if (facet) {
    const path = `api/comps/${cid}.json`
    p.documents[path].data.guides = { sourceMeta, intro: 't65 display-only negative control' }
    p.documents['api/meta.json'].eligibility.bindings[path].records[`${cid}#/guides`] = ['lookup', sourceId]
  } else p.documents['api/comps.json'].data[0].sourceMeta = sourceMeta
  return refresh(p)
}
const t65DisplayTarget = facet => ({
  path: facet ? 'api/comps/comp_19_430_430001_ranked.json/data/guides/sourceMeta/patch' : 'api/comps.json/data/0/sourceMeta/patch',
  recordId: facet ? 'comp_19_430_430001_ranked#/guides' : 'comp_19_430_430001_ranked',
})
function t65AssertDisplayDelta(baseline, actual, facet, conflict) {
  const { path, recordId } = t65DisplayTarget(facet)
  const atTarget = result => result.issues.filter(i => i.path === path)
  assert.deepEqual(atTarget(baseline), [], 'baseline display has zero issues at the exact target')
  const expected = conflict ? ['PATCH_CONFLICT', 'CONTENT_BINDING_MISMATCH'].map(code => ({ code, path, recordId })) : []
  assert.deepEqual(atTarget(actual), expected, 'exact independent code/path/recordId oracle')
  const novel = actual.issues.filter(i => !baseline.issues.some(old => JSON.stringify(old) === JSON.stringify(i)))
  assert.deepEqual(novel, expected, 'lookup refusal must not mask newly added display issues')
  assert.deepEqual(actual.issues.map(i => i.code).sort(), [...baseline.issues.map(i => i.code), ...expected.map(i => i.code)].sort())
  assert.equal(baseline.status, 'ineligible'); assert.equal(actual.status, 'ineligible')
}
for (const facet of [false, true]) for (const sub of ['a', 'b', 'c']) test(`t65 JS display ${facet ? 'facet' : 'row'} exact ${sub}`, () => {
  const baseline = validateSnapshotEligibility(t65DisplayPack(sub, `19.1${sub}`, { facet }))
  const other = { a: 'b', b: 'c', c: 'a' }[sub]
  for (const [display, conflict] of [
    [`19.1${sub}`, false], [`rls-19.1${sub}`, false], ['19.1', false], ['rls-19.1', false],
    [`19.1${other}`, true], [`rls-19.1${other}`, true], ['19.2c', true], ['rls-19.2c', true],
    ['current', false], [undefined, false], ['not-a-patch', false], ['RLS-19.2c', false], ['rls-rls-19.2c', false],
  ]) {
    const input = t65DisplayPack(sub, display, { facet }), before = copy(input)
    t65AssertDisplayDelta(baseline, validateSnapshotEligibility(input), facet, conflict)
    assert.deepEqual(input, before)
  }
})
for (const facet of [false, true]) test(`t65 JS display ${facet ? 'facet' : 'row'} base-only`, () => {
  const baseline = validateSnapshotEligibility(t65DisplayPack(null, '19.1', { baseOnly: true, facet }))
  for (const sub of ['a', 'b', 'c']) for (const alias of ['', 'rls-']) {
    t65AssertDisplayDelta(baseline, validateSnapshotEligibility(t65DisplayPack(null, `${alias}19.1${sub}`, { baseOnly: true, facet })), facet, false)
    t65AssertDisplayDelta(baseline, validateSnapshotEligibility(t65DisplayPack(null, `${alias}19.2${sub}`, { baseOnly: true, facet })), facet, true)
  }
})
test('t65 c 不能把伪 verified lookup 或未知规则声明升级', () => {
  const p = t65DisplayPack('c', '19.1c')
  const lookup = p.documents['api/meta.json'].eligibility.sources.lookup
  lookup.evidence[0].observed['/_metadata/patch'] = '19.1c'
  lookup.state = 'verified'
  refresh(p)
  const before = copy(p), actual = validateSnapshotEligibility(p)
  assert.equal(actual.status, 'ineligible')
  assert.notEqual(actual.sources.lookup.state, 'verified')
  assert.ok(actual.issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/formal-release-proof'))
  assert.ok(actual.issues.some(i => i.code === 'ELIGIBILITY_INVALID' && i.path.endsWith('/lookup/state')))
  assert.deepEqual(p, before)
  const c = copy(vectors.patchAssessmentCases.find(x => x.id === 'object-c').input)
  c.family = 't65-unknown-rule'
  const unknown = assessSourceEligibility(c)
  assert.notEqual(unknown.state, 'verified')
  assert.deepEqual(unknown.issues[0], { code: 'SOURCE_UNKNOWN', path: '/family' })
})

// t55：真实旧 unknown 样本保持拒绝；先用冻结旧核实跑本用例 red。
test('t55 policy/rule：DataTFT四个族均登记但仍需正式证明', () => {
  assert.deepEqual(['datatft-list', 'datatft-guide', 'datatft-positions', 'datatft-tips'].map(family => SOURCE_RULES[family]), [
    'datatft-list-unproven-v1', 'datatft-guide-unproven-v1', 'datatft-positions-unproven-v1', 'datatft-tips-unproven-v1',
  ])
  const evidence = {
    id: 'datatft-tips-1', sha256: 'a'.repeat(64), bytes: 2, capturedAt: '2026-12-04T00:00:00Z', httpStatus: 200,
    request: { method: 'GET', url: 'https://api.datatft.com/team/findTips', identity: {} },
    observed: { '/season': 19 },
  }
  const tips = assessSourceEligibility({ family: 'datatft-tips', captures: [evidence], converterFacts: byId['t26-015'].input.converterFacts })
  assert.equal(tips.state, 'unknown')
  assert.ok(tips.issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/formal-release-proof'))
})

test('t55 policy/rule：lookup只认cross-check规则而不洗白旧包', () => {
  assert.equal(SOURCE_RULES.lookup, 'lookup-crosscheck-v1')
  const old = assessment('t26-001')
  assert.notEqual(old.state, 'verified')
  assert.ok(codes(old).includes('SOURCE_PBE'))
})

// Q2′共用真实子集与隔离负向；绝不宣称这是可发布整包。
const xcVectors = vectors.crossCheckVectors
function xcCaseInput(id) {
  const input = copy(xcVectors.baseInput), f = input.crossCheckFacts
  const change = (ref, value) => { f.artifacts.find(a => a.id === ref.artifactId).observed[ref.pointer] = value }
  const nonD = f.observations.units.find(o => o.provider === 'opgg'), cell = nonD.fields['stats.armor']
  if (id === 'duplicate-one-provider') { f.observations.units = f.observations.units.filter(o => o.provider === 'datatft'); f.observations.units.push(copy(f.observations.units[0])) }
  if (id === 'not-covered') f.observations.units = f.observations.units.filter(o => o.provider === 'datatft' || o.canonicalId !== 'DA_Elise19')
  if (id === 'numeric-conflict') { cell.raw = Number(cell.raw) + 1; change(cell.refs[0], cell.raw) }
  if (id === 'only-d-opgg') f.observations.units = f.observations.units.filter(o => o.provider !== 'metatft')
  if (id === 'only-d-meta') f.observations.units = f.observations.units.filter(o => o.provider !== 'opgg')
  if (id === 'opgg-no-archived') f.providers.opgg.identityRefs = f.providers.opgg.identityRefs.filter(r => !r.pointer.endsWith('/archived'))
  if (id === 'opgg-archived') for (const r of f.providers.opgg.identityRefs.filter(r => r.pointer.endsWith('/archived'))) change(r, true)
  if (id === 'numeric-empty') { cell.state = 'empty'; cell.raw = ''; change(cell.refs[0], '') }
  if (id === 'same-provider-numeric' || id === 'same-provider-same-numeric') {
    const other = copy(nonD), otherCell = other.fields['stats.armor']
    const ref = { artifactId: cell.refs[0].artifactId, pointer: '/t55-negative/second-armor' }
    otherCell.refs = [ref]; otherCell.raw = id === 'same-provider-numeric' ? Number(cell.raw) + 1 : cell.raw
    change(ref, otherCell.raw); f.observations.units.push(other)
    f.observations.units.find(o => o.provider === 'datatft' && o.rawId === nonD.rawId).fields['stats.armor'].scope.level = 'unknown'
  }
  if (id === 'field-other-http') {
    const a = { ...copy(f.artifacts.find(a => a.id === cell.refs[0].artifactId)), id: 't55-unqualified-derived', parentIds: ['opgg-A02'], observed: { '/borrowed': cell.raw + 1 } }
    f.artifacts.push(a); cell.refs = [{ artifactId: a.id, pointer: '/borrowed' }]; cell.raw += 1
  }
  if (id === 'output-other-provider') {
    const o = f.observations.units.find(o => o.provider === 'datatft'), c = o.fields.$output
    const a = { ...copy(f.artifacts.find(a => a.id === cell.refs[0].artifactId)), id: 't55-foreign-output', parentIds: ['opgg-A03'], observed: { '/borrowed': c.raw } }
    f.artifacts.push(a); c.refs = [{ artifactId: a.id, pointer: '/borrowed' }]
  }

  if (id === 'numeric-scope-unknown') cell.scope.level = 'unknown'
  if (id === 'numeric-null') { cell.state = 'null'; cell.raw = null; change(cell.refs[0], null) }
  if (id === 'numeric-uninterpretable') { cell.raw = 'not-a-number'; change(cell.refs[0], cell.raw) }
  if (id === 'unit-board-object') nonD.entityKind = 'board-object'
  if (id === 'missing-alias-proof') f.aliases.push({ from: 'unproven-name', to: 'DA_Elise19', basis: { artifactId: 'datatft-001', pointer: '/made-up-alias' } })
  if (id === 'dangling-reference') f.observations.units[0].refs[0].pointer = '/missing-primary-id'
  if (id === 'primary-pbe') { const r = f.providers.datatft.identityRefs[0]; change(r, '19.1c-pbe'); input.captures.find(e => e.id === r.artifactId).observed[r.pointer] = '19.1c-pbe' }
  if (id === 'primary-non-s19') { const r = { artifactId: 'datatft-001', pointer: '/season' }; f.providers.datatft.identityRefs.push(r); change(r, 18); input.captures.find(e => e.id === r.artifactId).observed[r.pointer] = 18 }
  if (id === 'forged-counts') { input.crossCheckFacts = assessSourceEligibility(input).crossCheck; input.crossCheckFacts.counts.units.accepted = 999 }
  const identity = (artifactId, pointer, value, include = true) => {
    change({ artifactId, pointer }, value)
    const e = input.captures.find(e => e.id === artifactId)
    if (e) e.observed[pointer] = value
    if (include && !f.providers.metatft.identityRefs.some(r => r.artifactId === artifactId && r.pointer === pointer)) f.providers.metatft.identityRefs.push({ artifactId, pointer })
  }
  if (id === 'missing-refs') delete f.observations.units[0].refs
  if (id === 'bad-parent') f.artifacts.find(a => a.id === 'datatft-decoded').parentIds = ['unknown-root']
  if (id === 'case-only-alias') {
    const from = 'DA_Elise19', to = 'da_elise19', basis = { artifactId: 'datatft-001', pointer: '/gameData/seasonRules/19/heroAliases/' + from }
    identity(basis.artifactId, basis.pointer, to, false); f.aliases.push({ from, to, basis })
  }
  if (id === 'missing-queue') identity('metatft-006', '/queue_id', '1100junk')
  if (id === 'meta-invalid-tier-set') identity('metatft-006', '/tier_list_set', 'TFTSet18')
  if (id === 'other-season') nonD.canonicalId = 'DA_18_Kennen'
  if (id === 'only-meta-and-opgg') f.observations.units = f.observations.units.filter(o => o.provider !== 'datatft')
  if (id === 'primary-omitted-identity') identity('datatft-001', '/channel', 'pbe', false)
  if (id === 'wrong-version-opgg') for (const ref of f.providers.opgg.identityRefs.filter(r => r.pointer.endsWith('/patch'))) change(ref, '19.1b')
  if (id === 'numeric-zero') { cell.raw = 0; change(cell.refs[0], 0) }
  if (id === 'numeric-missing') { cell.state = 'missing'; delete cell.raw; delete f.artifacts.find(a => a.id === cell.refs[0].artifactId).observed[cell.refs[0].pointer] }
  if (id === 'numeric-omitted') delete f.observations.units[0].fields['stats.armor']
  if (id === 'duplicate-primary') f.observations.units.push(copy(f.observations.units[0]))
  if (id === 'mixed-pbe-meta') identity('metatft-001', '/queue_id', 'pbe')
  if (id === 'forged-artifact-sha') f.artifacts[0].sha256 = '0'.repeat(64)
  const c = xcVectors.cases.find(v => v.id === id)
  if (c.sample) f.observations.units.push(...copy(xcVectors.samples[c.sample]).filter(o => id !== 'summons-single' || o.provider === 'datatft'))
  if (c.detail) {
    f.observations.units = f.observations.units.filter(o => o.rawId !== nonD.rawId || o.provider === 'datatft')
    f.observations.units.push(...copy(xcVectors.samples.detail))
  }
  if (c.query) {
    const request = input.captures.find(e => e.id === 'metatft-007').request
    const url = new URL(request.url), [key, value] = c.query
    if (value === null) url.searchParams.delete(key)
    else url.searchParams.set(key, value)
    request.url = url.href
    request.identity = Object.fromEntries(url.searchParams)
  }
  if (c.remove) {
    const [artifactId, pointer] = c.remove
    for (const a of [...f.artifacts, ...input.captures]) if (a.id === artifactId) delete a.observed[pointer]
    const meta = f.providers.metatft
    meta.identityRefs = meta.identityRefs.filter(r => r.artifactId !== artifactId || r.pointer !== pointer)
  }
  if (c.replace) identity(...c.replace)
  if (c.sourcePointer) identity(...c.sourcePointer, false)
  if (c.foreignRef) {
    // 异表提供相同字符串，保持 refs 可解，单独验证端点与表的关系。
    const [table, index, artifactId, pointer] = c.foreignRef, row = f.observations[table][index]
    identity(artifactId, pointer, row.rawId)
    row.refs = [{ artifactId, pointer }]
  }
  if (c.unresolvedLeaf) {
    const [artifactId, pointer] = c.unresolvedLeaf
    // 故意留下 identityRefs，区别于上面彻底缺项的 remove。
    for (const a of [...f.artifacts, ...input.captures]) if (a.id === artifactId) delete a.observed[pointer]
  }
  if (Object.hasOwn(c, 'observationArtifact')) {
    const ref = f.observations.units[0].refs[0]
    if (c.observationArtifact === null) delete ref.artifactId
    else ref.artifactId = c.observationArtifact
  }
  if (c.brokenParent) f.artifacts.find(a => a.id === 'metatft-002-references').parentIds = ['t81-absent-parent']
  if (id === 'uncovered-id-mismatch' || id === 'covered-id-mismatch') {
    // A02 自身无 archived，不能借仍然 usable 的 A03 祖先。相反，A03 的同 ID 冲突须否决。
    if (id === 'uncovered-id-mismatch') Object.assign(nonD, copy(xcVectors.samples.uncovered[0]))
    nonD.canonicalId = 'DA_18_Kennen'
  }
  if (c.pointer) {
    const ref = cell.refs[0]
    change({ artifactId: ref.artifactId, pointer: '/pointer' }, id === 'pointer-object-length' ? { length: 1 } : [1])
    ref.pointer = '/pointer/' + c.pointer
    cell.raw = 1
  }
  return input
}
// 针对目标行的独立期望来自共同向量，输出引用冻结的投影，不用任何一端的结果推算。
function xcAssertOracle(result, c) {
  const tuple = ({ code, path, recordId, sourceId }) => [code, path, recordId ?? null, sourceId ?? null]
  assert.equal(result.method, 'cross-check', c.id)
  assert.equal(result.state, c.state, c.id)
  assert.equal(formatPatchLabel(result.patchInfo), c.id === 'primary-pbe' ? '补丁未披露' : '19.1c', c.id)
  if (c.issues) {
    assert.deepEqual(result.issues.map(tuple), c.issues, c.id)
    for (const id of ['datatft', 'metatft', 'opgg']) {
      const provider = result.crossCheck.providers[id]
      assert.equal(provider.state, 'usable', `${c.id} ${id}`)
      assert.deepEqual(provider.issues.map(tuple), id === 'metatft' ? c.metaIssues : [], `${c.id} ${id}`)
    }
  }
  if (c.fatal) assert.deepEqual(result.issues.map(tuple).find(t => t[1] === c.fatal[1] && t[0] === c.fatal[0]), c.fatal, c.id)
  if (c.metaIssue) assert.ok(result.crossCheck.providers.metatft.issues.map(tuple).some(t => JSON.stringify(t) === JSON.stringify(c.metaIssue)), c.id)
  for (const expected of c.expect) {
    const rows = result.crossCheck.rows.filter(r => r.key === expected.key)
    assert.equal(rows.length, 1, expected.key)
    const [{ key, disposition, matchedSources, notCoveredSources, issues, fields, output }] = rows
    const { field, output: outputKey, ...oracle } = expected
    const cell = fields[field]
    assert.deepEqual({ key, disposition, matchedSources, notCoveredSources, issues: issues.map(tuple),
      state: cell?.state, fieldIssues: cell?.issues.map(tuple) }, oracle, c.id)
    if (outputKey === null) assert.ok(!Object.hasOwn(rows[0], 'output'), c.id)
    else {
      assert.ok(Object.hasOwn(xcVectors.expectedOutputs, outputKey))
      assert.deepEqual(output, xcVectors.expectedOutputs[outputKey], c.id)
    }
  }
}
// 同一份 001/002 真实投影分别走普通 Q1 和交叉核对，逐项核对原值与类型。
function xcCheckStats(c, input, result) {
  const { captures, converterFacts } = input
  const pool = assessSourceEligibility({ family: 'metatft-pool', captures: captures.filter(e => e.id === 'metatft-001'), converterFacts })
  assert.equal(pool.state, 'verified', c.id)
  const stats = captures.find(e => e.id === 'metatft-002')
  const single = { family: 'metatft-stats', captures: [stats], relatedSources: { pool }, converterFacts }
  const q1 = assessSourceEligibility(single)
  assert.equal(q1.state, c.metaIssues.length ? 'unknown' : 'verified', c.id)
  assert.deepEqual(q1.issues, c.metaIssues.map(([code, path]) => ({ code, path })), c.id)
  assert.deepEqual(q1.evidence, [stats], c.id)
  assert.deepEqual(result.evidence.find(e => e.id === stats.id), stats, c.id)
  assert.deepEqual(result.crossCheck.artifacts.find(a => a.id === stats.id).observed, stats.observed, c.id)
  if (!c.replace) {
    assert.equal(stats.observed['/results/0/cluster'], '')
    assert.equal(stats.observed['/results/1/cluster'], '430000')
    assert.equal(stats.observed['/results/64/cluster'], '-1')
  }
}
function xcAllCodes(result) {
  return [...result.issues, ...result.crossCheck.rows.flatMap(r => [...r.issues, ...Object.values(r.fields).flatMap(f => f.issues)])].map(i => i.code)
}
function xcNegativeContainer() {
  const p = negativePack(), source = assessSourceEligibility(copy(xcVectors.baseInput)), rows = source.crossCheck.rows.filter(r => r.disposition === 'accepted')
  p.documents['api/meta.json'].eligibility.sources.lookup = source
  p.manifest.eligibility.policy = 's19-live-crosscheck-v2'
  p.documents['api/meta.json'].eligibility.policy = 's19-live-crosscheck-v2'
  p.documents['api/lookups.json'].data = Object.fromEntries(['units', 'items', 'traits', 'augments'].map(t => [t, rows.filter(r => r.table === t).map(r => copy(r.output))]))
  return refresh(p)
}

test('t55 真实封存事实：正向所有SHA、raw IDs、投影pointer独立回到A原件冻结', () => {
  const path = process.env.T55_REAL_FACTS
  assert.ok(path, '必须显式指定已核SHA的AWS原件facts，不跳过真根核验')
  const bytes = readFileSync(path), original = JSON.parse(bytes), input = xcVectors.baseInput
  assert.equal(bytes.length, xcVectors.provenance.sourceFactsBytes)
  assert.equal(sha(bytes), xcVectors.provenance.sourceFactsSha256)
  const atArtifact = (a, p) => {
    if (Object.hasOwn(a.observed, p)) return a.observed[p]
    for (const [q, v] of Object.entries(a.observed)) if (p.startsWith(q + '/')) return p.slice(q.length + 1).split('/').reduce((x, k) => x?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], v)
    return undefined
  }
  for (const a of input.crossCheckFacts.artifacts) {
    const old = original.facts.artifacts.find(x => x.id === a.id)
    assert.deepEqual({ ...a, observed: undefined }, { ...old, observed: undefined })
    for (const [p, v] of Object.entries(a.observed)) assert.deepEqual(v, atArtifact(old, p))
  }
  for (const e of input.captures) {
    const old = original.captures.find(x => x.id === e.id)
    assert.deepEqual({ ...e, observed: undefined }, { ...old, observed: undefined })
    for (const [p, v] of Object.entries(e.observed)) assert.deepEqual(v, atArtifact(old, p))
  }
  assert.deepEqual(input.converterFacts, original.converterFacts)
  assert.deepEqual(input.crossCheckFacts.aliases, original.facts.aliases)
  for (const row of Object.values(xcVectors.samples).flat()) assert.ok(original.facts.observations.units.some(old => JSON.stringify(old) === JSON.stringify(row)), row.rawId)
  for (const [t, rows] of Object.entries(input.crossCheckFacts.observations)) for (const row of rows) assert.ok(original.facts.observations[t].some(old => JSON.stringify(old) === JSON.stringify(row)))
  // 输出 oracle 直接回原 dataTFT 机械投影；只应用规则已指明的关系裁剪和两个护甲隐藏反例。
  // 这里不调用资格核，也不把任意一端的实际输出当作期望来源。
  const hiddenArmor = new Set(['DA_Elise19-no-armor', 'DA_Kennen19-no-armor'])
  for (const [key, expected] of Object.entries(xcVectors.expectedOutputs)) {
    const table = { DA_Component_BFSword: 'items', DA_SilverDestiny: 'augments' }[key] ?? 'units'
    const primary = original.facts.observations[table].find(o => o.provider === 'datatft' && o.canonicalId === expected.apiName)
    assert.ok(primary, key)
    const raw = copy(primary.fields.$output.raw)
    if (table === 'units') {
      const acceptedTraits = new Set(input.crossCheckFacts.observations.traits.filter(o => o.provider === 'datatft').map(o => o.canonicalId))
      assert.ok(raw.traitApiNames.some(id => !acceptedTraits.has(id)), key)
      delete raw.traitApiNames; delete raw.traits
    }
    if (hiddenArmor.has(key)) delete raw.stats.armor
    assert.deepEqual(expected, raw, key)
  }
})
for (const c of xcVectors.cases) test(`t55 Q2′共同向量：${c.id}`, () => {
  const input = xcCaseInput(c.id), before = copy(input), result = assessSourceEligibility(input)
  assert.deepEqual(input, before)
  xcAssertOracle(result, c)
  if (c.stats) xcCheckStats(c, input, result)
  assert.equal(result.state, c.state, JSON.stringify(result.issues))
  if (c.code) assert.ok(xcAllCodes(result).includes(c.code), c.code)
  if (c.id === 'real-positive') {
    assert.equal(result.method, 'cross-check'); assert.equal(formatPatchLabel(result.patchInfo), '19.1c')
    for (const count of Object.values(result.crossCheck.counts)) assert.deepEqual(count, { candidates: 3, accepted: 3, excluded: 0, hiddenFields: 0 })
    assert.ok(result.crossCheck.rows.some(r => r.notCoveredSources.includes('opgg')))
    assert.ok(result.crossCheck.cascades.length > 0)
  }
  if (c.id === 'numeric-conflict') {
    const r = result.crossCheck.rows.find(r => r.fields['stats.armor']?.state === 'hidden-conflict')
    assert.equal(r.disposition, 'accepted'); assert.equal(r.output.stats.armor, undefined)
    assert.equal(result.crossCheck.counts.units.hiddenFields, 1)
  }
})
test('t55 report actual payload：增删基础行、重写显示字段、嵌入越界facet均拒绝', () => {
  const p = xcNegativeContainer(), baseline = validateSnapshotEligibility(p)
  assert.notEqual(baseline.status, 'eligible') // 真实来源子集不是整包放行证据。
  assert.ok(!baseline.issues.some(i => i.code === 'CONTENT_BINDING_MISMATCH' && i.path.startsWith('api/lookups.json/data/')))
  const mutations = [
    x => x.documents['api/lookups.json'].data.units.pop(),
    x => x.documents['api/lookups.json'].data.units.push({ apiName: 'invented-unit' }),
    x => { x.documents['api/lookups.json'].data.units[0].name = 'forged display' },
    x => { x.documents['api/comps/comp_19_430_430001_ranked.json'].data.positioning = [{ unit: 'reopened-excluded-unit' }] },
    x => { x.documents['api/comps/comp_19_430_430001_ranked.json'].data.secondaryBuilds = [{ units: ['reopened-excluded-unit'] }] },
  ]
  for (const mutate of mutations) {
    const x = copy(p); mutate(x); refresh(x)
    const r = validateSnapshotEligibility(x)
    assert.equal(r.status, 'ineligible')
    assert.ok(r.issues.some(i => i.code === 'CONTENT_BINDING_MISMATCH' && (i.path.startsWith('api/lookups.json/data/') || i.recordId === 'reopened-excluded-unit')))
  }
  for (const mutate of [s => { s.crossCheck.counts.units.accepted = 999 }, s => { s.crossCheck.rows[0].output.name = 'self-consistent report lie' }]) {
    const x = copy(p); mutate(x.documents['api/meta.json'].eligibility.sources.lookup); refresh(x)
    const r = validateSnapshotEligibility(x)
    assert.ok(r.issues.some(i => i.code === 'LOOKUP_CROSSCHECK_INVALID' || i.code === 'ELIGIBILITY_INVALID'))
  }
})

test('t55 实际引用闭包与重复 ID，羁绊档位和译名不作额外 ID', () => {
  const p = xcNegativeContainer(), { comp, detail, expected } = xcVectors.referenceChecks
  Object.assign(p.documents['api/comps.json'].data[0], copy(comp))
  Object.assign(p.documents['api/comps/comp_19_430_430001_ranked.json'].data, copy(detail))
  p.documents['api/augments.json'].data = [{ content: [{ type: 'augment', id: 'excludedAugment' }] }]
  p.documents['api/unitItems.json'].data.itemNames.excludedKey = { itemName: 'DA_Component_BFSword', units: [] }
  const data = p.documents['api/lookups.json'].data
  data.items[1] = copy(data.items[0]); data.units[0].traits = ['中文说明']
  refresh(p)
  const result = validateSnapshotEligibility(p)
  assert.equal(result.status, 'ineligible'); assert.equal(result.coverage, 'partial')
  const mismatches = result.issues.filter(i => i.code === 'CONTENT_BINDING_MISMATCH')
  for (const [path, id] of expected) assert.ok(mismatches.some(i => i.path === path && i.recordId === id), path)
  assert.ok(!mismatches.some(i => ['DA_Jazz19_2', 'DA_Jazz19', '中文说明'].includes(i.recordId)))
  assert.ok(mismatches.some(i => i.path === 'api/lookups.json/data/items' && i.recordId === undefined))
  const boot = staged.validateSnapshotBootstrap(bootstrapInput(p))
  assert.equal(boot.status, 'rejected'); assert.equal(boot.context, null)
  assert.ok(boot.issues.some(i => i.path === 'api/lookups.json/data/items'))
  assert.ok(!boot.issues.some(i => i.recordId === 'excludedPosition'))
})

test('t55 独立行期望：真实两方、三方、身份否决、同源冲突及未覆盖', () => {
  const by = (id, key = 'units:DA_Kennen19') => assessSourceEligibility(xcCaseInput(id)).crossCheck.rows.find(r => r.key === key)
  const positive = by('real-positive')
  assert.deepEqual(positive.matchedSources, ['datatft', 'metatft', 'opgg'])
  assert.deepEqual(positive.notCoveredSources, [])
  assert.equal(positive.fields['stats.armor'].state, 'checked')
  assert.deepEqual(by('only-d-opgg').matchedSources, ['datatft', 'opgg'])
  assert.deepEqual(by('only-d-meta').matchedSources, ['datatft', 'metatft'])
  assert.deepEqual(by('real-positive', 'augments:DA_SilverDestiny').notCoveredSources, ['opgg'])
  for (const id of ['opgg-no-archived', 'opgg-archived', 'wrong-version-opgg']) assert.deepEqual(by(id).matchedSources, ['datatft', 'metatft'])
  for (const id of ['unit-board-object', 'other-season']) {
    const r = by(id); assert.equal(r.disposition, 'excluded'); assert.equal(r.output, undefined)
    assert.ok(r.issues.some(i => i.code === 'LOOKUP_ID_CONFLICT' && i.recordId === 'DA_Kennen19'))
  }
  for (const id of ['numeric-scope-unknown', 'numeric-null', 'numeric-empty', 'numeric-missing', 'field-other-http']) assert.equal(by(id).fields['stats.armor'].state, 'unchecked', id)
  for (const id of ['same-provider-numeric', 'numeric-zero']) {
    const r = by(id); assert.equal(r.fields['stats.armor'].state, 'hidden-conflict'); assert.ok(!Object.hasOwn(r.output.stats, 'armor'))
  }
  assert.notEqual(by('same-provider-same-numeric').fields['stats.armor'].state, 'checked')
})
