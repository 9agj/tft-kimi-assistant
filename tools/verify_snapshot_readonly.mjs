#!/usr/bin/env node
// 只读快照/资源资格校验（T29 / s19-live-v1）。
// 复用 server/snapshot-validation.mjs：snapshot 布局核对 manifest + 文件 + data.zip；
// assets 布局核对 api/manifest.json 与实际 api 成员（不伪称已核不存在的 data.zip）。
// 退出码：0 资格合格；1 内容不合格；2 参数或环境错误。
import path from 'node:path'
import { verifySnapshotAt, SnapshotReadError } from '../server/snapshot-validation.mjs'

const ROOT = process.env.KIMI_ROOT || '/opt/tft-kimi'
const argv = process.argv.slice(2)
const quiet = argv.includes('--quiet')

function option(name) {
  const i = argv.indexOf(`--${name}`)
  if (i === -1) return null
  const next = argv[i + 1]
  if (next === undefined || next.startsWith('--')) return ''
  return next
}

function usageError(message) {
  console.error(`参数错误：${message}`)
  console.error('用法：node tools/verify_snapshot_readonly.mjs [--snapshot <名称|路径> | --assets [目录]] [--quiet]')
  process.exit(2)
}

const snapshotOption = option('snapshot')
const assetsOption = option('assets')
if (snapshotOption !== null && assetsOption !== null) usageError('--snapshot 与 --assets 不能同时使用')

let layout
let dir
if (assetsOption !== null) {
  layout = 'assets'
  dir = assetsOption === '' ? path.join(ROOT, 'android/assets') : assetsOption
} else {
  layout = 'snapshot'
  if (snapshotOption === null) dir = path.join(ROOT, 'data/current')
  else if (snapshotOption.includes('/')) dir = snapshotOption
  else dir = path.join(ROOT, 'data/snapshots', snapshotOption)
}

function codeSummary(issues) {
  const counts = new Map()
  for (const item of issues) counts.set(item.code, (counts.get(item.code) || 0) + 1)
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

let result
try {
  result = await verifySnapshotAt({ root: dir, layout })
} catch (error) {
  if (error instanceof SnapshotReadError) {
    console.error(`无法校验（${error.code}）：${error.message}`)
    process.exit(2)
  }
  console.error(`内部错误：${error && error.stack ? error.stack : error}`)
  process.exit(2)
}

const summary = codeSummary(result.issues)
const version = result.version || '(缺失)'
if (result.status === 'eligible') {
  console.log(`校验通过：${layout} ${version}，${result.counts.loaded} 个文件资格合格（coverage ${result.coverage}）`)
  process.exit(0)
}

console.error(`校验失败：${layout} ${version} 资格 ${result.status}，${result.issues.length} 项问题（${summary.map(([code, n]) => `${code}×${n}`).join(', ') || '(无)'}）`)
if (quiet) {
  console.error(`问题码：${summary.map(([code, n]) => `${code}×${n}`).join(', ') || '(无)'}`)
  process.exit(1)
}

console.log(`快照目录  ${result.root}`)
console.log(`布局      ${layout}`)
console.log(`版本      ${version}`)
console.log(`文件      manifest ${result.counts.declared ?? '未读取'} 条 / 已核 ${result.counts.loaded} 条 / 实际 api 成员 ${result.counts.members ?? '未枚举'} 个`)
if (layout === 'snapshot') {
  console.log(`ZIP       ${result.bundle?.checked === true ? `${result.bundle.entries} 个条目与清单一致` : '未通过核对'}`)
} else {
  console.log('ZIP       assets 布局不含 data.zip，本次不核对 ZIP（不伪称已核）')
}
console.log(`资格      ${result.status}  覆盖 ${result.coverage}`)
if (Array.isArray(result.manifest?.warnings) && result.manifest.warnings.length) {
  console.log(`manifest warnings ${result.manifest.warnings.length} 项：`)
  for (const warning of result.manifest.warnings) console.log(`  - ${JSON.stringify(warning)}`)
}
console.log('')
console.log(`问题 ${result.issues.length} 项（按 code 计数）：`)
for (const [code, n] of summary) console.log(`  ${code} × ${n}`)
console.log('')
console.log('原始资格 issues：')
for (const item of result.issues) console.log(`  - ${JSON.stringify(item)}`)
process.exit(1)
