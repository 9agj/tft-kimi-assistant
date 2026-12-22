import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { feedConflict } from '../shared/feed-policy.mjs'
import {
  assessSourceEligibility, assessAcquisition, validateSnapshotEligibility, formatPatchLabel,
} from '../shared/snapshot-eligibility.mjs'

// t35 定向测试：同一份 shared 共同向量分别由 JS 纯核与真实 Java 类执行，
// 断言同判；Java 侧编译/运行实际 SnapshotEligibility/SnapshotSelection，不用替身算法。
const root = new URL('../', import.meta.url)
const java = process.env.JAVA_BIN ?? 'java'
const javac = [java, '-m', 'jdk.compiler/com.sun.tools.javac.Main']
const work = mkdtempSync(join(process.env.NATIVE_TEST_OUT ?? tmpdir(), 't35-native-'))
const classes = join(work, 'classes')
// DataSync/SyncDiagnostics 是真实被测类；脱离 Android SDK 需要最小签名 stub。
// stub 不改变被测逻辑；CloudConfig.java 当前缺失属既有缺口（t35 同样以 stub 编译）。
const stubs = {
  'android/content/Context.java': 'package android.content;\nimport java.io.File;\npublic class Context {\n'
    + ' private final File root, files; private final SharedPreferences prefs = new SharedPreferences.Memory();\n'
    + ' public Context(File root, File files) { this.root=root; this.files=files; }\n'
    + ' public static final int MODE_PRIVATE = 0;\n public Context getApplicationContext() { return this; }\n'
    + ' public SharedPreferences getSharedPreferences(String name, int mode) { return prefs; }\n'
    + ' public File getFilesDir() { return files; }\n'
    + ' public android.content.res.AssetManager getAssets() { return new android.content.res.AssetManager(root); }\n}\n',
  'android/content/SharedPreferences.java': 'package android.content;\nimport java.util.Map; import java.util.HashMap;\npublic interface SharedPreferences {\n'
    + ' String getString(String key, String def);\n long getLong(String key, long def); Editor edit();\n'
    + ' final class Memory implements SharedPreferences { private final Map<String,Object> values=new HashMap<String,Object>();\n'
    + ' public String getString(String k,String d){Object v=values.get(k);return v==null?d:(String)v;}\n'
    + ' public long getLong(String k,long d){Object v=values.get(k);return v instanceof Long?((Long)v).longValue():d;}\n'
    + ' public Editor edit(){return new Edit(values);} private static final class Edit implements Editor { private final Map<String,Object> m; Edit(Map<String,Object> m){this.m=m;}\n'
    + ' public Editor putString(String k,String v){m.put(k,v);return this;} public Editor putLong(String k,long v){m.put(k,Long.valueOf(v));return this;} public boolean commit(){return true;} } }\n'
    + ' interface Editor { Editor putString(String k, String v); Editor putLong(String k, long v); boolean commit(); }\n}\n',
  'android/content/res/AssetManager.java': 'package android.content.res;\nimport java.io.File; import java.io.FileInputStream; import java.io.IOException; import java.io.InputStream; import java.util.concurrent.CountDownLatch; import java.util.concurrent.TimeUnit;\n'
    + 'public class AssetManager { private static final CountDownLatch metaStarted=new CountDownLatch(1), continueMeta=new CountDownLatch(1); private final File root; public AssetManager(File root){this.root=root;}\n'
    + ' public static boolean awaitMetaOpen(long seconds) throws InterruptedException { return metaStarted.await(seconds,TimeUnit.SECONDS); } public static void releaseMeta(){continueMeta.countDown();}\n'
    + ' public InputStream open(String path) throws IOException { if("api/meta.json".equals(path)) { metaStarted.countDown(); try { continueMeta.await(); } catch(InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException(e); } } return new FileInputStream(new File(root,path)); } }\n',
  'android/util/Log.java': 'package android.util;\npublic final class Log {\n'
    + ' public static int w(String t, String m) { return 0; }\n public static int w(String t, String m, Throwable e) { return 0; }\n'
    + ' public static int e(String t, String m) { return 0; }\n public static int e(String t, String m, Throwable e) { return 0; }\n'
    + ' public static int i(String t, String m) { return 0; }\n}\n',
  'com/kimi/tft/CloudConfig.java': 'package com.kimi.tft;\npublic final class CloudConfig { private CloudConfig() {} '
    + 'public static final String BASE = "https://cloud.invalid/"; }\n',
}
const sources = [
  'android/src/com/kimi/tft/SnapshotEligibility.java',
  'android/src/com/kimi/tft/SnapshotSelection.java',
  'android/src/com/kimi/tft/SyncDiagnostics.java',
  'android/src/com/kimi/tft/DataSync.java',
  'android/src/com/kimi/tft/CompIds.java',
  'tests/helpers/cloud-sync/SnapshotEligibilityProbe.java',
]
const srcDir = join(work, 'src')
const mkdirp = path => spawnSync('mkdir', ['-p', path])
mkdirp(join(srcDir, 'com', 'kimi', 'tft'))
mkdirp(classes)
for (const relative of sources) copyFileSync(new URL(relative, root), join(srcDir, 'com', 'kimi', 'tft', relative.split('/').pop()))
for (const [path, text] of Object.entries(stubs)) {
  mkdirp(join(srcDir, path.split('/').slice(0, -1).join('/')))
  writeFileSync(join(srcDir, path), text)
}
const compiled = spawnSync(javac[0], [...javac.slice(1), '--release', '8', '-encoding', 'UTF-8', '-d', classes,
  ...sources.map(relative => join(srcDir, 'com', 'kimi', 'tft', relative.split('/').pop())),
  ...Object.keys(stubs).map(path => join(srcDir, path))], { encoding: 'utf8' })
const probe = (mode, file) => {
  const run = spawnSync(java, ['-cp', classes, 'com.kimi.tft.SnapshotEligibilityProbe', mode, file], { encoding: 'utf8' })
  assert.equal(run.status, 0, `probe ${mode} 失败：${run.stderr}`)
  return JSON.parse(run.stdout)
}
const vectorsPath = join(work, 'vectors.json')
copyFileSync(new URL('tests/fixtures/snapshot-eligibility-vectors.json', root), vectorsPath)
const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8'))
const copy = value => structuredClone(value)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
let javaVectors = null

test('Java 纯核与选择类在纯 ASCII 临时目录真实编译（JDK17 --release 8）', () => {
  assert.equal(compiled.status, 0, compiled.stderr)
  javaVectors = probe('vectors', vectorsPath)
})

test('Android 与 JS 拒绝相同的跨版本、测试服和无效子补丁字段', () => {
  const file = join(work, 'feed.json')
  const cases = [
    { patch: '19.2' }, { patch: '19.2b' }, { request: { identity: { patch: 'current' } } },
    { patch: '19.1c' }, { patchInfo: { base: '19.1', sub: 'c' } }, { patch: 19.1 },
    { resolved_patch: { patch: '19.2', b_patch_version: 'a' } }, { release: 'rls-19.1.Set19' },
    { data: [{ queue: 'PBE' }] }, { seededFrom: '_latest_zh_cn.json' }, { url: 'x?channel=pbe' },
    { environment: 'PBE' }, { isPbe: true }, { item: { imageUrl: '/pbe/a.png' } },
  ]
  writeFileSync(file, JSON.stringify(cases))
  const expected = [null, null, null, ...Array(5).fill('PATCH_CONFLICT'), ...Array(6).fill('SOURCE_PBE')]
  assert.deepEqual(cases.map(feedConflict), expected)
  assert.deepEqual(probe('feed', file), expected)
})

const originalCases = vectors.cases.filter(c => c.input)
const byId = Object.fromEntries(originalCases.map(c => [c.id, c]))
const computed = {}
const inputFor = c => ({
  ...copy(c.input),
  relatedSources: Object.fromEntries((c.relatedCaseIds ?? []).map(id => [id, computed[id]])),
})
for (const c of originalCases) computed[c.id] = assessSourceEligibility(inputFor(c))
const jsSources = originalCases.map(c => ({
  id: c.id,
  state: computed[c.id].state,
  patchLabel: formatPatchLabel(computed[c.id].patchInfo),
  codes: computed[c.id].issues.map(x => x.code),
}))
const jsMutations = vectors.cases.filter(c => c.mutation).map(c => {
  const input = inputFor(byId[c.mutation.parent])
  if (c.mutation.request) {
    const url = new URL(input.captures[0].request.url)
    for (const [k, v] of Object.entries(c.mutation.request)) url.searchParams.set(k, v)
    input.captures[0].request.url = url.toString()
    input.captures[0].request.identity = Object.fromEntries(url.searchParams)
  } else input.captures[0].observed[c.mutation.pointer] = c.mutation.value
  const result = assessSourceEligibility(input)
  return { id: c.id, state: result.state, codes: result.issues.map(x => x.code) }
})
const jsPatches = vectors.patchCases.map(c => {
  const { label, ...input } = c
  return { label, actual: formatPatchLabel(input) }
})

test('共同向量 12 源 + 12 隔离负向 + 5 formatter：JS 与 Java 实跑同判', () => {
  assert.equal(javaVectors.sources.length, jsSources.length)
  for (const expected of jsSources) {
    const actual = javaVectors.sources.find(row => row.id === expected.id)
    assert.ok(actual, expected.id)
    assert.equal(actual.state, expected.state, expected.id)
    assert.equal(actual.patchLabel, expected.patchLabel, expected.id)
    assert.deepEqual(actual.codes, expected.codes, expected.id)
  }
  assert.equal(javaVectors.mutations.length, jsMutations.length)
  for (const expected of jsMutations) {
    const actual = javaVectors.mutations.find(row => row.id === expected.id)
    assert.ok(actual, expected.id)
    assert.equal(actual.state, expected.state, expected.id)
    assert.deepEqual(actual.codes, expected.codes, expected.id)
  }
  assert.equal(javaVectors.patches.length, jsPatches.length)
  for (const expected of jsPatches) {
    const actual = javaVectors.patches.find(row => row.label === expected.label)
    assert.ok(actual, expected.label)
    assert.equal(actual.actual, expected.actual, expected.label)
  }
})

// 负向整包（PBE lookup 前置缺失）：只验证独立包级检查，禁止当作正式正例。
function negativePack() {
  const cid = 'comp_19_430_430001_ranked'
  const summary = { schemaVersion: 1, policy: 's19-live-v1', status: 'ineligible', coverage: 'partial' }
  const wrap = data => ({ success: true, data })
  const sources = {
    pool: copy(computed['t26-015']), stats: copy(computed['t26-016']),
    lookup: copy(computed['t26-001']), detail: copy(computed['t26-021']),
  }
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
    const bytes = Buffer.from(JSON.stringify(doc))
    return { path, size: bytes.length, sha256: sha(bytes) }
  })
  input.fileFacts = Object.fromEntries(input.manifest.files.map(({ path, ...fact }) => [path, fact]))
  return input
}
// t56 A：把负向包阵容 ID 替换为指定 ID 并同步绑定，用于 JS/Java 同判 ID 语法。
function withCompId(pack, cid) {
  const old = 'comp_19_430_430001_ranked'
  const meta = pack.documents['api/meta.json'].eligibility.bindings
  pack.documents['api/comps.json'].data[0].compId = cid
  meta['api/comps.json'].records = { [cid]: meta['api/comps.json'].records[old] }
  const detailPath = `api/comps/${old}.json`
  const detail = pack.documents[detailPath]
  delete pack.documents[detailPath]
  delete meta[detailPath]
  detail.data.compId = cid
  const newPath = `api/comps/${cid}.json`
  pack.documents[newPath] = detail
  meta[newPath] = { sourceIds: ['lookup', 'detail'], records: { [cid]: ['lookup', 'detail'], [`${cid}#/positioning`]: ['lookup', 'detail'] } }
  return refresh(pack)
}
// t56 C：清空阵容行并移除对应明细文档/绑定，隔离 records 归一分支。
function dropCompRows(pack) {
  const cid = 'comp_19_430_430001_ranked'
  pack.documents['api/comps.json'].data = []
  delete pack.documents[`api/comps/${cid}.json`]
  delete pack.documents['api/meta.json'].eligibility.bindings[`api/comps/${cid}.json`]
  return pack
}
const variants = {
  'negative-pack': () => negativePack(),
  'fake-eligible': () => {
    const p = negativePack()
    p.manifest.eligibility.status = 'eligible'
    p.documents['api/meta.json'].eligibility.status = 'eligible'
    return refresh(p)
  },
  'missing-schema': () => { const p = negativePack(); delete p.manifest.eligibility; return p },
  'unsupported-schema': () => { const p = negativePack(); p.manifest.eligibility.schemaVersion = 2; return p },
  'file-sha-mismatch': () => { const p = negativePack(); p.fileFacts['api/comps.json'].sha256 = 'f'.repeat(64); return p },
  'extra-document': () => { const p = negativePack(); p.documents['api/extra.json'] = { success: true, data: [] }; return refresh(p) },
  'record-removed': () => { const p = negativePack(); delete p.documents['api/meta.json'].eligibility.bindings['api/comps.json'].records['comp_19_430_430001_ranked']; return refresh(p) },
  'source-state-forged': () => { const p = negativePack(); p.documents['api/meta.json'].eligibility.sources.lookup.state = 'verified'; return refresh(p) },
  'display-patch-conflict': () => { const p = negativePack(); p.documents['api/comps.json'].data[0].sourceMeta.patch = '19.1a'; return refresh(p) },
  'duplicate-row': () => { const p = negativePack(); p.documents['api/comps.json'].data.push(copy(p.documents['api/comps.json'].data[0])); return refresh(p) },
  // t56 C：空行正常分支在 records 缺失/为 null 时与 JS 一样归一 {}，不得额外误拒。
  'empty-rows-missing-records': () => {
    const p = dropCompRows(negativePack())
    delete p.documents['api/meta.json'].eligibility.bindings['api/comps.json'].records
    return refresh(p)
  },
  'empty-rows-null-records': () => {
    const p = dropCompRows(negativePack())
    p.documents['api/meta.json'].eligibility.bindings['api/comps.json'].records = null
    return refresh(p)
  },
  // t56 A：推荐阵容 ID 与设计一致为推荐序号（正整数）；stats 仍为 32hex。
  'recommended-numeric-id': () => withCompId(negativePack(), 'opgg_19_recommended_7'),
  'recommended-hex-id-rejected': () => withCompId(negativePack(), `opgg_19_recommended_${'a'.repeat(32)}`),
}
let packageIndex = 0
for (const [name, build] of Object.entries(variants)) {
  test(`包级负例同判：${name}`, () => {
    const input = build()
    const before = copy(input)
    const expected = validateSnapshotEligibility(input)
    assert.deepEqual(input, before, 'JS validate 不得修改输入')
    const file = join(work, `package-${packageIndex++}.json`)
    writeFileSync(file, JSON.stringify({ manifest: input.manifest, documents: input.documents, fileFacts: input.fileFacts }))
    const actual = probe('package', file)
    assert.equal(actual.status, expected.status, name)
    assert.deepEqual([...actual.codes].sort(), [...expected.issues.map(x => x.code)].sort(), name)
  })
}

// ---- t56: 清单条目门与解包门（运行真实 DataSync 静态方法，zip 由测试构造）----
const coreDocs = ['api/seasons.json', 'api/lookups.json', 'api/comps.json', 'api/units.json',
  'api/items.json', 'api/augments.json', 'api/unitItems.json', 'api/meta.json']
const fileRow = (path, size, sha = 'a'.repeat(64)) => ({ path, size, sha256: sha })
const manifestOf = rows => ({ manifest: { files: rows } })
const coreRows = (extra = []) => [...coreDocs.map(path => fileRow(path, 10)), ...extra]
let probeIndex = 0
const runProbe = (mode, payload) => {
  const file = join(work, `${mode}-${probeIndex++}.json`)
  writeFileSync(file, JSON.stringify(payload))
  return probe(mode, file)
}
// t56 C：空行正常分支在 records 缺失/为 null 时不得报 CONTENT_BINDING_MISMATCH。
for (const name of ['empty-rows-missing-records', 'empty-rows-null-records']) {
  test(`空行缺 records 不误拒：${name}`, () => {
    const input = variants[name]()
    const actual = runProbe('package', { manifest: input.manifest, documents: input.documents, fileFacts: input.fileFacts })
    assert.equal(actual.status, 'ineligible', name)
    assert.ok(!actual.codes.includes('CONTENT_BINDING_MISMATCH'), `${name}: ${actual.codes.join(',')}`)
  })
}
const entryCases = [
  { name: 'ok-core', input: manifestOf(coreRows()) },
  { name: 'too-many', input: manifestOf(coreRows(Array.from({ length: 493 }, (_, i) => fileRow(`api/comps/x${i}.json`, 10)))), code: 'Too many data entries' },
  { name: 'bad-path', input: manifestOf(coreRows([fileRow('../x.json', 10)])), code: 'Invalid data path' },
  { name: 'duplicate', input: manifestOf(coreRows([fileRow('api/comps/dup.json', 10), fileRow('api/comps/dup.json', 10)])), code: 'Unexpected zip entry' },
  { name: 'zero-size', input: manifestOf(coreRows([fileRow('api/comps/z.json', 0)])), code: 'Data limit exceeded' },
  { name: 'entry-over-20MiB', input: manifestOf(coreRows([fileRow('api/comps/big.json', 20 * 1024 * 1024 + 1)])), code: 'Data limit exceeded' },
  { name: 'declared-total-over-64MiB', input: manifestOf(coreRows([...'abcd'].map(k => fileRow(`api/comps/${k}.json`, 17 * 1024 * 1024)))), code: 'Data limit exceeded' },
  { name: 'missing-core', input: manifestOf(coreRows().slice(1)), code: 'Missing core document' },
  { name: 'bad-sha', input: manifestOf(coreRows([fileRow('api/comps/s.json', 10, 'zz')])), code: 'Data checksum mismatch' },
]
for (const c of entryCases) {
  test(`清单条目门：${c.name}`, () => {
    const actual = runProbe('entries', c.input)
    assert.equal(actual.ok, !c.code, c.name)
    if (c.code) assert.equal(actual.code, c.code, c.name)
    else assert.equal(actual.paths.length, coreDocs.length, c.name)
  })
}

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) {
    let c = (crc ^ buffer[i]) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}
function zipStore(entries) {
  const parts = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    const crc = crc32(body)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0, 12); local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22)
    local.writeUInt16LE(nameBytes.length, 26); local.writeUInt16LE(0, 28)
    parts.push(local, nameBytes, body)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8)
    cd.writeUInt16LE(0, 10); cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14); cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(body.length, 20); cd.writeUInt32LE(body.length, 24); cd.writeUInt16LE(nameBytes.length, 28)
    cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32); cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36)
    cd.writeUInt32LE(offset, 42)
    central.push(Buffer.concat([cd, nameBytes]))
    offset += local.length + nameBytes.length + body.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, directory, end])
}
const declaredOf = entries => Object.fromEntries(entries
  .filter(({ name }) => !name.endsWith('/'))
  .map(({ name, data }) => [name, Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data)]))
const zipA = { name: 'api/a.json', data: '{"a":1}' }
const zipB = { name: 'api/comps/c.json', data: '{"b":2}' }
const unpackCases = [
  { name: 'ok', entries: [zipA, zipB], files: ['api/a.json', 'api/comps/c.json'] },
  { name: 'directory-skipped', entries: [{ name: 'api/', data: '' }, zipA], files: ['api/a.json'] },
  { name: 'extra-entry', entries: [zipA, zipB], declared: { 'api/a.json': 7 }, code: 'Unexpected zip entry' },
  { name: 'duplicate-entry', entries: [zipA, zipA], code: 'Unexpected zip entry' },
  { name: 'missing-declared', entries: [zipA], declared: { 'api/a.json': 7, 'api/b.json': 7 }, code: 'Incomplete data snapshot' },
  { name: 'declared-smaller', entries: [zipA], declared: { 'api/a.json': 3 }, code: 'Data checksum mismatch' },
  { name: 'illegal-path', entries: [{ name: '../x.json', data: 'x' }], code: 'Invalid data path' },
  { name: 'write-blocked', entries: [zipA], blockPath: 'api', code: 'Snapshot commit failed', message: /本地存储错误/, stage: 'ENTRY_WRITE' },
]
for (const c of unpackCases) {
  test(`解包门：${c.name}`, () => {
    const payload = { zipBase64: zipStore(c.entries).toString('base64'), declared: c.declared ?? declaredOf(c.entries) }
    if (c.blockPath) payload.blockPath = c.blockPath
    const actual = runProbe('unpack', payload)
    if (c.code) {
      assert.equal(actual.ok, false, c.name)
      assert.equal(actual.code, c.code, c.name)
      if (c.message) assert.match(actual.message, c.message, c.name)
      if (c.stage) assert.equal(actual.stage, c.stage, c.name)
    } else {
      assert.equal(actual.ok, true, c.name)
      assert.deepEqual(actual.files, c.files, c.name)
    }
  })
}
test('解包门：损坏 zip 归为校验失败且阶段准确', () => {
  const zip = zipStore([zipA])
  const at = zip.indexOf(Buffer.from(zipA.data))
  zip[at] ^= 0xff
  const actual = runProbe('unpack', { zipBase64: zip.toString('base64'), declared: { 'api/a.json': Buffer.byteLength(zipA.data) } })
  assert.equal(actual.ok, false)
  assert.equal(actual.stage, 'BUNDLE_UNPACK')
  assert.match(actual.message, /校验失败/)
})

const selectionScenarios = [
  { name: 'bundled-only', bundled: { set: 'TFTSet19', version: 'v2', eligible: true }, cached: null, expectedVersion: null, expect: { origin: 'bundled', version: 'v2', selected: 'bundled' } },
  { name: 'cache-only', bundled: { set: 'TFTSet19', version: 'v1', eligible: false, code: 'SOURCE_PBE' }, cached: { set: 'TFTSet19', version: 'v1', dirName: 'v1', eligible: true }, expectedVersion: 'v1', expect: { origin: 'cache', version: 'v1', selected: 'cache' } },
  { name: 'same-version-cache-wins', bundled: { set: 'TFTSet19', version: 'v1', eligible: true }, cached: { set: 'TFTSet19', version: 'v1', dirName: 'v1', eligible: true }, expectedVersion: 'v1', expect: { origin: 'cache', version: 'v1', selected: 'cache' } },
  { name: 'newer-bundled-wins', bundled: { set: 'TFTSet19', version: 'v3', eligible: true }, cached: { set: 'TFTSet19', version: 'v2', dirName: 'v2', eligible: true }, expectedVersion: 'v2', expect: { origin: 'bundled', version: 'v3', selected: 'bundled' } },
  { name: 'newer-cache-wins', bundled: { set: 'TFTSet19', version: 'v2', eligible: true }, cached: { set: 'TFTSet19', version: 'v3', dirName: 'v3', eligible: true }, expectedVersion: 'v3', expect: { origin: 'cache', version: 'v3', selected: 'cache' } },
  { name: 'newer-ineligible-cache-ignored', bundled: { set: 'TFTSet19', version: 'v1', eligible: true }, cached: { set: 'TFTSet19', version: 'v9', dirName: 'v9', eligible: false, code: 'SOURCE_PBE' }, expectedVersion: 'v9', expect: { origin: 'bundled', version: 'v1', selected: 'bundled' } },
  { name: 'pbe-bundled-none', bundled: { set: 'TFTSet19', version: 'v1', eligible: false, code: 'SOURCE_PBE' }, cached: null, expectedVersion: null, expect: { origin: 'none', version: null, selected: null, code: 'SOURCE_PBE' } },
  { name: 'unaligned-cache-ignored', bundled: { set: 'TFTSet19', version: 'v1', eligible: false, code: 'SOURCE_PBE' }, cached: { set: 'TFTSet19', version: 'v2', dirName: 'v2', eligible: true }, expectedVersion: 'v1', expect: { origin: 'none', version: null, selected: null, code: 'SOURCE_PBE' } },
  // t56：prefs 指针就是真实目录名；唯一发布名 version+sha8 的指针必须按目录名核验。
  { name: 'unique-dir-cache', bundled: null, cached: { set: 'TFTSet19', version: 'v2', dirName: `v2+${'a'.repeat(8)}`, bundleSha: `${'a'.repeat(8)}${'b'.repeat(56)}`, eligible: true }, expectedVersion: `v2+${'a'.repeat(8)}`, expect: { origin: 'cache', version: 'v2', selected: 'cache' } },
  { name: 'pointer-mismatch-rejected', bundled: { set: 'TFTSet19', version: 'v1', eligible: true }, cached: { set: 'TFTSet19', version: 'v2', dirName: 'v2', eligible: true }, expectedVersion: 'v1', expect: { origin: 'bundled', version: 'v1', selected: 'bundled', cacheCode: 'INVALID_IDENTITY' } },
  { name: 'sha-suffix-mismatch-rejected', bundled: { set: 'TFTSet19', version: 'v1', eligible: true }, cached: { set: 'TFTSet19', version: 'v2', dirName: `v2+${'b'.repeat(8)}`, bundleSha: `${'a'.repeat(8)}${'b'.repeat(56)}`, eligible: true }, expectedVersion: `v2+${'b'.repeat(8)}`, expect: { origin: 'bundled', version: 'v1', selected: 'bundled', cacheCode: 'INVALID_IDENTITY' } },
  { name: 'dir-version-mismatch-rejected', bundled: null, cached: { set: 'TFTSet19', version: 'v2', dirName: 'v9', eligible: true }, expectedVersion: 'v9', expect: { origin: 'none', version: null, selected: null, cacheCode: 'INVALID_IDENTITY' } },
  { name: 'non19-bundled-none', bundled: { set: 'TFTSet18', version: 'v1', eligible: true }, cached: null, expectedVersion: null, expect: { origin: 'none', version: null, selected: null, code: 'INVALID_IDENTITY' } },
]
for (const [mode, label] of [['runtime-startup', '无缓存'], ['runtime-invalid-pointer', '缓存指针类型异常']]) {
  test(`Android ${label}：启动异步资格完成后发布真实降级状态并通知订阅者`, () => checkStartup(mode))
}
function checkStartup(mode) {
  assert.equal(compiled.status, 0, compiled.stderr)
  const run = spawnSync(java, ['-cp', classes, 'com.kimi.tft.SnapshotEligibilityProbe', mode,
    fileURLToPath(new URL('../android/assets', import.meta.url))], { encoding: 'utf8', timeout: 90000 })
  assert.equal(run.status, 0, run.stderr)
  const actual = JSON.parse(run.stdout)
  assert.equal(actual.loadingDuringQualification, true)
  assert.equal(actual.loadingAfterQualification, false)
  assert.equal(actual.servesLookups, false)
  assert.equal(actual.runtime.available, false)
  assert.equal(actual.runtime.reason, 'NO_ELIGIBLE_SNAPSHOT')
  assert.equal(actual.runtime.display, 'degraded')
  assert.ok(actual.runtime.candidates.some(candidate => candidate.origin === 'bundled' && candidate.code !== 'ELIGIBLE'))
  assert.ok(actual.runtime.candidates.some(candidate => candidate.origin === 'cache' && candidate.code === 'NO_CACHE'))
}

test('选择状态机：资格优先、同版 cache、较新胜、较新非法不参加、NONE 候选可读', () => {
  const file = join(work, 'selection.json')
  writeFileSync(file, JSON.stringify(selectionScenarios.map(s => ({
    name: s.name, bundled: s.bundled, cached: s.cached, expectedVersion: s.expectedVersion,
  }))))
  const rows = probe('selection', file)
  assert.equal(rows.length, selectionScenarios.length)
  for (const scenario of selectionScenarios) {
    const actual = rows.find(row => row.name === scenario.name)
    assert.ok(actual, scenario.name)
    assert.equal(actual.origin, scenario.expect.origin, scenario.name)
    assert.equal(actual.version, scenario.expect.version, scenario.name)
    assert.equal(actual.selected, scenario.expect.selected, scenario.name)
    if (scenario.expect.code) {
      const bundled = actual.candidates.find(c => c.origin === 'bundled')
      assert.equal(bundled?.code, scenario.expect.code, scenario.name)
    }
    if (scenario.expect.cacheCode) {
      const cache = actual.candidates.find(c => c.origin === 'cache')
      assert.equal(cache?.code, scenario.expect.cacheCode, scenario.name)
    }
    if (scenario.expect.origin === 'none') {
      assert.equal(actual.candidates.length, 2, scenario.name)
      assert.equal(actual.candidates.find(c => c.origin === 'cache').code, scenario.cached ? 'INVALID_IDENTITY' : 'NO_CACHE', scenario.name)
    }
  }
})

after(() => {
  assert.equal(typeof fileURLToPath(root), 'string')
  console.log(`t35_native_work=${work}`)
})

// t65：临时同包驱动只翻译JSON并调用实际类；不改持久helper、不复制规则算法。
const t65Driver = String.raw`package com.kimi.tft;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.LinkedHashMap;
import java.util.Map;
import com.kimi.tft.SnapshotEligibility.Json;
public final class T65PatchProbe {
  public static void main(String[] args) throws Exception {
    Json input = SnapshotEligibility.parse(new String(Files.readAllBytes(Paths.get(args[0])), StandardCharsets.UTF_8));
    String before = SnapshotEligibility.canonical(input);
    Json actual = SnapshotEligibility.assessSourceEligibility(input);
    if (!before.equals(SnapshotEligibility.canonical(input))) throw new AssertionError("assessment mutated input");
    Map<String, Json> out = new LinkedHashMap<String, Json>();
    out.put("assessment", actual);
    out.put("label", Json.of(SnapshotEligibility.formatPatchLabel(actual.get("patchInfo"))));
    out.put("inputAfter", input);
    System.out.println(SnapshotEligibility.canonical(Json.object(out)));
  }
}
`
let t65DriverCompiled = false
function t65EnsureCompiled() {
  // focused filter skips the old initializer test; every new case independently checks real compilation.
  assert.equal(compiled.status, 0, compiled.stderr)
  if (t65DriverCompiled) return
  const file = join(srcDir, 'com', 'kimi', 'tft', 'T65PatchProbe.java')
  writeFileSync(file, t65Driver)
  const argv = [...javac.slice(1), '--release', '8', '-encoding', 'UTF-8', '-cp', classes, '-d', classes, file]
  const started = performance.now()
  const run = spawnSync(javac[0], argv, { encoding: 'utf8' })
  console.log('t65_java_compile=' + JSON.stringify({
    actualClassCompileArgv: [javac[0], ...javac.slice(1), '--release', '8', '-encoding', 'UTF-8', '-d', classes,
      ...sources.map(relative => join(srcDir, 'com', 'kimi', 'tft', relative.split('/').pop())), ...Object.keys(stubs).map(path => join(srcDir, path))],
    actualClassExit: compiled.status, actualClassStdout: compiled.stdout, actualClassStderr: compiled.stderr,
    driverArgv: [javac[0], ...argv], driverExit: run.status, driverStdout: run.stdout, driverStderr: run.stderr, driverDurationMs: performance.now() - started,
  }))
  assert.equal(run.status, 0, run.stderr)
  t65DriverCompiled = true
}
let t65AssessmentIndex = 0
function t65JavaAssess(input) {
  t65EnsureCompiled()
  const file = join(work, `t65-assess-${t65AssessmentIndex++}.json`)
  writeFileSync(file, JSON.stringify(input))
  const run = spawnSync(java, ['-cp', classes, 'com.kimi.tft.T65PatchProbe', file], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}
for (const c of vectors.patchAssessmentCases) test(`t65 Java actual patch assessment ${c.id}`, () => {
  const input = copy(c.input), before = copy(input)
  const native = t65JavaAssess(input)
  assert.deepEqual(native.assessment, c.expect, c.id + ': independent complete Java oracle')
  assert.equal(native.label, c.label, c.id)
  assert.deepEqual(native.inputAfter, before, 'actual Java input unchanged')
  assert.deepEqual(input, before)
  assert.deepEqual(native.assessment, assessSourceEligibility(copy(input)), 'JS/Java supplemental parity, not sole oracle')
  assert.notEqual(native.assessment.state, 'verified')
})
// t74：19c 抓取资格同判。临时同包驱动只翻译 JSON 并调用实际类；判据态由手写 oracle 判，
// 其余全部字段由 JS 与 JVM 全对象逐字节相等覆盖（抓取完成 ≠ 快照合格，故整体断言 state 不会是 eligible）。
const t74Driver = String.raw`package com.kimi.tft;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.LinkedHashMap;
import java.util.Map;
import com.kimi.tft.SnapshotEligibility.Json;
public final class T74AcquisitionProbe {
  public static void main(String[] args) throws Exception {
    Json input = SnapshotEligibility.parse(new String(Files.readAllBytes(Paths.get(args[0])), StandardCharsets.UTF_8));
    String before = SnapshotEligibility.canonical(input);
    Json actual = SnapshotEligibility.assessAcquisition(input);
    if (!before.equals(SnapshotEligibility.canonical(input))) throw new AssertionError("acquisition mutated input");
    Map<String, Json> out = new LinkedHashMap<String, Json>();
    out.put("assessment", actual);
    out.put("inputAfter", input);
    System.out.println(SnapshotEligibility.canonical(Json.object(out)));
  }
}
`
let t74DriverCompiled = false
function t74EnsureCompiled() {
  assert.equal(compiled.status, 0, compiled.stderr)
  if (t74DriverCompiled) return
  const file = join(srcDir, 'com', 'kimi', 'tft', 'T74AcquisitionProbe.java')
  writeFileSync(file, t74Driver)
  const argv = [...javac.slice(1), '--release', '8', '-encoding', 'UTF-8', '-cp', classes, '-d', classes, file]
  const started = performance.now()
  const run = spawnSync(javac[0], argv, { encoding: 'utf8' })
  console.log('t74_java_compile=' + JSON.stringify({ driverArgv: [javac[0], ...argv], driverExit: run.status, driverStdout: run.stdout, driverStderr: run.stderr, driverDurationMs: performance.now() - started }))
  assert.equal(run.status, 0, run.stderr)
  t74DriverCompiled = true
}
let t74AssessmentIndex = 0
function t74JavaAssess(input) {
  t74EnsureCompiled()
  const file = join(work, `t74-acquisition-${t74AssessmentIndex++}.json`)
  writeFileSync(file, JSON.stringify(input))
  const run = spawnSync(java, ['-cp', classes, 'com.kimi.tft.T74AcquisitionProbe', file], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}
const acquisitionSummary = r => ({
  state: r.state, captureComplete: r.captureComplete, targetDataFetchComplete: r.targetDataFetchComplete, setConfirmed: r.setConfirmed,
  version: { status: r.version.status, base: r.version.base ?? null, sub: r.version.sub ?? null },
  basis: r.basis.map(b => ({ kind: b.kind, evidenceId: b.evidenceId ?? null, pointer: b.pointer })),
  issues: r.issues.map(i => ({ code: i.code, path: i.path ?? null })),
})
for (const c of vectors.acquisitionCases) test(`t74 Java actual acquisition ${c.id}`, () => {
  const input = copy(c.input), before = copy(input)
  const native = t74JavaAssess(input)
  assert.deepEqual(acquisitionSummary(native.assessment), c.expect, c.id + ': independent Java oracle')
  assert.deepEqual(acquisitionSummary(assessAcquisition(copy(input))), c.expect, c.id + ': independent JS oracle')
  assert.deepEqual(native.assessment, assessAcquisition(copy(input)), c.id + ': JS/Java full-object parity')
  assert.deepEqual(native.inputAfter, before, 'actual Java input unchanged')
  assert.deepEqual(input, before)
  assert.notEqual(native.assessment.state, 'verified')
})

test('t65 Java formatter 所有共同label实跑含c且不依赖旧test初始化', () => {
  t65EnsureCompiled()
  const actual = probe('vectors', vectorsPath)
  assert.deepEqual(actual.patches, vectors.patchCases.map(({ label }) => ({ label, actual: label })))
})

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
for (const facet of [false, true]) for (const sub of ['a', 'b', 'c']) test(`t65 Java display ${facet ? 'facet' : 'row'} exact ${sub}`, () => {
  t65EnsureCompiled()
  const baseInput = t65DisplayPack(sub, `19.1${sub}`, { facet })
  const baseline = runProbe('package', baseInput)
  const jsBaseline = validateSnapshotEligibility(baseInput)
  assert.deepEqual(baseline.issues, jsBaseline.issues)
  const other = { a: 'b', b: 'c', c: 'a' }[sub]
  for (const [display, conflict] of [
    [`19.1${sub}`, false], [`rls-19.1${sub}`, false], ['19.1', false], ['rls-19.1', false],
    [`19.1${other}`, true], [`rls-19.1${other}`, true], ['19.2c', true], ['rls-19.2c', true],
    ['current', false], [undefined, false], ['not-a-patch', false], ['RLS-19.2c', false], ['rls-rls-19.2c', false],
  ]) {
    const input = t65DisplayPack(sub, display, { facet }), before = copy(input)
    const actual = runProbe('package', input)
    t65AssertDisplayDelta(baseline, actual, facet, conflict)
    assert.deepEqual(actual.issues, validateSnapshotEligibility(input).issues)
    assert.deepEqual(input, before)
  }
})
for (const facet of [false, true]) test(`t65 Java display ${facet ? 'facet' : 'row'} base-only`, () => {
  t65EnsureCompiled()
  const baseline = runProbe('package', t65DisplayPack(null, '19.1', { baseOnly: true, facet }))
  for (const sub of ['a', 'b', 'c']) for (const alias of ['', 'rls-']) {
    for (const [base, conflict] of [['19.1', false], ['19.2', true]]) {
      const input = t65DisplayPack(null, `${alias}${base}${sub}`, { baseOnly: true, facet })
      const actual = runProbe('package', input)
      t65AssertDisplayDelta(baseline, actual, facet, conflict)
      assert.deepEqual(actual.issues, validateSnapshotEligibility(input).issues)
    }
  }
})
test('t65 Java c 不能把伪verified lookup升格或绕重算', () => {
  t65EnsureCompiled()
  const p = t65DisplayPack('c', '19.1c')
  const lookup = p.documents['api/meta.json'].eligibility.sources.lookup
  lookup.evidence[0].observed['/_metadata/patch'] = '19.1c'
  lookup.state = 'verified'
  refresh(p)
  const actual = runProbe('package', p)
  assert.equal(actual.status, 'ineligible')
  assert.ok(actual.issues.some(i => i.code === 'SOURCE_UNKNOWN' && i.path === '/formal-release-proof'))
  assert.ok(actual.issues.some(i => i.code === 'ELIGIBILITY_INVALID' && i.path.endsWith('/lookup/state')))
  assert.deepEqual(actual.issues, validateSnapshotEligibility(p).issues)
})

// t55：实际 Java 纯核，而非重写算法/伪造 verified。
test('t55 policy/rule：JVM无新facts的旧lookup保持原规则与拒绝', () => {
  assert.equal(compiled.status, 0, compiled.stderr)
  const actual = runProbe('assess', inputFor(byId['t26-001']))
  assert.equal(actual.ruleId, 'lookup-release-unproven-v1')
  assert.notEqual(actual.state, 'verified')
  assert.ok(actual.issues.some(i => i.code === 'SOURCE_PBE'))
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
  const q1 = runProbe('assess', single)
  assert.deepEqual(q1, assessSourceEligibility(single), c.id)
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

for (const c of xcVectors.cases) test(`t55 JVM Q2′共用事实同判：${c.id}`, () => {
  assert.equal(compiled.status, 0, compiled.stderr)
  const input = xcCaseInput(c.id), path = join(work, `t55-${c.id}.json`)
  writeFileSync(path, JSON.stringify(input))
  const expected = assessSourceEligibility(input), actual = probe('assess', path)
  writeFileSync(join(work, `t55-${c.id}.reports.json`), JSON.stringify({ js: expected, jvm: actual }))
  xcAssertOracle(actual, c)
  if (c.stats) xcCheckStats(c, input, actual)
  assert.equal(expected.state, c.state)
  assert.deepEqual(actual, expected) // 含issues顺序、field refs、canonical IDs、counts、关联级联、精确output。
  if (c.code) assert.ok(xcAllCodes(actual).includes(c.code))
})
test('t55 JVM actual payload：actual行与完整报告一致，不能仅改自报counts过关', () => {
  assert.equal(compiled.status, 0, compiled.stderr)
  const base = xcNegativeContainer(), mutations = [
    p => p.documents['api/lookups.json'].data.units.pop(),
    p => { p.documents['api/lookups.json'].data.units[0].name = 'forged display' },
    p => { p.documents['api/comps/comp_19_430_430001_ranked.json'].data.positioning = [{ unit: 'reopened-excluded-unit' }] },
    p => { p.documents['api/meta.json'].eligibility.sources.lookup.crossCheck.counts.items.accepted = 999 },
  ]
  for (const [i, mutate] of mutations.entries()) {
    const input = copy(base); mutate(input); refresh(input)
    const path = join(work, `t55-payload-${i}.json`); writeFileSync(path, JSON.stringify(input))
    const actual = probe('package', path), expected = validateSnapshotEligibility(input)
    assert.equal(actual.status, 'ineligible')
    assert.equal(actual.coverage, expected.coverage)
    assert.deepEqual(actual.issues, expected.issues)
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
  const actual = runProbe('package', p)
  assert.equal(actual.status, result.status); assert.equal(actual.coverage, result.coverage)
  assert.deepEqual(actual.issues, result.issues)
})
