import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const base = resolve(process.argv[2] || '.')
const fixture = !process.argv[2]
const unit = {
  id: '1',
  name: '疾风',
  cost: 3,
  ability: '造成魔法伤害',
  traits: ['1'],
  special: false,
  builds: [],
}
const comp = {
  id: '3',
  name: '疾风剑士',
  grade: '强势',
  source: 'meta',
  units: ['1', '1'],
  traits: ['1'],
  stats: { avg: 4.1, pick: 0.17, win: 0.15, top4: 0.51, count: 2034 },
  positions: [{ unit: '1', cell: 1 }],
  builds: [{ unit: '1', items: ['1'] }],
  early: [{ level: 3, units: ['1'] }],
  late: [{ level: 9, units: ['1'] }],
  stars: ['1'],
  tips: '优先升级',
  counters: [],
  trends: [{ window: 24, avg: 4.3, count: 200 }],
  code: 'ABCDE',
}
const example = {
  schema: 4,
  set: 19,
  patch: '19.2b',
  generatedAt: new Date().toISOString(),
  champions: [unit, { ...unit, id: '2', name: '召唤物', special: true }],
  items: [
    {
      id: '1',
      name: '长剑',
      category: '散件',
      description: '增加攻击力',
      components: [],
    },
    {
      id: '2',
      name: '重剑',
      category: '核心',
      description: '增加攻击力',
      components: ['1', '1'],
    },
  ],
  augments: [
    {
      id: '1',
      name: '疾风',
      description: '提升移速',
      rarity: '黄金',
      grade: '强势',
      stages: [2],
    },
  ],
  traits: [
    { id: '1', name: '剑士', thresholds: [2, 4], description: '额外攻击' },
  ],
  comps: [
    comp,
    { ...comp, source: 'op', code: '' },
    { ...comp, id: '4', stats: { pick: 0.001 } },
  ],
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/opt/google/chrome/chrome',
})
try {
  for (const [width, height] of [
    [320, 568],
    [844, 390],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height },
      locale: 'zh-CN',
      hasTouch: true,
      isMobile: true,
    })
    p.setDefaultTimeout(3500)
    const errors = [];p.on("requestfailed",r=>console.log(r.url()));p.on("pageerror",e=>console.log(e.message))
    p.on('pageerror', (e) => errors.push(e.message))
    let fail = true
    await p.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      assert.equal(url.origin, 'https://local.invalid')
      let f = url.pathname.slice(1)
      if (f === 'snapshot.json' && fail) return route.abort()
      if (fixture) {
        if (f === 'snapshot.json') return route.fulfill({ json: example })
        if (f === 'model.js')
          return route.fulfill({
            contentType: 'text/javascript',
            body: (await readFile('model.js', 'utf8')).replace(
              "from 'pinyin-pro'",
              "from './pinyin.js'",
            ),
          })
        if (f === 'pinyin.js')
          return route.fulfill({
            path: resolve('proof/pinyin.js'),
            contentType: 'text/javascript',
          })
        if (f.startsWith('guide/')) f = '../' + f
      }
      try {
        await route.fulfill({ path: resolve(base, f) })
      } catch {
        await route.abort()
      }
    })
    await p.addInitScript(() => {
      window.Kimi = {
        copyText: (s) => (window.copied = s),
        openOverlay: (...args) => (window.opened = args),
        getDataStatus: () => '{}',
        getVersion: () => '3.0.0',
        hasOverlayPermission: () => false,
        hasNotificationPermission: () => false,
        checkUpdate: () => (window.checked = true),
        syncData: () =>
          window.dispatchEvent(
            new CustomEvent('kimi-sync-finished', { detail: { ok: false } }),
          ),
      }
    })
    const tap = (s) => p.locator(s).first().tap()
    const check = async () => {
      assert.deepEqual(errors, [])
      assert(!/[a-z]/i.test(await p.locator('body').innerText()))
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      )
    }
    await p.goto('https://local.invalid/index.html')
    await p.locator("[data-retry]").waitFor();fail = false
    await tap('[data-retry]')
    await p.locator('.entry').first().waitFor({ state: 'attached' })
    await check()
    const screenshot = async (n) =>
      p.screenshot({
        path: `${fixture ? '测试样例' : '实数'}-${width}-${n}.png`,
      })
    await screenshot('阵容')
    if (fixture) {
      await tap('summary')
      await p.locator('input').fill('jf')
      assert.equal(await p.locator('.entry').count(), 2)
    }
    await tap('.entry:visible')
    await tap('dialog [data-fav]')
    await tap('dialog [data-copy]')
    if (fixture) assert.equal(await p.evaluate(() => window.copied), 'ABCDE')
    await tap('dialog [data-overlay]')
    assert.ok(await p.evaluate(() => window.opened.length === 3))
    for (const tab of [
      '概览',
      '站位',
      '攻略',
      '英雄',
      '装备',
      '过渡',
      '变阵',
      '克制',
      '趋势',
    ]) {
      await tap(`[data-tab="${tab}"]`)
      await check()
      if (tab === '站位') await screenshot('站位')
    }
    await tap('[data-back]')
    await p.reload({ waitUntil: 'networkidle' })
    await tap('[data-toggle=favorites]')
    assert.ok(await p.locator('.entry').count())
    for (const t of ['items', 'champions', 'traits', 'augments']) {
      await tap(`[data-page=${t}]`)
      await check()
      if (t === 'champions') {
        await tap('[data-toggle=special]')
        if (fixture) assert.equal(await p.locator('.entry').count(), 2)
      }
      if (t === 'augments' && fixture) {
        for (const [k, v] of [
          ['rarity', '黄金'],
          ['stage', '2'],
          ['grade', '强势'],
        ])
          await p.selectOption(`[data-filter=${k}]`, v)
      }
      await tap('.entry')
      await check()
      if (t === 'items' && fixture)
        assert.match(await p.locator('dialog').innerText(), /反查/)
      await tap('[data-back]')
    }
    await tap('#settings')
    await tap('[data-sync]')
    await tap('[data-native=checkUpdate]')
    assert.ok(await p.evaluate(() => window.checked))
    await check()
    await tap('[data-back]')
    await tap('[data-page=solver]')
    await p.locator('.km-guide').waitFor()
    await check()
    await p.close()
    console.log(width, '通过')
  }
} finally {
  await browser.close()
}
