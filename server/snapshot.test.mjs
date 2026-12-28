import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { convert } from './model.mjs'
import { validateSnapshot } from './schema.mjs'
import { scrape, writeBundle } from './scrape.mjs'
import { stat, readdir } from 'node:fs/promises'
import { hash, png, verify } from './verify.mjs'
import { reader } from './http.mjs'
import { crc32, deflateSync } from 'node:zlib'

test('Adam7 隔行图标逐轮核验，拒绝非法滤波、缺行及未知编码', () => {
  function chunk(type, body) {
    const bytes = Buffer.alloc(body.length + 12)
    bytes.writeUInt32BE(body.length)
    bytes.write(type, 4)
    body.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  function rgba(width, height, rows, mode = 1) {
    const header = Buffer.from([0,0,0,width,0,0,0,height,8,6,0,0,mode])
    return Buffer.concat([image.subarray(0,8), chunk('IHDR',header), chunk('IDAT',deflateSync(rows)), chunk('IEND',Buffer.alloc(0))])
  }
  png(rgba(1,1,Buffer.alloc(5)))
  const rows = Buffer.alloc(8*8*4 + 15)
  png(rgba(8,8,rows))
  assert.throws(() => png(rgba(8,8,rows.subarray(1))), /PNG_SIZE/)
  assert.throws(() => png(rgba(8,8,rows,2)), /PNG_DIMENSIONS/)
  rows[rows.length-33] = 5
  assert.throws(() => png(rgba(8,8,rows)), /PNG_FILTER/)
})

// Synthetic isolated schema specimens only. No production fixture, file or URL input.
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const icon = `icons/${hash(image)}.png`
function specimen() {
  const tft_set = 'TFTSet97', cluster_id = 31
  const ranked = { tft_set, queue_id: 1100, updated: Date.now() }
  const resolved_patch = { patch: '97.4', b_patch_version: 'b' }
  const games = [{ ...resolved_patch, count: 16 }]
  const places = [1,1,1,1,1,1,1,1]
  const comp = { Cluster: 31001, name: [{ type: 'unit', name: 'U' }], units_string: 'U', traits_string: 'T_1', stars: ['U'] }
  const summary = { count: 2, avg: 3 }
  const results = {
    cluster: '31001', positioning: { units: { U: { positions: [{ cell: 'cell_2', count: 3 }] } } },
    builds: [{ ...summary, cluster: '31001', unit: 'U', buildName: ['I'] }],
    early_options: { 4: [{ ...summary, unit_list: 'U' }] }, options: { 8: [{ ...summary, units_list: 'U' }] },
    counters: [{ against: 31001, place_change: -0.25 }], trends: [{ ...summary, day: '2026-01-01T00:00:00.000Z' }],
  }
  return {
    cluster: { cluster_info: { state: 'published', is_default: true, is_failed: false, is_deleted: false, tft_set, cluster_id, cluster_details: { tft_set, clusters: [comp] } } },
    lookups: { _metadata: { set: tft_set, patch: '97.4b', release: 'synthetic Set97 97.4b live' },
      units: [{ apiName: 'U', name: '测试英雄', cost: 2, traitApiNames: ['T'], code: '001', shopUnit: true }],
      items: [{ apiName: 'I', name: '测试材料', desc: '材料', composition: [] }],
      traits: [{ apiName: 'T', name: '测试羁绊', desc: '羁绊', effects: [{ minUnits: 1 }] }],
      augments: [{ apiName: 'A', name: '测试强化', desc: '强化', rarity: 'Gold' }] },
    stats: { ...ranked, cluster_id, resolved_patch, results: [{ cluster: '', places: [16] }, { cluster: '31001', places: [...places, 8] }] },
    pool: { ...ranked, cluster_id, results: { data: { tft_set, cluster_id, cluster_details: { 31001: comp } } } },
    units: { ...ranked, resolved_patch, games, results: [{ unit: 'U', places }] },
    items: { ...ranked, resolved_patch, games, results: [{ itemName: 'I', places }] },
    details: new Map([['31001', { ...ranked, cluster_id, results }]]),
  }
}
const snapshot = () => convert(specimen(), () => icon)
test('dynamic set and b patch, eight placements, references and position', () => {
  const doc = snapshot()
  assert.equal(doc.set, 97)
  assert.equal(doc.patch, '97.4b')
  assert.deepEqual(doc.comps[0].stats, { count: 8, top4: .5, avg: 4.5, win: .125, pick: .5 })
  assert.deepEqual(doc.comps[0].positions, [{ unit: 'U', cell: 2 }])
})
for (const [name, mutate] of Object.entries({
  pbe: d => d.lookups._metadata.patch = 'pbe',
  shippingPBE: d => d.lookups._metadata.release = 'rls-97.4.0.123.Set97.Shipping.pbe',
  unknownRelease: d => d.lookups._metadata.release = '97.4b',
  conflictingRelease: d => d.lookups._metadata.release = 'live Set97 97.4c',
  conflictingSeason: d => d.lookups._metadata.release = 'live Set96 97.4b',
  otherChannel: d => d.lookups._metadata.channel = 'beta',
  wrongSet: d => d.units.tft_set = 'TFTSet96',
  queue: d => d.pool.queue_id = 1090,
  mixed: d => d.items.resolved_patch = { patch: '97.4', b_patch_version: 'c' },
  mixedGames: d => d.items.games.push({ patch: '97.1', b_patch_version: null }),
  stale: d => d.stats.updated = 1,
  cluster: d => d.details.get('31001').cluster_id++,
  failed: d => d.cluster.cluster_info.is_failed = true,
  missing: d => d.details.clear(),
  placements: d => d.stats.results[1].places.pop() && d.stats.results[1].places.pop(),
  missingItem: d => d.details.get('31001').results.builds[0].buildName.push('missing'),
  badTrait: d => d.lookups.units[0].traitApiNames.push('missing'),
  badReference: d => d.lookups.items[0].composition.push('missing'),
  noPosition: d => d.details.get('31001').results.positioning.units.U.positions = [],
})) test('reject upstream ' + name, () => {
  const source = specimen()
  mutate(source)
  assert.throws(() => convert(source, () => icon))
})

test('offline validation rejects foreign fields, invalid rates and references', () => {
  for (const mutate of [d => d.secret = 'unknown', d => d.patch = '96.4', d => d.channel = 'pbe', d => d.augments = [],
    d => d.comps[0].stats.win = 2, d => d.comps[0].positions[0].cell = 29, d => d.comps[0].late[0].units.push('X'),
    d => d.comps[0].counters[0].id = 'X', d => d.items.push(d.items[0]), d => d.items[0].icon = '../x.png']) {
    const doc = snapshot()
    mutate(doc)
    assert.throws(() => validateSnapshot(doc))
  }
  assert.throws(() => png(image.subarray(0, -2)))
  const broken = Buffer.from(image)
  broken[40] ^= 1
  assert.throws(() => png(broken))
})
test('capture binds exact response bodies and verified manifest privately; rejected input leaves nothing', async t => {
  const dir = await mkdtemp(fileURLToPath(new URL('../../.server-test-', import.meta.url)))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const src = specimen()
  src.lookups.units[0].characterName = 'U'
  const payloads = { latest_cluster_info: src.cluster, comps_stats: src.stats, 'TFTSet97_latest_zh_cn.json': src.lookups,
    comps_data: src.pool, units: src.units, items: src.items, comp_details: src.details.get('31001') }
  const observed = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { hostname, pathname, protocol } = new URL(url)
    assert.equal(protocol, 'https:')
    assert.ok(['api-hc.metatft.com','data.metatft.com','cdn.metatft.com'].includes(hostname))
    assert.equal(options.redirect, 'error')
    const body = pathname.endsWith('.png') ? image : Buffer.from(' ' + JSON.stringify(payloads[pathname.split('/').at(-1)]) + '\n')
    observed.push({ url, bytes: body.length, sha256: hash(body) })
    return { status: 200, url, body: [body] }
  })
  const root = join(dir, 'bundle')
  src.lookups._metadata.patch = 'pbe'
  await assert.rejects(scrape(root), /PBE_LOOKUP/)
  assert.deepEqual(await readdir(dir), [])
  src.lookups._metadata.patch = '97.4b'
  observed.length = 0
  await scrape(root + '/')
  const evidence = `${root}.evidence.json`
  assert.equal((await stat(evidence)).mode & 0o777, 0o600)
  const audit = JSON.parse(await readFile(evidence))
  assert.equal(audit.manifestSha256, hash(await readFile(join(root, 'manifest.json'))))
  assert.equal(audit.lookupRelease, src.lookups._metadata.release)
  assert.deepEqual([audit.channel, audit.set, audit.queue, audit.cluster, audit.patch], ['live', 97, 1100, 31, '97.4b'])
  assert.deepEqual(audit.inputs.map(({ fetchedAt, ...item }) => {
    assert.ok(Number.isFinite(Date.parse(fetchedAt)))
    return item
  }), observed)
  assert.ok(!JSON.stringify(audit).includes('测试英雄'))
  await verify(root)
})
async function distribution(t) {
  const dir = await mkdtemp(fileURLToPath(new URL('../../.server-test-', import.meta.url)))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const name = 'release-ABCDEFGHIJKL', root = join(dir, name)
  await writeBundle(root, { snapshot: snapshot(), assets: new Map([[icon, image]]) })
  await symlink(name, join(dir, 'current'))
  return { root, dir }
}
test('offline CLI, no overwrites, mixed header, traversal and symlink rejection', async t => {
  const { root } = await distribution(t)
  const cli = () => spawnSync(process.execPath, [fileURLToPath(new URL('verify.mjs', import.meta.url)), root]).status
  assert.equal(cli(), 0)
  await assert.rejects(writeBundle(root, { snapshot: snapshot(), assets: new Map() }), { code: 'EEXIST' })
  const path = join(root, 'manifest.json'), original = await readFile(path)
  for (const change of [m => m.patch = '97.4c', m => m.files.push(m.files[0]), m => m.files[0].path = '../secret', m => m.files[0].bytes++]) {
    const m = JSON.parse(original)
    change(m)
    await writeFile(path, JSON.stringify(m))
    await assert.rejects(verify(root))
  }
  await writeFile(path, original)
  await rename(join(root, icon), join(root, '..', 'saved'))
  await symlink('../../saved', join(root, icon))
  assert.equal(cli(), 1)
})
test('read-only HTTP rejects writes, unavailable paths, file corruption and invalid current', async t => {
  const { root, dir } = await distribution(t)
  const server = reader(dir).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const request = (path, method = 'GET') => fetch(`http://127.0.0.1:${server.address().port}/data/${path}`, { method, signal: AbortSignal.timeout(3000) })
  assert.equal((await request('manifest.json')).status, 200)
  assert.equal((await request('snapshot.json', 'HEAD')).status, 200)
  assert.equal((await request(icon)).status, 200)
  assert.equal((await request('snapshot.json', 'POST')).status, 405)
  assert.equal((await request('private.json')).status, 404)
  await writeFile(join(root, 'snapshot.json'), '{}')
  assert.equal((await request('snapshot.json')).status, 503)
  await rename(join(dir, 'current'), join(dir, 'old'))
  await symlink('../other', join(dir, 'current'))
  assert.equal((await request('manifest.json')).status, 503)
})
