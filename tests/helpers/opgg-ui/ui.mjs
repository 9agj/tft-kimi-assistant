import assert from 'node:assert/strict'
import { plain, numberText } from './fixture.mjs'

export const attr = (name, value) => `[${name}=${JSON.stringify(String(value))}]`
export const cardOf = (page, comp) => page.locator('.kimi-comp-card' + attr('data-comp-id', comp.compId))
export const tabs = ['overview', 'guide', 'heroes', 'items', 'transition', 'final']
export async function healthyText(locator) {
  const text = await locator.innerText()
  assert.ok(!/\b(?:NaN|undefined|Infinity)\b/.test(text), `渲染出现非法值: ${text.slice(0, 500)}`)
  return text
}
export async function boot(page, cfg) {
  await page.goto(cfg.base, { waitUntil: 'domcontentloaded' })
  await page.getByRole('navigation', { name: '主要功能' }).waitFor()
}
export async function pinned(page, cfg, comp) {
  await boot(page, cfg)
  await page.getByRole('button', { name: '仅显示收藏', exact: true }).click()
  const card = cardOf(page, comp)
  // With only one fixture ID in isolated storage, a low-pickrate accordion is the sole possible row.
  await page.waitForFunction(({ id }) => document.querySelector(`.kimi-comp-card[data-comp-id="${CSS.escape(id)}"]`) || document.querySelector('button[aria-label="低出场率阵容"]'), { id: comp.compId })
  if (!(await card.count())) await page.getByRole('button', { name: '低出场率阵容', exact: true }).click()
  await card.waitFor()
  assert.equal(await card.getAttribute('data-comp-id'), comp.compId)
  await healthyText(card)
  return card
}
export async function detail(page, cfg, comp) {
  const card = await pinned(page, cfg, comp)
  await card.getByRole('button', { name: /^查看阵容 / }).click()
  const view = page.locator('.km-details')
  await view.waitFor()
  await view.getByTestId('details-title').waitFor()
  await view.locator('[data-tab-value="overview"]').waitFor()
  await healthyText(view)
  return view
}
export async function selectTab(page, value) {
  const button = page.locator('.km-details').locator(attr('data-tab-value', value))
  await button.click()
  assert.equal(await button.getAttribute('aria-selected'), 'true', `详情 ${value} 激活`)
  return page.locator('.km-details [role="tabpanel"]:visible')
}
export async function overlay(page, cfg, comp) {
  await page.goto(new URL(`overlay.html?comp=${encodeURIComponent(comp.compId)}`, cfg.base).href, { waitUntil: 'domcontentloaded' })
  await page.locator('#comp-picker' + attr('data-comp-id', comp.compId)).waitFor()
  await page.waitForFunction(() => document.querySelector('#content')?.getAttribute('aria-busy') !== 'true' && Boolean(document.querySelector('#content')?.textContent?.trim()))
  assert.equal(await page.locator('#content .is-error').count(), 0, 'overlay正常路径无error')
  await healthyText(page.locator('body'))
}
export async function assertMetrics(view, comp, overlayMode = false) {
  const metrics = overlayMode ? view.locator('#metrics .metric') : view.locator('.km-comp-stats .km-metric,.km-details-metrics .km-metric')
  const rows = await metrics.evaluateAll(nodes => nodes.map(node => ({ label: node.querySelector('dt,.km-metric-label')?.textContent?.trim(), value: node.querySelector('dd,.km-metric-value')?.textContent?.trim() })))
  assert.equal(rows.length, 4, '统计栏4项')
  const spec = [['avg', /平均|均排/, 2, false], ['top4Rate', /前四/, 1, true], ['firstRate', /登顶|吃鸡|第一/, 1, true], ['pickRate', /选取|登场/, 1, true]]
  for (const [field, pattern, decimals, percent] of spec) {
    const row = rows.find(row => pattern.test(row.label))
    assert.ok(row, `统计label ${field}`)
    const value = comp.statsAvailable === false ? undefined : comp[field]
    assert.equal(row.value, numberText(value, decimals, percent), `${field} 与 fixture 同口径`)
  }
  return rows
}
export async function noOverflow(page) {
  const result = await page.evaluate(() => {
    const root = document.documentElement
    const visible = el => el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden'
    const measure = el => {
      const rect = el.getBoundingClientRect()
      return { tag: el.tagName, cls: String(el.className), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, left: rect.left, right: rect.right, width: rect.width }
    }
    // Vaul's right-drawer ::after deliberately extends 2W beyond its W-wide box.
    // Check the box boundary and real header/panel/content, not that decorative scroll extent.
    const containers = [root, document.body, ...document.querySelectorAll('.km-details-header,.km-details .km-tab-toolbar,.km-details .km-tab-panels,.km-details [role="tabpanel"],.km-details-scroll,#content,.kimi-champions-page,.kimi-items-page,.kimi-augments-page,.kimi-traits-page')].filter(visible).map(measure)
    const decorativeAncestors = [...document.querySelectorAll('.km-details')].filter(visible).map(el => {
      const after = getComputedStyle(el, '::after')
      return { ...measure(el), after: { content: after.content, position: after.position, left: after.left, right: after.right, width: after.width, display: after.display } }
    })
    const boundaries = [...containers, ...decorativeAncestors]
    return { viewport: innerWidth, rootWidth: root.scrollWidth, containers, decorativeAncestors,
      offenders: containers.filter(row => row.scrollWidth > row.clientWidth + 1),
      boundaryOffenders: boundaries.filter(row => row.left < -1 || row.right > innerWidth + 1) }
  })
  try {
    assert.ok(result.rootWidth <= result.viewport + 1, `页面横溢出 ${JSON.stringify(result)}`)
    assert.deepEqual(result.offenders, [], `真实内容横溢出 ${JSON.stringify(result)}`)
    assert.deepEqual(result.boundaryOffenders, [], `可见容器边界越界 ${JSON.stringify(result)}`)
  } catch (error) { error.evidence = result; throw error }
  return result
}
export async function assertRealText(locator, value) {
  const expected = plain(value)
  assert.ok(expected.length >= 4, 'fixture真实文本长度')
  const actual = plain(await locator.innerText())
  assert.ok(actual.includes(expected), `真实正文缺失: ${expected.slice(0, 140)}`)
}
export async function chooseNav(page, label, heading) {
  await page.getByRole('navigation', { name: '主要功能' }).getByRole('button', { name: label, exact: true }).click()
  if (heading) await page.getByRole('heading', { name: heading, exact: true }).waitFor()
}
export async function search(page, label, query) {
  const input = page.getByRole('searchbox', { name: label, exact: true })
  await input.fill(query)
  assert.equal(await input.inputValue(), query)
  return input
}
export function bridgeDouble(manifest) {
  window.__bridgeAcceptance = { simulated: true, calls: [] }
  const call = (method, args) => window.__bridgeAcceptance.calls.push({ method, args })
  // Exact 12-method native.ts surface; no device, permissions or native persistence implied.
  window.Kimi = {
    openOverlay: (...args) => call('openOverlay', args),
    closeOverlay: (...args) => call('closeOverlay', args),
    hasOverlayPermission: () => true,
    requestOverlayPermission: (...args) => call('requestOverlayPermission', args),
    syncData: (...args) => call('syncData', args),
    getDataStatus: () => JSON.stringify(manifest),
    getVersion: () => 'browser-test-double',
    copyText: (...args) => call('copyText', args),
    minimize: (...args) => call('minimize', args),
    exit: (...args) => call('exit', args),
    openExternal: (...args) => call('openExternal', args),
    checkUpdate: (...args) => call('checkUpdate', args),
  }
}
