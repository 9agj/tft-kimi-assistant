// t34 定向测试：只覆盖 Node 读取适配器与四个入口工具/构建脚本的资格门行为。
// 全部 child_process 执行真实脚本；KIMI_ROOT/ASSETS_ROOT/WORK_ROOT/OUT_ROOT/DATA_ROOT/DIST_ROOT
// 一律显式指向唯一临时目录（创建前已 realpath 核对），不联网、不真实签名、不写生产。
// 完全合格的整包真实正例因缺真实合格正式 S19 lookup 明确未执行；这里只用合成负向夹具
// 验证「不合格一律在目标/旧 API/prune/out/aapt/sign/current 变更前被拒」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { verifySnapshotAt, SnapshotReadError } from '../server/snapshot-validation.mjs'
import { assessSourceEligibility } from '../shared/snapshot-eligibility.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const POLICY = 's19-live-v1'
const VERSION = '20261209T040000-1'
const NEXT_VERSION = '20261209T050000-1'
const CONVERTER = [{ id: 'tft-comps', version: 'v1', sha256: 'b'.repeat(64) }]

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

// 最小 ZIP 写入器（store/deflate + 目录项），只用于构造合成夹具；不依赖外部 zip 工具。
// declaredSize 可单独覆盖中央目录的 uncompSize，用于构造「声明小、实际膨胀」的欺骗条目。
function makeZip(entries, eocdCount = entries.length) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data, method = 0, declaredSize, flags = 0,
    localExtra = Buffer.alloc(0), centralExtra = Buffer.alloc(0), descriptor = 0,
    compressedSuffix = Buffer.alloc(0) } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data)
    const stored = Buffer.concat([method === 8 ? zlib.deflateRawSync(raw) : raw, compressedSuffix])
    const uncompSize = declaredSize ?? raw.length
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(stored.length, 18)
    local.writeUInt32LE(uncompSize, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(localExtra.length, 28)
    const desc = Buffer.alloc(descriptor)
    if (descriptor) {
      local.fill(0, 14, 26)
      const d = descriptor === 16 ? 4 : 0
      if (d) desc.writeUInt32LE(0x08074b50, 0)
      desc.writeUInt32LE(crc, d)
      desc.writeUInt32LE(stored.length, d + 4)
      desc.writeUInt32LE(uncompSize, d + 8)
    }
    locals.push(local, nameBuf, localExtra, stored, desc)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(stored.length, 20)
    central.writeUInt32LE(uncompSize, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    central.writeUInt16LE(centralExtra.length, 30)
    centrals.push(central, nameBuf, centralExtra)
    offset += 30 + nameBuf.length + localExtra.length + stored.length + desc.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(eocdCount, 8)
  eocd.writeUInt16LE(eocdCount, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

function lookupCapture(observed) {
  return {
    id: 'lookup-1',
    sha256: 'a'.repeat(64),
    bytes: 1234,
    capturedAt: '2026-12-09T04:00:00.000Z',
    httpStatus: 200,
    request: {
      method: 'GET',
      url: 'https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100',
      identity: { queue: '1100' },
    },
    observed,
  }
}

function unitsCapture(id, queue) {
  return {
    id,
    sha256: 'c'.repeat(64),
    bytes: 1000,
    capturedAt: '2026-12-09T04:00:00.000Z',
    httpStatus: 200,
    request: {
      method: 'GET',
      url: 'https://api-hc.metatft.com/tft-stat-api/units?queue=1100',
      identity: { queue: '1100' },
    },
    observed: { '/tft_set': 'TFTSet19', '/queue_id': queue, '/results/0/unit': 'DA_19_Ahri' },
  }
}

function lookupSource(mode) {
  const observed = mode === 'unknown'
    ? { '/_metadata/set': 'TFTSet19' }
    : { '/_metadata/set': 'TFTSet19', '/_metadata/patch': 'pbe' }
  return assessSourceEligibility({ family: 'lookup', captures: [lookupCapture(observed)], converterFacts: CONVERTER })
}

function mixedUnitsSource() {
  return assessSourceEligibility({
    family: 'metatft-units',
    captures: [unitsCapture('units-1', 1100), unitsCapture('units-2', 'pbe')],
    converterFacts: CONVERTER,
  })
}

const lookupsDocument = {
  success: true,
  data: {
    _metadata: { set: 'TFTSet19', patch: 'pbe' },
    units: [{ unit: 'DA_19_Ahri' }],
    items: [{ itemName: 'TFT_Item_BlueBuff' }],
    traits: [{ trait: 'TFT19_Arcanist' }],
    augments: [{ augment: 'TFT_Augment_Test' }],
  },
}

// 合成负向包：除 lookup 外没有任何可验证来源，必然 ineligible/partial；用于门禁行为测试。
function makePack({ mode = 'pbe', mixedUnits = false } = {}) {
  const lookup = lookupSource(mode === 'unknown' ? 'unknown' : 'pbe')
  const sources = { lookup }
  const documents = {
    'api/seasons.json': { success: true, data: [{ season: 'S19', queue: 'RANKED_TFT' }] },
    'api/lookups.json': lookupsDocument,
    'api/comps.json': { success: true, data: [] },
    'api/units.json': { success: true, data: [] },
    'api/items.json': { success: true, data: [] },
    'api/augments.json': { success: true, data: [] },
    'api/unitItems.json': { success: true, data: { units: {}, itemNames: {} } },
  }
  const bindings = {
    'api/meta.json': { sourceIds: [] },
    'api/seasons.json': { sourceIds: [] },
    'api/lookups.json': { sourceIds: ['lookup'] },
    'api/comps.json': { sourceIds: [], records: {} },
    'api/units.json': { sourceIds: [], records: {} },
    'api/items.json': { sourceIds: [], records: {} },
    'api/augments.json': { sourceIds: [], records: {} },
    'api/unitItems.json': { sourceIds: [], records: {} },
  }
  if (mixedUnits) {
    sources.units = mixedUnitsSource()
    documents['api/units.json'] = { success: true, data: [{ unit: 'DA_19_Ahri', sourceMeta: { patchRef: 'units' } }] }
    bindings['api/units.json'] = { sourceIds: ['units', 'lookup'], records: { DA_19_Ahri: ['units', 'lookup'] } }
  }
  let eligibility = { schemaVersion: 1, policy: POLICY, status: 'ineligible', coverage: 'partial', sources, bindings }
  if (mode === 'unsupported') eligibility = { ...eligibility, schemaVersion: 2 }
  const metaEligibility = mode === 'missing' ? undefined : eligibility
  documents['api/meta.json'] = {
    set: 'TFTSet19',
    season: 'S19',
    queue: 'RANKED_TFT',
    ...(metaEligibility ? { eligibility: metaEligibility } : {}),
  }
  const manifest = {
    version: VERSION,
    set: 'TFTSet19',
    season: 'S19',
    queue: 'RANKED_TFT',
    fetchedAt: '2026-12-09T04:00:00.000Z',
    sourceUpdated: '2026-12-09T03:00:00.000Z',
    ...(mode === 'missing' ? {} : { eligibility }),
    files: [],
    bundle: { path: `snapshots/${VERSION}/data.zip`, size: 1, sha256: '0'.repeat(64) },
  }
  return { manifest, documents }
}

function writeFile(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, bytes)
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

// 写 snapshot 布局：根下 manifest.json + api/ + data.zip；ZIP 条目与清单同 bytes。
function writeSnapshotPack(root, pack, zipEntries = null) {
  const { entries, files } = packEntries(pack.documents)
  for (const entry of entries) writeFile(path.join(root, entry.name), entry.data)
  const zip = makeZip(zipEntries ?? entries)
  writeFile(path.join(root, 'data.zip'), zip)
  const manifest = {
    ...pack.manifest,
    files,
    bundle: { ...pack.manifest.bundle, size: zip.length, sha256: sha256(zip) },
  }
  writeFile(path.join(root, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n'))
  return { manifest, zip }
}

// B1/B5：只改当前临时快照的 ZIP 与其 bundle 摘要；不改 API bytes/来源资格。
function replaceBundle(root, manifest, zip) {
  fs.writeFileSync(path.join(root, 'data.zip'), zip)
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({
    ...manifest, bundle: { ...manifest.bundle, size: zip.length, sha256: sha256(zip) },
  }, null, 2))
}

// 写 assets 布局：api/manifest.json + api/ 成员；没有 data.zip，也不伪称核对过。
function writeAssetsPack(root, pack) {
  const { entries, files } = packEntries(pack.documents)
  for (const entry of entries) writeFile(path.join(root, entry.name), entry.data)
  const zip = makeZip(entries)
  const manifest = {
    ...pack.manifest,
    files,
    bundle: { ...pack.manifest.bundle, size: zip.length, sha256: sha256(zip) },
  }
  writeFile(path.join(root, 'api/manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n'))
  return { manifest }
}

async function makeTmp(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kimi-t34-'))
  const real = await fsp.realpath(dir)
  t.after(() => fs.rmSync(real, { recursive: true, force: true }))
  return real
}

function cleanEnv(extra = {}) {
  const base = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? os.tmpdir(),
    LANG: 'C.UTF-8',
  }
  return { ...base, ...extra }
}

function runNode(script, args, env) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, script), ...args], {
    cwd: REPO_ROOT,
    env: cleanEnv(env),
    encoding: 'utf8',
  })
}

function runBash(script, args, env) {
  return spawnSync('bash', [path.join(REPO_ROOT, script), ...args], {
    cwd: REPO_ROOT,
    env: cleanEnv(env),
    encoding: 'utf8',
  })
}

function assertRefused(result, needle) {
  const out = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, `expected non-zero exit, got 0\n${out}`)
  assert.ok(out.includes(needle), `expected output to include ${needle}\n${out}`)
}

test('最终 meta 只序列化一次，清单和写入内容绑定相同的 UTF-8 字节', async () => {
  const { encodeSnapshotDocuments } = await import('../server/scrape.mjs')
  const meta = { patch: '19.2', warnings: ['来源校验'], eligibility: { sources: {}, bindings: {} } }
  const doc = new Map([['meta.json', meta]])
  const before = Buffer.from(JSON.stringify(meta))
  const { files, buffers } = encodeSnapshotDocuments(doc)
  meta.warnings.push('后续变化')
  assert.deepEqual(buffers.get('meta.json'), before)
  assert.deepEqual(files, [{ path: 'api/meta.json', size: before.length, sha256: sha256(before) }])
  assert.notEqual(sha256(Buffer.from(JSON.stringify(meta))), files[0].sha256)
})

const fileSnapshot = (file) => ({ size: fs.statSync(file).size, sha256: sha256(fs.readFileSync(file)) })

test('定时发布：损坏 ZIP 或 PBE 候选均不得替换上一份 current', async t => {
  const { publishVerifiedSnapshot } = await import('../server/scrape.mjs')
  const data = await makeTmp(t)
  const old = path.join(data, 'snapshots', 'old')
  await fsp.mkdir(old, { recursive: true })
  await fsp.writeFile(path.join(old, 'marker'), 'unchanged')
  await fsp.symlink('snapshots/old', path.join(data, 'current'))
  const root = path.join(data, 'snapshots', VERSION)
  const { manifest } = writeSnapshotPack(root, makePack())
  for (const code of ['SOURCE_PBE', 'CONTENT_BINDING_MISMATCH']) {
    if (code === 'CONTENT_BINDING_MISMATCH') await fsp.appendFile(path.join(root, 'data.zip'), 'drift')
    await assert.rejects(publishVerifiedSnapshot(data, manifest, path.join(data, 'lookup-evidence')),
      error => error.name === 'EligibilityError' && error.issues.some(issue => issue.code === code
        && (code !== 'CONTENT_BINDING_MISMATCH' || issue.path === 'data.zip')))
    assert.equal(await fsp.readlink(path.join(data, 'current')), 'snapshots/old')
    assert.equal(await fsp.readFile(path.join(data, 'current', 'marker'), 'utf8'), 'unchanged')
    assert.deepEqual((await fsp.readdir(data)).sort(), ['current', 'snapshots'])
  }
})

// ---------- 适配器库 API ----------

test('adapter: snapshot 布局读取同原 bytes 并判定 PBE 不合格', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const pack = makePack()
  const { manifest } = writeSnapshotPack(root, pack)
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.status, 'ineligible')
  assert.equal(result.coverage, 'partial')
  assert.equal(result.version, VERSION)
  assert.equal(result.bundle.checked, true)
  assert.equal(result.bundle.entries, 8)
  assert.equal(result.counts.loaded, 8)
  const codes = new Set(result.issues.map((x) => x.code))
  assert.ok(codes.has('SOURCE_PBE'), `codes: ${[...codes]}`)
  assert.ok(codes.has('SOURCE_UNKNOWN'), `codes: ${[...codes]}`)
  // documents/fileFacts 必须来自与清单相同的 bytes。
  for (const file of manifest.files) {
    assert.equal(result.fileFacts[file.path].size, file.size)
    assert.equal(result.fileFacts[file.path].sha256, file.sha256)
    const onDisk = fs.readFileSync(path.join(root, file.path))
    assert.equal(sha256(onDisk), file.sha256)
    assert.deepEqual(result.documents[file.path], JSON.parse(onDisk.toString('utf8')))
  }
  assert.ok(!result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path !== 'api/lookups.json'))
})

test('adapter: 缺失成员不被算通过', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, makePack())
  fs.rmSync(path.join(root, 'api/units.json'))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.status, 'ineligible')
  assert.equal(result.counts.loaded, 7)
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'api/units.json'))
})

test('adapter: 清单外额外 api 成员被拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, makePack())
  writeFile(path.join(root, 'api/extra.json'), '{"success":true,"data":[]}')
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.status, 'ineligible')
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'api/extra.json'))
})

test('adapter: 文件 SHA 与清单不一致被拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, makePack())
  const file = path.join(root, 'api/units.json')
  const bytes = fs.readFileSync(file)
  bytes[0] ^= 0x01 // 同长度改字节：size 不变，SHA 改变
  fs.writeFileSync(file, bytes)
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.status, 'ineligible')
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'api/units.json'))
  assert.equal(result.documents['api/units.json'], undefined)
})

test('adapter: 清单路径越界不被读取', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, makePack())
  writeFile(path.join(tmp, 'escape.json'), '{"secret":true}')
  const manifestPath = path.join(root, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  manifest.files.push({ path: '../escape.json', size: 14, sha256: 'd'.repeat(64) })
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.status, 'ineligible')
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'manifest/files'))
  assert.equal(result.documents['../escape.json'], undefined)
  assert.equal(result.fileFacts['../escape.json'], undefined)
})

test('adapter: ZIP 条目集合/内容与清单不一致被拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const pack = makePack()
  const { manifest } = writeSnapshotPack(root, pack)
  const { entries } = packEntries(pack.documents)
  // a) 多一个清单外条目：同步改写 bundle 的 size/sha，让失败点落在条目集合而不是 bundle 摘要。
  const extra = [...entries, { name: 'api/extra.json', data: Buffer.from('{"success":true,"data":[]}') }]
  const zipExtra = makeZip(extra)
  fs.writeFileSync(path.join(root, 'data.zip'), zipExtra)
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({
    ...manifest,
    bundle: { ...manifest.bundle, size: zipExtra.length, sha256: sha256(zipExtra) },
  }, null, 2))
  let result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'data.zip/api/extra.json'))
  assert.equal(result.bundle, null)
  assert.equal(result.checks.bundle, false)
  // b) 条目 bytes 与清单 SHA 不一致（长度相同）。
  const tampered = entries.map((entry) => entry.name === 'api/units.json'
    ? { name: entry.name, data: Buffer.concat([Buffer.from([entry.data[0] ^ 1]), entry.data.subarray(1)]) }
    : entry)
  const zipTampered = makeZip(tampered)
  fs.writeFileSync(path.join(root, 'data.zip'), zipTampered)
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({
    ...manifest,
    bundle: { ...manifest.bundle, size: zipTampered.length, sha256: sha256(zipTampered) },
  }, null, 2))
  result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'data.zip/api/units.json'))
  assert.equal(result.bundle, null)
  assert.equal(result.checks.bundle, false)
})

// ---------- bundle 层：真实 Info-ZIP 目录项 / 解压上限 / 版本形状 ----------

test('bundle: Info-ZIP api/ 与 api/comps/ 目录项不计文件数且不误拒', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const pack = makePack()
  const { entries } = packEntries(pack.documents)
  const withDirs = [
    { name: 'api/', data: Buffer.alloc(0) },
    { name: 'api/comps/', data: Buffer.alloc(0) },
    ...entries.map((entry) => (entry.name === 'api/units.json' ? { ...entry, method: 8 } : entry)),
  ]
  const { manifest } = writeSnapshotPack(root, pack, withDirs)
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  // lookup 仍不合格：这里只断言 bundle 层不误拒，不声称整包 eligible。
  assert.equal(result.status, 'ineligible')
  assert.equal(result.bundle.checked, true)
  assert.equal(result.bundle.entries, 8)
  assert.equal(result.counts.loaded, 8)
  assert.ok(!result.issues.some((x) => x.path === 'data.zip/api/' || x.path === 'data.zip/api/comps/'))
  assert.ok(!result.issues.some((x) => x.path === 'data.zip/api/units.json'))
  for (const file of manifest.files) assert.equal(result.fileFacts[file.path].sha256, file.sha256)
})

test('bundle: 目录项存在时清单外文件条目仍被拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const pack = makePack()
  const { entries } = packEntries(pack.documents)
  writeSnapshotPack(root, pack, [
    { name: 'api/', data: Buffer.alloc(0) },
    ...entries,
    { name: 'api/extra.json', data: Buffer.from('{"success":true,"data":[]}') },
  ])
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.status, 'ineligible')
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'data.zip/api/extra.json'))
})

test('bundle: 501 个目录项不虚增文件计数', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const pack = makePack()
  const { entries } = packEntries(pack.documents)
  const dirs = Array.from({ length: 501 }, (_, i) => ({ name: `api/d${String(i).padStart(3, '0')}/`, data: Buffer.alloc(0) }))
  writeSnapshotPack(root, pack, [...dirs, ...entries])
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.bundle.checked, true)
  assert.equal(result.bundle.entries, 8)
  assert.equal(result.counts.loaded, 8)
  assert.ok(!result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'data.zip'))
})

// B1：逐字段变异本地头；中央目录/数据/SHA 均保持原值。
test('bundle B1: 本地头与中央目录逐字段不一致均拒绝', async (t) => {
  for (const field of ['name', 'method', 'flags', 'crc', 'compressed', 'uncompressed', 'extra-overrun']) {
    const tmp = await makeTmp(t)
    const root = path.join(tmp, 'snap')
    const { manifest, zip: original } = writeSnapshotPack(root, makePack())
    const zip = Buffer.from(original)
    if (field === 'name') zip[30 + 4] ^= 1
    if (field === 'method') zip.writeUInt16LE(8, 8)
    if (field === 'flags') zip.writeUInt16LE(0x800, 6)
    if (field === 'crc') zip.writeUInt32LE((zip.readUInt32LE(14) ^ 1) >>> 0, 14)
    if (field === 'compressed') zip.writeUInt32LE(zip.readUInt32LE(18) + 1, 18)
    if (field === 'uncompressed') zip.writeUInt32LE(zip.readUInt32LE(22) + 1, 22)
    if (field === 'extra-overrun') zip.writeUInt16LE(0xffff, 28)
    replaceBundle(root, manifest, zip)
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assert.equal(result.status, 'ineligible', field)
    assert.equal(result.bundle, null, field)
    assert.equal(result.checks.bundle, false, field)
    assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path.startsWith('data.zip/')), field)
  }
})

test('bundle B1: EOCD 磁盘/计数/区域/注释与 ZIP64 哨兵拒绝', async (t) => {
  const cases = [
    ['disk', 4, 1, 'ELIGIBILITY_INVALID'],
    ['cd-disk', 6, 1, 'ELIGIBILITY_INVALID'],
    ['disk-count', 8, 7, 'CONTENT_BINDING_MISMATCH'],
    ['count', 10, 7, 'CONTENT_BINDING_MISMATCH'],
    ['zip64-count', 10, 0xffff, 'ELIGIBILITY_INVALID'],
    ['zip64-disk-count', 8, 0xffff, 'ELIGIBILITY_INVALID'],
    ['comment', 20, 1, 'ELIGIBILITY_INVALID'],
  ]
  for (const [field, offset, value, code] of cases) {
    const tmp = await makeTmp(t)
    const root = path.join(tmp, 'snap')
    const { manifest, zip: original } = writeSnapshotPack(root, makePack())
    const zip = Buffer.from(original)
    zip.writeUInt16LE(value, zip.length - 22 + offset)
    replaceBundle(root, manifest, zip)
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assert.equal(result.bundle, null, field)
    assert.ok(result.issues.some((x) => x.code === code && x.path === 'data.zip'), field)
  }
  for (const offset of [12, 16]) {
    const tmp = await makeTmp(t)
    const root = path.join(tmp, 'snap')
    const { manifest, zip: original } = writeSnapshotPack(root, makePack())
    const zip = Buffer.from(original)
    zip.writeUInt32LE(0xffffffff, zip.length - 22 + offset)
    replaceBundle(root, manifest, zip)
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assert.equal(result.bundle, null)
    assert.ok(result.issues.some((x) => x.code === 'ELIGIBILITY_INVALID' && x.path === 'data.zip'))
  }
})

test('bundle B1: 中央目录范围与本地顺序流集合一致', async (t) => {
  for (const field of ['cd-size', 'cd-tail', 'disk-start', 'encrypted', 'zip64-entry', 'zip64-uncomp', 'zip64-offset', 'zip64-locator', 'same-wrong-crc', 'hidden-local']) {
    const tmp = await makeTmp(t)
    const root = path.join(tmp, 'snap')
    const { manifest, zip: original } = writeSnapshotPack(root, makePack())
    let zip = Buffer.from(original)
    let eocd = zip.length - 22
    let cd = zip.readUInt32LE(eocd + 16)
    if (field === 'cd-size') zip.writeUInt32LE(zip.readUInt32LE(eocd + 12) - 1, eocd + 12)
    if (field === 'cd-tail') {
      zip = Buffer.concat([zip.subarray(0, eocd), Buffer.from([0]), zip.subarray(eocd)])
      eocd += 1
      zip.writeUInt32LE(zip.readUInt32LE(eocd + 12) + 1, eocd + 12)
    }
    if (field === 'disk-start') zip.writeUInt16LE(1, cd + 34)
    if (field === 'encrypted') {
      zip.writeUInt16LE(1, 6)
      zip.writeUInt16LE(1, cd + 8)
    }
    if (field === 'zip64-entry') zip.writeUInt32LE(0xffffffff, cd + 20)
    if (field === 'zip64-uncomp') zip.writeUInt32LE(0xffffffff, cd + 24)
    if (field === 'zip64-offset') zip.writeUInt32LE(0xffffffff, cd + 42)
    if (field === 'zip64-locator') {
      const locator = Buffer.alloc(20)
      locator.writeUInt32LE(0x07064b50, 0)
      zip = Buffer.concat([zip.subarray(0, eocd), locator, zip.subarray(eocd)])
    }
    if (field === 'same-wrong-crc') {
      const wrong = (zip.readUInt32LE(14) ^ 1) >>> 0
      zip.writeUInt32LE(wrong, 14)
      zip.writeUInt32LE(wrong, cd + 16)
    }
    if (field === 'hidden-local') {
      const hidden = makeZip([{ name: 'api/hidden.json', data: Buffer.from('{}') }])
      const hiddenCd = hidden.readUInt32LE(hidden.length - 6)
      zip = Buffer.concat([zip.subarray(0, cd), hidden.subarray(0, hiddenCd), zip.subarray(cd)])
      eocd += hiddenCd
      zip.writeUInt32LE(cd + hiddenCd, eocd + 16)
    }
    replaceBundle(root, manifest, zip)
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assert.equal(result.bundle, null, field)
    assert.equal(result.checks.bundle, false, field)
    const code = ['disk-start', 'encrypted', 'zip64-entry', 'zip64-uncomp', 'zip64-offset', 'zip64-locator'].includes(field) ? 'ELIGIBILITY_INVALID' : 'CONTENT_BINDING_MISMATCH'
    assert.ok(result.issues.some((x) => x.code === code && x.path.startsWith('data.zip')), field)
  }
})

test('bundle B1: 不等长 extra 与 deflate 12/16 字节描述符合法，损坏描述符拒绝', async (t) => {
  // 未解释的测试 extra ID=0xcafe，长度均自洽；本地 6 B、中央 4 B，不应要求相等。
  const localExtra = Buffer.from([0xfe, 0xca, 2, 0, 1, 2])
  const centralExtra = Buffer.from([0xfe, 0xca, 0, 0])
  for (const descriptor of [0, 12, 16]) {
    const tmp = await makeTmp(t)
    const root = path.join(tmp, 'snap')
    const pack = makePack()
    const { entries } = packEntries(pack.documents)
    const modified = entries.map((entry, i) => i === 0 ? {
      ...entry, method: 8, flags: descriptor ? 8 : 0, descriptor, localExtra, centralExtra,
    } : entry)
    const { manifest, zip } = writeSnapshotPack(root, pack, modified)
    let result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assert.equal(result.bundle.checked, true, `descriptor=${descriptor}`)
    assert.equal(result.bundle.entries, 8)
    assert.ok(!result.issues.some((x) => x.path.startsWith('data.zip')))
    if (descriptor) {
      const bad = Buffer.from(zip)
      // 使用中央目录中的压缩后大小定位首条描述符，不用原文长度猜偏移。
      const cd = bad.readUInt32LE(bad.length - 6)
      const firstComp = bad.readUInt32LE(cd + 20)
      const descAt = 30 + bad.readUInt16LE(26) + bad.readUInt16LE(28) + firstComp
      bad[descAt + (descriptor === 16 ? 4 : 0)] ^= 1
      replaceBundle(root, manifest, bad)
      result = await verifySnapshotAt({ root, layout: 'snapshot' })
      assert.equal(result.bundle, null)
      assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path.startsWith('data.zip/')))
    }
  }
})

test('bundle B1: 目录本地名称、加密位、描述符缺失及 deflate 尾随输入拒绝', async (t) => {
  for (const field of ['directory-name', 'strong-encryption', 'masked-header', 'store-descriptor', 'missing-descriptor', 'deflate-tail']) {
    const tmp = await makeTmp(t)
    const root = path.join(tmp, 'snap')
    const pack = makePack()
    const { entries } = packEntries(pack.documents)
    const modified = entries.map((entry, i) => i === 0 ? {
      ...entry,
      ...(field === 'strong-encryption' ? { flags: 0x40 } : {}),
      ...(field === 'masked-header' ? { flags: 0x2000 } : {}),
      ...(field === 'store-descriptor' ? { flags: 8, descriptor: 12 } : {}),
      ...(field === 'missing-descriptor' ? { method: 8, flags: 8 } : {}),
      ...(field === 'deflate-tail' ? { method: 8, compressedSuffix: Buffer.from([1, 2, 3]) } : {}),
    } : entry)
    if (field === 'directory-name') modified.unshift({ name: 'api/', data: Buffer.alloc(0) })
    const { manifest, zip: original } = writeSnapshotPack(root, pack, modified)
    const zip = Buffer.from(original)
    if (field === 'directory-name') zip[33] = 0x21
    replaceBundle(root, manifest, zip)
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assert.equal(result.bundle, null, field)
    const code = ['strong-encryption', 'masked-header', 'store-descriptor'].includes(field)
      ? 'ELIGIBILITY_INVALID' : 'CONTENT_BINDING_MISMATCH'
    assert.ok(result.issues.some((x) => x.code === code && x.path.startsWith('data.zip/')), field)
  }
})

test('bundle B1: classic65534保留，超过65535条目时回卷计数拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const pack = makePack()
  const { entries } = packEntries(pack.documents)
  const { manifest } = writeSnapshotPack(root, pack)
  const dirs = Array.from({ length: 65536 }, (_, i) => ({ name: `api/d${i}/`, data: Buffer.alloc(0) }))
  replaceBundle(root, manifest, makeZip([...dirs.slice(0, 65534 - entries.length), ...entries]))
  const classic = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(classic.bundle.checked, true)
  assert.equal(classic.bundle.entries, 8)
  const all = [...dirs, ...entries]
  // 特意生成非标准回卷值，不把65544误当8；合规ZIP64仍由既有哨兵用例明确拒绝。
  const zip = makeZip(all, all.length & 0xffff)
  replaceBundle(root, manifest, zip)
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.bundle, null)
  assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'data.zip'))
})

test('bundle B1: 中央条目可重排、EOCD合法注释保持可核对', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const { manifest, zip } = writeSnapshotPack(root, makePack())
  const eocd = zip.length - 22
  const cd = zip.readUInt32LE(eocd + 16)
  const records = []
  for (let at = cd; at < eocd;) {
    const end = at + 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    records.push(zip.subarray(at, end))
    at = end
  }
  const comment = Buffer.from('comment PK\x05\x06 not a new EOCD')
  const endRecord = Buffer.from(zip.subarray(eocd))
  endRecord.writeUInt16LE(comment.length, 20)
  replaceBundle(root, manifest, Buffer.concat([zip.subarray(0, cd), ...records.reverse(), endRecord, comment]))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.bundle.checked, true)
  assert.equal(result.bundle.entries, 8)
  assert.ok(!result.issues.some((x) => x.path.startsWith('data.zip')))
})

test('bundle: 声明小、实际膨胀的 deflate 条目在解压调用处有界', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const pack = makePack()
  const { entries, files } = packEntries(pack.documents)
  const units = files.find((file) => file.path === 'api/units.json')
  const lying = entries.map((entry) => (entry.name === 'api/units.json'
    ? { name: entry.name, data: Buffer.alloc(1024 * 1024, 0x20), method: 8, declaredSize: units.size }
    : entry))
  writeSnapshotPack(root, pack, lying)
  const original = zlib.inflateRawSync
  let seen = null
  zlib.inflateRawSync = function (buffer, options) {
    if (options && options.maxOutputLength) seen = options.maxOutputLength
    return original.call(this, buffer, options)
  }
  try {
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assert.equal(result.status, 'ineligible')
    assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'data.zip/api/units.json'))
    assert.equal(seen, units.size, '解压输出上限必须等于清单声明大小')
  } finally {
    zlib.inflateRawSync = original
  }
})

test('version: snapshot/assets 两布局按原生形状拒非法版本，合法边界保持', async (t) => {
  const tmp = await makeTmp(t)
  const bad = 'bad version!'
  const badPack = makePack()
  badPack.manifest = { ...badPack.manifest, version: bad, bundle: { ...badPack.manifest.bundle, path: `snapshots/${bad}/data.zip` } }
  const snap = path.join(tmp, 'snap')
  writeSnapshotPack(snap, badPack)
  const snapResult = await verifySnapshotAt({ root: snap, layout: 'snapshot' })
  assert.equal(snapResult.status, 'ineligible')
  assert.ok(snapResult.issues.some((x) => x.code === 'ELIGIBILITY_INVALID' && x.path === 'manifest/version'))
  assert.equal(snapResult.bundle, null)
  const assets = path.join(tmp, 'assets')
  writeAssetsPack(assets, badPack)
  const assetsResult = await verifySnapshotAt({ root: assets, layout: 'assets' })
  assert.equal(assetsResult.status, 'ineligible')
  assert.ok(assetsResult.issues.some((x) => x.code === 'ELIGIBILITY_INVALID' && x.path === 'manifest/version'))

  // 原生形状 [A-Za-z0-9-]{1,80}：80 字符仍合法，81 字符被拒。
  const okVersion = 'a'.repeat(80)
  const okPack = makePack()
  okPack.manifest = { ...okPack.manifest, version: okVersion, bundle: { ...okPack.manifest.bundle, path: `snapshots/${okVersion}/data.zip` } }
  const okRoot = path.join(tmp, 'ok')
  writeSnapshotPack(okRoot, okPack)
  const okResult = await verifySnapshotAt({ root: okRoot, layout: 'snapshot' })
  assert.ok(!okResult.issues.some((x) => x.path === 'manifest/version'))

  const longVersion = 'a'.repeat(81)
  const longPack = makePack()
  longPack.manifest = { ...longPack.manifest, version: longVersion, bundle: { ...longPack.manifest.bundle, path: `snapshots/${longVersion}/data.zip` } }
  const longRoot = path.join(tmp, 'long')
  writeSnapshotPack(longRoot, longPack)
  const longResult = await verifySnapshotAt({ root: longRoot, layout: 'snapshot' })
  assert.ok(longResult.issues.some((x) => x.code === 'ELIGIBILITY_INVALID' && x.path === 'manifest/version'))
})

test('adapter: assets 布局读 api/manifest.json 且不伪称核对 data.zip', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'assets')
  writeAssetsPack(root, makePack())
  assert.ok(!fs.existsSync(path.join(root, 'data.zip')))
  const result = await verifySnapshotAt({ root, layout: 'assets' })
  assert.equal(result.status, 'ineligible')
  assert.equal(result.bundle, null)
  assert.equal(result.checks.bundle, false)
  assert.equal(result.counts.loaded, 8)
  assert.ok(!result.issues.some((x) => String(x.path ?? '').includes('data.zip')))
  assert.ok(result.issues.some((x) => x.code === 'SOURCE_PBE'))
})

test('adapter: unsupported/missing 资格被拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const unsupportedRoot = path.join(tmp, 'unsupported')
  writeSnapshotPack(unsupportedRoot, makePack({ mode: 'unsupported' }))
  const unsupported = await verifySnapshotAt({ root: unsupportedRoot, layout: 'snapshot' })
  assert.equal(unsupported.status, 'ineligible')
  assert.ok(unsupported.issues.some((x) => x.code === 'ELIGIBILITY_SCHEMA_UNSUPPORTED'))
  const missingRoot = path.join(tmp, 'missing')
  writeSnapshotPack(missingRoot, makePack({ mode: 'missing' }))
  const missing = await verifySnapshotAt({ root: missingRoot, layout: 'snapshot' })
  assert.equal(missing.status, 'ineligible')
  assert.ok(missing.issues.some((x) => x.code === 'ELIGIBILITY_MISSING'))
})

test('adapter: 根/manifest 环境错误抛 SnapshotReadError', async (t) => {
  const tmp = await makeTmp(t)
  await assert.rejects(verifySnapshotAt({ root: path.join(tmp, 'nope'), layout: 'snapshot' }),
    (error) => error instanceof SnapshotReadError && error.code === 'ROOT_NOT_FOUND')
  const empty = path.join(tmp, 'empty')
  fs.mkdirSync(empty)
  await assert.rejects(verifySnapshotAt({ root: empty, layout: 'snapshot' }),
    (error) => error instanceof SnapshotReadError && error.code === 'MANIFEST_UNREADABLE')
  writeFile(path.join(empty, 'manifest.json'), '{not json')
  await assert.rejects(verifySnapshotAt({ root: empty, layout: 'snapshot' }),
    (error) => error instanceof SnapshotReadError && error.code === 'MANIFEST_INVALID_JSON')
  await assert.rejects(verifySnapshotAt({ root: empty, layout: 'bogus' }),
    (error) => error instanceof SnapshotReadError && error.code === 'ARGUMENT')
})

test('adapter: mixed PBE+正式证据被拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, makePack({ mixedUnits: true }))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  assert.equal(result.status, 'ineligible')
  const codes = new Set(result.issues.map((x) => x.code))
  assert.ok(codes.has('SOURCE_MIXED'), `codes: ${[...codes]}`)
  assert.ok(codes.has('SOURCE_PBE'))
})

// ---------- verify_snapshot_readonly 工具 ----------

test('verify tool: snapshot 布局 exit1，输出原始 issues 与准确计数', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, makePack())
  const result = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', root], { KIMI_ROOT: tmp })
  assert.equal(result.status, 1, result.stderr)
  assert.ok(result.stderr.includes('校验失败'))
  assert.ok(result.stdout.includes('原始资格 issues'))
  assert.ok(result.stdout.includes('SOURCE_PBE'))
  assert.ok(result.stdout.includes('manifest 8 条 / 已核 8 条 / 实际 api 成员 8 个'))
  assert.ok(result.stdout.includes('8 个条目与清单一致'))
})

test('verify tool B5: ZIP 多/缺/错均不显示一致，exit1/quiet 不变', async (t) => {
  for (const mode of ['extra', 'missing', 'content']) {
    const tmp = await makeTmp(t)
    const root = path.join(tmp, 'snap')
    const pack = makePack()
    const { manifest } = writeSnapshotPack(root, pack)
    const { entries } = packEntries(pack.documents)
    const badEntries = mode === 'extra' ? [...entries, { name: 'api/extra.json', data: Buffer.from('{}') }]
      : mode === 'missing' ? entries.slice(1)
      : entries.map((entry, i) => i === 0
        ? { ...entry, data: Buffer.concat([Buffer.from([entry.data[0] ^ 1]), entry.data.subarray(1)]) }
        : entry)
    replaceBundle(root, manifest, makeZip(badEntries))
    const inspected = await verifySnapshotAt({ root, layout: 'snapshot' })
    const normal = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', root], { KIMI_ROOT: tmp })
    assert.equal(normal.status, 1, mode)
    assert.ok(normal.stdout.includes('ZIP       未通过核对'), mode)
    assert.ok(!normal.stdout.includes('个条目与清单一致'), mode)
    assert.ok(normal.stdout.includes('CONTENT_BINDING_MISMATCH'), mode)
    assert.equal(inspected.bundle, null, mode)
    assert.equal(inspected.checks.bundle, false, mode)
    const quiet = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', root, '--quiet'], { KIMI_ROOT: tmp })
    assert.equal(quiet.status, 1, mode)
    assert.equal(quiet.stdout, '', mode)
    assert.ok(quiet.stderr.includes('问题码：'), mode)
    assert.ok(!quiet.stderr.includes('原始资格 issues'), mode)
  }
})

test('verify tool: --quiet 只输出结论', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  writeSnapshotPack(root, makePack())
  const result = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', root, '--quiet'], { KIMI_ROOT: tmp })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.ok(result.stderr.includes('问题码：'))
  assert.ok(!result.stderr.includes('原始资格 issues'))
})

test('verify tool: assets 布局 exit1 且明确不核 data.zip', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'assets')
  writeAssetsPack(root, makePack())
  const result = runNode('tools/verify_snapshot_readonly.mjs', ['--assets', root], { KIMI_ROOT: tmp })
  assert.equal(result.status, 1, result.stderr)
  assert.ok(result.stdout.includes('assets 布局不含 data.zip'))
})

test('verify tool: 参数冲突/目录缺失 exit2', async (t) => {
  const tmp = await makeTmp(t)
  const conflict = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', 'x', '--assets', 'y'], { KIMI_ROOT: tmp })
  assert.equal(conflict.status, 2)
  assert.ok(conflict.stderr.includes('参数错误'))
  const missing = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', path.join(tmp, 'nope')], { KIMI_ROOT: tmp })
  assert.equal(missing.status, 2)
  assert.ok(missing.stderr.includes('无法校验'))
})

// ---------- prepare_assets 两路径 ----------

test('prepare_assets 默认路径：源不合格时 backup/旧 API/current 全部不变', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const snapRoot = path.join(kimi, 'data/snapshots', VERSION)
  writeSnapshotPack(snapRoot, makePack())
  fs.symlinkSync(path.join('snapshots', VERSION), path.join(kimi, 'data/current'))
  writeFile(path.join(kimi, 'android/assets/api/marker.json'), '{"marker":true}\n')
  const before = {
    manifest: fileSnapshot(path.join(snapRoot, 'manifest.json')),
    zip: fileSnapshot(path.join(snapRoot, 'data.zip')),
    units: fileSnapshot(path.join(snapRoot, 'api/units.json')),
    marker: fileSnapshot(path.join(kimi, 'android/assets/api/marker.json')),
    current: fs.readlinkSync(path.join(kimi, 'data/current')),
  }
  const result = runNode('tools/prepare_assets.mjs', [], { KIMI_ROOT: kimi })
  assertRefused(result, 'data/current 快照 资格校验未通过')
  assert.ok(result.stderr.includes('SOURCE_PBE'))
  assert.equal(fs.existsSync(path.join(kimi, 'backup')), false)
  assert.deepEqual(fs.readdirSync(path.join(kimi, 'android/assets/api')), ['marker.json'])
  assert.equal(fs.readlinkSync(path.join(kimi, 'data/current')), before.current)
  assert.deepEqual(fileSnapshot(path.join(snapRoot, 'manifest.json')), before.manifest)
  assert.deepEqual(fileSnapshot(path.join(snapRoot, 'data.zip')), before.zip)
  assert.deepEqual(fileSnapshot(path.join(snapRoot, 'api/units.json')), before.units)
  assert.deepEqual(fileSnapshot(path.join(kimi, 'android/assets/api/marker.json')), before.marker)
})

test('prepare_assets 隔离路径：创建目标前拒绝', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const snapRoot = path.join(kimi, 'data/snapshots', VERSION)
  writeSnapshotPack(snapRoot, makePack())
  fs.mkdirSync(path.join(kimi, 'android/assets'), { recursive: true })
  const dist = path.join(tmp, 'dist')
  fs.mkdirSync(dist)
  const out = path.join(tmp, 'out')
  fs.mkdirSync(out)
  const target = path.join(out, 'assets')
  const before = fileSnapshot(path.join(snapRoot, 'manifest.json'))
  const result = runNode('tools/prepare_assets.mjs', [], {
    KIMI_ROOT: kimi,
    ASSETS_ROOT: target,
    DATA_ROOT: snapRoot,
    DIST_ROOT: dist,
  })
  assertRefused(result, 'DATA_ROOT 快照 资格校验未通过')
  assert.equal(fs.existsSync(target), false)
  assert.deepEqual(fileSnapshot(path.join(snapRoot, 'manifest.json')), before)
})

// ---------- republish ----------

test('republish：dry-run 与 apply 都拒洗白，且不写目标/不切 current', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const snapRoot = path.join(kimi, 'data/snapshots', VERSION)
  writeSnapshotPack(snapRoot, makePack())
  fs.symlinkSync(path.join('snapshots', VERSION), path.join(kimi, 'data/current'))
  const before = {
    manifest: fileSnapshot(path.join(snapRoot, 'manifest.json')),
    zip: fileSnapshot(path.join(snapRoot, 'data.zip')),
    current: fs.readlinkSync(path.join(kimi, 'data/current')),
  }
  for (const args of [['--to', NEXT_VERSION], ['--to', NEXT_VERSION, '--apply']]) {
    const result = runNode('tools/republish-snapshot.mjs', args, { KIMI_ROOT: kimi })
    assertRefused(result, '拒绝重发')
    assert.ok(result.stderr.includes('SOURCE_PBE'))
    assert.equal(fs.existsSync(path.join(kimi, 'data/snapshots', NEXT_VERSION)), false)
    assert.equal(fs.readlinkSync(path.join(kimi, 'data/current')), before.current)
    assert.deepEqual(fileSnapshot(path.join(snapRoot, 'manifest.json')), before.manifest)
    assert.deepEqual(fileSnapshot(path.join(snapRoot, 'data.zip')), before.zip)
  }
})

test('republish：版本不严格更大/源 version 不一致被拒', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const snapRoot = path.join(kimi, 'data/snapshots', VERSION)
  writeSnapshotPack(snapRoot, makePack())
  fs.symlinkSync(path.join('snapshots', VERSION), path.join(kimi, 'data/current'))
  const older = runNode('tools/republish-snapshot.mjs', ['--to', '20261209T030000-1'], { KIMI_ROOT: kimi })
  assert.equal(older.status, 2)
  assert.ok(older.stderr.includes('必须严格大于'))
  // 目录名与 manifest.version 不一致：严格核实际源后拒绝。
  const wrongDir = path.join(kimi, 'data/snapshots', '20261209T030000-9')
  writeSnapshotPack(wrongDir, makePack())
  const mismatch = runNode('tools/republish-snapshot.mjs', ['--from', '20261209T030000-9', '--to', NEXT_VERSION], { KIMI_ROOT: kimi })
  assert.equal(mismatch.status, 2)
  assert.ok(mismatch.stderr.includes('不一致'))
})

// ---------- android/build.sh ----------

test('android/build.sh：ASSETS 不合格时在签名素材/构建输出前失败', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  const assets = path.join(kimi, 'android/assets')
  writeAssetsPack(assets, makePack())
  const signingEnv = path.join(tmp, 'signing.env')
  const marker = path.join(tmp, 'signing-sourced.marker')
  fs.writeFileSync(signingEnv, `printf sourced > '${marker}'\n`)
  const result = runBash('android/build.sh', [], {
    KIMI_ROOT: kimi,
    KIMI_SIGNING_ENV: signingEnv,
    NODE: process.execPath,
  })
  assertRefused(result, 'ASSETS_ROOT 资格校验未通过')
  assert.ok(result.stderr.includes('SOURCE_PBE'))
  assert.equal(fs.existsSync(marker), false, '签名素材不得在资格门前被读取')
  assert.equal(fs.existsSync(path.join(kimi, 'build')), false)
  assert.equal(fs.existsSync(path.join(kimi, 'out')), false)
})

test('android/build.sh：资源目录缺失直接失败', async (t) => {
  const tmp = await makeTmp(t)
  const kimi = path.join(tmp, 'kimi')
  fs.mkdirSync(kimi, { recursive: true })
  const result = runBash('android/build.sh', [], { KIMI_ROOT: kimi })
  assert.equal(result.status, 1)
  assert.ok(result.stderr.includes('资源目录缺失'))
})

// ---------- t53 B2/B3/B4：15 个独立顶层回归（负向资格夹具不改为 eligible） ----------
const LIMIT_MIB = 1024 * 1024

function rewriteTestManifest(root, layout, manifest) {
  const file = path.join(root, layout === 'assets' ? 'api/manifest.json' : 'manifest.json')
  writeFile(file, JSON.stringify(manifest))
  return file
}

function plainAssets(root, sizes, { wrongSha = false } = {}) {
  const files = sizes.map((size, i) => {
    const p = `api/a${String(i).padStart(4, '0')}.json`
    const bytes = Buffer.alloc(size, 0x20)
    bytes.write('{}')
    writeFile(path.join(root, p), bytes)
    return { path: p, size, sha256: wrongSha ? '0'.repeat(64) : sha256(bytes) }
  })
  // 普通 JSON 子域，不提供来源/lookup 证明；整体必须仍不合格。
  const manifest = { version: VERSION, files }
  rewriteTestManifest(root, 'assets', manifest)
  return manifest
}

function paddedManifest(root, layout, size) {
  const initial = Buffer.from(JSON.stringify({ version: VERSION, files: [], padding: '' }))
  assert.ok(initial.length <= size)
  const value = { version: VERSION, files: [], padding: ' '.repeat(size - initial.length) }
  const bytes = Buffer.from(JSON.stringify(value))
  assert.equal(bytes.length, size)
  const file = path.join(root, layout === 'assets' ? 'api/manifest.json' : 'manifest.json')
  writeFile(file, bytes)
  return file
}

// 仅观察真实文件读；statSizes 只错开 stat 与已存在的真实 bytes，不伪造读取结果。
function observeTestIo(t, statSizes = new Map()) {
  const reads = []
  const closes = []
  const opens = []
  const parses = []
  const originalOpen = fsp.open.bind(fsp)
  const originalReadFile = fsp.readFile.bind(fsp)
  const originalStat = fsp.stat.bind(fsp)
  const originalParse = JSON.parse
  t.mock.method(fsp, 'stat', async (file, ...args) => {
    const result = await originalStat(file, ...args)
    const size = statSizes.get(String(file))
    return size === undefined ? result : new Proxy(result, {
      get(target, key) {
        if (key === 'size') return size
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  })
  t.mock.method(fsp, 'readFile', async (file, ...args) => {
    const bytes = await originalReadFile(file, ...args)
    reads.push({ file: String(file), kind: 'readFile', requested: null, bytesRead: Buffer.byteLength(bytes) })
    return bytes
  })
  t.mock.method(fsp, 'open', async (file, ...args) => {
    const handle = await originalOpen(file, ...args)
    opens.push(String(file))
    return new Proxy(handle, {
      get(target, key) {
        if (key === 'read') return async (...readArgs) => {
          const result = await target.read(...readArgs)
          reads.push({ file: String(file), kind: 'handle', requested: readArgs[2], bytesRead: result.bytesRead })
          return result
        }
        if (key === 'close') return async () => { await target.close(); closes.push(String(file)) }
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  })
  t.mock.method(JSON, 'parse', (text, ...args) => {
    parses.push({ length: Buffer.byteLength(String(text)), padding: String(text).includes('"padding":') })
    return originalParse(text, ...args)
  })
  return { reads, opens, closes, parses }
}

function readSummary(io, file) {
  const reads = io.reads.filter((x) => x.file === file)
  return {
    file, calls: reads.length, bytesRead: reads.reduce((n, x) => n + x.bytesRead, 0),
    maxRequest: Math.max(0, ...reads.map((x) => x.requested ?? x.bytesRead)),
    handleCalls: reads.filter((x) => x.kind === 'handle').length,
    openCount: io.opens.filter((x) => x === file).length,
    closeCount: io.closes.filter((x) => x === file).length,
  }
}

function assertNoDataReads(io, manifestFile) {
  assert.deepEqual(io.reads.filter((x) => x.file !== manifestFile), [], '不应读取任何数据文件/ZIP 内容')
}

function testTreeState(root) {
  const state = []
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name)
      const rel = path.relative(root, file)
      const stat = fs.lstatSync(file)
      if (stat.isSymbolicLink()) state.push({ path: rel, link: fs.readlinkSync(file) })
      else if (stat.isDirectory()) { state.push({ path: rel, directory: true }); walk(file) }
      else state.push({ path: rel, ...fileSnapshot(file) })
    }
  }
  walk(root)
  return state
}

let observedChildSequence = 0
function runObservedNode(tmp, script, args, env) {
  const id = observedChildSequence++
  const hook = path.join(tmp, `io-observer-${id}.mjs`)
  const trace = path.join(tmp, `io-trace-${id}.json`)
  // child hook 只观测真实 fs 读，不替换 verifier/JSON/复制行为或资格结果。
  writeFile(hook, `import fs from 'node:fs'; import fsp from 'node:fs/promises';
const events=[];
const sync=fs.readFileSync.bind(fs), write=fs.writeFileSync.bind(fs);
const read=fsp.readFile.bind(fsp), open=fsp.open.bind(fsp);
fs.readFileSync=function(file,...args){const result=sync(file,...args);events.push({kind:'sync',file:String(file),bytesRead:Buffer.byteLength(result)});return result};
fsp.readFile=async function(file,...args){const result=await read(file,...args);events.push({kind:'readFile',file:String(file),bytesRead:Buffer.byteLength(result)});return result};
fsp.open=async function(file,...args){const handle=await open(file,...args);return new Proxy(handle,{get(target,key){if(key==='read')return async(...a)=>{const r=await target.read(...a);events.push({kind:'handle',file:String(file),requested:a[2],bytesRead:r.bytesRead});return r};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value}})};
process.on('exit',()=>write(process.env.T53_IO_TRACE,JSON.stringify(events)));
`)
  const result = spawnSync(process.execPath, ['--import', hook, path.join(REPO_ROOT, script), ...args], {
    cwd: REPO_ROOT, env: cleanEnv({ ...env, T53_IO_TRACE: trace }), encoding: 'utf8',
  })
  assert.equal(result.error, undefined)
  assert.ok(fs.existsSync(trace), `child observer 未写回：${result.stderr}`)
  return { ...result, reads: JSON.parse(fs.readFileSync(trace, 'utf8')) }
}

function republishFixture(root, version, { current = null, manifestVersion = version } = {}) {
  const pack = makePack()
  pack.manifest = {
    ...pack.manifest, version: manifestVersion,
    bundle: { ...pack.manifest.bundle, path: `snapshots/${manifestVersion}/data.zip` },
  }
  const source = path.join(root, 'data/snapshots', version)
  writeSnapshotPack(source, pack)
  if (current !== null) fs.symlinkSync(path.join('snapshots', current), path.join(root, 'data/current'))
  return source
}

function assertRepublishExit(result, expected) {
  assert.equal(result.status, expected, `${result.stdout}\n${result.stderr}`)
  if (expected === 1) assert.ok(result.stderr.includes('拒绝重发'), result.stderr)
  assert.equal(result.stdout, '', '负向测试不可产生发布计划或成功输出')
}

test('t53 B2 assets 500 数据成员与末位控制清单', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'assets')
  plainAssets(root, Array(500).fill(2))
  const original = fsp.readdir.bind(fsp)
  let last = null
  t.mock.method(fsp, 'readdir', async (dir, options) => {
    const entries = await original(dir, options)
    if (String(dir) !== path.join(root, 'api')) return entries
    const reordered = [...entries.filter((x) => x.name !== 'manifest.json'), ...entries.filter((x) => x.name === 'manifest.json')]
    last = reordered.at(-1).name
    assert.equal(reordered.length, 501)
    return reordered
  })
  const result = await verifySnapshotAt({ root, layout: 'assets' })
  assert.equal(last, 'manifest.json')
  assert.equal(result.counts.members, 500)
  assert.equal(result.counts.loaded, 500)
  assert.ok(!result.issues.some((x) => x.code === 'ELIGIBILITY_INVALID' && x.path === 'api'))
  assert.equal(result.status, 'ineligible')
  assert.ok(result.issues.some((x) => x.code === 'ELIGIBILITY_MISSING'))
})

test('t53 B2 501 真数据仍拒绝', async (t) => {
  for (const count of [500, 501]) await t.test(`${count} 真实数据`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'assets')
    plainAssets(root, Array(count).fill(2))
    const result = await verifySnapshotAt({ root, layout: 'assets' })
    assert.equal(result.status, 'ineligible')
    assert.equal(result.counts.members, count)
    const countIssue = result.issues.some((x) => x.code === 'ELIGIBILITY_INVALID' && ['api', 'manifest/files'].includes(x.path))
    assert.equal(countIssue, count === 501)
    if (count === 500) assert.equal(result.counts.loaded, 500)
    else assert.equal(result.checks.files, false)
  })
})

test('t53 B2 豁免仅限 assets 控制路径', async (t) => {
  for (const layout of ['snapshot', 'assets']) await t.test(layout, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, layout)
    if (layout === 'snapshot') writeSnapshotPack(root, makePack())
    else writeAssetsPack(root, makePack())
    const extra = layout === 'snapshot' ? 'api/manifest.json' : 'api/comps/manifest.json'
    writeFile(path.join(root, extra), '{}')
    const result = await verifySnapshotAt({ root, layout })
    assert.equal(result.counts.members, 9)
    assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === extra))
    assert.equal(result.status, 'ineligible')
  })
})

test('t53 B3 manifest 1MiB 含边界与已知超限', async (t) => {
  for (const layout of ['snapshot', 'assets']) for (const size of [LIMIT_MIB, LIMIT_MIB + 1, 4 * LIMIT_MIB + 1]) {
    await t.test(`${layout}/${size}`, async (s) => {
      const tmp = await makeTmp(s)
      const root = path.join(tmp, layout)
      const file = paddedManifest(root, layout, size)
      const io = observeTestIo(s)
      const result = await verifySnapshotAt({ root, layout })
      const observed = readSummary(io, file)
      s.diagnostic(JSON.stringify(observed))
      assert.equal(result.status, 'ineligible')
      assert.equal(result.coverage, 'partial')
      if (size === LIMIT_MIB) {
        assert.notEqual(result.manifest, null)
        assert.equal(result.checks.manifest, true)
        assert.equal(observed.bytesRead, LIMIT_MIB)
        assert.ok(io.parses.some((x) => x.padding))
        assert.ok(!result.issues.some((x) => x.path === (layout === 'assets' ? 'api/manifest.json' : 'manifest.json')))
      } else {
        assert.equal(result.manifest, null)
        assert.equal(result.checks.manifest, false)
        assert.equal(observed.calls, 0)
        assert.equal(observed.openCount, 0)
        assert.equal(io.parses.length, 0)
        assert.equal(result.counts.declared, null)
        assert.equal(result.counts.members, null)
        assert.ok(result.issues.some((x) => x.code === 'ELIGIBILITY_INVALID' && x.path === (layout === 'assets' ? 'api/manifest.json' : 'manifest.json')))
      }
    })
  }
})

test('t53 B3 stat 后增长仍有界', async (t) => {
  const tmp = await makeTmp(t)
  const root = path.join(tmp, 'snap')
  const file = paddedManifest(root, 'snapshot', LIMIT_MIB + 50000)
  const io = observeTestIo(t, new Map([[file, LIMIT_MIB]]))
  const result = await verifySnapshotAt({ root, layout: 'snapshot' })
  const observed = readSummary(io, file)
  t.diagnostic(JSON.stringify(observed))
  assert.equal(result.manifest, null)
  assert.equal(result.status, 'ineligible')
  assert.equal(result.core, null)
  assert.ok(observed.handleCalls > 0)
  assert.ok(observed.maxRequest <= 16384)
  assert.equal(observed.bytesRead, LIMIT_MIB + 1)
  assert.equal(observed.openCount, observed.closeCount)
  assert.equal(io.parses.length, 0)
  assertNoDataReads(io, file)
})

test('t53 B3 数量与 entry 声明在读前拒绝', async (t) => {
  const invalid = [
    ['501声明', (files) => Array.from({ length: 501 }, (_, i) => ({ ...files[0], path: `api/x${i}.json` })), 'ELIGIBILITY_INVALID'],
    ['entry超20MiB', (files) => [{ ...files[0], size: 20 * LIMIT_MIB + 1 }], 'CONTENT_BINDING_MISMATCH'],
    ['entry零', (files) => [{ ...files[0], size: 0 }], 'CONTENT_BINDING_MISMATCH'],
    ['entry负', (files) => [{ ...files[0], size: -1 }], 'CONTENT_BINDING_MISMATCH'],
    ['entry非safe', (files) => [{ ...files[0], size: Number.MAX_SAFE_INTEGER + 1 }], 'CONTENT_BINDING_MISMATCH'],
    ['entry小数', (files) => [{ ...files[0], size: 2.5 }], 'CONTENT_BINDING_MISMATCH'],
    ['重复路径', (files) => [...files, files[0]], 'CONTENT_BINDING_MISMATCH'],
  ]
  for (const [label, change, code] of invalid) await t.test(label, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'snap')
    const { manifest } = writeSnapshotPack(root, makePack())
    const file = rewriteTestManifest(root, 'snapshot', { ...manifest, files: change(manifest.files) })
    const io = observeTestIo(s)
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    assertNoDataReads(io, file)
    assert.equal(result.checks.files, false)
    assert.equal(result.counts.loaded, 0)
    assert.equal(result.bundle, null)
    assert.equal(result.status, 'ineligible')
    assert.ok(result.issues.some((x) => x.code === code && x.path === 'manifest/files'))
    s.diagnostic(JSON.stringify({ dataReads: 0, manifestRead: readSummary(io, file) }))
  })
})

test('t53 B3 64MiB 读前预算与 SHA 失败不退款', async (t) => {
  for (const [label, sizes, wrongSha] of [
    ['64MiB等值', Array(4).fill(16 * LIMIT_MIB), false],
    ['64MiB加1', [16 * LIMIT_MIB, 16 * LIMIT_MIB, 16 * LIMIT_MIB, 16 * LIMIT_MIB + 1], false],
    ['80MiB错误SHA', Array(4).fill(20 * LIMIT_MIB), true],
  ]) await t.test(label, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'assets')
    const manifest = plainAssets(root, sizes, { wrongSha })
    const file = path.join(root, 'api/manifest.json')
    const io = observeTestIo(s)
    const result = await verifySnapshotAt({ root, layout: 'assets' })
    assert.equal(result.status, 'ineligible')
    if (label === '64MiB等值') {
      assert.equal(result.counts.loaded, 4)
      for (const entry of manifest.files) {
        const observed = readSummary(io, path.join(root, entry.path))
        assert.equal(observed.bytesRead, entry.size)
        assert.ok(observed.handleCalls > 0)
        assert.ok(observed.maxRequest <= 16384)
        assert.equal(observed.openCount, observed.closeCount)
      }
      assert.equal(io.reads.filter((x) => x.file !== file).reduce((n, x) => n + x.bytesRead, 0), 64 * LIMIT_MIB)
    } else {
      assertNoDataReads(io, file)
      assert.equal(result.checks.files, false)
      assert.equal(result.counts.loaded, 0)
      assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === 'manifest/files'))
    }
    s.diagnostic(JSON.stringify({ declared: sizes.reduce((a, b) => a + b, 0), dataBytesRead: io.reads.filter((x) => x.file !== file).reduce((n, x) => n + x.bytesRead, 0), loaded: result.counts.loaded }))
  })
})

test('t53 B3 单文件与 ZIP 读后增长', async (t) => {
  for (const kind of ['data', 'zip']) await t.test(kind, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'snap')
    const { manifest } = writeSnapshotPack(root, makePack())
    const rel = kind === 'data' ? 'api/units.json' : 'data.zip'
    const file = path.join(root, rel)
    const declared = kind === 'data' ? manifest.files.find((x) => x.path === rel).size : manifest.bundle.size
    fs.appendFileSync(file, Buffer.alloc(30000, 0x20))
    const io = observeTestIo(s, new Map([[file, declared]]))
    const inflated = []
    const originalInflate = zlib.inflateRawSync
    s.mock.method(zlib, 'inflateRawSync', (...args) => { inflated.push(true); return originalInflate(...args) })
    const result = await verifySnapshotAt({ root, layout: 'snapshot' })
    const observed = readSummary(io, file)
    s.diagnostic(JSON.stringify({ kind, declared, ...observed }))
    assert.equal(result.status, 'ineligible')
    assert.ok(result.issues.some((x) => x.code === 'CONTENT_BINDING_MISMATCH' && x.path === rel))
    assert.ok(observed.handleCalls > 0)
    assert.equal(observed.bytesRead, declared + 1)
    assert.ok(observed.maxRequest <= 16384)
    assert.equal(observed.openCount, observed.closeCount)
    if (kind === 'data') {
      assert.equal(result.documents[rel], undefined)
      assert.equal(result.fileFacts[rel], undefined)
      assert.equal(io.parses.filter((x) => x.length === declared + 30000).length, 0)
    } else {
      assert.equal(result.bundle, null)
      assert.equal(result.checks.bundle, false)
      assert.equal(inflated.length, 0)
    }
  })
})

test('t53 B3 清单超限 CLI exit1 与真实 IO exit2', async (t) => {
  for (const layout of ['snapshot', 'assets']) for (const size of [LIMIT_MIB + 1, 4 * LIMIT_MIB + 1]) for (const quiet of [false, true]) {
    await t.test(`${layout}/${size}/${quiet ? 'quiet' : 'normal'}`, async (s) => {
      const tmp = await makeTmp(s)
      const root = path.join(tmp, layout)
      paddedManifest(root, layout, size)
      const args = [layout === 'assets' ? '--assets' : '--snapshot', root, ...(quiet ? ['--quiet'] : [])]
      const result = runNode('tools/verify_snapshot_readonly.mjs', args, { KIMI_ROOT: tmp })
      assert.equal(result.status, 1, result.stderr)
      assert.ok(result.stderr.includes('ELIGIBILITY_INVALID'))
      assert.ok(!`${result.stdout}\n${result.stderr}`.includes('TypeError'))
      if (quiet) assert.equal(result.stdout, '')
      else {
        assert.ok(result.stdout.includes('manifest 未读取 条'))
        assert.ok(result.stdout.includes('实际 api 成员 未枚举 个'))
        assert.ok(!result.stdout.includes('实际 api 成员 0 个'))
      }
    })
  }
  for (const kind of ['missing', 'directory']) await t.test(`真实环境/${kind}`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'snap')
    fs.mkdirSync(root)
    if (kind === 'directory') fs.mkdirSync(path.join(root, 'manifest.json'))
    const result = runNode('tools/verify_snapshot_readonly.mjs', ['--snapshot', root], { KIMI_ROOT: tmp })
    assert.equal(result.status, 2)
    assert.ok(result.stderr.includes(kind === 'missing' ? 'MANIFEST_UNREADABLE' : 'MANIFEST_NOT_FILE'))
  })
})

test('t53 B3 republish 复用有界 manifest 不同步再读', async (t) => {
  for (const apply of [false, true]) await t.test(apply ? 'apply' : 'dry-run', async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    const source = republishFixture(root, VERSION, { current: VERSION })
    const file = paddedManifest(source, 'snapshot', LIMIT_MIB + 1)
    const before = testTreeState(root)
    const result = runObservedNode(tmp, 'tools/republish-snapshot.mjs', ['--from', VERSION, '--to', NEXT_VERSION, ...(apply ? ['--apply'] : [])], { KIMI_ROOT: root })
    assertRepublishExit(result, 1)
    assert.deepEqual(result.reads.filter((x) => x.kind === 'sync' && x.file.endsWith('/manifest.json')), [])
    assert.deepEqual(result.reads.filter((x) => x.file === file), [], 'stat 已知超限，适配器也不得读内容')
    assert.deepEqual(testTreeState(root), before)
    assert.equal(fs.existsSync(path.join(root, 'data/.current.next')), false)
    s.diagnostic(JSON.stringify({ syncManifestReads: 0, manifestBytesRead: 0, unchanged: true }))
  })
})

test('t53 B4 字典序跨位数与前导零', async (t) => {
  for (const [fromBuild, toBuild, expected] of [
    ['9', '10', 2], ['99', '100', 2], ['9', '010', 2], ['10', '9', 1],
    ['009', '10', 1], ['10', '11', 1], ['10', '10', 2],
  ]) for (const apply of [false, true]) await t.test(`${fromBuild}->${toBuild}/${apply}`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    const from = `20261209T040000-${fromBuild}`
    const to = `20261209T040000-${toBuild}`
    republishFixture(root, from)
    const before = testTreeState(root)
    const result = runNode('tools/republish-snapshot.mjs', ['--from', from, '--to', to, ...(apply ? ['--apply'] : [])], { KIMI_ROOT: root })
    assertRepublishExit(result, expected)
    if (expected === 2) assert.ok(result.stderr.includes(from === to ? '目标快照已存在' : '必须严格大于'))
    assert.deepEqual(testTreeState(root), before)
  })
})

test('t53 B4 跨时间戳与整数精度', async (t) => {
  const cases = [
    ['20261209T040000-999', '20261209T040001-1'],
    ['20261209T040000-9007199254740992', '20261209T040000-9007199254740993'],
  ]
  for (const [from, to] of cases) for (const apply of [false, true]) await t.test(`${from}->${to}/${apply}`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    republishFixture(root, from)
    const before = testTreeState(root)
    const result = runNode('tools/republish-snapshot.mjs', ['--from', from, '--to', to, ...(apply ? ['--apply'] : [])], { KIMI_ROOT: root })
    assertRepublishExit(result, 1)
    assert.deepEqual(testTreeState(root), before)
  })
})

test('t53 B4 三层格式与80字符边界', async (t) => {
  const long80 = `20261209T040000-${'1'.repeat(64)}`
  assert.equal(long80.length, 80)
  const long81 = long80 + '1'
  for (const side of ['from', 'to']) for (const value of [long80, long81, '20261209T040000-', '20261209T040000-x', '../20261209T040000-1', '20261209T040000-1\n', '20261209T040000-１']) {
    await t.test(`${side}/${JSON.stringify(value)}`, async (s) => {
      const tmp = await makeTmp(s)
      const root = path.join(tmp, 'kimi')
      const from = side === 'from' ? value : VERSION
      const to = side === 'from' ? NEXT_VERSION : value
      republishFixture(root, from)
      const before = testTreeState(root)
      const result = runNode('tools/republish-snapshot.mjs', ['--from', from, '--to', to], { KIMI_ROOT: root })
      assertRepublishExit(result, value === long80 ? 1 : 2)
      if (value !== long80) assert.ok(result.stderr.includes('格式'))
      assert.deepEqual(testTreeState(root), before)
    })
  }
  await t.test('adapter一般ASCII及80/81', async (s) => {
    const tmp = await makeTmp(s)
    for (const version of ['v2-beta', 'a'.repeat(80), 'a'.repeat(81)]) {
      const root = path.join(tmp, String(version.length) + '-' + version.slice(0, 3))
      const pack = makePack()
      pack.manifest = { ...pack.manifest, version }
      writeAssetsPack(root, pack)
      const result = await verifySnapshotAt({ root, layout: 'assets' })
      assert.equal(result.issues.some((x) => x.path === 'manifest/version'), version.length > 80)
      assert.equal(result.status, 'ineligible')
    }
  })
  await t.test('current一般ASCII仍是基线', async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    republishFixture(root, VERSION, { current: 'v2-beta' })
    const before = testTreeState(root)
    const result = runNode('tools/republish-snapshot.mjs', ['--from', VERSION, '--to', NEXT_VERSION], { KIMI_ROOT: root })
    assertRepublishExit(result, 2)
    assert.ok(result.stderr.includes('当前发布版本号'))
    assert.ok(!result.stderr.includes('版本格式无效'))
    assert.deepEqual(testTreeState(root), before)
  })
})

test('t53 B4 显式历史源不能回切当前版本', async (t) => {
  const current = '20261209T060000-1'
  for (const to of [NEXT_VERSION, current, '20261209T070000-1']) for (const apply of [false, true]) await t.test(`${to}/${apply}`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    republishFixture(root, VERSION, { current })
    // 等版子例保留 current 链接但不建目标目录，独立命中 current 递增预检；
    // 目标已存在的更早拒绝由下面独立子例覆盖，不拿它替代 current oracle。
    if (to !== current) republishFixture(root, current)
    const before = testTreeState(root)
    const result = runObservedNode(tmp, 'tools/republish-snapshot.mjs', ['--from', VERSION, '--to', to, ...(apply ? ['--apply'] : [])], { KIMI_ROOT: root })
    assertRepublishExit(result, to > current ? 1 : 2)
    if (to <= current) {
      assert.ok(result.stderr.includes('当前发布版本号'))
      assert.deepEqual(result.reads.filter((x) => x.file.startsWith(root + path.sep)), [], '预检失败不得读源内容')
    }
    assert.deepEqual(testTreeState(root), before)
  })
  for (const apply of [false, true]) await t.test(`目标current已存在的更早拒绝/${apply}`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    republishFixture(root, VERSION, { current })
    republishFixture(root, current)
    const before = testTreeState(root)
    const result = runObservedNode(tmp, 'tools/republish-snapshot.mjs', ['--from', VERSION, '--to', current, ...(apply ? ['--apply'] : [])], { KIMI_ROOT: root })
    assertRepublishExit(result, 2)
    assert.ok(result.stderr.includes('目标快照已存在'))
    assert.deepEqual(result.reads.filter((x) => x.file.startsWith(root + path.sep)), [])
    assert.deepEqual(testTreeState(root), before)
  })
  for (const apply of [false, true]) await t.test(`未指定from/${apply}`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    republishFixture(root, current, { current })
    const before = testTreeState(root)
    const result = runNode('tools/republish-snapshot.mjs', ['--to', '20261209T070000-1', ...(apply ? ['--apply'] : [])], { KIMI_ROOT: root })
    assertRepublishExit(result, 1)
    assert.ok(result.stderr.includes(`源快照 ${current}`))
    assert.deepEqual(testTreeState(root), before)
  })
})

test('t53 B4 基线身份与初次无current', async (t) => {
  for (const mode of ['absent', 'directory', 'source-mismatch', 'current-mismatch-negative-source']) for (const apply of [false, true]) {
    await t.test(`${mode}/${apply}`, async (s) => {
      const tmp = await makeTmp(s)
      const root = path.join(tmp, 'kimi')
      republishFixture(root, VERSION, { manifestVersion: mode === 'source-mismatch' ? '20261209T030000-1' : VERSION })
      if (mode === 'directory') fs.mkdirSync(path.join(root, 'data/current'))
      if (mode === 'current-mismatch-negative-source') {
        const current = '20261209T043000-1'
        republishFixture(root, current, { manifestVersion: VERSION })
        fs.symlinkSync(path.join('snapshots', current), path.join(root, 'data/current'))
      }
      const before = testTreeState(root)
      const result = runNode('tools/republish-snapshot.mjs', ['--from', VERSION, '--to', NEXT_VERSION, ...(apply ? ['--apply'] : [])], { KIMI_ROOT: root })
      assertRepublishExit(result, ['directory', 'source-mismatch'].includes(mode) ? 2 : 1)
      if (mode === 'directory') assert.ok(result.stderr.includes('data/current'))
      if (mode === 'source-mismatch') assert.ok(result.stderr.includes('不一致'))
      assert.deepEqual(testTreeState(root), before)
    })
  }
  // 不创建伪正式证明、不替换 verifier；负源会更早拒绝，不能声称以下分支已验证。
  await t.test('真实eligible源后的current实际manifest身份核对', { skip: '缺真实 eligible 完整正式 S19 源；PBE负源先被资格门拒绝，未到此分支' }, () => {})
})

// ---------- t39 B4 身份/流程测试：显式 adapter 边界 double，不是正式资格正向 ----------
// 仍执行原 republish 脚本、真实 realpath/有界读取/复制/原子链接；仅把合成负包的
// source/target adapter 返回 status 改为 eligible，以到达原先缺真实正包而不可达的流程。
// rawStatus 与每次调用都写入账本；不制造 lookup/proof，不签正式资格、整包或发布 PASS。
function runIdentityDouble(t, tmp, root, args) {
  const trace = path.join(tmp, 'identity-trace.jsonl')
  const hook = path.join(tmp, 'identity-hook.mjs')
  const loader = path.join(tmp, 'identity-loader.mjs')
  const adapter = path.join(tmp, 'identity-adapter.mjs')
  const adapterUrl = new URL('../server/snapshot-validation.mjs', import.meta.url).href
  const from = args[args.indexOf('--from') + 1]
  const to = args[args.indexOf('--to') + 1]
  const sourceRoot = fs.realpathSync(path.join(root, 'data/snapshots', from))
  const targetRoot = path.join(root, 'data/snapshots', to)
  writeFile(adapter, `import fs from 'node:fs';
import * as actual from ${JSON.stringify(adapterUrl + '?t39-real-adapter')};
export const SNAPSHOT_LIMITS=actual.SNAPSHOT_LIMITS;
const record=e=>fs.appendFileSync(${JSON.stringify(trace)},JSON.stringify(e)+'\\n');
export async function verifySnapshotAt(input){
  record({kind:'gate-start',inputRoot:input.root,layout:input.layout});
  try {
    const result=await actual.verifySnapshotAt(input);
    const doubled=result.root===${JSON.stringify(sourceRoot)}||result.root===${JSON.stringify(targetRoot)};
    record({kind:'gate-end',inputRoot:input.root,root:result.root,version:result.version,rawStatus:result.status,returnedStatus:doubled?'eligible':result.status,double:doubled});
    return doubled?{...result,status:'eligible'}:result;
  } catch(error){record({kind:'gate-error',inputRoot:input.root,code:error.code,message:error.message});throw error}
}
`)
  writeFile(loader, `const wanted=${JSON.stringify(adapterUrl)};
export async function resolve(specifier,context,next){
  if(context.parentURL&&new URL(specifier,context.parentURL).href===wanted)return {url:${JSON.stringify(new URL('file://' + adapter).href)},shortCircuit:true};
  return next(specifier,context);
}
`)
  writeFile(hook, `import fs from 'node:fs'; import fsp from 'node:fs/promises'; import {register} from 'node:module';
const append=fs.appendFileSync.bind(fs), root=${JSON.stringify(root)};
const record=e=>append(${JSON.stringify(trace)},JSON.stringify(e)+'\\n');
for(const name of ['realpathSync','readFileSync','cpSync','writeFileSync','symlinkSync','renameSync']){
 const original=fs[name].bind(fs);
 fs[name]=function(file,...args){
  const tracked=String(file).startsWith(root+'/')||(name==='symlinkSync'&&String(args[0]).startsWith(root+'/'));
  try{const result=original(file,...args);if(tracked)record({kind:name,file:String(file),...(name==='realpathSync'?{resolved:String(result)}:{}),...(name==='symlinkSync'||name==='renameSync'||name==='cpSync'?{target:String(args[0])}:{}),...(name==='readFileSync'?{bytesRead:Buffer.byteLength(result)}:{})});return result}
  catch(error){if(tracked)record({kind:name,file:String(file),error:error.code});throw error}
 }
}
const open=fsp.open.bind(fsp);
fsp.open=async function(file,...args){const handle=await open(file,...args);return new Proxy(handle,{get(target,key){if(key==='read')return async(...a)=>{const r=await target.read(...a);if(String(file).startsWith(root+'/'))record({kind:'handle-read',file:String(file),requested:a[2],bytesRead:r.bytesRead});return r};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value}})};
register(${JSON.stringify(new URL('file://' + loader).href)},import.meta.url);
`)
  const before = testTreeState(root)
  const argv = ['--import', hook, path.join(REPO_ROOT, 'tools/republish-snapshot.mjs'), ...args]
  const started = performance.now()
  const result = spawnSync(process.execPath, argv, {
    cwd: REPO_ROOT, env: cleanEnv({ KIMI_ROOT: root }), encoding: 'utf8',
  })
  const durationMs = performance.now() - started
  const after = testTreeState(root)
  const events = fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x)) : []
  // 失败前先保留红/绿同口径的真实文件系统与调用账本，临时夹具可安全清理。
  t.diagnostic(JSON.stringify({ boundary: 'TEST_ADAPTER_STATUS_DOUBLE_NOT_FORMAL_ELIGIBILITY', argv: [process.execPath, ...argv], cwd: REPO_ROOT, durationMs, exit: result.status, stdout: result.stdout, stderr: result.stderr, before, after, events }))
  assert.equal(result.error, undefined)
  assert.ok(events.some(x => x.kind === 'gate-start'), 'double 必须真实调用有界 adapter')
  assert.ok(events.filter(x => x.kind === 'gate-end' && x.double).every(x => x.rawStatus !== 'eligible'), '不能把 double 的 eligible 冒称真实正式资格')
  return { ...result, before, after, events }
}

function assertIdentitySuccess(result, root, apply, currentLink) {
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  assert.equal(fs.existsSync(path.join(root, 'data/.current.next')), false)
  if (!apply) {
    assert.ok(result.stdout.includes('dry-run'))
    assert.deepEqual(result.after, result.before)
  } else {
    assert.equal(fs.readlinkSync(path.join(root, 'data/current')), path.join('snapshots', NEXT_VERSION))
    const target = path.join(root, 'data/snapshots', NEXT_VERSION)
    const manifest = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'))
    assert.equal(manifest.version, NEXT_VERSION)
    assert.equal(manifest.republishedFrom, VERSION)
    assert.equal(manifest.bundle.path, `snapshots/${NEXT_VERSION}/data.zip`)
    const original = path.join(root, 'data/snapshots', VERSION)
    for (const row of testTreeState(original).filter(x => x.sha256 && x.path !== 'manifest.json')) {
      assert.deepEqual(fileSnapshot(path.join(target, row.path)), { size: row.size, sha256: row.sha256 })
    }
    const untouched = rows => rows.filter(x => x.path !== 'data/current' && !x.path.startsWith(`data/snapshots/${NEXT_VERSION}`))
    assert.deepEqual(untouched(result.after), untouched(result.before), '只允许新目标与current链接改变')
    const writes = result.events.filter(x => ['cpSync', 'writeFileSync', 'symlinkSync', 'renameSync'].includes(x.kind))
    const gates = result.events.filter(x => x.kind === 'gate-end')
    assert.ok(result.events.indexOf(gates.at(-1)) < result.events.indexOf(writes.find(x => x.kind === 'symlinkSync')), '目标门后才能切current')
  }
  if (!apply && currentLink !== null) assert.equal(fs.readlinkSync(path.join(root, 'data/current')), currentLink)
}

test('t39 B4 身份 double：同canonical目录复用及历史/初次流程', async (t) => {
  for (const mode of ['relative', 'absolute', 'history', 'initial']) for (const apply of [false, true]) {
    await t.test(`${mode}/${apply ? 'apply' : 'dry-run'}（仅身份流程double）`, async (s) => {
      const tmp = await makeTmp(s)
      const root = path.join(tmp, 'kimi')
      const source = republishFixture(root, VERSION)
      const current = path.join(root, 'data/current')
      const historicalCurrent = '20261209T043000-1'
      let currentLink = null
      if (mode === 'history') {
        republishFixture(root, historicalCurrent)
        currentLink = path.join('snapshots', historicalCurrent)
      } else if (mode !== 'initial') currentLink = mode === 'absolute' ? source : path.join('snapshots', VERSION)
      if (currentLink !== null) fs.symlinkSync(currentLink, current)
      const result = runIdentityDouble(s, tmp, root, ['--from', VERSION, '--to', NEXT_VERSION, ...(apply ? ['--apply'] : [])])
      const calls = result.events.filter(x => x.kind === 'gate-start').map(x => x.inputRoot)
      const expected = [source, ...(mode === 'history' ? [fs.realpathSync(path.join(root, 'data/snapshots', historicalCurrent))] : []), ...(apply ? [path.join(root, 'data/snapshots', NEXT_VERSION)] : [])]
      assert.deepEqual(calls, expected, '同canonical仅复用source，历史current必须独立过原有界门')
      const identity = result.events.filter(x => x.kind === 'realpathSync' && x.file === current)
      assert.equal(identity.length, mode === 'initial' ? 0 : 1, '不能以basename或版本相等替代canonical身份证明')
      if (mode === 'relative' || mode === 'absolute') assert.equal(identity[0].resolved, source)
      assertIdentitySuccess(result, root, apply, currentLink)
    })
  }
})

test('t39 B4 身份 double：同basename异目录必须核实际current', async (t) => {
  for (const mode of ['version-mismatch', 'same-version', 'missing-manifest', 'manifest-directory', 'manifest-limit']) for (const apply of [false, true]) {
    await t.test(`${mode}/${apply ? 'apply' : 'dry-run'}（仅身份流程double）`, async (s) => {
      const tmp = await makeTmp(s)
      const root = path.join(tmp, 'kimi')
      const source = republishFixture(root, VERSION)
      const published = path.join(root, 'data/published', VERSION)
      const pack = makePack()
      if (mode === 'version-mismatch') pack.manifest.version = '20261209T060000-1'
      writeSnapshotPack(published, pack)
      const manifestFile = path.join(published, 'manifest.json')
      if (mode === 'missing-manifest' || mode === 'manifest-directory') fs.unlinkSync(manifestFile)
      if (mode === 'manifest-directory') fs.mkdirSync(manifestFile)
      if (mode === 'manifest-limit') paddedManifest(published, 'snapshot', LIMIT_MIB + 1)
      const currentLink = path.join('published', VERSION)
      fs.symlinkSync(currentLink, path.join(root, 'data/current'))
      assert.notEqual(fs.realpathSync(source), fs.realpathSync(published))
      const result = runIdentityDouble(s, tmp, root, ['--from', VERSION, '--to', NEXT_VERSION, ...(apply ? ['--apply'] : [])])
      const calls = result.events.filter(x => x.kind === 'gate-start').map(x => x.inputRoot)
      assert.deepEqual(calls.slice(0, 2), [source, published], '相同basename不是目录身份，不能借source替代实际current')
      if (mode === 'same-version') {
        assertIdentitySuccess(result, root, apply, currentLink)
      } else {
        const unreadable = mode === 'missing-manifest' || mode === 'manifest-directory' || mode === 'manifest-limit'
        assert.equal(result.status, unreadable ? 1 : 2, `${result.stdout}\n${result.stderr}`)
        assert.ok(result.stderr.includes(mode === 'missing-manifest' ? 'MANIFEST_UNREADABLE' : mode === 'manifest-directory' ? 'MANIFEST_NOT_FILE' : mode === 'manifest-limit' ? 'ELIGIBILITY_INVALID' : '指针与实际 manifest.version 不一致'))
        assert.equal(result.stdout, '')
        assert.deepEqual(result.after, result.before)
        assert.equal(fs.existsSync(path.join(root, 'data/snapshots', NEXT_VERSION)), false)
        assert.equal(fs.existsSync(path.join(root, 'data/.current.next')), false)
      }
      const currentReads = result.events.filter(x => x.file === manifestFile && ['handle-read', 'readFileSync'].includes(x.kind))
      if (mode === 'manifest-limit') assert.deepEqual(currentReads, [], '真实current清单已知超限必须在读前拒绝')
      assert.ok(currentReads.every(x => x.kind === 'handle-read' && x.requested <= 16 * 1024), 'current复用原adapter有界读取，不另行同步裸读')
    })
  }
})

test('t39 B4 身份 double：悬空current保留ENOENT且拒绝', async (t) => {
  for (const apply of [false, true]) await t.test(`${apply ? 'apply' : 'dry-run'}（仅身份流程double）`, async (s) => {
    const tmp = await makeTmp(s)
    const root = path.join(tmp, 'kimi')
    const source = republishFixture(root, VERSION)
    const current = path.join(root, 'data/current')
    fs.symlinkSync(path.join('published', VERSION), current)
    const result = runIdentityDouble(s, tmp, root, ['--from', VERSION, '--to', NEXT_VERSION, ...(apply ? ['--apply'] : [])])
    assert.equal(result.status, 2, `${result.stdout}\n${result.stderr}`)
    assert.ok(result.stderr.includes('data/current') && result.stderr.includes('ENOENT'), '保留真实身份错误，不当成初次发布或复用source')
    assert.equal(result.stdout, '')
    assert.deepEqual(result.events.filter(x => x.kind === 'gate-start').map(x => x.inputRoot), [source])
    assert.deepEqual(result.events.filter(x => x.kind === 'realpathSync' && x.file === current), [{ kind: 'realpathSync', file: current, error: 'ENOENT' }])
    assert.deepEqual(result.after, result.before)
    assert.equal(fs.existsSync(path.join(root, 'data/snapshots', NEXT_VERSION)), false)
    assert.equal(fs.existsSync(path.join(root, 'data/.current.next')), false)
  })
})

// 两种真实工具布局只验证声明篡改和只读性，不生成合格整包。
for (const layout of ['snapshot', 'assets']) test(`t55 ${layout} 只读门重算 crossCheck，拒绝篡改的 counts`, async t => {
  const tmp = await makeTmp(t), root = path.join(tmp, layout), pack = makePack()
  const { baseInput } = JSON.parse(fs.readFileSync(new URL('./fixtures/snapshot-eligibility-vectors.json', import.meta.url))).crossCheckVectors
  const source = assessSourceEligibility(baseInput)
  assert.equal(source.state, 'verified')
  const { eligibility } = pack.documents['api/meta.json']
  eligibility.policy = 's19-live-crosscheck-v2'
  const { schemaVersion, policy, status, coverage } = eligibility
  pack.manifest.eligibility = { schemaVersion, policy, status, coverage }
  eligibility.sources.lookup = source
  const data = { _metadata: { set: 'TFTSet19' } }
  for (const t of ['units', 'items', 'traits', 'augments']) data[t] = source.crossCheck.rows.filter(r => r.table === t && r.disposition === 'accepted').map(r => r.output)
  pack.documents['api/lookups.json'] = { success: true, data }
  source.crossCheck.counts.units.accepted++
  if (layout === 'snapshot') writeSnapshotPack(root, pack)
  else writeAssetsPack(root, pack)
  const before = testTreeState(root), actual = await verifySnapshotAt({ root, layout })
  assert.equal(actual.status, 'ineligible')
  assert.ok(actual.issues.some(i => i.code === 'LOOKUP_CROSSCHECK_INVALID' && i.path === '/crossCheck/counts'))
  assert.ok(!actual.issues.some(i => i.code === 'ELIGIBILITY_SCHEMA_UNSUPPORTED'))
  const cli = runNode('tools/verify_snapshot_readonly.mjs', ['--' + layout, root], { KIMI_ROOT: tmp })
  assert.equal(cli.status, 1); assert.match(cli.stdout, /LOOKUP_CROSSCHECK_INVALID/)
  assert.deepEqual(testTreeState(root), before)
})
