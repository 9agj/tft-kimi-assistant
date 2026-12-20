import fs from 'node:fs/promises'
import path from 'node:path'
import { verifySnapshotAt } from '../server/snapshot-validation.mjs'
const root = process.env.KIMI_ROOT || '/opt/tft-kimi'

// T29 P2：创建目标、改名旧 API、prune/copy 之前先核源快照；源不合格时默认 API 与备份保持原样。
// 错误保留适配器给出的原始资格 issues（code/path/recordId），不做静默跳过或洗白。
async function requireEligible(target, layout, label) {
  const result = await verifySnapshotAt({ root: target, layout })
  if (result.status === 'eligible') return result
  const codes = [...new Set(result.issues.map((x) => x.code))].sort()
  const head = result.issues.slice(0, 8).map((x) => `${x.code}${x.path ? ' ' + x.path : ''}${x.recordId ? ' ' + x.recordId : ''}`)
  const more = result.issues.length > head.length ? `；另有 ${result.issues.length - head.length} 项` : ''
  throw new Error(`${label} 资格校验未通过（${result.status}/${result.coverage}）：${head.join('；')}${more}（问题码：${codes.join(', ')}）`)
}

// 显式隔离模式：只创建新产物目录，生产素材、快照、dist、备份均保持原样。
if (process.env.ASSETS_ROOT) {
  for (const key of ['KIMI_ROOT', 'ASSETS_ROOT', 'DATA_ROOT', 'DIST_ROOT']) {
    if (!process.env[key] || !path.isAbsolute(process.env[key])) throw new Error(`${key} must be an explicit absolute path`)
  }
  const sourceAssets = await fs.realpath(path.join(root, 'android/assets'))
  const snapshot = await fs.realpath(process.env.DATA_ROOT)
  const dist = await fs.realpath(process.env.DIST_ROOT)
  const target = path.join(await fs.realpath(path.dirname(process.env.ASSETS_ROOT)), path.basename(process.env.ASSETS_ROOT))
  for (const source of [sourceAssets, snapshot, dist]) {
    if (target === source || target.startsWith(source + path.sep) || source.startsWith(target + path.sep)) throw new Error('Isolated assets must be disjoint from their inputs')
  }
  // 创建目标之前先核输入快照；不合格时不创建任何目标目录。
  await requireEligible(snapshot, 'snapshot', 'DATA_ROOT 快照')
  // mkdir不带recursive：已存在即显式报错，避免复跑覆盖上次成果。
  await fs.mkdir(target)
  for (const entry of await fs.readdir(sourceAssets, { withFileTypes: true })) {
    if (entry.name === 'api' || entry.name === 'www') continue
    await fs.cp(path.join(sourceAssets, entry.name), path.join(target, entry.name), { recursive: true, errorOnExist: true, force: false })
  }
  await fs.cp(path.join(snapshot, 'api'), path.join(target, 'api'), { recursive: true, errorOnExist: true, force: false })
  await fs.copyFile(path.join(snapshot, 'manifest.json'), path.join(target, 'api/manifest.json'))
  await fs.cp(dist, path.join(target, 'www'), { recursive: true, errorOnExist: true, force: false })
  // 创建并复制完成后核目标 assets：api/manifest.json 与真实 api 成员必须一致。
  await requireEligible(target, 'assets', '目标 assets')
  console.log(JSON.stringify({ assets: target, snapshot, dist, mode: 'isolated' }))
  process.exit(0)
}
const assets = path.join(root, 'android/assets')
const oldApi = path.join(assets, 'api')
async function pruneBackups(prefix, keep) {
  const dir = path.join(root, 'backup')
  const names = (await fs.readdir(dir).catch(() => []))
    .filter((n) => n.startsWith(prefix))
    .sort()
  const drop = names.slice(0, Math.max(0, names.length - keep))
  for (const n of drop) {
    await fs.rm(path.join(dir, n), { recursive: true, force: true })
    console.log('prune backup:', n)
  }
}

// T29 P2：backup mkdir / rename oldApi / prune / copy 之前先核 data/current 源快照。
const snapshot = await fs.realpath(path.join(root, 'data/current'))
await requireEligible(snapshot, 'snapshot', 'data/current 快照')
await fs.mkdir(path.join(root, 'backup'), { recursive: true })
if (await fs.stat(oldApi).catch(() => null)) await fs.rename(oldApi, path.join(root, 'backup', 'api-seed-' + Date.now()))
await pruneBackups('api-seed-', 3)
await fs.cp(path.join(snapshot, 'api'), oldApi, { recursive: true })
await fs.copyFile(path.join(snapshot, 'manifest.json'), path.join(oldApi, 'manifest.json'))
// 目标完成后再核：assets 布局（api/manifest.json 与真实 api 成员）。
await requireEligible(assets, 'assets', '目标 assets')
const lk = JSON.parse(await fs.readFile(path.join(oldApi, 'lookups.json'), 'utf8')).data
for (const [cat, rows] of [['champions',lk.units],['items',lk.items],['augments',lk.augments]]) {
  const dir = path.join(assets, 'cdn/file/metatft', cat)
  const allowed = new Set()
  const add = (n) => { allowed.add(n); allowed.add(n.replace(/\.png$/, '.webp')) }
  // 组件按 apiName 拼路径（Item/Champion/Trait），数据按 localIcon 引用（Augment），两套都要留
  for (const x of rows) if (x.apiName) add(x.apiName.toLowerCase() + '.png')
  for (const row of rows) if (row.localIcon?.startsWith('/cdn/')) add(path.basename(row.localIcon))
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) if (entry.isFile() && !allowed.has(entry.name)) await fs.rm(path.join(dir, entry.name))
  // apiName 与 localIcon 不同名时，补一份 apiName 命名的副本，避免组件取不到图
  for (const row of rows) {
    const api = (row.apiName || '').toLowerCase()
    if (!api || !row.localIcon?.startsWith('/cdn/')) continue
    const dst = path.join(dir, api + '.webp')
    if (await fs.stat(dst).catch(() => null)) continue
    const srcBase = path.join(assets, row.localIcon.replace(/^\//, '')).replace(/\.png$/, '')
    for (const ext of ['.webp', '.png']) {
      const src = srcBase + ext
      if (await fs.stat(src).catch(() => null)) { await fs.copyFile(src, dst); break }
    }
  }
}
// 抓取时 cdn 里会重新落地 PNG；这里统一转成 WebP 并删掉 PNG，避免 APK 里两份图共存。
// 客户端请求的是 .png，LocalServer 找不到时会自动回落到同名 .webp。
async function toWebp() {
  const cdnDir = path.join(assets, 'cdn/file/metatft')
  const pngs = []
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.name.endsWith('.png') && entry.name !== 'placeholder.png') pngs.push(full)
    }
  }
  await walk(cdnDir)
  if (pngs.length === 0) return
  const py = `import sys
from PIL import Image
for p in sys.argv[1:]:
    try:
        Image.open(p).convert('RGBA').save(p[:-4] + '.webp', 'WEBP', quality=88, method=6)
        print('ok')
    except Exception as e:
        print('fail', p, e)
`
  const { spawnSync } = await import('node:child_process')
  const r = spawnSync('python3', ['-c', py, ...pngs], { encoding: 'utf8' })
  if (r.status !== 0) { console.log('webp convert skipped:', (r.stderr || '').slice(0, 200)); return }
  const ok = (r.stdout.match(/^ok$/gm) || []).length
  for (const p of pngs) {
    if (await fs.stat(p.slice(0, -4) + '.webp').then(s => s.size > 100).catch(() => false)) await fs.rm(p, { force: true })
  }
  console.log(`webp: ${ok}/${pngs.length} converted, png removed`)
}
await toWebp()

const dist = path.join(root, 'frontend/apps/react/dist')
const www = path.join(assets,'www')
if (await fs.stat(www).catch(() => null)) await fs.rename(www,path.join(root,'backup','www-' + Date.now()))
await pruneBackups('www-', 3)
await fs.cp(dist,www,{recursive:true})
console.log('Fresh S19 snapshot and web build staged; seed API kept outside APK')
