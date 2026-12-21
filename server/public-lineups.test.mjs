import test from 'node:test'
import { currentPatch, feedConflict } from '../shared/snapshot-eligibility.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataTftGuides, dataTftRankings, publicLineups, metaRows } from './public-lineups.mjs'

test('DataTFT 榜单按页面标注读取百分比，不把出场率误当选取率', () => {
  const card = { title:'护卫 贾克斯', tier:'S', units:[{name:'贾克斯'}], metrics:{出场率:'0.41',前四率:'55.7%',登顶率:'18.8%',平均排名:'4.16'} }
  const sample = { heading:'热门阵容\nS19\nS18\n版本: 19.2b\n最近五天\n钻石及以上', cards:[card] }
  const group = dataTftRankings(sample)
  assert.equal(group.patch,'19.2b')
  assert.deepEqual(group.entries[0].stats, { avg:4.16, top4Rate:55.7, firstRate:18.8 })
  assert.throws(() => dataTftRankings({...sample, heading:'版本: 18.9'}))
  assert.throws(() => dataTftRankings({...sample, cards:[{...card, metrics:{...card.metrics,前四率:'-1%'}}]}))
})

test('19.2 公开参考：拒绝旧补丁、未声明版本和嵌套测试服信息', () => {
  for (const patch of ['19.2', '19.2b']) assert.equal(currentPatch(patch), true)
  for (const patch of [undefined, '19.1', '19.1c', '19.20', '19.2a', 'pbe']) assert.equal(currentPatch(patch), false)
  assert.equal(feedConflict({ patch: '19.2', entries: [{ sourceMeta: { patch: '19.1' } }] }), 'PATCH_CONFLICT')
  assert.equal(feedConflict({ patch: '19.2b', data: { queue: 'PBE' } }), 'SOURCE_PBE')
  assert.equal(feedConflict({ request: { identity: { patch: 'current' } } }), null)
  assert.equal(feedConflict({ patch: 'current' }), 'PATCH_CONFLICT')
  assert.equal(feedConflict({ seededFrom: '_latest_zh_cn.json' }), 'SOURCE_PBE')
  assert.equal(feedConflict({ patchInfo: { base: '19.1', sub: 'c' } }), 'PATCH_CONFLICT')
  assert.equal(feedConflict({ patchInfo: { base: '19.2', sub: 'a' } }), 'PATCH_CONFLICT')
  assert.equal(feedConflict({ patch: 19.1 }), 'PATCH_CONFLICT')
  assert.equal(feedConflict({ resolved_patch: { patch: '19.2', b_patch_version: 'b' } }), null)
})

const loc = path => `<url><loc>https://www.datatft.com/comps/tier/${path}</loc><lastmod>2026-12-21T07:29:49Z</lastmod></url>`
test('公开攻略目录只取本站中文地址，按 ID 去重，不生成战绩', () => {
  const rows = dataTftGuides(loc('16415-合奏十七-娑娜') + loc('16415-名字') + loc('2-other?lang=en') + loc('1-../abc') + '<loc>https://invalid.example/comps/tier/8-其他</loc>')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, '合奏十七 娑娜')
  assert.equal(rows[0].id, 'datatft_16415')
  assert.equal(rows[0].stats, undefined)
})

test('正式统计和公开词条必须同补丁，不混用 PBE 或其它代次', () => {
  const pool = { tft_set: 'TFTSet19', queue_id: 1100, cluster_id: 431, results: { data: { cluster_id: 431, tft_set: 'TFTSet19', cluster_details: { 431000: { Cluster: 431000, units_string: 'DA_Ashe19', name: [{ type: 'unit', name: 'DA_Ashe19' }] } } } } }
  const stats = { ...pool, resolved_patch: {patch:'19.2',b_patch_version:'b'}, results: [{cluster:'',places:[80]},{cluster:'431000',count:8,places:[1,1,1,1,1,1,1,1,8]}] }
  const lookup = {version:'19.2b',units:[{apiName:'DA_Ashe19',name:'艾希'}],traits:[],items:[]}
  const rows = metaRows(pool,stats,lookup)
  assert.equal(rows[0].title, '艾希')
  assert.equal(rows[0].stats.top4Rate, 50)
  for (const version of ['19.1c','pbe',undefined]) assert.throws(() => metaRows(pool, stats, {...lookup, version}))
  assert.throws(() => metaRows({...pool,channel:'PBE'},stats,lookup))
  assert.throws(() => metaRows(pool,{...stats,resolved_patch:{patch:'19.1'}},null))
  assert.throws(() => metaRows({...pool,cluster_id:430},stats,lookup))
  assert.equal(metaRows(pool, stats, null)[0].units[0].name, 'DA_Ashe19')
  assert.throws(() => metaRows(pool, {...stats, resolved_patch:{patch:'pbe'}}, null))
})

test('动态榜失败一分钟后按需重试，成功的攻略目录保留抓取时间且不重复请求', async () => {
  let now = 0, guides = 0, rankings = 0
  const read = publicLineups(async url => {
    if (!url.endsWith('/sitemap.xml')) throw new Error('offline')
    guides++
    return new Response(loc('16415-合奏十七-娑娜'))
  }, () => now, async () => {
    if (++rankings === 1) throw new Error('阵容加载失败，重试')
    return { source: 'datatft', scope: '统计', entries: [{ id: 'sample' }] }
  })
  const first = await read()
  assert.equal(first.length, 1)
  now = 59999
  assert.deepEqual(await read(), first)
  assert.equal(rankings, 1)
  now = 60000
  const [a, b] = await Promise.all([read(), read()])
  assert.deepEqual(a, b)
  assert.deepEqual(a.map(group => group.scope), ['统计', '一图流攻略目录'])
  assert.equal(a[0].fetchedAt, new Date(now).toISOString())
  assert.deepEqual(a[1], first[0])
  assert.deepEqual([rankings, guides], [2, 1])
  now = 900000
  await read()
  assert.deepEqual([rankings, guides], [2, 2])
})

test('实际 HTTP 服务允许跨端口 Cache-Control 预检，正常读取且保持只读', async t => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const fixtureRoot = await fs.mkdtemp(path.join(tmpdir(), 'kimi-http-'))
  t.after(() => fs.rm(fixtureRoot, { recursive: true, force: true }))
  await fs.mkdir(path.join(fixtureRoot, 'data/current'), { recursive: true })
  await fs.writeFile(path.join(fixtureRoot, 'data/current/manifest.json'), '{"fixture":"http-proof"}\n')

  const portProbe = net.createServer()
  await new Promise((resolve, reject) => portProbe.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = portProbe.address()
  await new Promise((resolve, reject) => portProbe.close(error => error ? reject(error) : resolve()))

  const child = spawn(process.execPath, [path.join(here, 'http.mjs')], {
    cwd: here,
    env: { ...process.env, KIMI_ROOT: fixtureRoot, PORT: String(port) },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  t.after(() => child.kill())
  const base = `http://127.0.0.1:${port}`
  let ready = false
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) throw new Error(`HTTP server exited early (${child.exitCode})`)
    try {
      const response = await fetch(`${base}/health`)
      if (response.ok) { ready = true; break }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.equal(ready, true, '本地 HTTP 服务应启动')

  const preflight = await fetch(`${base}/api/manifest.json`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://127.0.0.1:4173',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'cache-control',
    },
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*')
  assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /cache-control/i)

  const get = await fetch(`${base}/api/manifest.json`, { headers: { Origin: 'http://127.0.0.1:4173' } })
  assert.equal(get.status, 200)
  assert.equal(get.headers.get('access-control-allow-origin'), '*')
  assert.deepEqual(await get.json(), { fixture: 'http-proof' })

  const missing = await fetch(`${base}/api/missing.json`)
  assert.equal(missing.status, 404)
  assert.equal(missing.headers.get('access-control-allow-origin'), '*')
  assert.deepEqual(await missing.json(), { success: false, message: 'Resource not found' })

  const write = await fetch(`${base}/api/manifest.json`, { method: 'POST', body: '{"changed":true}' })
  assert.equal(write.status, 405)
  assert.equal(await fs.readFile(path.join(fixtureRoot, 'data/current/manifest.json'), 'utf8'), '{"fixture":"http-proof"}\n')
})

test('单源可用时仍能返回，重复请求合并，缓存只做临时参考', async () => {
  let calls = 0, now = 1000
  const read = publicLineups(async url => {
    if (!url.endsWith('/sitemap.xml')) throw new Error('offline')
    calls++
    return new Response(loc('16415-合奏十七-娑娜'))
  }, () => now, async () => { throw new Error('没有可用的浏览器') })
  const [a,b] = await Promise.all([read(),read()])
  assert.deepEqual(a,b)
  assert.deepEqual(a.map(g=>g.source),['datatft'])
  assert.equal(calls,1)
  await read()
  assert.equal(calls,1)
  now += 4*3600000
  await read()
  assert.equal(calls,2)
})
