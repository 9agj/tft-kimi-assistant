import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import binary from '@sparticuz/chromium'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

// 本地回放：传入已校验的静态根；不连接远端，也不修改快照。
const root = resolve(process.argv[2])
const here = import.meta.dirname
const { outputFiles } = await build({ entryPoints: [join(here, 'main.js')], bundle: true, outdir: here, write: false,
  format: 'esm', target: 'chrome100' })
const browser = await chromium.launch({ args: binary.args, executablePath: await binary.executablePath() })
try {
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', err => errors.push(String(err)))
  page.on('console', m => { if (m.type() === 'error') console.log(m.text()) })
  let fail = false
  await page.route('**/*', async route => {
    const { pathname, origin } = new URL(route.request().url())
    if (origin !== 'https://local.test') return route.abort()
    if (pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="/main.css"><div id="app"></div><script type="module" src="/main.js"></script></html>'})
    const file = outputFiles.find(f => f.path.endsWith(pathname))
    if (file) return route.fulfill({body:file.text, contentType: pathname.endsWith('.css') ? 'text/css' : 'application/javascript'})
    if (fail && pathname === '/snapshot.json') return route.fulfill({ status: 503 })
    if (/^\/(snapshot\.json|icons\/[a-f0-9]{64}\.png)$/.test(pathname)) return route.fulfill({path:join(root,pathname)})
    return route.abort()
  })
  await page.addInitScript(() => {
    window.Kimi = { getDataStatus: () => '{"origin":"内置资料"}', getVersion: () => '4.0.0', syncData: () => {} }
  })
  await page.goto('https://local.test/', {waitUntil:'networkidle'})
  const shot = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({path: join(here, `review-${name}.png`)})
  }
  for (const [width,height] of [[844,390],[390,844],[320,568]]) {
    await page.setViewportSize({width,height})
    await page.waitForFunction(() => document.querySelector('.lu-open img')?.naturalWidth > 0)
    console.log(width,await page.locator('.lu-open').first().boundingBox())
    await shot(width)
  }
  const button = name => page.getByRole('button', {name,exact:true})
  const input = page.getByRole('searchbox')
  const site = key => page.locator(`.km-sites button[data-source=${key}]`)
  await input.fill('a')
  await site('op').click()
  assert.equal(await input.inputValue(), '')
  assert.equal(await site('op').getAttribute('aria-pressed'), 'true')
  await shot('op')
  await site('meta').click()
  assert.equal(await input.inputValue(), 'a')
  await page.evaluate(() => window.scrollTo(0,380))
  const y = await page.evaluate(() => scrollY)
  assert.equal(y,380)
  await page.locator('.lu-open').nth(3).click()
  await page.locator('.lu-link').first().click()
  await button('返回').click()
  await page.evaluate(() => window.kimiBack())
  assert.equal(await input.inputValue(),'a')
  assert.equal(await page.evaluate(() => scrollY),y)
  await button('英雄').click()
  await input.fill('ali')
  await page.getByText('阿狸',{exact:true}).first().waitFor()
  await button('设置').click()
  await shot('settings')
  await button('检查并同步数据').click()
  assert.ok(await button('正在同步…').isDisabled())
  await page.evaluate(() => dispatchEvent(new CustomEvent('kimi-sync-finished',{detail:{ok:false}})))
  assert.ok(await button('检查并同步数据').isEnabled())
  await page.reload({waitUntil:'networkidle'})
  await button('返回').click()
  assert.equal(await input.inputValue(),'ali')
  fail = true
  await page.reload({waitUntil:'networkidle'})
  fail = false
  await button('重新读取').click()
  await page.getByText('阿狸',{exact:true}).first().waitFor()
  assert.equal(await page.locator('.km-toast').textContent(), '')
  assert.deepEqual(errors,[])
  console.log('回放通过')
} finally { await browser.close() }
