import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pinyin } from 'pinyin-pro'
const root = resolve(process.argv[2])
const snapshot = JSON.parse(await readFile(join(root, 'snapshot.json'), 'utf8'))
const files = await build({
  entryPoints: [resolve(import.meta.dirname, '../shell/main.js')],
  outdir: import.meta.dirname,
  write: false,
  bundle: true,
  define: { __KIMI_REVIEW__: 'true' },
})
const b = await chromium.launch({
  executablePath: process.env.CHROME || '/opt/google/chrome/chrome',
})
try {
  const p = await b.newPage({ viewport: { width: 360, height: 740 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  p.setDefaultTimeout(4000)
  await p.route('**/*', (r) => {
    const f = new URL(r.request().url()).pathname.slice(1)
    if (!f)
      return r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="main.css"><div id="app"></div><script src="main.js"></script></html>',
      })
    if (/^main\.(js|css)$/.test(f))
      return r.fulfill({
        contentType: f.endsWith('js') ? 'application/javascript' : 'text/css',
        body: files.outputFiles.find((x) => x.path.endsWith(f)).text,
      })
    if (/^(snapshot\.json|icons\/[a-f0-9]+\.png)$/.test(f))
      return r.fulfill({ path: join(root, f) })
    return r.abort()
  })
  await p.goto('http://localhost/', { waitUntil: 'networkidle' })
  const shot = async (name) => {
    await p.waitForLoadState('networkidle')
    await p.screenshot({ path: join(import.meta.dirname, name + '.png') })
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
  }
  const click = (t) => p.getByText(t, { exact: true }).first().click()
  const back = () => p.getByLabel('返回', { exact: true }).click()
  const first = p.locator('.lu-open').first()
  const site = async (source) =>
    p.locator(`.km-sites button[data-source=${source}]`).click()
  for (const source of ['meta', 'op']) {
    await site(source)
    await first.waitFor()
    await shot(source + '-home')
    const titles = await p.locator('.lu-head strong').allTextContents()
    const rows = snapshot.comps.filter(c=>c.source===source)
    assert.deepEqual(titles,rows.map(c=>c.name))
    const term=pinyin(rows[0].name.replace(/[^\p{Script=Han}]/gu,''),{toneType:'none',type:'array',v:true}).join('').slice(0,4)
    const search=p.locator('input[type=search]')
    await search.fill(term)
    assert.equal(await first.locator('strong').first().textContent(),titles[0])
    await search.fill('')
    const icons=new Map([...snapshot.champions,...snapshot.items].filter(x=>x.source===source).map(x=>[x.id,x.icon]))
    for (let i=0;i<rows.length;i++) {
      await p.locator('.lu-open').nth(i).evaluate(button=>button.click())
      const actual=await p.locator('.lu-cell').evaluateAll(nodes=>nodes.map(node=>({cell:Number(node.dataset.cell),images:Array.from(node.querySelectorAll('img'),im=>im.getAttribute('src'))})))
      const expected=rows[i].positions.map(pos=>({cell:pos.cell,images:[pos.unit,...pos.items].map(id=>icons.get(id))})).sort((a,b)=>a.cell-b.cell)
      assert.equal(actual.length,expected.length?28:0)
      assert.deepEqual(actual.filter(cell=>cell.images.length),expected)
      await back()
    }
    console.log(source,rows.length,'阵容逐格通过')
    ;(await p.locator('.lu-rare').count()) &&
      (await p.locator('.lu-rare').click({ clickCount: 1 }))
    if (await p.locator('.lu-rare').count()) {
      assert.equal(
        await p.locator('.lu-rare').getAttribute('aria-expanded'),
        'false',
      )
      await p.locator('.lu-rare').click()
    }
    await p.evaluate(() => scrollTo(0, 0))
    await first.click()
    await shot(source + '-board')
    const n = await p.locator('.lu-cell').count()
    if (n) {
      assert.equal(n, 28)
      assert.equal(await p.locator('.lu-piece[aria-pressed=true]').count(), 0)
      await p.locator('.lu-piece').first().click()
      assert.equal(await p.locator('.lu-piece[aria-pressed=true]').count(), 1)
    }
    await p.setViewportSize({ width: 844, height: 390 })
    await shot(source + '-wide')
    await p.setViewportSize({ width: 360, height: 740 })
    for (const t of ['过渡', '变阵', '趋势', '克制']) {
      await click(t)
      await shot(source + t)
    }
    await back()
    await p.locator('.lu-tools button').first().click()
    await p.getByLabel('仅看收藏').click()
    assert.equal(await p.locator('.lu-open').count(), 1)
    await p.getByLabel('仅看收藏').click()
    await click('比较')
    await click('对照')
    await shot(source + '-compare')
    await click('返回列表')
    await click('取消比较')
    await p.getByLabel('排序方式').selectOption('pick')
    assert(await first.isVisible())
    await p.getByLabel('筛选评级').selectOption({ index: 1 })
    assert(await first.isVisible())
    await p.setViewportSize({ width: 320, height: 568 })
    await shot(source + '-small')
    await p.setViewportSize({ width: 360, height: 740 })
  }
  assert.deepEqual(errors, [])
} finally {
  await b.close()
}
