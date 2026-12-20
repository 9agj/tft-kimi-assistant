import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { deflateSync } from 'node:zlib'

export const EXPECTED_SCRAPE_SHA = 'e8d059736b6a82f0c8bd443fee286700377a0ea4f2770b4d12aac7b6d9d323d2'
export const LOOKUP_SHA = 'cf7af94c874e1809fdeb13e1a52af838e227f86e2d1f151c0ba376e0cfc4cf5e'
export const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
export const META = 'https://api-hc.metatft.com'
export const URLS = {
  lookup: 'https://data.metatft.com/lookups/TFTSet19_latest_zh_cn.json',
  comps: `${META}/tft-comps-api/comps_data?queue=RANKED_TFT`,
  stats: `${META}/tft-comps-api/comps_stats?queue=RANKED_TFT&patch=current&days=1&permit_filter_adjustment=true`,
  units: `${META}/tft-stat-api/units?queue=RANKED_TFT&patch=current&days=1&permit_filter_adjustment=true`,
  items: `${META}/tft-stat-api/items?queue=RANKED_TFT&patch=current&days=1&permit_filter_adjustment=true`,
  augment: `${META}/tft-stat-api/augments_tiers?tft_set=TFTSet19`,
  recommended: 'https://op.gg/zh-cn/tft/tier-list',
  opggStats: 'https://tft-api.op.gg/api/v4/decks?region=global&window=72',
}
export const CLUSTER = 20261204
export const IDS = [101, 102, 103, 104, 105]
export const UNIT_A = 'DA_19_Ahri', UNIT_B = 'DA_AkaliKDA19'
export const ITEM_A = 'DA_InfinityEdge', ITEM_B = 'DA_HandOfJustice'
export const EPOCH = Date.parse('2026-12-04T17:20:00Z')
export const metaId = id => `comp_19_${CLUSTER}_${id}_ranked`
const response = (payload, identity) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(payload), identity })

export async function loadFixtures(repo, lookupFile) {
  const files = []
  async function load(file) {
    const bytes = await fs.readFile(file)
    files.push({ path: await fs.realpath(file), size: bytes.length, sha256: sha(bytes) })
    return JSON.parse(bytes)
  }
  const lookupDoc = await load(lookupFile)
  if (files[0].sha256 !== LOOKUP_SHA) throw new Error('Full lookup fixture SHA mismatch')
  const lookup = lookupDoc.data ?? lookupDoc
  for (const key of ['units', 'items', 'traits', 'augments']) {
    if (!lookup[key]?.length) throw new Error(`Missing lookup ${key}`)
    // This input came from a previously transformed snapshot: remove ONLY its derived cache URL.
    // The real CLI must produce localIcon again; original source fixture bytes remain untouched.
    for (const row of lookup[key]) delete row.localIcon
  }
  const base = path.join(repo, 'server/fixtures/opgg')
  const rec = await load(path.join(base, 'recommended.json'))
  await load(path.join(base, 'lookups.json')) // Identity only: the compact OPGG mapper fixture omits augments.
  const desktop = await load(path.join(base, 'desktop-list.json'))
  const detail = await load(path.join(base, 'desktop-detail.json'))
  const buildup = await load(path.join(base, 'desktop-build-up.json'))
  const oneRec = { ...rec, comps: [rec.comps[0]] }
  const oneStats = { ...desktop, data: [desktop.data[0]] }
  const chunk = 'https://s-stats-platform-cdn.op.gg/app-router/_next/static/chunks/test.js'
  // Same controlled HTML/Flight wrapper as server/opgg.test.mjs:12,62-76; no executable page code is evaluated.
  const html = `<script src="${chunk}"></script><script>self.__next_f.push(${JSON.stringify([1, '1:' + JSON.stringify(['$', 'client', null, { data: oneRec }]) + '\n'])})</script>`
  const generation = oneStats.metadata.generation
  const query = new URLSearchParams({ region: 'global', window: '72', version: generation.artifactVersion, runId: generation.runId })
  const deck = `https://tft-api.op.gg/api/v4/decks/${oneStats.data[0].id}`
  const raw = { tft_set: 'TFTSet19', updated: EPOCH, results: { data: { cluster_id: CLUSTER, cluster_details: {} } } }
  const stats = { tft_set: 'TFTSet19', resolved_patch: { patch: '19.1b' }, results: [{ cluster: '', places: [1000] }] }
  const details = {}
  for (const [i, id] of IDS.entries()) {
    raw.results.data.cluster_details[id] = { units_string: `${UNIT_A},${UNIT_B}`, traits_string: '', name: [{ name: `合成Meta-${id}`, type: 'acceptance-fixture' }] }
    stats.results.push({ cluster: String(id), places: [10 + i, 8, 7, 6, 5, 4, 3, 2] })
    const unitPositions = i === 3 ? {} : { [UNIT_A]: { positions: [{ cell: 'cell_25', count: 20 }] },
      ...(i % 2 === 0 ? { [UNIT_B]: { positions: [{ cell: 'cell_24', count: 10 }] } } : {}) }
    const item = i === 3 ? [] : [{ itemNames: i === 1 ? ITEM_B : ITEM_A,
      units: [{ units: UNIT_A, count: i === 1 ? 21 : 10 + i }, ...(i === 0 ? [{ units: UNIT_B, count: 5 }] : [])] }]
    details[id] = { tft_set: 'TFTSet19', cluster_id: CLUSTER, updated: EPOCH, results: {
      cluster: String(id), positioning: { units: unitPositions }, itemNames: item,
      builds: i === 3 ? [{ unit: UNIT_A, buildName: [] }] : [], final_levels: [], counters: [], trends: [],
      early_options: i % 2 === 0 ? { 4: [{ unit_list: `${UNIT_A}&${UNIT_B}`, count: 10, avg: 4.1, win: 20 }] } : {},
      options: i < 2 ? { 8: [{ units_list: `${UNIT_A}&${UNIT_B}`, count: 20, avg: 3.9, win: 25 }] } : {},
    } }
  }
  const units = { tft_set: 'TFTSet19', games: [{ count: 1000 }], results: [{ unit: UNIT_A, places: [10, 8, 7, 6, 5, 4, 3, 2] }] }
  const items = { tft_set: 'TFTSet19', games: [{ count: 1000 }], results: [{ itemName: ITEM_A, places: [9, 8, 7, 6, 5, 4, 3, 2] }] }
  const augment = { tft_set: 'TFTSet19', tier_list_set: 'TFTSet19', queue_id: 'ranked', updated: EPOCH,
    content: { updated_at: new Date(EPOCH).toISOString(), content: { tierList: [
      { label: 'S', content: [{ id: lookup.augments[0].apiName, type: 'augment' }] },
    ] } } }
  const routes = {
    [URLS.lookup]: response(lookup, 'existing complete S19 lookup fixture, unwrapped data, derived localIcon removed'),
    [URLS.comps]: response(raw, 'synthetic Meta comps: exactly five distinct comp IDs'),
    [URLS.stats]: response(stats, 'synthetic Meta population and placement counts'),
    [URLS.units]: response(units, 'synthetic units catalog statistics schema'),
    [URLS.items]: response(items, 'synthetic items catalog statistics schema'),
    [URLS.augment]: response(augment, 'synthetic augment-ranking schema'),
    [URLS.recommended]: { status: 200, contentType: 'text/html', body: html, identity: 'cropped real recommended fixture + controlled Flight HTML' },
    [URLS.opggStats]: response(oneStats, 'cropped real desktop-list fixture'),
    [`${deck}?${query}`]: response(detail, 'unchanged desktop-detail fixture JSON content'),
    [`${deck}/statistics/build-up?${query}`]: response(buildup, 'unchanged desktop-build-up fixture JSON content'),
  }
  for (const id of IDS) routes[`${META}/tft-comps-api/comp_details?queue=RANKED_TFT&cluster_id=${CLUSTER}&comp=${id}`] = response(details[id], `synthetic Meta comp detail ${id}`)
  return { lookup, raw, stats, details, routes, files, oneRec, oneStats,
    identity: { meta: 'synthetic raw/stats/details/catalog/augment schemas; full lookup from recorded local snapshot',
      opgg: 'controlled stored upstream fixtures: oneRec + oneStats, same Flight wrapper as existing opgg test',
      png: 'generated valid 8x8 RGBA PNG cache; test imagery, not upstream image bytes',
      datatft: 'absent by design: original optional source file-missing path', files,
      responseDigests: Object.entries(routes).map(([url, row]) => ({ url, identity: row.identity, size: Buffer.byteLength(row.body), sha256: sha(row.body) })) } }
}

export function routesFor(fixtures, scenario) {
  const routes = structuredClone(fixtures.routes)
  if (scenario === 'B') for (const url of [URLS.opggStats, URLS.recommended]) routes[url] = {
    status: 503, contentType: 'text/plain', body: `controlled ${scenario}: upstream unavailable`, identity: 'explicit HTTP 503 test double',
  }
  if (scenario === 'C') routes[URLS.comps] = response({ ...fixtures.raw, tft_set: 'TFTSet18' }, 'synthetic mandatory Meta wrong-set response')
  return routes
}

export function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0) }
  return (crc ^ 0xffffffff) >>> 0
}
export function validPng() {
  function chunk(name, data) {
    const type = Buffer.from(name), length = Buffer.alloc(4), crc = Buffer.alloc(4)
    length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data])))
    return Buffer.concat([length, type, data, crc])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 6
  const raw = Buffer.alloc(8 * 33)
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const p = y * 33 + 1 + x * 4; raw[p] = x * 29; raw[p + 1] = y * 31; raw[p + 2] = (x * 17 + y * 7) % 256; raw[p + 3] = 255
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
