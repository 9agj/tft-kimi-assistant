#!/usr/bin/env node
/**
 * datatft.mjs — dataTFT（云顶大数据）抓取器
 *
 * 纯 node（>=18），用 curl 做 HTTP 客户端，因此天然支持 http / socks5 代理，
 * 也就能在命中风控时立刻换出口 IP 重试同一条请求。
 *
 * 用法：
 *   node server/datatft.mjs                 # 全量：列表 + 每个阵容攻略
 *   node server/datatft.mjs --list-only     # 只抓列表
 *   node server/datatft.mjs --limit=5       # 只抓前 5 个阵容的攻略（调试）
 *   node server/datatft.mjs --dry-run       # 只打印计划，不发请求
 *
 * 赛季口径（2026-12-03 正式服更新后实测确认）：
 *   dataTFT 的 S19 已转正，正式服统计口径 = 19.1。
 *   /data/explore 传 version="19.1" 返回 code=1（units 95 / equips 146 / traits 116，
 *   样本 312.8 万场）；传裸 "19" 仍返回 42000「该版本数据暂无」。
 *   /team/rank 服务端自报 version="19.1"，且忽略请求里的 version 参数。
 *   阵容池 /team/comps {season:"19"} 已由 40 套收敛到 33 套（S18 为 36 套）。
 *
 * 环境变量：
 *   KIMI_ROOT               项目根，默认 /opt/tft-kimi
 *   KIMI_DATATFT_PROXIES    逗号分隔的代理列表，优先级最高，如 http://u:p@1.2.3.4:3129,socks5://5.6.7.8:1080
 *   KIMI_PROXYPOOL_API      ProxyPool 地址，默认 http://127.0.0.1:8789
 *   KIMI_PROXYPOOL_TOKEN    ProxyPool token；有值时会从 /api/proxies 拉可用代理补进池子
 *   KIMI_DATATFT_MAX_TRIES  单条请求最多换几个代理，默认 8
 *
 * 退出码：0 成功（含部分成功）；1 列表失败；2 全部失败
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = process.env.KIMI_ROOT || '/opt/tft-kimi'
const OUT_DIR = path.join(ROOT, 'data/datatft')
const SITE = 'https://www.datatft.com'
const API = 'https://api.datatft.com'
const SALT = 'koTefnFEdaYDuLFmXyzt'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SEASON = process.env.KIMI_DATATFT_SEASON || '19'
// /team/list 的 version/season/tier/time 对结果无区分力（19.1 / 19 / 18.7 返回同一批 33 套），
// 保留只为兼容站点签名校验；真正的赛季口径由下面的 EXPLORE_VERSION 决定。
const LIST_BODY = { version: SEASON, season: SEASON, tier: 'all', time: '7' }
const SUFFIX = SEASON === '19' ? '' : `-s${SEASON}`
// 聚合统计口径：正式服 S19 = 19.1（PBE 期用的是 S18 的 18.7，已失效口径）
const EXPLORE_VERSION = process.env.KIMI_DATATFT_VERSION || '19.1'

const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const num = (f, d) => {
  const hit = argv.find((a) => a.startsWith(f + '='))
  return hit ? Number(hit.slice(f.length + 1)) : d
}
const LIST_ONLY = has('--list-only')
const EXPLORE_ONLY = has('--explore-only')
const COMPS_ONLY = has('--comps-only')
const DRY = has('--dry-run')
const LIMIT = num('--limit', 0)
const MAX_TRIES = num('--tries', Number(process.env.KIMI_DATATFT_MAX_TRIES || 8))

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex')
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 每次成功/失败响应都留一份可审计的来源证据（摘要+身份，不落全量正文），
// 供构建阶段在合并 dataTFT 之前做来源资格判断。
const EVIDENCE = []
const OBSERVED_KEYS = ['season', 'version', 'patch', 'queue', 'channel', 'id', 'revision']
// observed 只投影响应里真实出现的根级身份字段；请求里的 season/version 不能冒充响应事实。
function observedFrom(data) {
  const out = {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) return out
  for (const k of OBSERVED_KEYS) if (Object.hasOwn(data, k)) out[`/${k}`] = data[k]
  return out
}
function recordEvidence(pathname, body, r, data) {
  const status = Number(r?.http)
  // 只有真实 HTTP 响应才是“来源原件”；curl 网络失败(http=0)留在 state.log/status，
  // 不能写成 ELIGIBILITY_INVALID 的证据，否则会把普通请求失败误判成来源造假。
  if (!Number.isInteger(status) || status < 100 || status > 599) return
  const text = typeof r?.text === 'string' ? r.text : ''
  const url = API + pathname
  const observedPointers = observedFrom(data)
  EVIDENCE.push({
    id: `datatft-${pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')}-${EVIDENCE.length}`,
    sha256: sha256(text),
    bytes: r?.bytes ?? Buffer.byteLength(text),
    capturedAt: new Date().toISOString(),
    httpStatus: status,
    request: { method: 'POST', url, identity: Object.fromEntries(new URL(url).searchParams) },
    response: {
      status,
      contentType: 'application/json',
      bodyText: JSON.stringify({ http: status, code: r?.code ?? null, message: String(r?.message || '').slice(0, 200), bytes: r?.bytes ?? Buffer.byteLength(text) }),
    },
    observed: observedPointers,
  })
}
function writeEvidence() {
  if (!EVIDENCE.length) return
  writeJsonAtomic(path.join(OUT_DIR, 'source-evidence.json'), {
    schemaVersion: 1,
    fetchedAt: new Date().toISOString(),
    season: SEASON,
    captures: EVIDENCE,
  })
}

/** 每次请求都新生成签名头：signature = md5(t + nonce + did + SALT) */
function signedHeaders(did) {
  const t = String(Date.now())
  const nonce = (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + '0000000000000000').slice(0, 16)
  return {
    'Content-Type': 'application/json',
    t,
    did,
    nonce,
    signature: md5(t + nonce + did + SALT),
    'Browser-Language': 'ZH-CN',
    'Accept-Language': 'CN',
    'App-Platform': 'tft',
    'User-Agent': UA,
    Origin: SITE,
    Referer: SITE + '/',
  }
}

/** 一次 curl POST，返回 {http, code, message, data, bytes, ms, error} */
function curlPost(url, body, headers, proxy, timeout = 25) {
  return new Promise((resolve) => {
    const args = ['-sS', '-m', String(timeout), '-X', 'POST', url, '-H', 'Expect:']
    for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`)
    args.push('--data-binary', JSON.stringify(body), '-w', '\n__META__%{http_code}')
    if (proxy) args.push('-x', proxy)
    const started = Date.now()
    execFile('curl', args, { maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
      const ms = Date.now() - started
      if (err && !stdout) {
        resolve({ http: 0, code: null, message: 'network: ' + (err.message || '').slice(0, 120), data: null, bytes: 0, ms })
        return
      }
      const idx = stdout.lastIndexOf('\n__META__')
      const text = idx >= 0 ? stdout.slice(0, idx) : stdout
      const http = idx >= 0 ? Number(stdout.slice(idx + 9)) : 0
      let json = null
      try {
        json = JSON.parse(text)
      } catch {
        /* 非 JSON（Tomcat 错误页等） */
      }
      resolve({
        http,
        code: json?.code ?? null,
        message: json?.message ?? (json ? '' : text.slice(0, 120)),
        data: json?.data ?? null,
        bytes: Buffer.byteLength(text),
        text,
        ms,
      })
    })
  })
}

/** 风控判定：42000 / 403 / 429 / 报文里带「系统异常」或当前出口 IP */
function isBlocked(r) {
  if (r.http === 0) return true
  if (r.http === 403 || r.http === 429) return true
  if (r.code === 42000) return true
  return /系统异常|cloudflare|challenge/i.test(String(r.message || ''))
}

/** 代理池：优先环境变量给的固定列表，再补 ProxyPool 里的 https 可用节点 */
async function buildProxyPool(log) {
  const list = []
  const fixed = (process.env.KIMI_DATATFT_PROXIES || '').split(',').map((s) => s.trim()).filter(Boolean)
  list.push(...fixed.map((url) => ({ url, source: 'env' })))

  const api = process.env.KIMI_PROXYPOOL_API || 'http://127.0.0.1:8789'
  const token = process.env.KIMI_PROXYPOOL_TOKEN || ''
  if (token) {
    const r = await curlGetJson(`${api}/api/proxies?token=${encodeURIComponent(token)}&limit=200`)
    const items = Array.isArray(r?.items) ? r.items : []
    const usable = items.filter((x) => x.https_ok === 1 && x.alive !== 0 && x.url)
    for (const x of usable) list.push({ url: x.url, source: 'proxypool', country: x.country, latency: x.latency_ms })
    log(`代理池：固定 ${fixed.length} 个 + ProxyPool 可用 ${usable.length} 个`)
  } else {
    log(`代理池：固定 ${fixed.length} 个（未配置 ProxyPool token）`)
  }
  // 去重，保持顺序
  const seen = new Set()
  return list.filter((p) => (seen.has(p.url) ? false : (seen.add(p.url), true)))
}

function curlGetJson(url) {
  return new Promise((resolve) => {
    execFile('curl', ['-sS', '-m', '15', url], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null)
      try {
        resolve(JSON.parse(stdout))
      } catch {
        resolve(null)
      }
    })
  })
}

/** 带换 IP 的请求：命中风控就换下一个代理重试同一条 */
async function requestWithRotation(pool, state, pathname, body, log) {
  let last = null
  for (let i = 0; i < MAX_TRIES; i++) {
    const p = pool[state.cursor % pool.length]
    state.cursor++
    if (!p) break
    const did = state.did
    const r = await curlPost(API + pathname, body, signedHeaders(did), p.url)
    state.log.push({
      at: new Date().toISOString(),
      path: pathname,
      proxy: p.source,
      proxyHost: p.url.replace(/\/\/[^@]*@/, '//***@'),
      http: r.http,
      code: r.code,
      bytes: r.bytes,
      ms: r.ms,
      blocked: isBlocked(r),
    })
    if (!isBlocked(r)) {
      state.blocks = 0
      return r
    }
    last = r
    state.blocks++
    state.blocked.push({ proxy: p.url.replace(/\/\/[^@]*@/, '//***@'), code: r.code, message: String(r.message || '').slice(0, 80) })
    log(`  ✗ 风控/失败（${r.code ?? r.http}）→ 换 IP 重试 ${pathname}`)
    await sleep(600)
  }
  return last || { http: 0, code: null, message: 'no proxy', data: null, bytes: 0, ms: 0 }
}

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1) + '\n')
  fs.renameSync(tmp, file)
}

const log = (m) => console.log(`[datatft] ${m}`)

/** /team/strategy 在 S19 不内嵌 tips（恒为 []），用 /team/findTips 的池子按英雄/装备标签补上 */
function withTips(data, team, pool) {
  if (!data || !Array.isArray(pool) || pool.length === 0) return data
  if (Array.isArray(data.tips) ? data.tips.length > 0 : !!data.tips) return data
  const keys = new Set((team.heros || []).map((h) => String(h.key || '').toUpperCase()).filter(Boolean))
  const ids = new Set((team.heros || []).map((h) => String(h.id)))
  if (team.heroId) ids.add(String(team.heroId))
  for (const e of data.equips || []) for (const g of e.equips || []) for (const id of g || []) ids.add(String(id))
  const hit = pool.filter((tip) =>
    (tip.labels || []).some((l) => (l && l.key && keys.has(String(l.key).toUpperCase())) || (l && l.id != null && ids.has(String(l.id))))
  )
  return hit.length ? { ...data, tips: hit } : data
}

async function main() {
  const finish = (code) => { writeEvidence(); process.exit(code) }
  if (DRY) {
    log(`dry-run：计划 1 次 /data/explore(${EXPLORE_VERSION}) + 1 次 /team/list + 每阵容 1 次 /team/strategy，不发送请求`)
    return
  }
  const pool = await buildProxyPool(log)
  if (!pool.length) {
    log('没有可用代理，终止（dataTFT 对裸 IP 直接返回 42000）')
    finish(2)
  }
  const state = {
    did: 'did_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now(),
    cursor: 0,
    blocks: 0,
    log: [],
    blocked: [],
  }
  log(`代理池 ${pool.length} 个，did=${state.did}`)

  // 0) 聚合统计（单位/装备/羁绊的胜率、前四率、均排、场次）
  const exploreRes = await requestWithRotation(pool, state, '/data/explore', { version: EXPLORE_VERSION }, log)
  if (exploreRes?.data) {
    const d = exploreRes.data
    writeJsonAtomic(path.join(OUT_DIR, 'explore.json'), {
      fetchedAt: new Date().toISOString(),
      version: EXPLORE_VERSION,
      counts: {
        units: (d.units || []).length,
        equips: (d.equips || []).length,
        traits: (d.traits || []).length,
        starUnits: (d.star_units || []).length,
      },
      data: d,
    })
    recordEvidence('/data/explore', { version: EXPLORE_VERSION }, exploreRes, exploreRes?.data)
    log(`聚合统计 OK（${EXPLORE_VERSION}）：单位 ${(d.units || []).length} / 装备 ${(d.equips || []).length} / 羁绊 ${(d.traits || []).length}`)
  } else {
    log(`聚合统计失败：code=${exploreRes?.code} http=${exploreRes?.http}（不影响阵容抓取）`)
  }
  if (EXPLORE_ONLY) {
    writeJsonAtomic(path.join(OUT_DIR, `status${SUFFIX}.json`), {
      ok: !!exploreRes?.data,
      at: new Date().toISOString(),
      stage: 'explore',
      blocked: state.blocked,
      log: state.log,
    })
    writeEvidence()
    return
  }

  // 0.5) 阵容榜（按赛季，用于核对站点阵容总量）
  if (COMPS_ONLY) {
    const out = {}
    for (const season of ['19', '18']) {
      const r = await requestWithRotation(pool, state, '/team/comps', { season }, log)
      recordEvidence('/team/comps', { season }, r, r?.data)
      const list = r?.data?.list || []
      out[season] = { count: list.length, sample: list.slice(0, 2) }
      log(`/team/comps season=${season} → ${list.length} 套`)
      writeJsonAtomic(path.join(OUT_DIR, `comps-s${season}.json`), { fetchedAt: new Date().toISOString(), season, count: list.length, list })
    }
    writeJsonAtomic(path.join(OUT_DIR, `status${SUFFIX}.json`), { ok: true, at: new Date().toISOString(), stage: 'comps', counts: { s19: out['19']?.count, s18: out['18']?.count }, blocked: state.blocked, log: state.log })
    writeEvidence()
    return
  }

  // 1) 列表
  const listRes = await requestWithRotation(pool, state, '/team/list', LIST_BODY, log)
  recordEvidence('/team/list', LIST_BODY, listRes, listRes?.data)
  const teams = listRes?.data?.list
  if (!Array.isArray(teams)) {
    log(`列表失败：code=${listRes?.code} http=${listRes?.http} msg=${String(listRes?.message || '').slice(0, 100)}`)
    writeJsonAtomic(path.join(OUT_DIR, `status${SUFFIX}.json`), {
      ok: false,
      at: new Date().toISOString(),
      stage: 'list',
      blocked: state.blocked,
      log: state.log,
    })
    finish(1)
  }
  log(`列表 OK：${teams.length} 套阵容`)
  writeJsonAtomic(path.join(OUT_DIR, `teams${SUFFIX}.json`), {
    fetchedAt: new Date().toISOString(),
    count: teams.length,
    list: teams,
  })

  // 1.5) 小贴士池：tips 的真实来源是 /team/findTips（/team/strategy 内嵌的 tips 在 S19 恒为空）
  const tipsRes = await requestWithRotation(pool, state, '/team/findTips', { gamePlatform: 1, season: SEASON }, log)
  recordEvidence('/team/findTips', { gamePlatform: 1, season: SEASON }, tipsRes, tipsRes?.data)
  const tipPool = Array.isArray(tipsRes && tipsRes.data && tipsRes.data.list) ? tipsRes.data.list : []
  if (tipPool.length) {
    writeJsonAtomic(path.join(OUT_DIR, `tips${SUFFIX}.json`), {
      fetchedAt: new Date().toISOString(), season: SEASON, count: tipPool.length, list: tipPool,
    })
    log(`小贴士 OK：${tipPool.length} 条`)
  } else {
    log(`小贴士失败：code=${tipsRes && tipsRes.code}（不影响阵容抓取）`)
  }

  if (LIST_ONLY) {
    log('仅列表模式，结束')
    writeJsonAtomic(path.join(OUT_DIR, `status${SUFFIX}.json`), {
      ok: true,
      at: new Date().toISOString(),
      teams: teams.length,
      strategies: 0,
      blocked: state.blocked,
      log: state.log,
    })
    writeEvidence()
    return
  }

  // 2) 逐个阵容攻略
  const targets = LIMIT > 0 ? teams.slice(0, LIMIT) : teams
  const dir = path.join(OUT_DIR, `strategy${SUFFIX}`)
  fs.mkdirSync(dir, { recursive: true })
  let ok = 0
  const failed = []
  for (const t of targets) {
    const r = await requestWithRotation(pool, state, '/team/strategy', { id: t.id }, log)
    recordEvidence('/team/strategy', { id: t.id }, r, r?.data)
    if (r && !isBlocked(r) && r.data) {
      writeJsonAtomic(path.join(dir, `${t.id}.json`), { id: t.id, fetchedAt: new Date().toISOString(), data: withTips(r.data, t, tipPool) })
      ok++
      log(`  ✓ ${t.id} ${t.title} ${r.bytes}B`)
    } else {
      failed.push({ id: t.id, title: t.title, code: r?.code, http: r?.http, message: String(r?.message || '').slice(0, 80) })
      log(`  ✗ ${t.id} ${t.title} code=${r?.code}`)
    }
    await sleep(800 + Math.random() * 700)
  }

  writeJsonAtomic(path.join(OUT_DIR, `status${SUFFIX}.json`), {
    ok: failed.length === 0,
    at: new Date().toISOString(),
    teams: teams.length,
    strategies: ok,
    failed,
    blocked: state.blocked,
    log: state.log,
  })
  log(`完成：阵容 ${teams.length}，攻略 ${ok}/${targets.length}，换 IP ${state.blocked.length} 次`)
  finish(failed.length === targets.length && targets.length > 0 ? 2 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    log('异常：' + e.message)
    process.exit(2)
  })
}
