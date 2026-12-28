import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { convert, current, qualify } from './model.mjs'
import { check, tables, validateSnapshot } from './schema.mjs'
import { decode, hash, MiB, png, verify } from './verify.mjs'

const base = 'https://api-hc.metatft.com/'
const comps = base + 'tft-comps-api/'
const query = '?queue=1100&patch=current&days=1&permit_filter_adjustment=true'
const clusterUrl = comps + 'latest_cluster_info'
const statsUrl = comps + 'comps_stats' + query
async function download(url, image, inputs) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) })
  check(response.status === 200 && response.url === url, 'HTTP_' + response.status)
  const blocks = []
  let length = 0
  for await (const block of response.body) {
    length += block.length
    check(length <= (image ? 1 : 16) * MiB, 'RESPONSE_SIZE')
    blocks.push(block)
  }
  const bytes = Buffer.concat(blocks)
  inputs.push({ url, fetchedAt: new Date().toISOString(), bytes: bytes.length, sha256: hash(bytes) })
  if (image) {
    png(bytes)
    return bytes
  }
  return decode(bytes)
}
function asset(key, row) {
  const id = key === 'champions' ? row.characterName : row.apiName
  check(typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id) && !/pbe/i.test(id), 'ICON_ID')
  return `https://cdn.metatft.com/file/metatft/${key}/${id.toLowerCase()}.png`
}
export async function collect() {
  const inputs = []
  const get = (url, image = false) => download(url, image, inputs)
  const cluster = await get(clusterUrl)
  const { season, clusterId, members } = current(cluster)
  const stats = await get(statsUrl)
  const lookupUrl = `https://data.metatft.com/lookups/${season}_latest_zh_cn.json`
  const lookups = await get(lookupUrl)
  const target = qualify(cluster, stats, lookups)
  const pool = await get(comps + 'comps_data?queue=1100')
  const units = await get(base + 'tft-stat-api/units' + query)
  const items = await get(base + 'tft-stat-api/items' + query)
  check(members.length > 0 && members.length <= 256 && members.every(n => Number.isSafeInteger(n) && n > 0), 'CLUSTER_SIZE')
  const details = new Map()
  for (const id of members) {
    const detail = await get(`${comps}comp_details?queue=1100&cluster_id=${clusterId}&comp=${id}`)
    details.set(String(id), detail)
  }
  const assets = new Map(), paths = new Map()
  let bytes = 0
  for (const key of tables.slice(0, 4)) {
    const rows = lookups[key === 'champions' ? 'units' : key]
    check(Array.isArray(rows) && rows.length && paths.size + rows.length < 4096, 'ICON_LIMIT')
    for (const row of rows) {
      const url = asset(key, row)
      const data = await get(url, true)
      const path = `icons/${hash(data)}.png`
      bytes += data.length
      check(bytes <= 256 * MiB, 'PACKAGE_SIZE')
      assets.set(path, data)
      paths.set(url, path)
    }
  }
  // A moving current pointer must not splice two releases into one package.
  const lastLookup = await get(lookupUrl)
  const last = qualify(await get(clusterUrl), await get(statsUrl), lastLookup)
  check(last.clusterId === clusterId && last.season === season && last.patch === target.patch &&
    JSON.stringify(lookups) === JSON.stringify(lastLookup), 'ROLLOVER')
  const snapshot = convert({ cluster, stats, lookups, pool, units, items, details }, (key, row) => paths.get(asset(key, row)))
  const { channel, set, patch, generatedAt } = snapshot
  const lookupRelease = lookups._metadata.release
  check(/^[A-Za-z0-9 ._-]{1,150}$/.test(lookupRelease), 'RELEASE_LABEL')
  const evidence = { generatedAt, channel, set, patch, queue: stats.queue_id, cluster: clusterId, lookupRelease, inputs }
  return { snapshot, assets, evidence }
}
export async function writeBundle(root, { snapshot, assets }) {
  validateSnapshot(snapshot)
  const { schema, source, channel, set, patch, generatedAt } = snapshot
  const manifest = { schema, source, channel, set, patch, generatedAt, files: [] }
  await mkdir(root)
  await mkdir(join(root, 'icons'))
  async function put(path, data) {
    const sha256 = hash(data)
    check(path === 'snapshot.json' || path === `icons/${sha256}.png`, 'OUTPUT_PATH')
    await writeFile(join(root, path), data, { flag: 'wx' })
    manifest.files.push({ path, bytes: data.length, sha256 })
  }
  await put('snapshot.json', Buffer.from(JSON.stringify(snapshot)))
  for (const [path, data] of assets) await put(path, data)
  await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx' })
  return verify(root)
}
export async function scrape(out) {
  const root = resolve(out)
  const bundle = await collect()
  const { bytes } = await writeBundle(root, bundle)
  const evidence = { ...bundle.evidence, manifestSha256: hash(bytes) }
  await writeFile(`${root}.evidence.json`, JSON.stringify(evidence), { flag: 'wx', mode: 0o600 })
  return bundle.snapshot
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    check(process.argv.length === 4 && process.argv[2] === '--out' && process.argv[3], 'USAGE')
    const snapshot = await scrape(process.argv[3])
    console.log('verified', snapshot.patch, snapshot.comps.length)
  } catch (e) {
    console.error('Rejected:', /^[A-Z_0-9]+$/.test(e.message) ? e.message : 'ACQUISITION_FAILED')
    process.exitCode = 1
  }
}
