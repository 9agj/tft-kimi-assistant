import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile, writeFile, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCatalog } from '../catalog/index.mjs'
import { collectMeta } from '../ranking/index.mjs'
import { collectOp, readBoard } from './op-source.mjs'
import { convertOp } from './op-model.mjs'
import { prepareIcons } from './icons.mjs'
import { concurrent, requireData as check, sha256 } from './shared.mjs'

const run = promisify(execFile)
const project = fileURLToPath(new URL('../', import.meta.url))
const hosts = new Set(['op.gg', 'c-tft-api.op.gg', 'tft-api.op.gg', 'game.gtimg.cn', 'api-hc.metatft.com'])

async function download(url) {
  const u = new URL(url)
  check(u.protocol === 'https:' && hosts.has(u.hostname) && !u.port && !u.username && !u.password && !/pbe|_latest/i.test(u.href), '拒绝未确认来源')
  const { stdout } = await run('curl', ['-q', '--silent', '--show-error', '--fail', '--proto', '=https', '--connect-timeout', '12', '--max-time', '45', '--retry', '2', '--retry-max-time', '95', '--max-filesize', '33554432', '--write-out', '%{http_code}', '--', u.href], { encoding:'buffer', maxBuffer:33554435, timeout:145000 })
  check(stdout.length > 3 && stdout.subarray(-3).toString() === '200', '来源未返回完整内容：' + u.hostname)
  return stdout.subarray(0,-3)
}

export function encodeRoster(units, codes, set) {
  check(Array.isArray(units) && units.length && Number.isSafeInteger(set) && set > 0, '阵容或赛季无效')
  const parts = units.map(unit => codes.get(unit))
  if (parts.length > 10 || parts.some(v => typeof v !== 'string' || !/^[0-9a-f]{3}$/i.test(v) || v === '000')) return ''
  return '02' + parts.join('').toLowerCase().padEnd(30,'0') + 'TFTSet' + set
}

export async function assemble(output) {
  const target = resolve(output)
  await mkdir(target, { recursive:true })
  const work = await mkdtemp(join(target,'build-'))
  const root = join(work,'static')
  await mkdir(root)
  const inputs = []
  async function get(url) {
    const bytes = await download(url)
    inputs.push({url, size:bytes.length, sha256:sha256(bytes), fetchedAt:new Date().toISOString()})
    return bytes
  }
  const op = await collectOp(get)
  const generation = op.comps.value.generation
  const {set,patch} = generation
  const catalog = await buildCatalog({...op,get})
  const meta = await collectMeta({get,catalog,set,patch})
  const global = convertOp(op,catalog)
  check(global.length === op.comps.value.comps.length && meta.comps.length > 0, '榜单不完整')
  for (const c of meta.comps) c.code = encodeRoster(c.units,catalog.codes,set)
  const {champions,items,traits,augments} = catalog
  const comps = [...meta.comps,...global]
  const gaps = {
    codes:comps.filter(c=>!c.code).map(c=>c.id),
    stages:augments.filter(a=>!a.stages?.length).map(a=>a.id),
    positions:comps.filter(c=>c.positions.length !== c.units.length).map(c=>c.id),
    counters:comps.filter(c=>!c.counters.length).map(c=>c.id)
  }
  await writeFile(join(work,'coverage.json'),JSON.stringify({generation,meta:meta.evidence,gaps},null,2))
  const files = await prepareIcons(catalog,set,get,root)
  await concurrent(files,5,async file=>{
    const bytes = await readFile(join(root,file.path))
    check(bytes.length === file.size && sha256(bytes) === file.sha256, '图标回读不一致')
  })
  const last = await readBoard(get)
  check(['set','patch','runId','artifactVersion'].every(k=>generation[k] === last.value.generation[k]), '全球榜在生成期间切换批次')
  const generatedAt = new Date().toISOString()
  const header = {schema:4,set,patch,generatedAt}
  const snapshot = Buffer.from(JSON.stringify({...header,champions,traits,items,augments,comps}))
  const digest = sha256(snapshot)
  files.unshift({path:'snapshot.json',size:snapshot.length,sha256:digest})
  await writeFile(join(root,'snapshot.json'),snapshot)
  check(sha256(await readFile(join(root,'snapshot.json'))) === digest, '快照回读不一致')
  await writeFile(join(work,'sources.json'),JSON.stringify({generation,digest,inputs},null,2))
  await run(process.execPath,[join(project,'web/build.mjs'),root],{cwd:project,timeout:60000})
  await writeFile(join(root,'manifest.json'),JSON.stringify({...header,files}))
  const qa = await run(process.execPath,[join(project,'qa/check.mjs'),root],{cwd:project,timeout:120000})
  await writeFile(join(work,'validation.log'),qa.stdout)
  const missing = Object.fromEntries(Object.entries(gaps).map(([key,rows])=>[key,rows.length]))
  check(meta.comps.some(c=>c.positions.length) && global.some(c=>c.positions.length) && comps.some(c=>c.code) && meta.comps.some(c=>c.counters.length), '核心详情整体缺失，禁止发布')
  check(comps.every(c=>c.trends.length && c.builds.length && c.early.length), '核心统计缺失，禁止发布')
  console.log('缺证字段覆盖报告（不填充）', missing)
  const verified = join(work,'verified')
  await rename(root,verified)
  return {verified,digest,set,patch,files:files.length,comps:comps.length}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  check(process.argv.length === 3, '请指定隔离构建父目录')
  console.log(await assemble(process.argv[2]))
}
