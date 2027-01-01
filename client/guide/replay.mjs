import {snapshot} from '../shell/state.js'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {join,resolve,basename} from 'node:path'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2]), out = resolve(process.argv[3])
const {meta,op} = snapshot(JSON.parse(await readFile(join(root,'snapshot.json'))))
const record = op.comps.find(c => c.positions.length)
const bundle = await build({entryPoints:[join(import.meta.dirname,'overlay.js')],outdir:out,write:false,bundle:true})
const files = new Map(bundle.outputFiles.map(f => [basename(f.path),f.contents]))
const browser = await chromium.launch({executablePath:process.env.CHROME || '/opt/google/chrome/chrome'})
try {
  const page = await browser.newPage({isMobile:true,hasTouch:true,locale:'zh-CN'})
  const errors = []
  page.on('pageerror',e => {errors.push(e);console.error(e)})
  page.setDefaultTimeout(3500)
  await page.route('**/*',r => {
    const path = new URL(r.request().url()).pathname.slice(1)
    if (/^(snapshot\.json|icons\/[a-f0-9]{64}\.png)$/.test(path)) return r.fulfill({path:join(root,path)})
    if (files.has(path)) return r.fulfill({body:Buffer.from(files.get(path)),contentType:path.endsWith('.js')?'text/javascript':'text/css'})
    return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="overlay.css"><div id="app"></div><script type="module" src="overlay.js"></script>'})
  })
  const open = c => page.goto(`https://local.test/?comp=${c.id}&source=${c.source}`,{waitUntil:'networkidle'})
  const tap = name => page.getByText(name,{exact:true}).first().tap()
  async function shot(file) {
    await page.evaluate(async () => {await Promise.all([...document.images].filter(i => i.getBoundingClientRect().top < innerHeight).map(i => i.decode()))})
    assert(await page.locator('.gd-panel').evaluate(p => p.scrollWidth<=p.clientWidth),file)
    await page.screenshot({path:join(out,file+'.png')})
  }
  await page.setViewportSize({width:350,height:208})
  await page.route('**/snapshot.json',r => r.fulfill({status:503}),{times:1})
  await open(record)
  const retry = await page.getByText('重试').boundingBox()
  assert(retry.width>=72 && retry.height>=40)
  await page.screenshot({path:join(out,'retry.png')})
  await tap('重试')
  await page.locator('.gd-board').waitFor()
  const cells = await page.locator('[data-cell]').evaluateAll(nodes => nodes.map(n => [...n.querySelectorAll('img')].map(i => i.getAttribute('src'))))
  assert.equal(cells.length,28)
  cells.forEach((icons,i) => {
    const p = record.positions.find(row => row.cell === i+1)
    const expected = p ? [op.champions.find(u => u.id === p.unit).icon,...p.items.map(id => op.items.find(it => it.id===id).icon)] : []
    assert.deepEqual(icons,expected)
  })
  for (const [width,height] of [[390,300],[350,208],[416,252],[352,426],[280,160],[250,166]]) {
    await page.setViewportSize({width,height})
    await shot(`board-${width}`)
    const last = await page.locator('.gd-board > :nth-child(28)').boundingBox()
    assert(last.y+last.height<=height && last.x+last.width<=width-32)
  }
  await page.locator('.gd-board button').first().tap(); await shot('unit')
  for (const t of ['装备','过渡','变阵','更多','手记']) {await tap(t);await shot(t)}
  await page.locator('.gd-counter button:last-child').first().tap()
  await tap('纹章'); await page.locator('.gd-counter button:last-child').first().tap()
  await tap('已购棋子'); await page.locator('.gd-counter button:last-child').first().tap()
  await tap('选阵');await shot('选阵')
  assert.deepEqual(await page.locator('.gd-results button').allTextContents(),op.comps.map(c => c.name))
  await page.locator('.gd-results button').first().tap();await tap('锁阵');await tap('置顶')
  await tap('避同行');await tap('更多');await tap('攻略');await shot('攻略')
  await tap('更多');await tap('强化');await tap('＋ 候选 1');await page.locator('.gd-results button').first().tap();await tap('选用');await shot('强化')
  await page.evaluate(() => {window.open = url => {window.requestedSite = url}})
  await tap('更多');await tap('求解器')
  assert.equal(await page.evaluate(() => window.requestedSite),'https://tftloop.com/')
  await page.evaluate(() => {window.Kimi = {openSolver:() => {window.usedBridge = true}}})
  await tap('装备');await tap('求解器')
  assert.equal(await page.evaluate(() => window.usedBridge),true)
  await tap('更多');await tap('重置');await tap('确认重置')
  await open(meta.comps[0]);await shot('meta')
  if (!meta.comps[0].positions.length) assert.equal(await page.locator('[data-cell]').count(),0)
  await tap('更多');await tap('选阵')
  assert.deepEqual(await page.locator('.gd-results button').allTextContents(),meta.comps.map(c => c.name))
  if (!meta.augments.length) {
    await tap('强化');await shot('meta-augments')
    assert.match(await page.locator('.gd-panel').innerText(),/排位聚类榜 暂未提供强化资料/)
    assert.equal(await page.locator('.gd-results button').count(),0)
  }
  assert.deepEqual(errors,[])
  console.log('PASS',op.patch,op.comps.length,meta.comps.length)
} finally { await browser.close() }
