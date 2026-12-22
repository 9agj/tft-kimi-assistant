import fs from 'node:fs'
import path from 'node:path'
import { liveSource, seasonPatch } from '../shared/feed-policy.mjs'
import { transformComps } from './model.mjs'
import { extractLookupMetadata, extractPage, OPGG_STATS_API } from './opgg.mjs'
import { OPGG_URLS, transformDesktopStats } from './opgg-model.mjs'

const META = 'https://api-hc.metatft.com/tft-comps-api/'
const PLANNER = 'https://op.gg/zh-cn/tft/tools/team-builder'
const GUIDES = 'https://www.datatft.com/sitemap.xml'
const PICKS = OPGG_URLS.recommended

// 同一个攻略 ID 的语言版本共享地址；站点地图的 lastmod 不等于战绩时间。
export function dataTftGuides(xml) {
  const guides = new Map()
  for (const [, id, slug] of xml.matchAll(/<loc>https:\/\/www\.datatft\.com\/comps\/tier\/([1-9]\d{0,9})-([^<>?#/]{1,180})<\/loc>/g)) {
    if (guides.has(id)) continue
    let title
    try { title = decodeURIComponent(slug).replaceAll('-', ' ').trim() } catch { continue }
    if (!title || /[\\/<>]/.test(title)) continue
    guides.set(id, { id: `datatft_${id}`, title, units: [], url: `https://www.datatft.com/comps/tier/${id}-${encodeURIComponent(slug)}?season=19` })
  }
  return [...guides.values()]
}

function planner(html) {
  const { blocks, document } = extractLookupMetadata(html)
  const variants = blocks.map(block => block.pointer.split('/').slice(1).reduce((o,k) => o[k], document))
    .filter(row => row.season === 19 && row.locale === 'zh-cn' && row.status === 'ready' && !row.revival)
    .filter(({ seasons, ...active }) => liveSource(active, active.version))
  if (variants.length !== 1) throw new Error('OP.GG 正式赛季词条不明确')
  const { version, champions: units, traits, items } = variants[0]
  return { version, units, traits, items, _metadata: { set: 'TFTSet19' } }
}

function rows(comps, lookup) {
  const names = new Map([...lookup.units, ...lookup.traits, ...lookup.items].map(x => [x.apiName, x.name]))
  const heroes = new Map(lookup.units.map(x => [x.apiName, x]))
  return comps.map(c => {
    const units = c.units.map(key => ({ name: heroes.get(key)?.name ?? key, image: heroes.get(key)?.tileImageUrl }))
    const title = c.name.map(part => names.get(part.name) || (part.type === 'source' ? part.name : '')).filter(Boolean).join(' ')
    const builds = new Map()
    for (const b of c.builds) {
      const gear = b.buildName?.map(key => names.get(key)).filter(Boolean)
      if (gear?.length && !builds.has(b.unit)) builds.set(b.unit, `${names.get(b.unit) ?? b.unit}：${gear.join('、')}`)
    }
    const { avg, firstRate, top4Rate, pickRate, count } = c
    return { id: c.compId, title: title || units.slice(0,3).map(u=>u.name).join(' · '), units,
      builds: [...builds.values()], tier: c.sourceTier, url: c.sourceUrl || 'https://www.metatft.com/comps',
      stats: { avg, firstRate, top4Rate, count, pickRate: c.sourceMeta?.rateDenominatorVerified === false ? undefined : pickRate } }
  })
}

// 词条服务中断时仅保留源站自身的英雄标识，不据此生成中文名或正式资格。
function nativeIds(keys) {
  const units = [...new Set(keys)].filter(k => typeof k === 'string' && /^[a-z0-9_]{1,100}$/i.test(k))
    .map(apiName => ({ apiName, name: apiName }))
  return { _metadata: { set: 'TFTSet19' }, units, traits: [], items: [] }
}

const metaPatch = stats => `${stats.resolved_patch?.patch}${stats.resolved_patch?.b_patch_version || ''}`
export function metaRows(pool, stats, lookup) {
  const patch = metaPatch(stats)
  if (!liveSource(pool, patch) || !liveSource(stats, patch) || !liveSource(lookup, patch)
    || (lookup && patch !== lookup.version) || pool.cluster_id !== stats.cluster_id) throw new Error('MetaTFT 版本不一致')
  const names = lookup ?? nativeIds(Object.values(pool.results.data.cluster_details).flatMap(row => row.units_string.split(',').map(k => k.trim())))
  return rows(transformComps(pool, stats, names), names)
}

const DATATFT = 'https://www.datatft.com/comps?season=19'
function dataTftProxyConfig() {
  const credentialDir = process.env.CREDENTIALS_DIRECTORY
  if (!credentialDir) return {
    enabled: process.env.KIMI_DATATFT_PROXY_ENABLED || '',
    url: process.env.KIMI_DATATFT_PROXY_URL || '',
    rotateGroup: process.env.KIMI_DATATFT_PROXY_ROTATE_GROUP || '',
    controller: process.env.KIMI_DATATFT_PROXY_CONTROLLER || '',
  }
  const config = { enabled: '', url: '', rotateGroup: '', controller: '' }
  try {
    const content = fs.readFileSync(path.join(credentialDir, 'datatft-proxy.env'), 'utf8')
    const keys = {
      KIMI_DATATFT_PROXY_ENABLED: 'enabled',
      KIMI_DATATFT_PROXY_URL: 'url',
      KIMI_DATATFT_PROXY_ROTATE_GROUP: 'rotateGroup',
      KIMI_DATATFT_PROXY_CONTROLLER: 'controller',
    }
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^\s*(KIMI_DATATFT_PROXY_ENABLED|KIMI_DATATFT_PROXY_URL|KIMI_DATATFT_PROXY_ROTATE_GROUP|KIMI_DATATFT_PROXY_CONTROLLER)\s*=\s*([^#\s]+)\s*$/)
      if (match) config[keys[match[1]]] = match[2]
    }
  } catch { /* A systemd credential boundary is authoritative; unreadable means disabled. */ }
  return config
}

export function dataTftRankings({ heading, cards }) {
  const patch = heading.match(/版本[：:]\s*(19\.\d+[a-z]?)\s/)?.[1]
  if (!seasonPatch(patch) || !liveSource(cards, patch) || !heading.includes('最近五天') || !heading.includes('钻石及以上') || /PBE/i.test(heading)) throw new Error('DataTFT 版本或样本口径不符')
  const entries = cards.flatMap(({ title, tier, units, metrics }) => {
    const percent = text => /^\d+(\.\d+)?%$/.test(text) ? Number(text.slice(0,-1)) : NaN
    const avg = Number(metrics['平均排名']), firstRate = percent(metrics['登顶率']), top4Rate = percent(metrics['前四率'])
    if (!title || !units.length || units.some(unit => !unit.name) || !(avg >= 1 && avg <= 8 && firstRate >= 0 && firstRate <= top4Rate && top4Rate <= 100)) return []
    return [{ id: `datatft:${title}:${units.map(u => u.name).join(',')}`, title, tier, url: DATATFT, units, stats: { avg, firstRate, top4Rate } }]
  })
  if (!entries.length || entries.length !== cards.length || new Set(entries.map(e => e.id)).size !== entries.length)
    throw new Error('DataTFT 榜单为空、重复或不完整')
  return { source: 'datatft', patch, scope: '钻石及以上 · 近 5 天', entries }
}

// 页面可能按热度重排；按名称绑定原始记录，不依赖数组顺序。
export function verifyDataTftList(result, group) {
  const rows = Array.isArray(result.data) ? result.data : result.data?.list
  const reject = () => { throw new Error('DataTFT 页面与响应不一致') }
  if (result.success !== true || !liveSource(result, group.patch) || !Array.isArray(rows)
    || !rows.length || rows.length !== group.entries.length) reject()
  for (const count of [result.data.count, result.data.total, result.total]) {
    if (count != null && Number(count) !== rows.length) reject()
  }
  const titleKey = title => typeof title === 'string' ? title.trim().replace(/\s+/g, ' ') : ''
  const cards = new Map(group.entries.map(entry => [titleKey(entry.title), entry]))
  const ids = new Set()
  for (const row of rows) {
    const title = titleKey(row?.title)
    const card = cards.get(title)
    const id = String(row?.id)
    if (!title || !card || !/^[1-9]\d*$/.test(id) || ids.has(id) || !row.tier || row.tier !== card.tier
      || !Array.isArray(row.heros) || !row.heros.length || row.heros.length !== card.units.length
      || row.heros.some(hero => !/^919\d+$/.test(String(hero?.id)) || typeof hero?.key !== 'string' || !hero.key.trim())
      || new Set(row.heros.map(hero => hero.key)).size !== row.heros.length) reject()
    ids.add(id)
    cards.delete(title)
  }
  return group
}

// 只读取公开页面呈现的字段，不访问受限接口。没有浏览器时独立保留攻略目录。
const datatftNodeCooldowns = new Map()
const proxyEnabled = proxy => ['1', 'true', 'yes', 'on'].includes(String(proxy.enabled).trim().toLowerCase()) && String(proxy.url || '').trim()
function controllerBase(value) {
  let parsed
  try { parsed = new URL(value || 'http://127.0.0.1:9099') } catch {
    throw Object.assign(new Error('DataTFT proxy controller URL invalid'), { code: 'DATATFT_PROXY_CONTROLLER_FAILED' })
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password) {
    throw Object.assign(new Error('DataTFT proxy controller must be local 127.0.0.1 HTTP'), { code: 'DATATFT_PROXY_CONTROLLER_FAILED' })
  }
  return parsed.href.replace(/\/+$/, '')
}

async function controllerRequest(fetchImpl, url, init = {}) {
  let response
  try {
    response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(2500), ...init })
  } catch (cause) {
    throw Object.assign(new Error(`DataTFT proxy controller unavailable: ${cause.message}`), { code: 'DATATFT_PROXY_CONTROLLER_FAILED' })
  }
  if (!response.ok) throw Object.assign(new Error(`DataTFT proxy controller HTTP ${response.status}`), { code: 'DATATFT_PROXY_CONTROLLER_FAILED' })
  return response.json()
}

function retryAfterValue(header, message, now) {
  const value = String(header || '').trim()
  if (/^\d+$/.test(value)) return value
  const date = Date.parse(value)
  if (Number.isFinite(date) && date > now) return new Date(date).toISOString()
  const text = String(message || '')
  const minutes = text.match(/(\d+)\s*分钟后/)
  const seconds = text.match(/(\d+)\s*秒后/)
  const delay = minutes ? Number(minutes[1]) * 60000 : seconds ? Number(seconds[1]) * 1000 : 0
  return delay > 0 ? new Date(now + delay).toISOString() : null
}

function retryAt(retryAfter, now) {
  if (/^\d+$/.test(String(retryAfter || ''))) return now + Number(retryAfter) * 1000
  const date = Date.parse(retryAfter)
  return Number.isFinite(date) ? date : 0
}

function failure(message, code, retryAfter = null) {
  return Object.assign(new Error(message), { code: code ?? 'DATATFT_FETCH_FAILED', retryAfter })
}

// Use controlled node rotation only for this DataTFT browser; other source loaders remain direct.
export async function readDataTft({ proxy = dataTftProxyConfig(), chromium: chromiumOverride, controllerFetch = fetch, now = Date.now } = {}) {
  let chromium = chromiumOverride
  if (!chromium) {
    const { createRequire } = await import('node:module')
    ;({ chromium } = createRequire(new URL('../tools/package.json', import.meta.url))('playwright'))
  }

  const useProxy = proxyEnabled(proxy)
  const group = useProxy ? String(proxy.rotateGroup || '').trim() : ''
  const nodes = []
  if (group) {
    const base = controllerBase(proxy.controller)
    const info = await controllerRequest(controllerFetch, `${base}/proxies/${encodeURIComponent(group)}`)
    const available = Array.isArray(info?.all) ? info.all.filter(node => typeof node === 'string' && node) : []
    if (!available.length) throw failure('DataTFT proxy group has no selectable nodes', 'DATATFT_PROXY_NODES_UNAVAILABLE')
    const current = available.indexOf(info.now)
    const start = current < 0 ? 0 : (current + 1) % available.length
    nodes.push(...available.slice(start), ...available.slice(0, start))
  }

  const attempts = group ? Math.min(nodes.length, 5) : 1
  let lastError = null
  for (let index = 0; index < attempts; index++) {
    const node = group ? nodes[index] : null
    const cooldownKey = node ? `${group}:${node}` : ''
    const coolingUntil = cooldownKey ? datatftNodeCooldowns.get(cooldownKey) : 0
    if (coolingUntil > now()) {
      lastError = failure(`DataTFT proxy node cooling down: ${node}`, 42000, new Date(coolingUntil).toISOString())
      continue
    }
    try {
      if (node) {
        await controllerRequest(controllerFetch, `${controllerBase(proxy.controller)}/proxies/${encodeURIComponent(group)}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: node }),
        })
      }
      const launchOptions = { channel: 'chrome', chromiumSandbox: true, timeout: 3000 }
      if (useProxy) launchOptions.proxy = { server: proxy.url.trim() }
      const browser = await chromium.launch(launchOptions)
      try {
        const page = await browser.newPage({ locale: 'zh-CN', acceptDownloads: false })
        const list = page.waitForResponse(r => {
          const url = new URL(r.url())
          return url.origin === 'https://api.datatft.com' && url.pathname === '/team/list' && r.request().method() !== 'OPTIONS'
        }, { timeout: 12000 }).catch(() => null)
        const check = response => {
          if (!response?.ok()) throw failure('DataTFT 公开榜单加载失败', response?.status(), retryAfterValue(response?.headers?.()['retry-after'], '', now()))
        }
        check(await page.goto(DATATFT, { waitUntil: 'domcontentloaded', timeout: 6000 }))
        if (new URL(page.url()).origin !== new URL(DATATFT).origin) throw failure('DataTFT 来源已更改', 'DATATFT_SOURCE_CHANGED')
        const response = await list
        check(response)
        if (!response) throw failure('DataTFT list response missing', 'DATATFT_RESPONSE_MISSING')
        const result = await response.json()
        if (result?.success !== true || Number(result.code) === 42000) {
          throw failure('DataTFT 公开榜单加载失败', Number(result?.code) || 0,
            retryAfterValue(response.headers?.()['retry-after'], result?.message, now()))
        }
        await page.locator('.comp-wrapper .hero-name').first().waitFor({ timeout: 10000 })
        if (new URL(page.url()).origin !== new URL(DATATFT).origin) throw failure('DataTFT 来源已更改', 'DATATFT_SOURCE_CHANGED')
        const groupData = dataTftRankings(await page.locator('.comp-view').evaluate(view => ({
          heading: view.innerText.slice(0, 90),
          cards: Array.from(view.querySelectorAll('.comp-wrapper'), card => ({
            title: card.querySelector('.comp-title')?.textContent.trim(), tier: card.querySelector('.comp-tier-badge')?.textContent.trim(),
            units: Array.from(card.querySelectorAll('.hero-item-wrapper .hero-name'), node => ({
              name: node.textContent.trim(), image: node.closest('.hero-item-wrapper').querySelector('img.hero-img')?.src,
            })),
            metrics: Object.fromEntries(Array.from(card.querySelectorAll('.statictics-item'), item => [
              item.querySelector('.statictics-item-label')?.textContent.trim(), item.querySelector('.statictics-item-num')?.textContent.trim(),
            ])),
          })),
        })))
        return verifyDataTftList(result, groupData)
      } finally { await browser.close() }
    } catch (error) {
      lastError = failure(String(error?.message || 'DataTFT request failed'), error?.code, error?.retryAfter ?? null)
      if (node && ([403, 429, 42000].includes(Number(lastError.code)) || lastError.retryAfter)) {
        const until = retryAt(lastError.retryAfter, now()) || now() + 4 * 3600000
        datatftNodeCooldowns.set(cooldownKey, until)
        lastError.retryAfter = lastError.retryAfter || new Date(until).toISOString()
      }
    }
  }
  throw lastError || failure('DataTFT has no attemptable proxy nodes', 'DATATFT_PROXY_NODES_UNAVAILABLE')
}
function groupLoaders(fetchImpl, rankings) {
  async function read(url) {
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(9000) })
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
    let size = 0
    const parts = []
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > 8 * 1024 * 1024) throw new Error('来源响应过大')
      parts.push(chunk)
    }
    return Buffer.concat(parts).toString('utf8')
  }
  let lookup
  const namesForBatch = () => lookup ??= read(PLANNER).then(planner).catch(() => null)
  return [
    () => Promise.all([read(META + 'comps_data?queue=1100'), read(META + 'comps_stats?queue=1100&patch=current&days=1&permit_filter_adjustment=true'), namesForBatch()])
      .then(([pool, stat, lk]) => {
        const stats = JSON.parse(stat), patch = metaPatch(stats)
        return { source: 'metatft', patch, scope: '排位 · 近 1 天', updated: new Date(stats.updated).toISOString(), entries: metaRows(JSON.parse(pool), stats, lk?.version === patch ? lk : null) }
      }),
    () => Promise.all([read(OPGG_STATS_API), namesForBatch()]).then(([body, lk]) => {
      const decks = JSON.parse(body)
      // archives 是可切换的历史目录，不属于当前统计；在校验和转换前从输入中移除。
      delete decks.metadata.archives
      const gen = decks.metadata.generation
      if (decks.metadata.active?.patch !== gen.patch || gen.archived !== false || !liveSource(decks, gen.patch)) throw new Error('OP.GG 来源版本冲突')
      if (!['lobby-tiers', 'ranked-all'].includes(gen.population?.scope)) throw new Error('OP.GG 统计范围不明确')
      const names = gen.patch === lk?.version ? lk : nativeIds(decks.data.flatMap(row => row.units.map(u => u.key)))
      const result = transformDesktopStats(decks, names, new Date().toISOString())
      return { source: 'opgg', kind: 'stats', patch: gen.patch, revision: gen.runId, scope: `阵容标签 · ${gen.population.scope} · 72 小时`, updated: result.sourceUpdatedAt, entries: rows(result.comps, names) }
    }),
    rankings,
    () => read(GUIDES).then(xml => ({ source: 'datatft', scope: '一图流攻略目录', entries: dataTftGuides(xml) })),
    () => read(PICKS).then(html => {
      const { data } = extractPage(html, 'recommended')
      if (data.locale !== 'zh-cn' || !liveSource(data, data.patch) || !data.revision?.startsWith(`${data.patch}-`)
        || (data.initialCompDetail && data.initialCompDetail.revision !== data.revision)) throw new Error('推荐榜版本不明')
      const entries = data.comps.filter(c => Number.isSafeInteger(c.id) && c.id > 0 && typeof c.title === 'string').map(c => ({
        id: `opgg_19_recommended_${c.id}`, title: c.title, tier: c.tierLabel, url: `${PICKS}?deckId=${c.id}`,
        units: c.thumbnailChampion?.name ? [{ name: c.thumbnailChampion.name, image: c.thumbnailChampion.imageUrl }] : [],
      }))
      return { source: 'opgg', kind: 'recommended', patch: data.patch, revision: data.revision, scope: '站点推荐 · 封面英雄', entries }
    }),
  ]
}

// 仅缓存公开参考；统计、攻略分别到期，不让成功组掩盖失败组的重试。
export function publicLineups(fetchImpl = fetch, now = Date.now, rankings = readDataTft, onFailure = () => {}, { scheduled = false } = {}) {
  const cache = []
  let pending
  async function refresh() {
    const groups = await Promise.all(groupLoaders(fetchImpl, rankings).map(async (load, index) => {
      // 无版本攻略目录不能进入定时榜单，也不能在站点退避期间另发请求。
      if (scheduled && index === 3) return null
      const hit = cache[index]
      if (hit && now() < hit.expiresAt) return hit.group
      try {
        let result
        try { result = await load() }
        catch (error) {
          // 只重试来源身份异常；网络错误与站点明确拒绝由下一轮重新抓取。
          if (!scheduled || !['MetaTFT 版本不一致', 'OP.GG 来源版本冲突', '推荐榜版本不明'].includes(error.message)) throw error
          result = await load()
        }
        if (!Array.isArray(result.entries) || !result.entries.length || result.entries.length > 200) throw new Error('公开阵容数量异常')
        const time = now()
        const group = { ...result, fetchedAt: new Date(time).toISOString() }
        cache[index] = { group, expiresAt: time + 15 * 60000 }
        return group
      } catch (error) {
        const kind = ['metatft', 'opgg-stats', 'datatft', 'guide-index', 'opgg-recommended'][index]
        onFailure(kind, error.message === 'DataTFT 公开榜单加载失败' ? 'PAGE_LOAD_FAILED' : 'UNAVAILABLE_OR_INVALID')
        cache[index] = { group: null, expiresAt: now() + 60000 }
        return null
      }
    }))
    return groups.filter(Boolean)
  }
  return () => pending ??= refresh().finally(() => { pending = undefined })
}
