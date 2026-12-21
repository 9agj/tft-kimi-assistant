// t65 定向测试：发布侧包外原件复算（Q2′）。
// 只用封存原件（KIMI_LOOKUP_EVIDENCE_ROOT / LOOKUP_EVIDENCE_ROOT 指向的不可变夹具）
// 与实际转换模块复算报告与四表输出，再与包内声明逐项对账：报告改值、原件改值、
// 错误摘要、转换器漂移、实际输出不符、封存缺失都必须被拒绝且可定位；
// 未声明交叉核对的旧包不被本检查改写。整包 eligible 正向依赖真实正式候选，不在此文件伪造。
// 两种资源布局（snapshot / assets）与四个只读入口（verify tool / prepare_assets /
// republish / android/build.sh）都走同一个 verifySnapshotAt 入口。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { verifySnapshotAt } from '../server/snapshot-validation.mjs'
import { loadLookupEvidence, crossCheckLookup } from '../server/lookup-cross-check.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SEAL_ROOT = process.env.KIMI_LOOKUP_EVIDENCE_ROOT || process.env.LOOKUP_EVIDENCE_ROOT
if (!SEAL_ROOT) {
  throw new Error('KIMI_LOOKUP_EVIDENCE_ROOT (或 LOOKUP_EVIDENCE_ROOT) 必须指向已封存的原件夹具根')
}

const POLICY = 's19-live-crosscheck-v2'
const VERSION = '20261218T090000-1'
const NEXT_VERSION = '20261218T100000-1'
const TABLES = ['units', 'items', 'traits', 'augments']
// 与仓库外夹具的固定事实绑定：22 份原件、753 行候选、618 条已接受；这些数字只作
// 复算一致性断言，不当作正式发布链已获证明。
const SEAL_FACTS = Object.freeze({ captures: 22, rows: 753, accepted: 623, units: 94, items: 146, traits: 49, augments: 334 })

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const jsonClone = value => JSON.parse(JSON.stringify(value))

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

// 只写 store 方法的 classic ZIP（无数据描述符、无 ZIP64）：适配器支持的最小合法形状。
function storeZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const raw = Buffer.from(data)
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(raw.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    locals.push(local, nameBytes, raw)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(raw.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + raw.length
  }
  const directory = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(directory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, eocd])
}

let cached = null
async function live() {
  if (!cached) {
    cached = (async () => {
      const loaded = await loadLookupEvidence(SEAL_ROOT)
      return { loaded, out: crossCheckLookup(loaded) }
    })()
  }
  return cached
}

// 用实际复算结果构造包内声明；mutate 只用于定向负例，不改原值。
async function declaration(options = {}) {
  const { out } = await live()
  const source = jsonClone(out.qualification)
  const lookup = jsonClone(out.lookup)
  if (options.mutateSource) options.mutateSource(source)
  if (options.mutateLookup) options.mutateLookup(lookup)
  return { source, lookup }
}

function documentsFor({ source, lookup, withoutLookupSource = false }) {
  const sources = withoutLookupSource ? {} : { lookup: source }
  const bindings = {
    'api/meta.json': { sourceIds: withoutLookupSource ? [] : ['lookup'] },
    'api/seasons.json': { sourceIds: [] },
    'api/lookups.json': { sourceIds: withoutLookupSource ? [] : ['lookup'] },
    'api/comps.json': { sourceIds: [], records: {} },
    'api/units.json': { sourceIds: [], records: {} },
    'api/items.json': { sourceIds: [], records: {} },
    'api/augments.json': { sourceIds: [], records: {} },
    'api/unitItems.json': { sourceIds: [], records: {} },
  }
  return {
    'api/meta.json': {
      set: 'TFTSet19',
      season: 'S19',
      queue: 'RANKED_TFT',
      eligibility: { schemaVersion: 1, policy: POLICY, status: 'ineligible', coverage: 'partial', sources, bindings },
    },
    'api/seasons.json': { success: true, data: [{ season: 'S19', queue: 'RANKED_TFT' }] },
    'api/lookups.json': { success: true, data: lookup },
    'api/comps.json': { success: true, data: [] },
    'api/units.json': { success: true, data: [] },
    'api/items.json': { success: true, data: [] },
    'api/augments.json': { success: true, data: [] },
    'api/unitItems.json': { success: true, data: { units: {}, itemNames: {} } },
  }
}

function manifestFor(documents) {
  return {
    version: VERSION,
    set: 'TFTSet19',
    season: 'S19',
    queue: 'RANKED_TFT',
    fetchedAt: '2026-12-18T09:00:00.000Z',
    // 设计只允许 manifest 携带四字段摘要；完整 sources/bindings 只在 api/meta.json。
    eligibility: {
      schemaVersion: 1,
      policy: POLICY,
      status: documents['api/meta.json'].eligibility.status,
      coverage: documents['api/meta.json'].eligibility.coverage,
    },
    files: [],
    bundle: { path: `snapshots/${VERSION}/data.zip`, size: 1, sha256: '0'.repeat(64) },
  }
}

function packEntries(documents) {
  const entries = []
  const files = []
  for (const p of Object.keys(documents).sort()) {
    const bytes = Buffer.from(JSON.stringify(documents[p]))
    entries.push({ name: p, data: bytes })
    files.push({ path: p, size: bytes.length, sha256: sha256(bytes) })
  }
  return { entries, files }
}

function writeSnapshotPack(root, documents) {
  const manifest = manifestFor(documents)
  const { entries, files } = packEntries(documents)
  for (const entry of entries) {
    fs.mkdirSync(path.dirname(path.join(root, entry.name)), { recursive: true })
    fs.writeFileSync(path.join(root, entry.name), entry.data)
  }
  const zip = storeZip(entries)
  fs.writeFileSync(path.join(root, 'data.zip'), zip)
  fs.writeFileSync(path.join(root, 'manifest.json'),
    Buffer.from(JSON.stringify({ ...manifest, files, bundle: { ...manifest.bundle, size: zip.length, sha256: sha256(zip) } }, null, 2) + '\n'))
}

function writeAssetsPack(root, documents) {
  const manifest = manifestFor(documents)
  const { entries, files } = packEntries(documents)
  for (const entry of entries) {
    fs.mkdirSync(path.dirname(path.join(root, entry.name)), { recursive: true })
    fs.writeFileSync(path.join(root, entry.name), entry.data)
  }
  const zip = storeZip(entries)
  fs.writeFileSync(path.join(root, 'api/manifest.json'),
    Buffer.from(JSON.stringify({ ...manifest, files, bundle: { ...manifest.bundle, size: zip.length, sha256: sha256(zip) } }, null, 2) + '\n'))
}

async function makeTmp(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kimi-t65-'))
  const real = await fsp.realpath(dir)
  t.after(() => fs.rmSync(real, { recursive: true, force: true }))
  return real
}

function codes(result) {
  return new Set(result.issues.map(issue => issue.code))
}

function cleanEnv(extra = {}) {
  return { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? os.tmpdir(), LANG: 'C.UTF-8', ...extra }
}

function runNode(script, args, env) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, script), ...args], {
    cwd: REPO_ROOT, env: cleanEnv(env), encoding: 'utf8',
  })
}

function runBash(script, args, env) {
  return spawnSync('bash', [path.join(REPO_ROOT, script), ...args], {
    cwd: REPO_ROOT, env: cleanEnv(env), encoding: 'utf8',
  })
}

const fileSnapshot = file => ({ size: fs.statSync(file).size, sha256: sha256(fs.readFileSync(file)) })

// ---------- 适配器：复算成功与定位 ----------

test('recalc: snapshot 布局用封存原件重算报告与四表，并与声明一致', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const { loaded, out } = await live()
  const { source, lookup } = await declaration()
  writeSnapshotPack(root, documentsFor({ source, lookup }))
  const before = fileSnapshot(path.join(root, 'manifest.json'))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })

  assert.equal(result.recalc.required, true)
  assert.equal(result.recalc.status, 'verified')
  assert.equal(result.checks.lookup, true)
  assert.equal(result.issues.filter(issue => issue.code === 'LOOKUP_CROSSCHECK_INVALID').length, 0)
  assert.deepEqual(result.recalc.checks, { converters: true, evidence: true, report: true, outputs: true })
  // 复算身份来自原件与冻结转换器，不来自包内自述。
  assert.equal(result.recalc.decoder.sha256, loaded.decoded.sha256)
  assert.equal(result.recalc.decoder.bytes, undefined)
  assert.equal(result.recalc.counts.captures, SEAL_FACTS.captures)
  assert.equal(result.recalc.counts.rows, SEAL_FACTS.rows)
  assert.equal(result.recalc.counts.accepted, SEAL_FACTS.accepted)
  assert.deepEqual(result.recalc.captures.map(c => c.id), loaded.captures.map(c => c.record.id))
  for (const capture of result.recalc.captures) {
    const record = loaded.captures.find(c => c.record.id === capture.id).record
    assert.deepEqual(capture, { id: record.id, bytes: record.bytes, sha256: record.sha256 })
  }
  assert.equal(result.recalc.evidenceRoot, SEAL_ROOT)
  // 合成包只有空器材表，故整包仍 ineligible；本用例只证明复算与对账本身成立。
  assert.equal(result.status, 'ineligible')
  assert.deepEqual(fileSnapshot(path.join(root, 'manifest.json')), before, '复算不得改写包内文件')
  const stat = await fsp.stat(SEAL_ROOT)
  assert.ok(stat.isDirectory())
  assert.deepEqual(out.lookup._metadata, lookup._metadata)
})

test('recalc: assets 布局同样复算，且不伪称核过 data.zip', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'assets')
  const { source, lookup } = await declaration()
  writeAssetsPack(root, documentsFor({ source, lookup }))
  const result = await verifySnapshotAt({ root, layout: 'assets' })
  assert.equal(result.layout, 'assets')
  assert.equal(result.recalc.status, 'verified')
  assert.equal(result.checks.lookup, true)
  assert.equal(result.checks.bundle, false)
  assert.equal(result.bundle, null)
  assert.equal(result.issues.filter(issue => issue.code === 'LOOKUP_CROSSCHECK_INVALID').length, 0)
})

test('recalc: 缺封存原件时两布局都拒绝且点名 lookup-evidence', async (t) => {
  const tmp = await makeTmp(t)
  const { source, lookup } = await declaration()
  const documents = documentsFor({ source, lookup })
  const snap = path.join(tmp, 'snap')
  const assets = path.join(tmp, 'assets')
  writeSnapshotPack(snap, documents)
  writeAssetsPack(assets, documents)
  const missing = path.join(tmp, 'no-such-seal')
  for (const [root, layout] of [[snap, 'snapshot'], [assets, 'assets']]) {
    const result = await verifySnapshotAt({ root, layout, lookupEvidenceRoot: missing })
    assert.equal(result.recalc.required, true)
    assert.equal(result.recalc.status, 'missing')
    assert.equal(result.checks.lookup, false)
    assert.equal(result.status, 'ineligible')
    assert.ok(result.issues.some(issue => issue.code === 'SOURCE_UNKNOWN' && issue.path === 'lookup-evidence'), layout)
  }
  // 环境变量同序：显式参数优先；只有环境变量时也生效。
  const result = await verifySnapshotAt({ root: snap, layout: 'snapshot' })
  assert.equal(result.recalc.status, 'verified')
  assert.equal(result.recalc.evidenceRoot, SEAL_ROOT)
})

test('recalc: 原件改值（bytes 与清单不符）被拒绝并定位到该原件', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const { source, lookup } = await declaration()
  writeSnapshotPack(root, documentsFor({ source, lookup }))
  const copy = path.join(tmp, 'seal-tampered-body')
  fs.cpSync(SEAL_ROOT, copy, { recursive: true, dereference: true })
  const manifest = JSON.parse(fs.readFileSync(path.join(copy, 'lookup-evidence.json'), 'utf8'))
  const target = manifest.captures.find(row => row.id === 'metatft-003')
  const body = path.join(copy, target.path)
  const bytes = fs.readFileSync(body)
  bytes[bytes.length - 1] ^= 0xff
  // cpSync 继承原件只读权限；只允许改写独立的反例副本。
  assert.notEqual(fs.realpathSync(body), fs.realpathSync(path.join(SEAL_ROOT, target.path)))
  fs.chmodSync(body, 0o600)
  fs.writeFileSync(body, bytes)
  const result = await verifySnapshotAt({ root, layout: 'snapshot', lookupEvidenceRoot: copy })
  assert.equal(result.recalc.status, 'invalid')
  assert.equal(result.checks.lookup, false)
  assert.equal(result.status, 'ineligible')
  assert.ok(result.issues.some(issue => issue.code === 'CONTENT_BINDING_MISMATCH' && issue.path === target.path),
    JSON.stringify(result.issues))
})

test('recalc: 封存清单摘要被改（错误摘要）即拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const { source, lookup } = await declaration()
  writeSnapshotPack(root, documentsFor({ source, lookup }))
  const copy = path.join(tmp, 'seal-wrong-digest')
  fs.mkdirSync(copy, { recursive: true })
  for (const entry of fs.readdirSync(SEAL_ROOT)) {
    if (entry === 'lookup-evidence.json') continue
    fs.cpSync(path.join(SEAL_ROOT, entry), path.join(copy, entry), { recursive: true, dereference: true })
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(SEAL_ROOT, 'lookup-evidence.json'), 'utf8'))
  manifest.captures.find(row => row.id === 'opgg-A01').sha256 = '0'.repeat(64)
  fs.writeFileSync(path.join(copy, 'lookup-evidence.json'), JSON.stringify(manifest))
  const result = await verifySnapshotAt({ root, layout: 'snapshot', lookupEvidenceRoot: copy })
  assert.equal(result.recalc.status, 'invalid')
  assert.ok(result.issues.some(issue => issue.code === 'CONTENT_BINDING_MISMATCH' && issue.path.includes('opgg')), JSON.stringify(result.issues))
})

test('recalc: 声明转换器与实际模块漂移即拒绝（纯核不覆盖此面）', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const { source, lookup } = await declaration({
    mutateSource: value => { value.converters[1].sha256 = 'f'.repeat(64) },
  })
  writeSnapshotPack(root, documentsFor({ source, lookup }))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.recalc.status, 'mismatch')
  assert.equal(result.recalc.checks.converters, false)
  assert.equal(result.recalc.checks.report, true)
  assert.deepEqual(
    result.issues.filter(issue => issue.code === 'LOOKUP_CROSSCHECK_INVALID').map(issue => issue.path),
    ['/eligibility/sources/lookup/converters'])
})

test('recalc: 报告计数被改即拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const { source, lookup } = await declaration({
    mutateSource: value => { value.crossCheck.counts.units.accepted += 1 },
  })
  writeSnapshotPack(root, documentsFor({ source, lookup }))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.recalc.status, 'mismatch')
  assert.equal(result.recalc.checks.report, false)
  assert.ok(result.issues.some(issue => issue.code === 'LOOKUP_CROSSCHECK_INVALID' && issue.path === '/eligibility/sources/lookup/crossCheck'))
})

test('recalc: 声明的 unit/trait 分型被改即拒绝（name[] 映射进入发布门）', async (t) => {
  const { out } = await live()
  // 复算结果本身必须把 traits 观察与 traits 表对上：unit 与 trait 不混表。
  assert.ok(out.qualification.crossCheck.observations.traits.length > 0)
  const traitIds = new Set(out.qualification.crossCheck.observations.traits.map((item) => item.canonicalId))
  for (const row of out.lookup.traits) assert.ok(traitIds.has(row.apiName), row.apiName)
  const { source, lookup } = await declaration({
    mutateSource: (candidate) => { candidate.crossCheck.observations.traits[0].entityKind = 'unit' },
  })
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, documentsFor({ source, lookup }))
  const result = await verifySnapshotAt({ root, layout: 'snapshot', lookupEvidenceRoot: SEAL_ROOT })
  assert.equal(result.recalc.status, 'mismatch')
  assert.equal(result.recalc.checks.report, false)
  assert.equal(result.checks.lookup, false)
  assert.ok(result.recalc.issues.some((issue) => issue.code === 'LOOKUP_CROSSCHECK_INVALID' && issue.path === '/eligibility/sources/lookup/crossCheck'))
})

test('recalc: 实际 lookups 输出与复算不符即拒绝并定位到表', async (t) => {
  const tmp = await makeTmp(t)
  const { source, lookup } = await declaration()
  const documents = documentsFor({ source, lookup })
  documents['api/lookups.json'].data.units[0] = { ...documents['api/lookups.json'].data.units[0], apiName: 'DA_19_NotAnAcceptedUnit' }
  const snap = path.join(tmp, 'snap')
  const assets = path.join(tmp, 'assets')
  writeSnapshotPack(snap, documents)
  writeAssetsPack(assets, documents)
  for (const [root, layout] of [[snap, 'snapshot'], [assets, 'assets']]) {
    const result = await verifySnapshotAt({ root, layout })
    assert.equal(result.recalc.status, 'mismatch')
    assert.equal(result.recalc.checks.outputs, false)
    assert.ok(result.issues.some(issue => issue.code === 'CONTENT_BINDING_MISMATCH' && issue.path === 'api/lookups.json/data/units'), layout)
  }
})

test('recalc: 未声明交叉核对的旧包不被本检查改写', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const { source, lookup } = await declaration()
  writeSnapshotPack(root, documentsFor({ source, lookup, withoutLookupSource: true }))
  const result = await verifySnapshotAt({ root, layout: 'snapshot', lookupEvidenceRoot: path.join(tmp, 'no-such-seal') })
  assert.equal(result.recalc.required, false)
  assert.equal(result.recalc.status, 'not-declared')
  assert.equal(result.checks.lookup, null)
  assert.equal(result.issues.some(issue => issue.path === 'lookup-evidence'), false)
  // 旧包仍按纯核拒绝，不因本检查被洗白，也不被补值成合格。
  assert.equal(result.status, 'ineligible')
  assert.ok(codes(result).has('SOURCE_UNKNOWN'))
})

// ---------- 四个只读入口：同一入口，失败前不产生副作用 ----------

test('verify tool: 两种布局都复算，封存漂移与缺失都以内容问题退出 1', async (t) => {
  const tmp = await makeTmp(t)
  const { source, lookup } = await declaration()
  const documents = documentsFor({ source, lookup })
  const snap = path.join(tmp, 'snap')
  const assets = path.join(tmp, 'assets')
  writeSnapshotPack(snap, documents)
  writeAssetsPack(assets, documents)

  const ok = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', snap], { KIMI_LOOKUP_EVIDENCE_ROOT: SEAL_ROOT })
  assert.equal(ok.status, 1, ok.stderr)
  assert.equal(ok.stderr.includes('LOOKUP_CROSSCHECK_INVALID'), false, ok.stderr)

  const missing = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', snap], {
    KIMI_LOOKUP_EVIDENCE_ROOT: path.join(tmp, 'no-such-seal'),
  })
  assert.equal(missing.status, 1, missing.stderr)
  assert.ok(missing.stderr.includes('SOURCE_UNKNOWN'), missing.stderr)

  const driftedSource = await declaration({ mutateSource: value => { value.converters[0].sha256 = 'e'.repeat(64) } })
  const driftRoot = path.join(tmp, 'assets-drift')
  writeAssetsPack(driftRoot, documentsFor(driftedSource))
  const drifted = runNode('tools/verify_snapshot_readonly.mjs', ['--assets', driftRoot], { KIMI_LOOKUP_EVIDENCE_ROOT: SEAL_ROOT })
  assert.equal(drifted.status, 1, drifted.stderr)
  assert.ok(drifted.stderr.includes('LOOKUP_CROSSCHECK_INVALID'), drifted.stderr)

  // 参数/环境错误仍是 exit 2，不被降级成内容问题。
  const argument = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', path.join(tmp, 'absent')], {})
  assert.equal(argument.status, 2, argument.stderr)
  assert.ok(argument.stderr.includes('无法校验'), argument.stderr)
})

test('prepare_assets: 转换器漂移在创建目标前拒绝，backup/旧 API/current 不动', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const snapRoot = path.join(kimi, 'data/snapshots', VERSION)
  const { source, lookup } = await declaration({ mutateSource: value => { value.converters[1].sha256 = 'd'.repeat(64) } })
  writeSnapshotPack(snapRoot, documentsFor({ source, lookup }))
  fs.symlinkSync(path.join('snapshots', VERSION), path.join(kimi, 'data/current'))
  fs.mkdirSync(path.join(kimi, 'android/assets/api'), { recursive: true })
  fs.writeFileSync(path.join(kimi, 'android/assets/api/marker.json'), '{"marker":true}\n')
  const before = {
    manifest: fileSnapshot(path.join(snapRoot, 'manifest.json')),
    zip: fileSnapshot(path.join(snapRoot, 'data.zip')),
    marker: fileSnapshot(path.join(kimi, 'android/assets/api/marker.json')),
    current: fs.readlinkSync(path.join(kimi, 'data/current')),
  }
  const result = runNode('tools/prepare_assets.mjs', [], {
    KIMI_ROOT: kimi, KIMI_LOOKUP_EVIDENCE_ROOT: SEAL_ROOT,
  })
  assert.notEqual(result.status, 0, result.stdout + result.stderr)
  assert.ok(result.stderr.includes('LOOKUP_CROSSCHECK_INVALID'), result.stderr)
  assert.equal(fs.existsSync(path.join(kimi, 'backup')), false)
  assert.deepEqual(fs.readdirSync(path.join(kimi, 'android/assets/api')), ['marker.json'])
  assert.equal(fs.readlinkSync(path.join(kimi, 'data/current')), before.current)
  assert.deepEqual(fileSnapshot(path.join(snapRoot, 'manifest.json')), before.manifest)
  assert.deepEqual(fileSnapshot(path.join(snapRoot, 'data.zip')), before.zip)
  assert.deepEqual(fileSnapshot(path.join(kimi, 'android/assets/api/marker.json')), before.marker)
})

test('republish: 封存缺失时 dry-run 与 apply 都拒绝，不建目标/不切 current', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const snapRoot = path.join(kimi, 'data/snapshots', VERSION)
  const { source, lookup } = await declaration()
  writeSnapshotPack(snapRoot, documentsFor({ source, lookup }))
  fs.symlinkSync(path.join('snapshots', VERSION), path.join(kimi, 'data/current'))
  const before = { manifest: fileSnapshot(path.join(snapRoot, 'manifest.json')), current: fs.readlinkSync(path.join(kimi, 'data/current')) }
  for (const args of [['--to', NEXT_VERSION], ['--to', NEXT_VERSION, '--apply']]) {
    const result = runNode('tools/republish-snapshot.mjs', args, {
      KIMI_ROOT: kimi, KIMI_LOOKUP_EVIDENCE_ROOT: path.join(tmp, 'no-such-seal'),
    })
    assert.notEqual(result.status, 0, result.stdout + result.stderr)
    assert.ok(result.stderr.includes('SOURCE_UNKNOWN'), result.stderr)
    assert.equal(fs.existsSync(path.join(kimi, 'data/snapshots', NEXT_VERSION)), false)
    assert.equal(fs.readlinkSync(path.join(kimi, 'data/current')), before.current)
    assert.deepEqual(fileSnapshot(path.join(snapRoot, 'manifest.json')), before.manifest)
  }
})

test('android/build.sh: assets 复算失败时在签名素材与构建输出前失败', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const assets = path.join(kimi, 'android/assets')
  const { source, lookup } = await declaration({ mutateLookup: value => { value.items[0] = { ...value.items[0], apiName: 'TFT_Item_NotAccepted' } } })
  writeAssetsPack(assets, documentsFor({ source, lookup }))
  const signingEnv = path.join(tmp, 'signing.env')
  const marker = path.join(tmp, 'signing-sourced.marker')
  fs.writeFileSync(signingEnv, `printf sourced > '${marker}'\n`)
  const result = runBash('android/build.sh', [], {
    KIMI_ROOT: kimi, KIMI_LOOKUP_EVIDENCE_ROOT: SEAL_ROOT, KIMI_SIGNING_ENV: signingEnv, NODE: process.execPath,
  })
  assert.notEqual(result.status, 0, result.stdout + result.stderr)
  assert.ok(result.stderr.includes('CONTENT_BINDING_MISMATCH'), result.stderr)
  assert.equal(fs.existsSync(marker), false, '签名素材不得在资格门前被读取')
  assert.equal(fs.existsSync(path.join(kimi, 'build')), false)
  assert.equal(fs.existsSync(path.join(kimi, 'out')), false)
})

test('旧包未声明交叉核对：本检查不改写不补值，仍按纯核 ineligible', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const documents = documentsFor({ withoutLookupSource: true })
  writeSnapshotPack(root, documents)
  const result = await verifySnapshotAt({ root, layout: 'snapshot', lookupEvidenceRoot: path.join(tmp, 'no-such-seal') })
  assert.equal(result.recalc.required, false)
  assert.equal(result.recalc.status, 'not-declared')
  assert.equal(result.checks.lookup, null)
  assert.equal(result.status, 'ineligible')
  // 本检查既不因缺封存原件加问题，也不把旧包补成合格；真实 PBE 包仍由
  // tests/snapshot-eligibility-tools.test.mjs 的现成用例给出 SOURCE_PBE。
  assert.equal(result.issues.some(issue => issue.path === 'lookup-evidence'), false)
  // 无合格 lookup 来源时纯核点名为未知来源，本检查不额外加码。
  assert.ok(codes(result).has('SOURCE_UNKNOWN'))
})
