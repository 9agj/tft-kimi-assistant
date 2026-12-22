// T29 / s19-live-v1 只读读取适配器。
// 职责：把既有快照目录（manifest.json + api/ + data.zip）或已组装 assets 目录
// （api/manifest.json + api/ 成员）有限读取成与原始 bytes 完全一致的
// documents/fileFacts，再交给 shared/snapshot-eligibility.mjs 的唯一纯核判定。
// 本模块只读：不写文件、不修复/删除/洗白旧包、不生成资格、不联网；ZIP 只按清单
// 核对（中央目录 + 本地头 + inflate 后 SHA），不落盘解包。
// 发布侧包外复算（Q2′）：包内声明 lookup 走交叉核对时，必须用封存原件原 bytes/SHA
// 与实际转换模块重算报告和四表输出，再与包内声明逐项比对；缺失、改值、错误摘要、
// 转换器漂移或来源冲突一律作为内容问题拒绝，绝不静默补值。
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { currentPatch, feedConflict } from '../shared/feed-policy.mjs'
import { validateSnapshotEligibility } from '../shared/snapshot-eligibility.mjs'
import { crossCheckLookup, loadLookupEvidence } from './lookup-cross-check.mjs'

const MiB = 1024 * 1024

// 内容资格阈值与原生 DataSync 保持一致；读取过程另由 readBounded 限定，
// 超过资格阈值的内容不继续读取/解码，也不因资源拒绝变成环境错误。
export const SNAPSHOT_LIMITS = Object.freeze({
  manifestBytes: 1 * MiB,
  bundleBytes: 20 * MiB,
  entryBytes: 20 * MiB,
  totalBytes: 64 * MiB,
  files: 500,
  version: /^[A-Za-z0-9-]{1,80}$/,
  apiPath: /^api\/(?:comps\/)?[A-Za-z0-9_-]+\.json$/,
  sha256: /^[a-f0-9]{64}$/,
})

// 环境/读取层失败（不是内容不合格）：调用方据此区分「参数或环境错误」与「内容不合格」。
export class SnapshotReadError extends Error {
  constructor(code, message, cause) {
    super(message)
    this.name = 'SnapshotReadError'
    this.code = code
    if (cause !== undefined) this.cause = cause
  }
}

function issue(list, code, p, extra) {
  list.push({ code, path: p, ...(extra || {}) })
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

function u16(bytes, offset) {
  return bytes.readUInt16LE(offset)
}

function u32(bytes, offset) {
  return bytes.readUInt32LE(offset)
}

// 每次至多读 16 KiB，最多保留 maxBytes；额外 1 字节仅探测越界，不解码。
// 返回 null 表示内容超限；真实 I/O 异常仍交由原调用点保留原始分类。
async function readBounded(file, maxBytes) {
  const handle = await fs.open(file, 'r')
  try {
    const chunks = []
    let size = 0
    for (;;) {
      const chunk = Buffer.allocUnsafe(Math.min(16384, maxBytes - size + 1))
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
      if (bytesRead === 0) return Buffer.concat(chunks, size)
      if (size + bytesRead > maxBytes) return null
      chunks.push(chunk.subarray(0, bytesRead))
      size += bytesRead
    }
  } finally {
    await handle.close()
  }
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

async function readManifest(manifestPath, label, issues) {
  let stat
  try {
    stat = await fs.stat(manifestPath)
  } catch (error) {
    throw new SnapshotReadError('MANIFEST_UNREADABLE', `读取 manifest 失败：${manifestPath}（${error.code || error.message}）`, error)
  }
  if (!stat.isFile()) throw new SnapshotReadError('MANIFEST_NOT_FILE', `manifest 不是普通文件：${manifestPath}`)
  if (stat.size > SNAPSHOT_LIMITS.manifestBytes) {
    issue(issues, 'ELIGIBILITY_INVALID', label)
    return { value: null, bytes: null }
  }
  let bytes
  try {
    bytes = await readBounded(manifestPath, SNAPSHOT_LIMITS.manifestBytes)
  } catch (error) {
    throw new SnapshotReadError('MANIFEST_UNREADABLE', `读取 manifest 失败：${manifestPath}（${error.code || error.message}）`, error)
  }
  if (bytes === null) {
    issue(issues, 'ELIGIBILITY_INVALID', label)
    return { value: null, bytes: null }
  }
  let value
  try {
    value = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    throw new SnapshotReadError('MANIFEST_INVALID_JSON', `manifest 不是合法 JSON：${manifestPath}（${error.message}）`, error)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SnapshotReadError('MANIFEST_INVALID', `manifest 不是 JSON 对象：${manifestPath}`)
  }
  return { value, bytes }
}

// 只接受原生允许的 api 路径形状；形状不合法的条目不会被读取，也不会被算作已核成员。
function collectDeclared(manifest, issues) {
  const list = Array.isArray(manifest.files) ? manifest.files : []
  if (!Array.isArray(manifest.files) || list.length === 0 || list.length > SNAPSHOT_LIMITS.files) {
    issue(issues, 'ELIGIBILITY_INVALID', 'manifest/files')
    return { paths: [], meta: new Map(), readable: false }
  }
  const paths = []
  const meta = new Map()
  let total = 0
  let readable = true
  for (const entry of list) {
    const valid = entry && typeof entry === 'object' &&
      typeof entry.path === 'string' && SNAPSHOT_LIMITS.apiPath.test(entry.path) &&
      Number.isSafeInteger(entry.size) && entry.size > 0 && entry.size <= SNAPSHOT_LIMITS.entryBytes &&
      typeof entry.sha256 === 'string' && SNAPSHOT_LIMITS.sha256.test(entry.sha256) &&
      !meta.has(entry.path)
    if (!valid) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', 'manifest/files')
      readable = false
      continue
    }
    total += entry.size
    paths.push(entry.path)
    meta.set(entry.path, { size: entry.size, sha256: entry.sha256 })
  }
  if (total > SNAPSHOT_LIMITS.totalBytes) {
    issue(issues, 'CONTENT_BINDING_MISMATCH', 'manifest/files')
    readable = false
  }
  return { paths, meta, readable }
}

// 逐个读取清单声明的文件：realpath 必须仍在 root 内，size/SHA 必须与清单一致；
// documents 与 fileFacts 都来自同一份 bytes，避免二次读取造成 TOCTOU 漂移。
async function loadFiles(root, paths, meta, issues) {
  const documents = Object.create(null)
  const fileFacts = Object.create(null)
  let total = 0
  for (const p of paths) {
    const declared = meta.get(p)
    // 读前预留声明预算：缺失、I/O 失败或 SHA 失败均不退还本次读取额度。
    total += declared.size
    if (total > SNAPSHOT_LIMITS.totalBytes) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', 'manifest/files')
      break
    }
    const file = path.join(root, p)
    let bytes
    try {
      const real = await fs.realpath(file)
      if (real !== root && !real.startsWith(root + path.sep)) {
        issue(issues, 'CONTENT_BINDING_MISMATCH', p)
        continue
      }
      const stat = await fs.stat(real)
      if (!stat.isFile() || stat.size !== declared.size || stat.size > SNAPSHOT_LIMITS.entryBytes) {
        issue(issues, 'CONTENT_BINDING_MISMATCH', p)
        continue
      }
      bytes = await readBounded(real, declared.size)
    } catch {
      issue(issues, 'CONTENT_BINDING_MISMATCH', p)
      continue
    }
    if (bytes === null) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', p)
      continue
    }
    const digest = sha256(bytes)
    if (bytes.length !== declared.size || digest !== declared.sha256) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', p)
      continue
    }
    let document
    try {
      document = JSON.parse(bytes.toString('utf8'))
    } catch {
      issue(issues, 'ELIGIBILITY_INVALID', p)
      continue
    }
    documents[p] = document
    fileFacts[p] = { size: bytes.length, sha256: digest }
  }
  return { documents, fileFacts }
}

// 枚举 api/ 下真实存在的普通文件（含符号链接指向的普通文件），用于发现清单外的额外成员。
async function listMembers(root, apiDir, layout, issues) {
  const members = []
  const walk = async (dir, depth) => {
    if (members.length > SNAPSHOT_LIMITS.files) return
    if (depth > 8) {
      issue(issues, 'ELIGIBILITY_INVALID', 'api')
      return
    }
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (error && error.code === 'ENOENT') return
      throw new SnapshotReadError('API_UNREADABLE', `读取 api 目录失败：${dir}（${error.code || error.message}）`, error)
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
        continue
      }
      let isFile = entry.isFile()
      if (entry.isSymbolicLink()) {
        const stat = await fs.stat(full).catch(() => null)
        isFile = !!(stat && stat.isFile())
      }
      if (!isFile) continue
      const member = path.relative(root, full).split(path.sep).join('/')
      if (layout === 'assets' && member === 'api/manifest.json') continue
      members.push(member)
      if (members.length > SNAPSHOT_LIMITS.files) {
        issue(issues, 'ELIGIBILITY_INVALID', 'api')
        return
      }
    }
  }
  await walk(apiDir, 0)
  return members
}

// 只读核对单磁盘 classic ZIP 的中央目录、本地顺序流与清单；ZIP64/加密不在支持集。
// 保留 store(0)/deflate(8)、空 api/ 目录和有界解压；deflate 支持 12/16 字节数据描述符。
function inspectBundle(bytes, paths, meta, issues) {
  const issueStart = issues.length
  const min = Math.max(0, bytes.length - 65557)
  let eocd = -1
  for (let i = bytes.length - 22; i >= min; i--) {
    if (u32(bytes, i) === 0x06054b50 && i + 22 + u16(bytes, i + 20) === bytes.length) {
      eocd = i
      break
    }
  }
  if (eocd < 0) {
    issue(issues, 'ELIGIBILITY_INVALID', 'data.zip')
    return null
  }
  const count = u16(bytes, eocd + 10)
  const cdSize = u32(bytes, eocd + 12)
  const cdOffset = u32(bytes, eocd + 16)
  if (u16(bytes, eocd + 4) !== 0 || u16(bytes, eocd + 6) !== 0 ||
    count === 0xffff || u16(bytes, eocd + 8) === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff ||
    (eocd >= 20 && u32(bytes, eocd - 20) === 0x07064b50)) {
    issue(issues, 'ELIGIBILITY_INVALID', 'data.zip')
    return null
  }
  if (u16(bytes, eocd + 8) !== count || cdOffset + cdSize !== eocd) {
    issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
    return null
  }
  const entries = new Map()
  const allEntries = []
  const names = new Set()
  let cursor = cdOffset
  let files = 0
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > cdOffset + cdSize || u32(bytes, cursor) !== 0x02014b50) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
      return null
    }
    const flags = u16(bytes, cursor + 8)
    const method = u16(bytes, cursor + 10)
    const crc = u32(bytes, cursor + 16)
    const compSize = u32(bytes, cursor + 20)
    const uncompSize = u32(bytes, cursor + 24)
    const nameLen = u16(bytes, cursor + 28)
    const extraLen = u16(bytes, cursor + 30)
    const commentLen = u16(bytes, cursor + 32)
    const disk = u16(bytes, cursor + 34)
    const localOffset = u32(bytes, cursor + 42)
    const end = cursor + 46 + nameLen + extraLen + commentLen
    if (end > cdOffset + cdSize) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
      return null
    }
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen)
    const name = nameBytes.toString('utf8')
    if (names.has(name)) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', `data.zip/${name}`)
      return null
    }
    names.add(name)
    cursor = end
    if (disk !== 0 || compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff ||
      (flags & 0x2041) !== 0 || (method !== 0 && method !== 8) || ((flags & 8) !== 0 && method !== 8)) {
      issue(issues, 'ELIGIBILITY_INVALID', `data.zip/${name}`)
      return null
    }
    const entry = { name, nameBytes, flags, method, crc, compSize, uncompSize, localOffset }
    allEntries.push(entry)
    // 目录也必须核本地头/顺序范围，但仍不计入业务文件数和清单集合。
    if (name.endsWith('/')) {
      if (!name.startsWith('api/') || uncompSize !== 0 || compSize !== 0 || crc !== 0 || method !== 0) {
        issue(issues, 'CONTENT_BINDING_MISMATCH', `data.zip/${name}`)
      }
      continue
    }
    files += 1
    if (files > SNAPSHOT_LIMITS.files) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
      return null
    }
    entries.set(name, entry)
  }
  if (cursor !== cdOffset + cdSize) {
    issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
    return null
  }
  // 中央目录允许重排；以本地偏移排序后，必须无前缀、空洞、重叠或遗漏本地成员。
  allEntries.sort((a, b) => a.localOffset - b.localOffset)
  let localCursor = 0
  for (let i = 0; i < allEntries.length; i++) {
    const entry = allEntries[i]
    const label = `data.zip/${entry.name}`
    const local = entry.localOffset
    const next = allEntries[i + 1]?.localOffset ?? cdOffset
    if (local !== localCursor || local + 30 > cdOffset || next > cdOffset || u32(bytes, local) !== 0x04034b50) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', label)
      return null
    }
    const nameLen = u16(bytes, local + 26)
    const extraLen = u16(bytes, local + 28)
    const start = local + 30 + nameLen + extraLen
    const end = start + entry.compSize
    // local/central 的 extra 长度可以合法不同；分别用各自长度定位，不要求 extra 字节相等。
    if (start > cdOffset || end > next ||
      !bytes.subarray(local + 30, local + 30 + nameLen).equals(entry.nameBytes) ||
      u16(bytes, local + 6) !== entry.flags || u16(bytes, local + 8) !== entry.method) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', label)
      return null
    }
    const localCrc = u32(bytes, local + 14)
    const localCompSize = u32(bytes, local + 18)
    const localUncompSize = u32(bytes, local + 22)
    if ((entry.flags & 8) !== 0) {
      // bit 3 的本地占位值只能为 0 或中央值；真实值由紧随数据的 classic 描述符核实。
      const length = next - end
      const descriptor = end + (length === 16 ? 4 : 0)
      if ((localCrc !== 0 && localCrc !== entry.crc) ||
        (localCompSize !== 0 && localCompSize !== entry.compSize) ||
        (localUncompSize !== 0 && localUncompSize !== entry.uncompSize) ||
        (length !== 12 && length !== 16) ||
        (length === 16 && u32(bytes, end) !== 0x08074b50) ||
        u32(bytes, descriptor) !== entry.crc || u32(bytes, descriptor + 4) !== entry.compSize ||
        u32(bytes, descriptor + 8) !== entry.uncompSize) {
        issue(issues, 'CONTENT_BINDING_MISMATCH', label)
        return null
      }
    } else if (localCrc !== entry.crc || localCompSize !== entry.compSize ||
      localUncompSize !== entry.uncompSize || end !== next) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', label)
      return null
    }
    entry.start = start
    localCursor = next
  }
  if (localCursor !== cdOffset) {
    issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
    return null
  }
  const allowed = new Set(paths)
  for (const name of entries.keys()) {
    if (!allowed.has(name)) issue(issues, 'CONTENT_BINDING_MISMATCH', `data.zip/${name}`)
  }
  let total = 0
  for (const name of paths) {
    const entry = entries.get(name)
    if (!entry) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', `data.zip/${name}`)
      continue
    }
    const declared = meta.get(name)
    if (entry.uncompSize !== declared.size ||
      entry.uncompSize > SNAPSHOT_LIMITS.entryBytes ||
      entry.compSize > SNAPSHOT_LIMITS.entryBytes) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', `data.zip/${name}`)
      continue
    }
    total += entry.uncompSize
    if (total > SNAPSHOT_LIMITS.totalBytes) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
      break
    }
    const raw = bytes.subarray(entry.start, entry.start + entry.compSize)
    let inflated = null
    try {
      if (entry.method === 0) inflated = raw
      else if (entry.method === 8) {
        // 同时核实压缩输入被完整消费，避免 inflate 忽略尾部字节而本地流提前终止。
        const result = zlib.inflateRawSync(raw, {
          maxOutputLength: Math.min(declared.size, SNAPSHOT_LIMITS.entryBytes), info: true,
        })
        if (result.engine.bytesWritten === raw.length) inflated = result.buffer
      }
    } catch {
      inflated = null
    }
    if (!inflated || inflated.length !== declared.size || crc32(inflated) !== entry.crc ||
      sha256(inflated) !== declared.sha256) {
      issue(issues, 'CONTENT_BINDING_MISMATCH', `data.zip/${name}`)
    }
  }
  // 只有本次 ZIP 子检查没有新增 issue 才能声明 checked；来源资格失败与 ZIP 成败分开。
  return issues.length === issueStart ? { entries: entries.size } : null
}

function dedupe(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    const key = JSON.stringify([item.code, item.path, item.recordId, item.sourceId, item.pointer])
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

// Q2′ 交叉核对的四表固定顺序；与纯核 XC_TABLES 同序，报告/输出比较必须逐表定位。
const LOOKUP_TABLES = Object.freeze(['units', 'items', 'traits', 'augments'])

// 证据根与抓取侧保持同一优先级：显式参数 → KIMI_LOOKUP_EVIDENCE_ROOT →
// <KIMI_ROOT>/data/lookup-evidence。都拿不到时不是环境错误，而是原件缺失（内容问题）。
function defaultLookupEvidenceRoot() {
  const declared = process.env.KIMI_LOOKUP_EVIDENCE_ROOT
  if (typeof declared === 'string' && declared.length) return declared
  const kimiRoot = process.env.KIMI_ROOT
  return typeof kimiRoot === 'string' && kimiRoot.length ? path.join(kimiRoot, 'data', 'lookup-evidence') : null
}

// 结构等值：对象键序不影响判定、数组保序、类型不互转；只用于 JSON 原值比较，
// 不把「同一结论不同写法」当成相等，也不为缺失字段补默认值。
function sameValue(left, right) {
  if (left === right) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((item, index) => sameValue(item, right[index]))
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every(key => Object.prototype.hasOwnProperty.call(right, key) && sameValue(left[key], right[key]))
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// 只有显式声明 lookup 走 Q2′ 交叉核对的包才需要封存原件；旧包/纯标签包不因本检查
// 改变拒绝理由（纯核已按 policy/规则拒绝），也不被自动补成合格。
function declaredLookupSource(documents) {
  const meta = documents['api/meta.json']
  const source = isPlainObject(meta) ? meta.eligibility?.sources?.lookup : undefined
  if (!isPlainObject(source)) return null
  return source.method === 'cross-check' || Object.prototype.hasOwnProperty.call(source, 'crossCheck') ? source : null
}

// 封存包失败消息既带原因也常带 id/相对路径；分类按真实语义，路径尽量指到具体原件，
// 使「缺失/改值/错误摘要/来源冲突」可定位，而不是只留一条笼统字段错误。
function sealedFailureCode(message) {
  if (/commitment mismatch|bytes\/SHA/.test(message)) return 'CONTENT_BINDING_MISMATCH'
  if (/PBE lookup forbidden|PBE/.test(message)) return 'SOURCE_PBE'
  if (/NON_S19|not Set19|Set19/.test(message)) return 'SOURCE_NON_S19'
  if (/version|patch/i.test(message)) return 'PATCH_CONFLICT'
  return 'LOOKUP_CROSSCHECK_INVALID'
}

function sealedFailurePath(message) {
  const tail = message.replace(/^LOOKUP_CROSSCHECK_INVALID:\s*/, '')
  const match = tail.match(/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+/)
  return match ? match[0] : 'lookup-evidence'
}

/**
 * 依据封存原件与实际转换模块复算 Q2′，再与包内声明逐项对账。
 * 返回 status：not-declared / verified / missing / invalid / mismatch。
 * 任何非 verified 都给出可定位 issue，由调用方的既有拒绝路径统一处理。
 */
async function recalculateLookupCrossCheck({ documents, lookupEvidenceRoot }) {
  const source = declaredLookupSource(documents)
  if (!source) return { required: false, status: 'not-declared', issues: [] }

  const evidenceRoot = typeof lookupEvidenceRoot === 'string' && lookupEvidenceRoot.length
    ? lookupEvidenceRoot
    : defaultLookupEvidenceRoot()
  if (!evidenceRoot) {
    return {
      required: true,
      status: 'missing',
      evidenceRoot: null,
      issues: [{ code: 'SOURCE_UNKNOWN', path: 'lookup-evidence' }],
    }
  }

  let loaded
  try {
    loaded = await loadLookupEvidence(evidenceRoot)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const missing = /ENOENT|no such file|not found/i.test(message)
    // 证据根/清单完全不存在属于「原件缺失」，与「原件在但内容矛盾」分开归类：
    // 前者 SOURCE_UNKNOWN（不知道来源），后者按真实原因给内容问题码。
    return {
      required: true,
      status: missing ? 'missing' : 'invalid',
      evidenceRoot,
      issues: [missing
        ? { code: 'SOURCE_UNKNOWN', path: 'lookup-evidence' }
        : { code: sealedFailureCode(message), path: sealedFailurePath(message) }],
    }
  }

  let recomputed
  try {
    recomputed = crossCheckLookup(loaded)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      required: true,
      status: 'invalid',
      evidenceRoot,
      issues: [{ code: sealedFailureCode(message), path: sealedFailurePath(message) }],
    }
  }

  const issues = []
  const checks = { converters: true, evidence: true, report: true, outputs: true }
  // 转换器身份必须恰好是本次实际参与复算的模块字节；版本号自述不算。
  if (!sameValue(source.converters, loaded.converterFacts)) {
    checks.converters = false
    issues.push({ code: 'LOOKUP_CROSSCHECK_INVALID', path: '/eligibility/sources/lookup/converters' })
  }
  // envelope 的逐条 observed 必须等于原件重算出的同一条目（bytes/SHA 已由封存清单核过）。
  if (!sameValue(source.evidence, recomputed.qualification.evidence)) {
    checks.evidence = false
    issues.push({ code: 'LOOKUP_CROSSCHECK_INVALID', path: '/eligibility/sources/lookup/evidence' })
  }
  // 报告本体：rows/counts/output/aliases/cascades 全量结构比较，不信预填结论。
  if (!sameValue(source.crossCheck, recomputed.crossCheck)) {
    checks.report = false
    issues.push({ code: 'LOOKUP_CROSSCHECK_INVALID', path: '/eligibility/sources/lookup/crossCheck' })
  }

  // 实际输出闭包：四表逐表比较，定位到具体表；_metadata 的 set 也不能漂移。
  const lookupDoc = documents['api/lookups.json']
  const actual = isPlainObject(lookupDoc) && lookupDoc.success === true ? lookupDoc.data : undefined
  if (isPlainObject(actual)) {
    for (const table of LOOKUP_TABLES) {
      if (!sameValue(actual[table], recomputed.lookup[table])) {
        checks.outputs = false
        issues.push({ code: 'CONTENT_BINDING_MISMATCH', path: `api/lookups.json/data/${table}` })
      }
    }
    if (actual._metadata?.set !== recomputed.lookup._metadata.set) {
      checks.outputs = false
      issues.push({ code: 'CONTENT_BINDING_MISMATCH', path: 'api/lookups.json/data/_metadata/set' })
    }
  } else {
    checks.outputs = false
  }

  const status = !checks.converters || !checks.evidence || !checks.report || !checks.outputs
    ? 'mismatch'
    : 'verified'
  return {
    required: true,
    status,
    evidenceRoot,
    checks,
    decoder: { id: loaded.decoded.id, sha256: loaded.decoded.sha256 },
    captures: loaded.captures.map(capture => ({
      id: capture.record.id,
      bytes: capture.record.bytes,
      sha256: capture.record.sha256,
    })),
    counts: {
      captures: loaded.captures.length,
      rows: recomputed.crossCheck.rows.length,
      accepted: LOOKUP_TABLES.reduce((sum, table) => sum + recomputed.crossCheck.counts[table].accepted, 0),
    },
    issues,
  }
}

/**
 * 只读校验一个快照目录或已组装 assets 目录的正式资格。
 * @param {{root: string, layout: 'snapshot'|'assets', lookupEvidenceRoot?: string}} input
 *   lookupEvidenceRoot 省略时按 KIMI_LOOKUP_EVIDENCE_ROOT / KIMI_ROOT 解析，与抓取侧一致
 * @returns {Promise<object>} 含 status/coverage/issues/documents/fileFacts/bundle/core/recalc 的结果
 * @throws {SnapshotReadError} root/manifest/api 不可读等环境错误
 */
export async function verifySnapshotAt(input) {
  const { root, layout } = input || {}
  if (typeof root !== 'string' || root.length === 0) throw new SnapshotReadError('ARGUMENT', 'root 必须是非空路径')
  if (layout !== 'snapshot' && layout !== 'assets') throw new SnapshotReadError('ARGUMENT', "layout 必须是 'snapshot' 或 'assets'")

  let real
  try {
    real = await fs.realpath(root)
  } catch (error) {
    throw new SnapshotReadError('ROOT_NOT_FOUND', `快照目录不存在或不可读：${root}（${error.code || error.message}）`, error)
  }
  const stat = await fs.stat(real)
  if (!stat.isDirectory()) throw new SnapshotReadError('ROOT_NOT_DIRECTORY', `快照路径不是目录：${root}`)

  const issues = []
  const manifestLabel = layout === 'snapshot' ? 'manifest.json' : 'api/manifest.json'
  const manifestPath = layout === 'snapshot' ? path.join(real, 'manifest.json') : path.join(real, 'api', 'manifest.json')
  const { value: manifest } = await readManifest(manifestPath, manifestLabel, issues)
  if (manifest === null) {
    return {
      layout, root: real, version: null, manifest: null,
      documents: Object.create(null), fileFacts: Object.create(null), bundle: null,
      counts: { declared: null, valid: 0, loaded: 0, members: null },
      checks: { manifest: false, files: false, members: false, bundle: false, lookup: null },
      status: 'ineligible', coverage: 'partial', issues, core: null,
      recalc: { required: false, status: 'not-declared', issues: [] },
    }
  }

  // 与原生 DataSync.VERSION_PATTERN 一致：两种布局都先按 [A-Za-z0-9-]{1,80} 拒非法版本。
  // 版本不合格属内容不合格（exit 1），不是环境错误（exit 2）。
  const versionValid = typeof manifest.version === 'string' && SNAPSHOT_LIMITS.version.test(manifest.version)
  if (!versionValid) issue(issues, 'ELIGIBILITY_INVALID', 'manifest/version')

  const { paths, meta, readable } = collectDeclared(manifest, issues)
  const { documents, fileFacts } = readable
    ? await loadFiles(real, paths, meta, issues)
    : { documents: Object.create(null), fileFacts: Object.create(null) }
  const members = await listMembers(real, path.join(real, 'api'), layout, issues)

  // 清单外成员一律不通过；assets 布局下 api/manifest.json 本身不是数据成员。
  const allowed = new Set(paths)
  if (layout === 'assets') allowed.add('api/manifest.json')
  for (const member of members) {
    if (!allowed.has(member)) issue(issues, 'CONTENT_BINDING_MISMATCH', member)
  }

  let bundle = null
  if (layout === 'snapshot' && versionValid && readable) {
    const declaredBundle = manifest.bundle
    const expectedPath = typeof manifest.version === 'string' ? `snapshots/${manifest.version}/data.zip` : null
    const validBundle = declaredBundle && typeof declaredBundle === 'object' &&
      typeof declaredBundle.path === 'string' && expectedPath !== null && declaredBundle.path === expectedPath &&
      Number.isSafeInteger(declaredBundle.size) && declaredBundle.size > 0 && declaredBundle.size <= SNAPSHOT_LIMITS.bundleBytes &&
      typeof declaredBundle.sha256 === 'string' && SNAPSHOT_LIMITS.sha256.test(declaredBundle.sha256)
    if (!validBundle) {
      issue(issues, 'ELIGIBILITY_INVALID', 'manifest/bundle')
    } else {
      const zipPath = path.join(real, 'data.zip')
      let bytes = null
      try {
        const zipStat = await fs.stat(zipPath)
        if (!zipStat.isFile() || zipStat.size !== declaredBundle.size) {
          issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
        } else {
          bytes = await readBounded(zipPath, declaredBundle.size)
          if (bytes === null || bytes.length !== declaredBundle.size || sha256(bytes) !== declaredBundle.sha256) {
            issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
            bytes = null
          }
        }
      } catch {
        issue(issues, 'CONTENT_BINDING_MISMATCH', 'data.zip')
      }
      if (bytes) {
        const inspected = inspectBundle(bytes, paths, meta, issues)
        if (inspected) {
          bundle = {
            path: declaredBundle.path,
            size: declaredBundle.size,
            sha256: declaredBundle.sha256,
            entries: inspected.entries,
            checked: true,
          }
        }
      }
    }
  }

  // 包外复算排在纯核之前：先按要求核原件，再由纯核给出内容资格结论；
  // 两者的问题都计入同一份 issues，任一不满足都不会出现 eligible。
  const recalc = await recalculateLookupCrossCheck({
    documents,
    lookupEvidenceRoot: input.lookupEvidenceRoot,
  })
  issues.push(...recalc.issues)

  const core = validateSnapshotEligibility({ manifest, documents, fileFacts })
  if (core.status === 'eligible') {
    if (!currentPatch(manifest.patch)) issue(issues, 'PATCH_CONFLICT', 'manifest/patch')
    for (const [file, doc] of Object.entries({ manifest, ...documents })) {
      // meta.json 是资格元数据（含冻结 19.1c lookup 证据），非 feed；其内容由纯核全量校验。
      if (file === 'meta.json' || file === 'api/meta.json') continue
      const code = feedConflict(doc)
      if (code) issue(issues, code, file)
    }
  }
  const merged = dedupe([...issues, ...core.issues])
  // 适配器层的成员/SHA/ZIP 问题同样是内容不合格，绝不因纯核单方面 eligible 而放行。
  const status = core.status === 'eligible' && issues.length === 0 ? 'eligible' : 'ineligible'

  return {
    layout,
    root: real,
    version: typeof manifest.version === 'string' ? manifest.version : null,
    manifest,
    documents,
    fileFacts,
    bundle,
    counts: {
      declared: Array.isArray(manifest.files) ? manifest.files.length : 0,
      valid: paths.length,
      loaded: Object.keys(documents).length,
      members: members.length,
    },
    checks: {
      manifest: true,
      files: readable && paths.length > 0,
      members: true,
      bundle: layout === 'snapshot' ? bundle !== null : false,
      lookup: recalc.required ? recalc.status === 'verified' : null,
    },
    status,
    coverage: core.coverage,
    issues: merged,
    core,
    recalc,
  }
}
