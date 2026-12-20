#!/usr/bin/env node
// 旧内容、新版本号重发（T29 P2）：只允许「完整合格」的既有快照按严格更大的唯一版本号原样
// 重发；PBE/unknown/成员或 ZIP 不一致等不合格源一律拒绝，不能靠换版本号洗白。
// 默认 dry-run；加 --apply 才落盘，落盘后先核内容/ZIP 与目标资格，最后才原子切换 current。
// 用法：node tools/republish-snapshot.mjs --to 20261127T120000-429 [--from <ver>] [--note "原因"] [--apply]
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { verifySnapshotAt, SNAPSHOT_LIMITS } from '../server/snapshot-validation.mjs'

const ROOT = process.env.KIMI_ROOT || '/opt/tft-kimi'
const SNAP = path.join(ROOT, 'data/snapshots')
const VERSION = /^\d{8}T\d{6}-\d+$/
const arg = (k, d = null) => {
  const i = process.argv.indexOf('--' + k)
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d
}
const APPLY = process.argv.includes('--apply')
const to = arg('to')
const note = arg('note', '')
let from = arg('from')

const die = m => { console.error('错误: ' + m); process.exit(2) }
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
// 既有客户端按版本字典序单调升级；合法 ASCII 版本的 JS > 与 Java compareTo 同序。
const isStrictlyGreater = (a, b) =>
  SNAPSHOT_LIMITS.version.test(a) && SNAPSHOT_LIMITS.version.test(b) && a > b
const describe = result => {
  const codes = [...new Set(result.issues.map(x => x.code))].sort()
  const head = result.issues.slice(0, 12).map(x => `${x.code}${x.path ? ' ' + x.path : ''}${x.recordId ? ' ' + x.recordId : ''}`)
  const more = result.issues.length > head.length ? `；另有 ${result.issues.length - head.length} 项` : ''
  return `${result.status}/${result.coverage}：${head.join('；')}${more}（问题码：${codes.join(', ')}）`
}
const refuse = (label, result) => {
  console.error(`拒绝重发：${label} 资格不合格（${describe(result)}）`)
  for (const x of result.issues) console.error('  - ' + JSON.stringify(x))
  process.exit(1)
}

if (!to) die('缺少 --to <新版本号>')
if (!VERSION.test(to) || !SNAPSHOT_LIMITS.version.test(to)) die(`新版本号格式应为 YYYYMMDDTHHMMSS-<build> 且长度不超过 80，收到 ${to}`)
let currentVersion = null
try { currentVersion = path.basename(fs.readlinkSync(path.join(ROOT, 'data/current'))) }
catch (error) {
  // 显式 --from 且尚无 current 的既有初次发布路径保留；其它读取失败不忽略。
  if (!from || error.code !== 'ENOENT') die('无法确定 data/current 版本（须为可读符号链接）')
}
if (currentVersion !== null && !SNAPSHOT_LIMITS.version.test(currentVersion)) die('data/current 版本格式无效')
if (!from) from = currentVersion
// 工具输入保持原时间戳-build 形状，同时必须满足原生的 1..80 字符约束。
if (!VERSION.test(from) || !SNAPSHOT_LIMITS.version.test(from)) die(`源版本号格式应为 YYYYMMDDTHHMMSS-<build> 且长度不超过 80，收到 ${from}`)
const srcDir = path.join(SNAP, from)
const dstDir = path.join(SNAP, to)
if (!fs.existsSync(srcDir)) die(`源快照不存在: ${srcDir}`)
if (fs.existsSync(dstDir)) die(`目标快照已存在，拒绝覆盖: ${dstDir}`)
if (to === from) die('新旧版本号相同')
if (!isStrictlyGreater(to, from)) die(`新版本号必须严格大于源版本号：${to} <= ${from}`)
if (currentVersion !== null && !isStrictlyGreater(to, currentVersion)) {
  die(`新版本号必须严格大于当前发布版本号：${to} <= ${currentVersion}`)
}

// dry-run 与 apply 都必须先过同一有界资格门；清单只取这次已读取的同一对象，不同步重读。
const source = await verifySnapshotAt({ root: srcDir, layout: 'snapshot' })
const srcManifest = source.manifest
if (srcManifest && srcManifest.version !== from) die(`源快照 manifest.version=${srcManifest.version} 与目录版本 ${from} 不一致`)
if (source.status !== 'eligible') refuse(`源快照 ${from}`, source)
if (!srcManifest.bundle || srcManifest.bundle.path !== `snapshots/${from}/data.zip`) {
  die(`源快照 bundle.path 必须是 snapshots/${from}/data.zip，收到 ${srcManifest.bundle && srcManifest.bundle.path}`)
}
if (currentVersion !== null) {
  // basename 只承诺版本名；只有同一真实目录才能复用已核过的 source。
  let currentRoot
  try { currentRoot = fs.realpathSync(path.join(ROOT, 'data/current')) }
  catch (error) { die(`无法确定 data/current 实际目录身份：${error.code || error.name}：${error.message}`) }
  // 历史 --from 不能绕过当前发布版本；不把 current 的不合格内容当作重发源。
  const published = source.root === currentRoot ? source
    : await verifySnapshotAt({ root: currentRoot, layout: 'snapshot' })
  if (!published.manifest) refuse(`当前发布快照 ${currentVersion}`, published)
  if (published.version !== currentVersion) die('data/current 指针与实际 manifest.version 不一致，无法证明版本递增')
  if (!isStrictlyGreater(to, published.version)) die(`新版本号必须严格大于当前发布版本号：${to} <= ${published.version}`)
}

const newManifest = {
  ...srcManifest,
  version: to,
  republishedFrom: from,
  republishedAt: new Date().toISOString(),
  bundle: { ...srcManifest.bundle, path: `snapshots/${to}/data.zip` },
  ...(note ? { republishNote: note } : {}),
}

// 逐文件比对用清单
const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name)
  return e.isDirectory() ? walk(p, base) : [path.relative(base, p)]
})

console.log(JSON.stringify({
  mode: APPLY ? 'apply' : 'dry-run',
  from, to,
  source: {
    version: srcManifest.version,
    fetchedAt: srcManifest.fetchedAt,
    sourceUpdated: srcManifest.sourceUpdated,
    counts: srcManifest.counts,
    eligibility: { status: source.status, coverage: source.coverage },
  },
  note: note || null,
  plan: [
    `复制 ${srcDir} → ${dstDir}`,
    `把 manifest.version 由 ${srcManifest.version} 改写为 ${to}`,
    `把 bundle.path 改写为 snapshots/${to}/data.zip（size/sha 不变）`,
    APPLY ? '复核内容/ZIP 与目标资格后原子切换 data/current' : '（dry-run 不落盘、不切换）',
  ],
}, null, 2))

if (!APPLY) { console.log('\n未加 --apply，未做任何改动。'); process.exit(0) }

// 1) 复制
fs.cpSync(srcDir, dstDir, { recursive: true })
// 2) 改写 manifest（源 sourceUpdated/fetchedAt 原样保留，republishedAt 单列）
fs.writeFileSync(path.join(dstDir, 'manifest.json'), JSON.stringify(newManifest, null, 2) + '\n')
// 3) 校验：除 manifest.json 外，两棵树的文件集合与哈希必须完全一致（含 data.zip）
const a = walk(srcDir).filter(p => p !== 'manifest.json').sort()
const b = walk(dstDir).filter(p => p !== 'manifest.json').sort()
if (a.join('\n') !== b.join('\n')) die('文件集合不一致，已中止（目标目录保留，请人工检查）')
const diffs = a.filter(p => sha(path.join(srcDir, p)) !== sha(path.join(dstDir, p)))
if (diffs.length) die(`内容不一致 ${diffs.length} 个文件，已中止: ${diffs.slice(0, 5).join(', ')}`)

// 3.5) 目标资格复核：改写后的清单必须仍与真实文件/ZIP 一致；不合格不切换 current。
const target = await verifySnapshotAt({ root: dstDir, layout: 'snapshot' })
if (target.status !== 'eligible') refuse(`目标快照 ${to}`, target)

// 4) 原子切换 current
const tmpLink = path.join(ROOT, 'data/.current.next')
try { fs.unlinkSync(tmpLink) } catch {}
fs.symlinkSync(path.join('snapshots', to), tmpLink)
fs.renameSync(tmpLink, path.join(ROOT, 'data/current'))

console.log(JSON.stringify({
  ok: true, to,
  verifiedFiles: a.length,
  current: fs.readlinkSync(path.join(ROOT, 'data/current')),
  manifest: {
    version: newManifest.version,
    republishedFrom: newManifest.republishedFrom,
    republishedAt: newManifest.republishedAt,
    sourceUpdated: newManifest.sourceUpdated,
    fetchedAt: newManifest.fetchedAt,
    bundlePath: newManifest.bundle.path,
  },
}, null, 2))
