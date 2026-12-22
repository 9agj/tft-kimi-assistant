import test from 'node:test'
import { currentPatch, feedConflict } from '../shared/feed-policy.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataTftGuides, dataTftRankings, publicLineups, metaRows, readDataTft } from './public-lineups.mjs'

const fakeController = (nodes, current, selected = []) => async (url, init = {}) => {
  if (!url.startsWith('http://127.0.0.1:9099/')) throw new Error('unexpected controller origin')
  if ((init.method || 'GET') === 'PUT') {
    selected.push(JSON.parse(init.body).name)
    return Response.json({})
  }
  return Response.json({ all: nodes, now: current })
}
const fakeChromium = (responses, launchOptions = []) => ({
  async launch(options) {
    launchOptions.push(options)
    const result = responses.shift()
    return {
      async newPage() {
        const response = {
          url: () => 'https://api.datatft.com/team/list',
          request: () => ({ method: () => 'POST' }),
          ok: () => true,
          status: () => 200,
          headers: () => result.headers || {},
          json: async () => result.body,
        }
        return {
          waitForResponse: async () => response,
          goto: async () => ({ ok: () => true, status: () => 200, headers: () => ({}) }),
          url: () => 'https://www.datatft.com/comps?season=19',
          locator(selector) {
            if (selector === '.comp-view') return { evaluate: async () => result.view }
            return { or() { return this }, first() { return this }, waitFor: async () => {} }
          },
          getByText: () => ({ isVisible: async () => false }),
        }
      },
      close: async () => {},
    }
  },
})
const validRankingView = {
  heading: '热门阵容\nS19\n版本: 19.2b\n最近五天\n钻石及以上',
  cards: [{ title: '护卫 贾克斯', tier: 'S', units: [{ name: '贾克斯' }], metrics: { 平均排名: '4.16', 登顶率: '18.8%', 前四率: '55.7%' } }],
}

test('DataTFT 代理轮换从当前节点下一位开始，42000 后仅切到另一节点', async () => {
  const selected = [], launches = []
  const result = { success: true, code: 1, patch: '19.2b', tft_set: 'TFTSet19', queue_id: 1100, data: [{ id: 1, title: '护卫 贾克斯', tier: 'S', heros: [{ id: '9191001', key: 'TFT19_Jax' }] }] }
  const chromium = fakeChromium([
    { body: { success: false, code: 42000, message: '2分钟后重试' } },
    { body: result, view: validRankingView },
  ], launches)
  const group = await readDataTft({
    proxy: { enabled: '1', url: 'http://127.0.0.1:1084', rotateGroup: 'TEST_ROTATE_A', controller: 'http://127.0.0.1:9099' },
    chromium, controllerFetch: fakeController(['A', 'B', 'C'], 'A', selected), now: () => 1000,
  })
  assert.equal(group.entries.length, 1)
  assert.deepEqual(selected, ['B', 'C'])
  assert.equal(launches.length, 2)
  assert.deepEqual(launches.map(x => x.proxy.server), ['http://127.0.0.1:1084', 'http://127.0.0.1:1084'])
})

test('DataTFT 全节点被 42000 拒绝时抛出 code 与 retryAfter，节点不重复', async () => {
  const selected = []
  const chromium = fakeChromium(Array.from({ length: 5 }, () => ({ body: { success: false, code: 42000, message: '2分钟后重试' } })))
  await assert.rejects(readDataTft({
    proxy: { enabled: 'yes', url: 'http://127.0.0.1:1084', rotateGroup: 'TEST_ROTATE_B', controller: 'http://127.0.0.1:9099' },
    chromium, controllerFetch: fakeController(['A', 'B', 'C', 'D', 'E', 'F', 'G'], 'A', selected), now: () => 1000,
  }), error => {
    assert.equal(error.code, 42000)
    assert.equal(error.retryAfter, new Date(121000).toISOString())
    return true
  })
  assert.deepEqual(selected, ['B', 'C', 'D', 'E', 'F'], 'bounded to five unique nodes')
  await assert.rejects(readDataTft({
    proxy: { enabled: 'yes', url: 'http://127.0.0.1:1084', rotateGroup: 'TEST_ROTATE_B', controller: 'http://127.0.0.1:9099' },
    chromium: fakeChromium([]), controllerFetch: fakeController(['A', 'B', 'C', 'D', 'E', 'F', 'G'], 'A', selected), now: () => 1000,
  }), error => error.code === 42000 && error.retryAfter === new Date(121000).toISOString())
  assert.deepEqual(selected, ['B', 'C', 'D', 'E', 'F'], 'cooldown skips previously rejected nodes')
})

test('DataTFT 代理开关关闭时直连，不查询控制器、不轮换节点', async () => {
  const launches = []
  const result = { success: true, code: 1, patch: '19.2b', tft_set: 'TFTSet19', queue_id: 1100, data: [{ id: 1, title: '护卫 贾克斯', tier: 'S', heros: [{ id: '9191001', key: 'TFT19_Jax' }] }] }
  const group = await readDataTft({
    proxy: { enabled: '0', url: 'http://127.0.0.1:1084', rotateGroup: 'TEST_ROTATE_OFF', controller: 'http://127.0.0.1:9099' },
    chromium: fakeChromium([{ body: result, view: validRankingView }], launches),
    controllerFetch: async () => { throw new Error('controller must not be called') },
  })
  assert.equal(group.entries.length, 1)
  assert.equal(launches.length, 1)
  assert.equal(Object.hasOwn(launches[0], 'proxy'), false)
})

test('systemd credential directory is authoritative; missing file disables env-only proxy', async () => {
  const keys = ['CREDENTIALS_DIRECTORY', 'KIMI_DATATFT_PROXY_ENABLED', 'KIMI_DATATFT_PROXY_URL', 'KIMI_DATATFT_PROXY_ROTATE_GROUP', 'KIMI_DATATFT_PROXY_CONTROLLER']
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  try {
    process.env.CREDENTIALS_DIRECTORY = path.join(tmpdir(), `missing-datatft-credential-${process.pid}`)
    process.env.KIMI_DATATFT_PROXY_ENABLED = '1'
    process.env.KIMI_DATATFT_PROXY_URL = 'http://127.0.0.1:1084'
    process.env.KIMI_DATATFT_PROXY_ROTATE_GROUP = 'ENV_ONLY'
    process.env.KIMI_DATATFT_PROXY_CONTROLLER = 'http://127.0.0.1:9099'
    const launches = []
    const result = { success: true, code: 1, patch: '19.2b', tft_set: 'TFTSet19', queue_id: 1100, data: [{ id: 1, title: '护卫 贾克斯', tier: 'S', heros: [{ id: '9191001', key: 'TFT19_Jax' }] }] }
    const group = await readDataTft({
      chromium: fakeChromium([{ body: result, view: validRankingView }], launches),
      controllerFetch: async () => { throw new Error('credential failure must not call controller') },
    })
    assert.equal(group.entries.length, 1)
    assert.equal(launches.length, 1)
    assert.equal(Object.hasOwn(launches[0], 'proxy'), false)
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
})

test('DataTFT 榜单按页面标注读取百分比，不把出场率误当选取率', () => {
  const card = { title:'护卫 贾克斯', tier:'S', units:[{name:'贾克斯'}], metrics:{出场率:'0.41',前四率:'55.7%',登顶率:'18.8%',平均排名:'4.16'} }
  const sample = { heading:'热门阵容\nS19\nS18\n版本: 19.2b\n最近五天\n钻石及以上', cards:[card] }
  const group = dataTftRankings(sample)
  assert.equal(group.patch,'19.2b')
  assert.deepEqual(group.entries[0].stats, { avg:4.16, top4Rate:55.7, firstRate:18.8 })
  assert.throws(() => dataTftRankings({...sample, heading:'版本: 18.9'}))
  assert.throws(() => dataTftRankings({...sample, cards:[card,card]}))
  assert.throws(() => dataTftRankings({...sample, cards:[card,{...card, units:[]}]}))
  assert.throws(() => dataTftRankings({...sample, cards:[{...card, environment:'pbe'}]}))
  assert.throws(() => dataTftRankings({...sample, cards:[{...card, metrics:{...card.metrics,前四率:'-1%'}}]}))
})

test('DataTFT 页面和列表必须逐项对应，拒绝等量替换、截断、重复和混服', async () => {
  const { verifyDataTftList } = await import('./public-lineups.mjs')
  const row = { id:'123', title:'护卫 贾克斯', tier:'S', heros:[{ id:'919001', key:'DA_Test19' }] }
  const group = { patch:'19.2b', entries:[{ title:row.title, tier:row.tier, units:[{ name:'贾克斯' }] }] }
  const result = { success:true, data:{ list:[row], count:1 } }
  assert.equal(verifyDataTftList(result,group),group)
  for (const update of [{title:'其他阵容'}, {tier:'D'}, {heros:[]}, {environment:'PBE'}, {patch:'19.1'}]) {
    assert.throws(() => verifyDataTftList({success:true,data:[{...row,...update}]},group))
  }
  assert.throws(() => verifyDataTftList({success:true,data:{list:[row], total:2}},group))
  assert.throws(() => verifyDataTftList({success:true,data:[row,row]}, {...group,entries:[...group.entries,...group.entries]}))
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

test('OP.GG 两榜独立跟随当前修订；来源失败、归档、PBE 不影响另一榜', async () => {
  const load = async name => JSON.parse(await fs.readFile(new URL(`./fixtures/opgg/${name}.json`, import.meta.url)))
  const rec = await load('recommended'), stats = await load('desktop-list')
  stats.metadata.generation.patch = stats.metadata.active.patch = '19.2b'
  const read = publicLineups(async url => {
    if (url.includes('/api/v4/decks?')) return Response.json(stats)
    if (!url.endsWith('/challenger-picks')) throw new Error('单源不可用')
    const frame = '1:' + JSON.stringify(['$', 'client', null, { data:rec }]) + '\n'
    return new Response(`<script>self.__next_f.push(${JSON.stringify([1, frame])})</script>`)
  }, () => clock, async () => { throw new Error('榜单加载失败') })
  let clock = 0
  const poll = async () => {
    clock += 4 * 3600000
    return (await read()).map(g => [g.kind, g.patch])
  }
  const first = [['stats','19.2b'],['recommended','19.1']]
  assert.deepEqual(await poll(), first)
  rec.initialCompDetail.environment = 'PBE'
  assert.deepEqual(await poll(), first.slice(0,1))
  delete rec.initialCompDetail.environment
  rec.patch = '19.2b'
  assert.deepEqual(await poll(), first.slice(0,1))
  rec.initialCompDetail.patch = rec.patch
  rec.revision = rec.initialCompDetail.revision = '19.2b-20261223-120000KST'
  stats.metadata.generation.patch = stats.metadata.active.patch = '19.3'
  assert.deepEqual(await poll(), [['stats','19.3'],['recommended','19.2b']])
  stats.metadata.generation.archived = true
  assert.deepEqual(await poll(), [['recommended','19.2b']])
  rec.comps[0].thumbnailChampion.imageUrl = 'https://c-tft-api.op.gg/img/set/19/pbe/hero.jpg'
  assert.deepEqual(await poll(), [])
})

test('定时抓取在四表缺失时仍可更新独立榜单，强化榜拒绝 PBE 后重新抓取', async t => {
  const { refreshSources } = await import('./scrape.mjs')
  const root = await fs.mkdtemp(path.join(tmpdir(), 'feed-'))
  t.after(() => fs.rm(root, { recursive:true, force:true }))
  const rec = JSON.parse(await fs.readFile(new URL('./fixtures/opgg/recommended.json', import.meta.url)))
  let tries = 0
  const fetchImpl = async url => {
    if (url.endsWith('/challenger-picks')) {
      const frame = '1:' + JSON.stringify(['$', 'client', null, {data:rec}]) + '\n'
      return new Response(`<script>self.__next_f.push(${JSON.stringify([1, frame])})</script>`)
    }
    if (!url.endsWith('/augments_tiers')) throw new Error('offline')
    return Response.json({ tft_set:'TFTSet19', tier_list_set:'TFTSet19', queue_id: ++tries === 1 ? 'pbe' : 1100,
      content:{content:{tierList:[{label:'A',content:[{type:'augment',id:'TFT19_Test'}]}]}} })
  }
  const opts = { root, fetchImpl, rankings:async () => { throw new Error('offline') } }
  const read = async file => JSON.parse(await fs.readFile(path.join(root,'data',file)))
  const result = await refreshSources(opts)
  assert.equal(result.snapshot, 'blocked')
  assert.equal(tries, 2)
  assert.equal((await read('public-lineups.json'))[0].patch,'19.1')
  assert.equal((await read('ranking-source.json')).doc.queue_id,1100)
  await assert.rejects(fs.lstat(path.join(root,'data/current')), {code:'ENOENT'})
  rec.environment = 'pbe'
  await refreshSources(opts)
  assert.deepEqual(await read('public-lineups.json'), [])
})

test('DataTFT 限制跨轮持久化，遵守 Retry-After，不串出错误详情，恢复后才发布', async t => {
  const { refreshSources } = await import('./scrape.mjs')
  const root = await fs.mkdtemp(path.join(tmpdir(), 'cooldown-'))
  t.after(() => fs.rm(root,{recursive:true,force:true}))
  let time = 100000, calls = 0, directory = 0
  const options = { root, now: () => time, fetchImpl: async url => {
    if (url.includes('datatft.com')) directory++
    if (url.endsWith('/augments_tiers')) return Response.json({})
    throw new Error('offline')
  }, rankings: async () => {
    calls++
    if (calls === 1) throw Object.assign(new Error('private-origin-message'), { code:42000, retryAfter:'36000' })
    return {source:'datatft', patch:'19.2b', entries:[{id:'sample'}]}
  } }
  const blocked = await refreshSources(options)
  assert.equal(blocked.datatft.code, 42000)
  assert.equal(blocked.datatft.until, time + 36000000)
  assert.doesNotMatch(JSON.stringify(blocked), /private-origin/)
  time += 8 * 3600000
  assert.equal((await refreshSources(options)).groups.length,0)
  assert.equal(calls,1)
  time += 4 * 3600000
  const recovered = await refreshSources(options)
  assert.equal(recovered.groups[0].patch,'19.2b')
  assert.deepEqual([calls,directory],[2,0])
  assert.equal(recovered.datatft.until,0)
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
  assert.equal(metaRows(pool,{...stats,resolved_patch:{patch:'19.1'}},null)[0].units[0].name, 'DA_Ashe19')
  assert.throws(() => metaRows({...pool, patch:'19.1'},stats,lookup))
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
