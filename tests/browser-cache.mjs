// Run against frontend/dist with Playwright and @sparticuz/chromium installed in QA_RUNTIME.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { specimen } from '../frontend/specimen.mjs'

const require = createRequire(resolve(process.env.QA_RUNTIME || '.', 'package.json'))
const { chromium } = require('playwright')
const chrome = require('@sparticuz/chromium')
function generation(name, second) {
  const {files, data, manifest} = specimen(name)
  data.generatedAt = manifest.generatedAt = `2025-06-01T00:00:0${second}.000Z`
  const body = Buffer.from(JSON.stringify(data))
  Object.assign(manifest.files.find(f => f.path === 'snapshot.json'), {
    bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'),
  })
  files.set('snapshot.json', body)
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)))
  return files
}
let files = generation('合成甲', 2)
let hold = 0
const entered = Promise.withResolvers(), release = Promise.withResolvers()
const server = createServer(async (req, res) => {
  const key = req.url.split('?')[0].slice(1) || 'index.html'
  if (key.startsWith('data/') && files.has(key.slice(5))) {
    const payload = files.get(key.slice(5))
    if (hold && key === 'data/manifest.json' && --hold === 0) {
      entered.resolve()
      await release.promise
    }
    return res.end(payload)
  }
  if (!/^[a-z]+\.(js|css|html)$/.test(key)) return res.writeHead(404).end()
  res.setHeader('Content-Type', key.endsWith('.js') ? 'application/javascript' : key.endsWith('.css') ? 'text/css' : 'text/html;charset=utf-8')
  res.end(await readFile(new URL('../frontend/dist/' + key, import.meta.url)))
})
const browser = await chromium.launch({ args: chrome.args, executablePath: await chrome.executablePath() })
try {
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${server.address().port}/`
  const ctx = await browser.newContext({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}})
  ctx.setDefaultTimeout(5000)
  const errors = []
  ctx.on('page', page => page.on('pageerror', err => errors.push(err.message)))
  const show = async (p, phase) => {
    await p.locator('.open').first().waitFor()
    const visible = await p.locator('.open').first().innerText()
    const cached = await p.evaluate(async () => {
      const req = indexedDB.open('kimi-live-v2')
      return new Promise((ok, fail) => {
        req.onerror = fail
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('verified').objectStore('verified').get('active')
          get.onerror = fail
          get.onsuccess = () => {
            db.close()
            ok(JSON.parse(new TextDecoder().decode(get.result.bundle.get('snapshot.json'))).comps[0].name)
          }
        }
      })
    })
    const actual = visible.match(/合成./)?.[0]
    console.log(phase, {actual, cached})
    return [actual, cached]
  }
  const results = []
  let p = await ctx.newPage()
  await p.goto(url, { waitUntil: 'networkidle' })
  results.push(await show(p, 'baseline'))
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  for (const [name, second] of [['旧', 1], ['冲', 2]]) {
    files = generation('合成' + name, second)
    await p.reload({ waitUntil: 'networkidle' })
    results.push(await show(p, name))
  }
  files = generation('合成乙', 3)
  hold = 2 // Hold the final manifest recheck, after the old response is fully staged.
  const pending = p.reload({waitUntil: 'networkidle'})
  await entered.promise
  files = generation('合成丙', 4)
  const second = await ctx.newPage()
  await second.goto(url, {waitUntil: 'networkidle'})
  results.push(await show(second, 'newer tab'))
  release.resolve()
  await pending
  results.push(await show(p, 'late tab'))
  await ctx.setOffline(true)
  await p.close()
  p = await ctx.newPage()
  await p.goto(url, {waitUntil: 'networkidle'})
  results.push(await show(p, 'offline reopen'))
  assert.deepEqual(errors, [])
  assert.deepEqual(results, ['甲','甲','甲','丙','丙','丙'].map(x => ['合成'+x, '合成'+x]))
} finally {
  release.resolve()
  await browser.close()
  server.close()
}
