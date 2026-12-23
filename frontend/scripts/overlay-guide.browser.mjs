// Use a local Vite build and the same unpacked snapshot served by Android.
// node scripts/overlay-guide.browser.mjs <build-dir> <assets-dir> [chrome]
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { chromium } from 'playwright-core'

const [build, assets, executablePath] = process.argv.slice(2)
const id = JSON.parse(readFileSync(resolve(assets, 'api/comps.json'), 'utf8')).data[0].compId
const browser = await chromium.launch({ executablePath })
try {
  const page = await browser.newPage({ viewport: { width: 350, height: 208 }, hasTouch: true })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://localhost') return route.abort()
    const rel = decodeURIComponent(url.pathname.slice(1))
    const root = resolve(/^(api|art|cdn)\//.test(rel) ? assets : build)
    let path = resolve(root, rel)
    if (!path.startsWith(root + sep)) return route.abort()
    if (!existsSync(path)) path = path.replace(/\.png$/, '.webp')
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 })
  })
  await page.goto(`http://localhost/overlay.html?comp=${encodeURIComponent(id)}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.board')
  const tap = text => page.locator('#content').getByRole('button', { name: text, exact: true }).first().tap()
  for (const [width, height] of [[250, 166], [350, 208], [416, 252], [352, 426]]) {
    await page.setViewportSize({ width, height })
    assert.ok(await page.locator('#content').evaluate(el => el.clientHeight >= innerHeight - 90 && el.scrollWidth === el.clientWidth))
    await page.tap('#comp-picker')
    await page.locator('.comp-option').first().tap()
    await page.waitForSelector('#content[aria-busy="false"]')
    await page.tap('#tab-guide')
    await tap('锁阵')
    await tap('固定')
    await page.locator('[aria-label$="加一"]').first().tap()
    assert.match(await page.innerText('#content'), /成型 1\//)
    await tap('看推荐')
    assert.equal(await page.locator('.guide-pick').count(), 3)
    await tap('避同行')
    await tap('恢复 1 套')
    for (const title of ['开局散件', '转职纹章', '1 费棋子']) {
      const section = page.locator('details').filter({ has: page.getByText(title, { exact: true }) })
      await section.locator('summary').tap()
      await section.locator('[aria-label$="加一"]').first().tap()
      assert.equal(await section.locator('.guide-count').first().innerText(), '1')
      await section.locator('summary').tap()
    }
    await tap('固定详情')
    await tap('记强化')
    await tap('候选 1 · 选择')
    await page.locator('.augment-grid button').first().tap()
    await tap('选它')
    await tap('删')
    await tap('返回阵容')
    await page.tap('#tab-items')
    await page.locator('.guide-gear').first().tap()
    assert.equal(await page.locator('.guide-gear[aria-pressed=true]').count(), 1)
    await page.tap('#tab-picks')
    await tap('重置本局')
    await tap('确认清空本局记录')
    assert.equal(await page.getByText('固定详情').count(), 0)
    await page.tap('#tab-board')
    console.log(`${width}×${height}: PASS`)
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
