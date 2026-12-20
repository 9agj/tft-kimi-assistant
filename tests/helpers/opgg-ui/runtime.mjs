import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export const GROUPS = ['fixture', 'main', 'detail', 'catalog', 'overlay', 'responsive', 'fault', 'health']
export function validateBase(value) {
  assert.ok(value, 'TEST_BASE 必填，须显式指定隔离 loopback URL')
  const url = new URL(value)
  assert.equal(url.protocol, 'http:', '隔离服务只接受 http')
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), '仅接受 loopback，公网入口被拒绝')
  assert.ok(url.port && url.port !== '8798', '须显式隔离端口；8798 属于生产入口')
  assert.ok(!url.username && !url.password && !url.search && !url.hash, 'TEST_BASE 仅为无凭据根 URL')
  assert.equal(url.pathname, '/', '隔离服务须使用根路径')
  return url.href
}
function parseSelectors(argv) {
  const groups = new Set(), requestedCaseIds = new Set()
  let explicitGroups = false, explicitCases = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--list' || arg === '--help') continue
    const kind = arg === '--group' || arg.startsWith('--group=') ? 'group' : arg === '--case' || arg.startsWith('--case=') ? 'case' : null
    assert.ok(kind, `未知参数 ${arg}`)
    const value = arg === `--${kind}` ? argv[++i] : arg.slice(kind.length + 3)
    assert.ok(value && !value.startsWith('--'), `--${kind} 需要值`)
    for (const token of value.split(',')) {
      assert.ok(token, `--${kind} 包含空选择项`)
      if (kind === 'group') { assert.ok(GROUPS.includes(token), `未知分组 ${token}`); groups.add(token) }
      else requestedCaseIds.add(token)
    }
    if (kind === 'group') explicitGroups = true
    else explicitCases = true
  }
  return { groups: explicitGroups ? groups : new Set(GROUPS), explicitGroups, explicitCases, requestedCaseIds }
}
export function selectedGroups(argv) { return parseSelectors(argv).groups }
export function selectedCases(argv, metadata) {
  const parsed = parseSelectors(argv)
  const groups = parsed.groups
  const requested = [...parsed.requestedCaseIds]
  for (const id of requested) {
    const test = metadata.find(test => test.id === id)
    assert.ok(test, `未知用例 ${id}`)
    assert.ok(!parsed.explicitGroups || id === 'F01' || test.group === 'health' || groups.has(test.group), `--case ${id} 与 --group 冲突`)
  }
  const selected = parsed.explicitCases ? new Set(requested) : new Set(metadata.filter(test => groups.has(test.group)).map(test => test.id))
  selected.add('F01')
  if (parsed.explicitCases || [...groups].some(group => group !== 'fixture')) {
    groups.add('health')
    for (const id of ['H01', 'H02', 'H03', 'H04']) selected.add(id)
  }
  const effectiveCaseIds = metadata.filter(test => selected.has(test.id)).map(test => test.id)
  return { groups, selectors: { requestedCaseIds: parsed.explicitCases ? requested : null, explicitGroups: parsed.explicitGroups, effectiveCaseIds } }
}
const inside = (root, value) => value.startsWith(root + path.sep)
export async function config(env = process.env) {
  const root = await fs.realpath(env.KIMI_ROOT || path.resolve(import.meta.dirname, '../../..'))
  const base = validateBase(env.TEST_BASE)
  assert.ok(env.TEST_OUT && env.TEST_WEB_ROOT && env.FIXTURE_MANIFEST, 'TEST_OUT、TEST_WEB_ROOT、FIXTURE_MANIFEST 必填')
  const webRoot = await fs.realpath(env.TEST_WEB_ROOT)
  const manifestPath = await fs.realpath(env.FIXTURE_MANIFEST)
  const buildRoot = await fs.realpath(path.join(root, 'build'))
  assert.ok(inside(buildRoot, webRoot), 'TEST_WEB_ROOT 须来自源码根下的隔离 build 产物')
  assert.ok(inside(buildRoot, manifestPath), 'FIXTURE_MANIFEST 须来自隔离 build，排除 data/current')
  const outRoot = path.resolve(env.TEST_OUT)
  let ancestor = outRoot
  const suffix = []
  while (true) {
    try { ancestor = await fs.realpath(ancestor); break }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      suffix.unshift(path.basename(ancestor))
      ancestor = path.dirname(ancestor)
    }
  }
  const resolvedOut = path.join(ancestor, ...suffix)
  for (const protectedPath of ['server', 'assets', 'dist', 'out', 'data', 'frontend']) {
    const target = path.join(root, protectedPath)
    for (const candidate of [outRoot, resolvedOut]) assert.ok(candidate !== target && !inside(target, candidate), `TEST_OUT 落入受保护路径 ${target}`)
  }
  assert.ok(resolvedOut !== root && resolvedOut !== buildRoot, '证据父目录必须是独立子目录')
  await fs.mkdir(outRoot, { recursive: true })
  const out = await fs.mkdtemp(path.join(await fs.realpath(outRoot), `run-${new Date().toISOString().replace(/[:.]/g, '-')}-`))
  const modulePath = env.PLAYWRIGHT_MODULE || path.join(root, 'tools/node_modules/playwright/index.mjs')
  const timeout = Number(env.TEST_TIMEOUT_MS || 12000)
  assert.ok(Number.isInteger(timeout) && timeout >= 1000 && timeout <= 60000, 'TEST_TIMEOUT_MS 范围 1000..60000')
  return { root, base, webRoot, manifestPath, out, modulePath, timeout, apiProof: [] }
}
export async function fetchBytes(base, relative) {
  const url = new URL(relative, base)
  assert.equal(url.origin, new URL(base).origin, 'HTTP 证据只取隔离服务')
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert.ok(response.ok, `${response.status} ${url.href}`)
  return Buffer.from(await response.arrayBuffer())
}
export async function verifyFixtureBytes(cfg, endpoint, bytes) {
  const url = new URL(endpoint, cfg.base)
  assert.equal(url.origin, new URL(cfg.base).origin, 'fixture API origin')
  let relative = url.pathname.replace(/^\//, '')
  assert.ok(relative.startsWith('api/'), 'fixture仅映射api路径')
  if (!relative.endsWith('.json')) relative += '.json'
  // Match the exact LocalServer/validation-server route alias; all byte checks stay strict.
  if (relative === 'api/unit-items.json') relative = 'api/unitItems.json'
  if (relative === 'api/manifest.json') {
    const local = await fs.readFile(cfg.manifestPath)
    assert.equal(sha256(bytes), sha256(local), '浏览器manifest与固定fixture一致')
    return { endpoint: url.href, file: cfg.manifestPath, sha256: sha256(bytes), bytes: bytes.length }
  }
  const root = path.dirname(cfg.manifestPath)
  const file = path.resolve(root, decodeURIComponent(relative))
  assert.ok(inside(root, file), 'fixture API路径保留在固定目录')
  const local = await fs.readFile(file)
  const manifest = JSON.parse(await fs.readFile(cfg.manifestPath, 'utf8'))
  const declaration = manifest.files?.find(row => row.path === relative)
  assert.ok(declaration, `${relative}在manifest声明中`)
  assert.equal(local.length, declaration.size, `${relative}本地字节数匹配manifest`)
  const digest = sha256(local)
  assert.equal(digest, declaration.sha256, `${relative}本地SHA匹配manifest`)
  assert.equal(sha256(bytes), digest, `${relative}HTTP字节匹配固定fixture`)
  return { endpoint: url.href, file, expectedSHA256: declaration.sha256, actualSHA256: sha256(bytes), localSHA256: digest, expectedBytes: declaration.size, actualBytes: bytes.length }
}
export async function jsonData(cfg, endpoint) {
  const bytes = await fetchBytes(cfg.base, endpoint)
  const proof = await verifyFixtureBytes(cfg, endpoint, bytes)
  cfg.apiProof.push(proof)
  const payload = JSON.parse(bytes.toString())
  assert.equal(payload.success, true, `${endpoint}: success`)
  assert.ok(payload.data != null, `${endpoint}: data`)
  return payload.data
}
export async function buildProof(cfg) {
  const manifestBytes = await fs.readFile(cfg.manifestPath)
  const servedManifest = await fetchBytes(cfg.base, 'api/manifest.json')
  assert.equal(sha256(servedManifest), sha256(manifestBytes), 'HTTP manifest 与固定 fixture 字节一致')
  const documents = []
  const scripts = []
  for (const file of ['index.html', 'overlay.html']) {
    const local = await fs.readFile(path.join(cfg.webRoot, file))
    const served = await fetchBytes(cfg.base, file)
    assert.equal(sha256(served), sha256(local), `${file}: HTTP 与新版隔离构建一致`)
    documents.push({ file, sha256: sha256(local), bytes: local.length })
    const refs = [...local.toString().matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/g)].map(m => m[1])
    assert.ok(refs.length, `${file}: 有实际入口 JS`)
    for (const ref of refs) {
      const url = new URL(ref, cfg.base)
      assert.equal(url.origin, new URL(cfg.base).origin, 'JS 来自隔离 origin')
      const filePath = path.resolve(cfg.webRoot, '.' + decodeURIComponent(url.pathname))
      assert.ok(inside(cfg.webRoot, filePath), 'JS 路径留在隔离 web root')
      const bytes = await fs.readFile(filePath)
      const actual = await fetchBytes(cfg.base, url.href)
      assert.equal(sha256(actual), sha256(bytes), `${ref}: 被测 JS 与构建文件一致`)
      scripts.push({ document: file, url: url.href, file: filePath, sha256: sha256(actual), bytes: actual.length })
    }
  }
  const harness = []
  for (const file of ['tests/opgg-ui.acceptance.mjs', 'tests/helpers/opgg-ui/runtime.mjs', 'tests/helpers/opgg-ui/fixture.mjs', 'tests/helpers/opgg-ui/ui.mjs']) {
    const bytes = await fs.readFile(path.join(cfg.root, file))
    harness.push({ file, sha256: sha256(bytes), bytes: bytes.length })
  }
  return { manifestPath: cfg.manifestPath, manifestSHA256: sha256(manifestBytes), manifest: JSON.parse(manifestBytes.toString()), documents, scripts, harness, apiFixtures: cfg.apiProof }
}
export async function loadPlaywright(cfg) {
  const target = (await fs.stat(cfg.modulePath)).isDirectory() ? path.join(cfg.modulePath, 'index.mjs') : cfg.modulePath
  return import(pathToFileURL(target).href)
}
export class Skip extends Error {}
export const requireFixture = (value, message) => { if (!value) throw new Skip(`fixture coverage: ${message}`); return value }

export class Recorder {
  constructor(cfg, groups, cases) {
    this.cfg = cfg; this.groups = groups; this.cases = cases; this.started = Date.now()
    this.results = []; this.screenshots = []; this.health = { pageerror: [], console: [], http: [], requestfailed: [], images: [], scripts: [], external: [], api: [] }
    this.pending = []; this.proof = null; this.browser = null; this.check = 'bootstrap'
  }
  attach(page, name) {
    const expected = new Map()
    page.__expectedFaults = expected
    page.__expectFault = (url, status, count = 1) => expected.set(url, { status, remaining: count })
    const record = (kind, row) => this.health[kind].push({ check: name, ...row })
    page.on('pageerror', error => record('pageerror', { message: error.message }))
    page.on('console', message => {
      if (message.type() !== 'error') return
      const location = message.location()
      const fault = expected.get(location.url)
      const expectedFault = Boolean(fault && message.text().includes(String(fault.status)) && message.text().includes('Failed to load resource'))
      record('console', { text: message.text(), location, expected: expectedFault })
    })
    page.on('requestfailed', request => record('requestfailed', { url: request.url(), error: request.failure()?.errorText, expected: Boolean(page.__acceptanceClosing), cause: page.__acceptanceClosing ? 'test-context-disposal' : null }))
    page.on('response', response => {
      if (response.status() >= 400) {
        const fault = expected.get(response.url())
        const isExpected = Boolean(fault && fault.status === response.status() && fault.remaining > 0)
        if (isExpected) fault.remaining--
        record('http', { url: response.url(), status: response.status(), expected: isExpected })
      }
      if (new URL(response.url()).pathname.startsWith('/api/') && response.ok()) {
        this.pending.push((async () => {
          const proof = await verifyFixtureBytes(this.cfg, response.url(), await response.body())
          record('api', { ...proof, matchesFixture: true })
        })().catch(error => record('api', { url: response.url(), error: error.message, matchesFixture: false })))
      }
      if (response.request().resourceType() === 'script' && response.ok()) {
        this.pending.push((async () => {
          const bytes = await response.body()
          const url = new URL(response.url())
          assert.equal(url.origin, new URL(this.cfg.base).origin, '执行脚本 origin')
          const local = path.resolve(this.cfg.webRoot, '.' + decodeURIComponent(url.pathname))
          assert.ok(inside(this.cfg.webRoot, local), '执行脚本路径')
          const digest = sha256(bytes)
          const matchesBuild = digest === sha256(await fs.readFile(local))
          record('scripts', { url: url.href, sha256: digest, bytes: bytes.length, matchesBuild })
        })().catch(error => record('scripts', { url: response.url(), error: error.message, matchesBuild: false })))
      }
    })
  }
  async auditImages(page, name) {
    const { rows, excluded } = await page.locator('img').evaluateAll(async images => {
      if (typeof Element.prototype.checkVisibility !== 'function') throw new Error('浏览器测试环境缺少 Element.checkVisibility')
      const candidates = images.filter(img => { const r = img.getBoundingClientRect(); return r.width && r.height && r.bottom > 0 && r.top < innerHeight && getComputedStyle(img).visibility !== 'hidden' })
      const visible = [], excluded = []
      for (const img of candidates) {
        const painted = img.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })
        if (painted) visible.push(img)
        else {
          const closedDetails = []
          for (let node = img.parentElement; node; node = node.parentElement) if (node.tagName === 'DETAILS' && !node.open) closedDetails.push({ tag: node.tagName, className: node.className, open: node.open })
          excluded.push({ src: img.currentSrc || img.src, alt: img.alt, complete: img.complete, width: img.naturalWidth, checkVisibility: painted, reason: 'browser-checkVisibility-false', closedDetails })
        }
      }
      const rows = await Promise.all(visible.map(async img => {
        let timer
        try { await Promise.race([img.decode(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('image decode timeout')), 6000) })]) } catch {}
        finally { clearTimeout(timer) }
        return { src: img.currentSrc || img.src, alt: img.alt, complete: img.complete, width: img.naturalWidth }
      }))
      return { rows, excluded }
    })
    this.health.images.push({ check: name, visibleCount: rows.length, broken: rows.filter(row => !row.complete || !row.width), rows, excluded })
  }
  async shot(page, label) {
    await this.auditImages(page, this.check)
    await page.evaluate(() => document.fonts.ready)
    const filename = `${this.check}-${label}.png`.replace(/[^\w.-]/g, '_')
    const file = path.join(this.cfg.out, filename)
    await page.screenshot({ path: file, fullPage: false })
    this.screenshots.push({ check: this.check, file, viewport: page.viewportSize() })
    return file
  }
  async withPage(fn, options = {}) {
    const context = await this.browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce', serviceWorkers: 'block' })
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (['data:', 'blob:'].includes(url.protocol) || url.origin === new URL(this.cfg.base).origin) return route.continue()
      this.health.external.push({ check: this.check, url: url.href, blocked: true })
      return route.abort('blockedbyclient')
    })
    await context.addInitScript(({ favorites }) => {
      if (sessionStorage.getItem('__acceptance_initialized')) return
      sessionStorage.setItem('__acceptance_initialized', '1')
      localStorage.setItem('kimi-tab', 'comps')
      if (favorites) localStorage.setItem('kimi-favorites', JSON.stringify({ state: { favorites }, version: 0 }))
    }, { favorites: options.favorites })
    const page = await context.newPage()
    page.setDefaultTimeout(this.cfg.timeout)
    page.setDefaultNavigationTimeout(this.cfg.timeout * 2)
    this.attach(page, this.check)
    try {
      const result = await fn(page, context)
      await this.auditImages(page, this.check)
      return result
    } catch (error) {
      await this.shot(page, 'failure').catch(() => {})
      throw error
    } finally {
      await Promise.all(this.pending)
      page.__acceptanceClosing = true
      await context.close()
    }
  }
  async run(test, fn) {
    this.check = test.id
    const started = Date.now()
    try {
      const evidence = await fn()
      this.results.push({ ...test, status: 'passed', elapsedMs: Date.now() - started, evidence: evidence ?? null })
    } catch (error) {
      this.results.push({ ...test, status: error instanceof Skip ? 'skipped' : 'failed', elapsedMs: Date.now() - started, error: error.stack, evidence: error.evidence ?? null })
    }
    console.log(JSON.stringify(this.results.at(-1)))
    await this.save()
  }
  async save(extra = {}) {
    const counts = Object.fromEntries(['passed', 'failed', 'skipped', 'not-selected'].map(state => [state, this.results.filter(r => r.status === state).length]))
    const result = {
      schemaVersion: 1, design: 'DS-20261204-01', runId: path.basename(this.cfg.out), url: this.cfg.base,
      command: [process.execPath, ...process.argv.slice(1)], parameters: this.cfg,
      environment: { node: process.version, platform: process.platform, arch: process.arch, browser: this.browser?.version() },
      startedAt: new Date(this.started).toISOString(), elapsedMs: Date.now() - this.started,
      selectedGroups: [...this.groups], counts, ok: counts.failed === 0 && counts.skipped === 0 && counts.passed > 0,
      evidence: this.proof, screenshots: this.screenshots, checks: this.results, telemetry: this.health,
      scope: { bridge: 'browser test double; 非 Android 执行证据', native: '未测：系统返回/触控、悬浮权限、拖缩放透明度猫球、ROM保活、安装包' },
      ...extra,
    }
    await fs.writeFile(path.join(this.cfg.out, 'checks.json'), JSON.stringify(result, null, 2), { flag: 'w' })
    return result
  }
}
export function uniqueMissingPath() { return `__acceptance_missing_${randomUUID()}` }
