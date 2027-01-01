// Manual local review: node client/library/replay.mjs <snapshot directory> <existing proof directory> <Chrome executable>
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
const [source, out, executablePath] = process.argv.slice(2)
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../shell/main.js', import.meta.url))],
  bundle: true,
  write: false,
  outdir: 'memory',
  define: { __KIMI_REVIEW__: 'false' },
})
const browser = await chromium.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname.slice(1)
    if (path === 'snapshot.json' || /^icons\/[0-9a-f]{64}\.png$/.test(path))
      return route.fulfill({ path: resolve(source, path) })
    if (path === '')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="main.css"><div id="app"></div><script src="main.js"></script></html>',
      })
    const file = outputFiles.find((f) => f.path.endsWith('/' + path))
    return file
      ? route.fulfill({
          contentType: path.endsWith('.css') ? 'text/css' : 'application/javascript',
          body: file.text,
        })
      : route.abort()
  })
  await page.goto('http://localhost/', { waitUntil: 'networkidle' })
  const click = (label) => page.getByRole('button', { name: label, exact: true }).click()
  const search = (q) => page.locator('input[type=search]').fill(q)
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [768, 1024],
    [844, 390],
    [1280, 720],
  ]) {
    await page.setViewportSize({ width, height })
    async function shot(name) {
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(
          [...document.images]
            .filter((i) => i.getBoundingClientRect().top < innerHeight)
            .map((i) => i.decode()),
        )
      })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      const text = await page.locator('main').innerText()
      assert.doesNotMatch(text.replace(/\b(?:OP|[SABCD])\b/g, ''), /[a-zA-Z]|\d{16}/)
      await page.screenshot({ path: resolve(out, `library-${width}-${name}.png`) })
    }
    await click('装备')
    await page.locator('.km-sites button[data-source=op]').click()
    await search('无尽')
    await shot('search')
    await page.locator('.lib-entry').first().click()
    await shot('recipe')
    await page.locator('.lib-link').first().click()
    await shot('results')
    await click('返回')
    await click('返回')
    assert.equal(await page.locator('input').first().inputValue(), '无尽')
    await click('英雄')
    await search('')
    await shot('list')
    await search('ali')
    await page.locator('.lib-entry').first().click()
    await shot('hero')
    await page.locator('.lib-link').first().click()
    await shot('trait')
    await click('返回')
    await click('返回')
    await click('强化')
    await search('盲盒')
    await shot('variants')
    await search('')
    const entry = page.locator('.lib-entry').nth(37)
    await entry.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    const y = await page.evaluate(() => scrollY)
    await entry.click()
    await click('返回')
    assert.equal(await page.evaluate(() => scrollY), y)
    await page.locator('.km-sites button[data-source=meta]').click()
    if (await page.locator('.lib-empty').count()) {
      assert.match(await page.locator('.lib-empty').innerText(), /本站暂无强化图鉴资料/)
    }
    await shot('meta-augments')
    await click('英雄')
    await shot('meta-list')
    console.log(width, '通过')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
