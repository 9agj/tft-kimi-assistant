#!/usr/bin/env node
/** DS-20261204-01 scoped browser acceptance. No implementation writes or production defaults.
 * Required: TEST_BASE, TEST_OUT, TEST_WEB_ROOT, FIXTURE_MANIFEST.
 * Optional: KIMI_ROOT, PLAYWRIGHT_MODULE, TEST_TIMEOUT_MS. --list / --group detail,overlay.
 * Every run creates a fresh evidence directory. Exit 0=selected checks passed, 1=failed,
 * 2=configuration/runtime bootstrap error, 3=fixture coverage skipped (never a pass).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { GROUPS, Recorder, buildProof, config, jsonData, loadPlaywright, requireFixture, selectedCases } from './helpers/opgg-ui/runtime.mjs'
import { FAMILIES, family, guideTexts, loadFixture, normalizationEvidence, searchableUnit, sourceLabel } from './helpers/opgg-ui/fixture.mjs'
import { assertMetrics, assertRealText, attr, boot, bridgeDouble, cardOf, chooseNav, detail, healthyText, noOverflow, overlay, pinned, search, selectTab, tabs } from './helpers/opgg-ui/ui.mjs'

const tests = []
const add = (id, group, name, run) => tests.push({ id, group, name, run })
let cfg, recorder, fixture
const withComp = (name, fn) => {
  const comp = family(fixture, name)
  return recorder.withPage(page => fn(page, comp), { favorites: [comp.compId] })
}
const endpointOf = comp => new URL(`api/comps/${encodeURIComponent(comp.compId)}`, cfg.base).href
const assertNoError = async view => assert.equal(await view.locator('[data-kind="error"]:visible').count(), 0, '正常路径无错误面板')
const readyPanel = async panel => {
  await panel.locator('[data-kind="loading"]').waitFor({ state: 'hidden' })
  assert.ok((await healthyText(panel)).trim(), '页签有实际内容或明确缺项')
  await assertNoError(panel)
}
const recordsOf = (type) => fixture.lookups[type]
const catalog = {
  units: { nav: '英雄', heading: '英雄图鉴', search: '搜索英雄', data: 'data-champion-id' },
  items: { nav: '装备', heading: '装备图鉴', search: '搜索装备', data: 'data-item-id' },
  augments: { nav: '强化', heading: '强化符文', search: '搜索强化符文', data: 'data-augment-id' },
  traits: { nav: '羁绊', heading: '羁绊图鉴', search: '搜索羁绊', data: 'data-trait-id' },
}
async function openCatalog(page, type) {
  const spec = catalog[type]
  await boot(page, cfg)
  await chooseNav(page, spec.nav, spec.heading)
  const first = page.locator(`[${spec.data}]:visible`).first()
  await first.waitFor()
  const id = await first.getAttribute(spec.data)
  const record = requireFixture(recordsOf(type).find(row => row.apiName === id), `${type} DOM id ${id} 必须属于fixture`)
  return { spec, record, element: first }
}
async function expectFault(page, url, status = 503) {
  const endpoint = new URL(url)
  await page.route(requestUrl => requestUrl.origin === endpoint.origin && requestUrl.pathname === endpoint.pathname, route => {
    page.__expectFault(route.request().url(), status, 1)
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'ACCEPTANCE_CONTROLLED_FAILURE' }) })
  }, { times: 1 })
}
async function expandedSource(view) {
  const header = view.locator('.km-details-header')
  await header.getByTestId('details-source-toggle').click()
  const meta = header.getByTestId('details-source-meta')
  await meta.waitFor()
  return meta.innerText()
}

add('F01', 'fixture', '隔离manifest、入口与被测JS哈希一致', async () => {
  recorder.proof = await buildProof(cfg)
  return recorder.proof
})
add('F02', 'fixture', '真实fixture四来源compId与字典可用', async () => {
  const rows = FAMILIES.map(name => ({ family: name, compId: family(fixture, name).compId }))
  assert.equal(new Set(rows.map(row => row.compId)).size, 4)
  for (const name of ['recommended', 'stats']) {
    const comp = family(fixture, name)
    assert.match(comp.compId, name === 'recommended' ? /^opgg_19_recommended_\d+$/ : /^opgg_19_stats_[a-f0-9]{32}$/)
    assert.equal(fixture.details.get(comp.compId)?.compId, comp.compId)
  }
  return { selected: rows, selectionAudit: fixture.selectionAudit, counts: Object.fromEntries(Object.entries(fixture.lookups).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, value.length])) }
})
add('F03', 'fixture', '推荐缺统计与stats原始分数归一化契约', async () => {
  const rec = fixture.comps.filter(c => c.source === 'opgg' && c.sourceKind === 'recommended')
  const stats = fixture.comps.filter(c => c.source === 'opgg' && c.sourceKind === 'stats')
  requireFixture(rec.length && stats.length, '推荐和统计两种OPGG记录')
  return { recommended: rec.map(normalizationEvidence), stats: stats.map(normalizationEvidence) }
})
add('M01', 'main', '新版五导航、独立页面与设置键盘关闭', () => recorder.withPage(async page => {
  await boot(page, cfg)
  const nav = page.getByRole('navigation', { name: '主要功能' })
  assert.equal(await nav.getByRole('button').count(), 5)
  for (const [label, heading] of [['阵容', '阵容'], ...Object.values(catalog).map(s => [s.nav, s.heading])]) {
    await chooseNav(page, label, heading)
    assert.equal(await nav.getByRole('button', { name: label, exact: true }).getAttribute('aria-current'), 'page')
  }
  const settings = page.getByRole('button', { name: '设置与数据更新', exact: true })
  await settings.click()
  await page.getByRole('dialog', { name: '你的基米助手' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: '你的基米助手' }).waitFor({ state: 'hidden' })
  assert.ok(await settings.evaluate(el => el === document.activeElement), '设置关闭焦点归还')
  const theme = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--km-bg').trim())
  assert.equal(theme.toLowerCase(), '#101816', '新版DS设计根色标记')
  return { navigation: 5, theme }
}))
add('M02', 'main', '四来源真实ID可在列表筛选呈现', async () => {
  const results = []
  for (const name of FAMILIES) results.push(await withComp(name, async (page, comp) => {
    const card = await pinned(page, cfg, comp)
    await page.getByRole('group', { name: '阵容来源', exact: true }).getByRole('button', { name: sourceLabel(comp), exact: true }).click()
    await card.waitFor()
    assert.equal(await card.getAttribute('data-source'), comp.source || 'metatft')
    assert.ok((await card.locator('.km-source-stamp').innerText()).includes(sourceLabel(comp)))
    await assertMetrics(card, comp)
    return { family: name, compId: comp.compId }
  }))
  return results
})
add('M03', 'main', 'fixture中文及拼音搜索和清空恢复', () => withComp('recommended', async (page, comp) => {
  const card = await pinned(page, cfg, comp)
  const unit = searchableUnit(fixture, comp)
  for (const query of [unit.name, fixture.phonetic(unit.name)]) {
    await search(page, '搜索阵容、英雄或羁绊', '__fixture_no_match__')
    await page.getByText('没有匹配的阵容', { exact: true }).waitFor()
    await search(page, '搜索阵容、英雄或羁绊', query)
    await card.waitFor()
    assert.equal(await page.locator('.km-result-count').innerText(), '1 套阵容')
  }
  await search(page, '搜索阵容、英雄或羁绊', '__fixture_no_match__')
  await page.getByText('没有匹配的阵容', { exact: true }).waitFor()
  await page.locator('.km-search').getByRole('button', { name: '清除搜索', exact: true }).click()
  await card.waitFor()
  return { compId: comp.compId, queries: [unit.name, fixture.phonetic(unit.name)] }
}))
add('M04', 'main', '真实收藏点击后重载保持', () => withComp('recommended', async (page, comp) => {
  const view = await detail(page, cfg, comp)
  await readyPanel(view.locator('[role="tabpanel"]:visible'))
  await view.getByRole('button', { name: '取消收藏', exact: true }).click()
  let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('kimi-favorites')))
  assert.ok(!stored.state.favorites.includes(comp.compId), '真实取消写入持久状态')
  await view.getByRole('button', { name: '收藏阵容', exact: true }).click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '仅显示收藏', exact: true }).click()
  const target = cardOf(page, comp)
  await target.waitFor()
  assert.equal(await target.getByRole('button', { name: '取消收藏', exact: true }).getAttribute('aria-pressed'), 'true')
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('kimi-favorites')))
  assert.ok(stored.state.favorites.includes(comp.compId))
  return { compId: comp.compId, persisted: stored.state.favorites }
}))
add('M05', 'main', '推荐—、统计百分数与OP原始档位', async () => {
  const recommended = await withComp('recommended', async (page, comp) => {
    const card = await pinned(page, cfg, comp)
    const rows = await assertMetrics(card, comp)
    assert.ok(rows.every(row => row.value === '—'))
    assert.match(await healthyText(card), /暂无.*统计/)
    return rows
  })
  const stats = await withComp('stats', async (page, comp) => {
    requireFixture(comp.sourceTier === 'OP', '统计代表需原始OP评级')
    const card = await pinned(page, cfg, comp)
    await card.getByText('OP', { exact: true }).waitFor()
    assert.equal(await card.locator('[data-tier="S"]').count(), 0)
    return assertMetrics(card, comp)
  })
  return { recommended, stats }
})
add('M06', 'main', 'OP独立来源档位筛选且导航重载保持', () => withComp('stats', async (page, comp) => {
  const card = await pinned(page, cfg, comp)
  const tiers = page.getByRole('group', { name: '阵容评级', exact: true })
  await tiers.getByRole('button', { name: 'S', exact: true }).click()
  await card.waitFor({ state: 'hidden' })
  await tiers.getByRole('button', { name: `OP.GG ${comp.sourceTier}`, exact: true }).click()
  await card.waitFor()
  await chooseNav(page, '英雄', '英雄图鉴')
  await page.waitForLoadState('networkidle', { timeout: 12000 })
  await recorder.auditImages(page, 'M06-before-reload')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: '英雄图鉴', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('kimi-tab')), 'champions')
  return { compId: comp.compId, sourceTier: comp.sourceTier, excludedFromS: true, persistedNavigation: 'champions' }
}))
for (const [index, name] of FAMILIES.entries()) add(`D0${index + 1}`, 'detail', `${name}列表进入详情并返回保留列表`, () => withComp(name, async (page, comp) => {
  const view = await detail(page, cfg, comp)
  const active = name === 'datatft' ? 'guide' : 'overview'
  assert.equal(await view.locator(attr('data-tab-value', active)).getAttribute('aria-selected'), 'true')
  await readyPanel(view.locator('[role="tabpanel"]:visible'))
  const title = await view.getByTestId('details-title').innerText()
  let sourceEvidence
  if (name === 'metatft') {
    const header = await view.locator('.km-details-header .km-source-stamp').innerText()
    const content = await view.locator('[role="tabpanel"]:visible > .km-details-scroll > .km-details-note').innerText()
    assert.ok(header.includes('MetaTFT'), '旧Meta详情顶部来源保持MetaTFT')
    assert.ok(content.startsWith('MetaTFT'), '旧Meta详情正文来源保持MetaTFT')
    sourceEvidence = { header, content, screenshot: await recorder.shot(page, 'legacy-meta-source') }
  }
  await view.getByRole('button', { name: '返回阵容', exact: true }).click()
  await view.waitFor({ state: 'hidden' })
  await cardOf(page, comp).waitFor()
  return { compId: comp.compId, title, initialTab: active, sourceEvidence }
}))
add('D05', 'detail', '推荐六tab与真实guide正文', () => withComp('recommended', async (page, comp) => {
  await detail(page, cfg, comp)
  const data = fixture.details.get(comp.compId)
  const texts = requireFixture(guideTexts(data).length && guideTexts(data), '推荐guide真实文本')
  for (const value of tabs) {
    const panel = await selectTab(page, value)
    await readyPanel(panel)
    if (value === 'guide') {
      for (const text of texts) await assertRealText(panel, text)
    }
    await recorder.shot(page, `recommended-${value}`)
  }
  return { compId: comp.compId, tabs, verifiedGuideTexts: texts }
}))
add('D06', 'detail', 'sourceKind/sourceMeta展开可见', async () => {
  const rows = []
  for (const name of ['recommended', 'stats']) rows.push(await withComp(name, async (page, comp) => {
    const view = await detail(page, cfg, comp)
    const text = await expandedSource(view)
    for (const value of [comp.sourceKind, comp.sourceMeta?.patch, comp.sourceMeta?.region, comp.sourceMeta?.tier, comp.sourceMeta?.windowHours, comp.sourceMeta?.pickRateBasis].filter(value => value != null)) assert.ok(text.includes(String(value)), `来源详情缺 ${value}`)
    return { compId: comp.compId, visibleMeta: text }
  }))
  return rows
})
add('D07', 'detail', '真实partial站位显式说明且未伪造坐标', () => withComp('partial', async (page, comp) => {
  await detail(page, cfg, comp)
  const panel = await selectTab(page, 'overview')
  await readyPanel(panel)
  const missing = page.getByTestId('details-position-missing')
  await missing.waitFor()
  assert.match(await missing.innerText(), /站位/)
  const actual = fixture.details.get(comp.compId)
  assert.equal(actual.positioningComplete, false)
  const validPositions = (actual.positioning || []).filter(p => Number.isInteger(p.position))
  const placed = await panel.locator('.km-board-unit[data-unit-id]').count()
  assert.ok(placed <= validPositions.length, '只绘制源站提供的有效坐标')
  await recorder.shot(page, 'position-partial')
  return { compId: comp.compId, positioningComplete: false, fixturePlaced: validPositions.length, renderedPlaced: placed }
}))
add('D09', 'detail', '真实完整站位与fixture逐位置匹配', () => withComp('complete', async (page, comp) => {
  await detail(page, cfg, comp)
  const panel = await selectTab(page, 'overview')
  await readyPanel(panel)
  const data = fixture.details.get(comp.compId)
  assert.equal(data.positioningComplete, true)
  const actual = await panel.locator('.km-board-unit[data-unit-id]').evaluateAll(nodes => nodes.map(n => ({ unit: n.dataset.unitId, ordinal: Number(n.dataset.unitOrdinal), position: Number(n.closest('[data-position]').dataset.position) })))
  assert.equal(actual.length, comp.units.length, '完整站位保留全部实例')
  for (const instance of actual) assert.ok(data.positioning.some(p => p.unit === instance.unit && p.unitOrdinal === instance.ordinal && p.position === instance.position), '位置属于真实实例')
  assert.equal(await page.getByTestId('details-position-missing').count(), 0)
  return { compId: comp.compId, positioningComplete: true, instances: actual }
}))
add('D08', 'detail', '重复单位原ordinal、星级与装备三入口逐实例相符', async () => {
  const comp = family(fixture, 'duplicate')
  const expected = requireFixture(comp.unitInstances?.filter(row => comp.unitInstances.filter(other => row.unit === other.unit).length > 1), '重复实例明细')
  assert.ok(expected.length >= 2)
  const main = await recorder.withPage(async page => {
    const card = await pinned(page, cfg, comp)
    const rows = []
    for (const instance of expected) {
      const selector = attr('data-unit-id', instance.unit) + attr('data-unit-ordinal', instance.unitOrdinal)
      const unit = card.locator('.km-champion' + selector)
      assert.equal(await unit.count(), 1, '列表副本身份唯一')
      assert.equal(await unit.getAttribute('data-unit-stars'), String(instance.stars))
      assert.equal(await unit.getAttribute('data-item-count'), String(instance.items.length))
      const names = await unit.locator('.km-champion-items .kimi-item-icon img').evaluateAll(nodes => nodes.map(n => n.alt))
      assert.deepEqual(names, instance.items.map(id => fixture.lookups.items.find(item => item.apiName === id)?.name || id))
      rows.push({ ...instance, renderedItems: names })
    }
    await card.getByRole('button', { name: /^查看阵容 / }).click()
    await page.locator('.km-details').waitFor()
    const panel = await selectTab(page, 'heroes')
    await readyPanel(panel)
    for (const instance of expected) {
      const unit = panel.locator('.km-hero-build' + attr('data-unit-id', instance.unit) + attr('data-unit-ordinal', instance.unitOrdinal))
      assert.equal(await unit.count(), 1, '详情副本身份唯一')
      assert.equal(await unit.getAttribute('data-unit-stars'), String(instance.stars))
      assert.equal(await unit.getAttribute('data-unit-items'), instance.items.join(','))
      assert.equal(await unit.locator('.km-build-items > li').count(), instance.items.length)
    }
    const board = await selectTab(page, 'overview')
    await readyPanel(board)
    const placed = await board.locator('.km-board-unit[data-unit-id]').evaluateAll(nodes => nodes.map(n => ({ unit: n.dataset.unitId, unitOrdinal: Number(n.dataset.unitOrdinal), position: Number(n.closest('[data-position]').dataset.position) })))
    const data = fixture.details.get(comp.compId)
    for (const row of placed) assert.ok(data.positioning.some(p => p.unit === row.unit && p.unitOrdinal === row.unitOrdinal && p.position === row.position), '站位仅按新版有证据ordinal映射')
    await recorder.shot(page, 'duplicate-instances-detail')
    return { instances: rows, positioned: placed, positioningComplete: data.positioningComplete }
  }, { favorites: [comp.compId] })
  const over = await recorder.withPage(async page => {
    await overlay(page, cfg, comp)
    for (const instance of expected) {
      const unit = page.locator('#content .roster .unit' + attr('data-unit-id', instance.unit) + attr('data-unit-ordinal', instance.unitOrdinal))
      assert.equal(await unit.count(), 1, 'overlay副本身份唯一')
      assert.equal(await unit.getAttribute('data-stars'), String(instance.stars))
      assert.equal(await unit.getAttribute('data-item-count'), String(instance.items.length))
      assert.deepEqual(await unit.locator('.unit-items [data-item-id]').evaluateAll(nodes => nodes.map(n => n.dataset.itemId)), instance.items)
    }
    await recorder.shot(page, 'duplicate-instances-overlay')
    return { instancesVerified: expected.length }
  })
  return { compId: comp.compId, expected, main, overlay: over }
})
for (const [index, type] of Object.keys(catalog).entries()) add(`C0${index + 1}`, 'catalog', `${catalog[type].heading}真实记录打开关闭`, () => recorder.withPage(async page => {
  const { spec, record, element } = await openCatalog(page, type)
  if (type === 'traits') {
    await element.locator('summary').click()
    assert.equal(await element.getAttribute('open'), '')
    assert.ok((await healthyText(element)).includes(record.name))
    await recorder.shot(page, type)
    await element.locator('summary').click()
    assert.equal(await element.getAttribute('open'), null)
  } else {
    await element.click()
    const sheet = page.getByRole('dialog')
    await sheet.waitFor()
    assert.ok((await healthyText(sheet)).includes(record.name))
    if (record.ability?.name) assert.ok((await sheet.innerText()).includes(record.ability.name))
    await recorder.shot(page, type)
    await sheet.getByRole('button', { name: '关闭图鉴', exact: true }).click()
    await sheet.waitFor({ state: 'hidden' })
  }
  await page.getByRole('heading', { name: spec.heading, exact: true }).waitFor()
  return { apiName: record.apiName, name: record.name }
}))
add('C05', 'catalog', '四图鉴中文拼音搜索与清空', () => recorder.withPage(async page => {
  const results = []
  for (const type of Object.keys(catalog)) {
    const { spec, record } = await openCatalog(page, type)
    for (const query of [record.name, fixture.phonetic(record.name)]) {
      await search(page, spec.search, '__fixture_no_match__')
      await page.locator(`[${spec.data}]:visible`).first().waitFor({ state: 'hidden' })
      await search(page, spec.search, query)
      await page.locator(attr(spec.data, record.apiName)).first().waitFor()
    }
    await search(page, spec.search, '__fixture_no_match__')
    await page.locator(`[${spec.data}]:visible`).first().waitFor({ state: 'hidden' })
    await page.locator('.km-search').getByRole('button', { name: '清除搜索', exact: true }).click()
    await page.locator(`[${spec.data}]:visible`).first().waitFor()
    results.push({ type, id: record.apiName, pinyin: fixture.phonetic(record.name) })
  }
  return results
}))
add('C06', 'catalog', '强化阶段、材质、强度分级彼此独立', () => recorder.withPage(async page => {
  await openCatalog(page, 'augments')
  const grade = new Map()
  for (const group of fixture.ranking.groups || []) for (const row of group.content || []) if (row.type === 'augment' && !grade.has(row.id)) grade.set(row.id, group.label)
  const observed = []
  for (const stage of ['2-1', '3-2', '4-2']) {
    await page.getByRole('group', { name: '强化出现阶段' }).getByRole('button', { name: stage, exact: true }).click()
    const rows = await page.locator('[data-augment-id]').evaluateAll(nodes => nodes.map(n => ({ id: n.dataset.augmentId, grade: n.dataset.grade, rarity: n.dataset.rarity, variant: n.dataset.variantKey })))
    requireFixture(rows.length, `强化阶段${stage}可用条目`)
    for (const row of rows) {
      assert.ok(fixture.lookups.augments.some(a => a.apiName === row.id && a.rounds?.includes(stage)), `${row.id}属于${stage}`)
      assert.equal(row.grade, grade.get(row.id) || 'Unrated', `${row.id}强度来自ranking`)
      assert.ok(['Silver', 'Gold', 'Prismatic'].includes(row.rarity))
      assert.ok(row.variant, '保留variant-key')
    }
    observed.push({ stage, count: rows.length })
  }
  await page.getByRole('group', { name: '强化出现阶段' }).getByRole('button', { name: '全部阶段', exact: true }).click()
  const materials = []
  for (const rarity of ['Silver', 'Gold', 'Prismatic']) {
    const glyph = page.locator(`[data-augment-id][data-rarity="${rarity}"] .augment-material`).first()
    await glyph.scrollIntoViewIfNeeded()
    const fill = await glyph.evaluate(el => getComputedStyle(el).getPropertyValue('--augment-tier-fill').trim())
    assert.ok(fill && fill !== 'none')
    materials.push({ rarity, fill })
  }
  assert.equal(new Set(materials.map(m => m.fill)).size, 3, '三材质独立')
  await recorder.shot(page, 'augment-material')
  return { stages: observed, materials }
}))
add('C07', 'catalog', '真实光明装备使用Radiant帧', () => recorder.withPage(async page => {
  const item = requireFixture(fixture.lookups.items.find(i => i.overlays?.some(o => o.id === 'Radiant') || i.tags?.some(tag => tag === 'Radiant' || tag === 'Item.Equippable.Item.Radiant')), '官方Radiant标签装备')
  await openCatalog(page, 'items')
  await page.getByRole('group', { name: '装备分类' }).getByRole('button', { name: '光明', exact: true }).click()
  await search(page, '搜索装备', item.name)
  const card = page.locator(attr('data-item-id', item.apiName)).first()
  await card.waitFor()
  const frame = card.locator('[data-item-frame="Radiant"]')
  assert.ok(await frame.count(), 'Radiant帧标识')
  await frame.locator('.radiant-frame').waitFor()
  await recorder.shot(page, 'radiant')
  return { apiName: item.apiName, overlays: item.overlays, tags: item.tags }
}))
add('C08', 'catalog', '真实无统计光明装备保持—且图鉴关闭归焦', () => recorder.withPage(async page => {
  const stats = await jsonData(cfg, 'api/items')
  assert.ok(Array.isArray(stats))
  const statIds = new Set(stats.map(item => item.itemName))
  const item = requireFixture(fixture.lookups.items.find(i => !statIds.has(i.apiName) && (i.overlays?.some(o => o.id === 'Radiant') || i.tags?.some(t => t === 'Radiant' || t === 'Item.Equippable.Item.Radiant'))), '真实缺统计Radiant装备')
  await openCatalog(page, 'items')
  await page.getByRole('group', { name: '装备分类' }).getByRole('button', { name: '光明', exact: true }).click()
  await search(page, '搜索装备', item.name)
  const card = page.locator(attr('data-item-id', item.apiName)).first()
  await card.waitFor()
  await card.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const metrics = await dialog.locator('dl.catalog-metrics dd').allTextContents()
  assert.equal(metrics.length, 4, '登场/平均排名/前四/登顶4项统计')
  assert.ok(metrics.every(v => v.trim() === '—'), '真实未知不映射0')
  await dialog.getByRole('button', { name: '关闭图鉴' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await card.evaluate(el => el === document.activeElement), '图鉴关闭归还卡片焦点')
  return { apiName: item.apiName, fixtureStatisticAbsent: true, visibleMetrics: metrics }
}))
for (const [index, name] of FAMILIES.entries()) add(`O0${index + 1}`, 'overlay', `${name}compId独立overlay加载`, () => recorder.withPage(async page => {
  const comp = family(fixture, name)
  await overlay(page, cfg, comp)
  assert.ok((await page.locator('#source-stamp').innerText()).includes(sourceLabel(comp)))
  const metrics = await assertMetrics(page.locator('body'), comp, true)
  const screenshot = name === 'metatft' ? await recorder.shot(page, 'legacy-meta-source') : undefined
  return { compId: comp.compId, metrics, screenshot }
}))
add('O05', 'overlay', 'overlay四tab与来源过滤保持OP原始评级', () => recorder.withPage(async page => {
  const comp = family(fixture, 'stats')
  await overlay(page, cfg, comp)
  for (const tab of ['board', 'items', 'early', 'late']) {
    await page.locator('#tabs ' + attr('data-tab', tab)).click()
    assert.equal(await page.locator('#tabs ' + attr('data-tab', tab)).getAttribute('aria-selected'), 'true')
    await healthyText(page.locator('#content'))
    assert.ok((await page.locator('#content').innerText()).trim())
  }
  await page.locator('#comp-picker').click()
  await page.locator('#source-filters [data-filter="opgg"]').click()
  const rows = await page.locator('#comp-options .comp-option').evaluateAll(nodes => nodes.map(n => ({ id: n.dataset.compId, tier: n.dataset.tier })))
  assert.ok(rows.length)
  for (const row of rows) {
    const actual = fixture.comps.find(c => c.compId === row.id)
    assert.equal(actual?.source, 'opgg')
    assert.equal(row.tier, actual.sourceTier || 'Unrated')
  }
  return { tabs: 4, options: rows }
}))
add('O06', 'overlay', 'overlay来源详情与缺项可观察', () => recorder.withPage(async page => {
  const comp = family(fixture, 'recommended')
  await overlay(page, cfg, comp)
  await page.locator('.provenance summary').click()
  const text = await page.locator('.provenance').innerText()
  assert.ok(text.includes(comp.sourceKind))
  if (comp.sourceMeta?.patch) assert.ok(text.includes(comp.sourceMeta.patch))
  assert.ok((await page.locator('#metrics').innerText()).includes('—'))
  return { compId: comp.compId, provenance: text }
}))
for (const [index, widths] of [[320, 360, 390, 412], [600, 768, 840, 1024]].entries()) add(`R0${index + 1}`, 'responsive', `主界面${widths.join('/')}px代表页面截图与无横溢出`, async () => {
  const observations = []
  for (const width of widths) {
    const started = Date.now()
    try {
      const evidence = await withComp('recommended', async (page, comp) => {
        try {
          await page.setViewportSize({ width, height: 900 })
          await pinned(page, cfg, comp)
          const list = await noOverflow(page)
          await recorder.shot(page, `main-${width}`)
          await cardOf(page, comp).getByRole('button', { name: /^查看阵容 / }).click()
          await page.locator('.km-details').waitFor()
          await readyPanel(page.locator('.km-details [role="tabpanel"]:visible'))
          const details = await noOverflow(page)
          await recorder.shot(page, `details-${width}`)
          await page.locator('.km-details').getByRole('button', { name: '返回阵容', exact: true }).click()
          await page.locator('.km-details').waitFor({ state: 'hidden' })
          return { list, details }
        } catch (error) { await recorder.shot(page, `width-${width}-failure`).catch(() => {}); throw error }
      })
      observations.push({ width, status: 'passed', elapsedMs: Date.now() - started, ...evidence })
    } catch (error) {
      observations.push({ width, status: 'failed', elapsedMs: Date.now() - started, error: error.stack, evidence: error.evidence ?? null })
    }
  }
  if (observations.some(row => row.status === 'failed')) {
    const error = new Error(`主界面逐宽失败 ${observations.filter(row => row.status === 'failed').map(row => row.width).join('/')}`)
    error.evidence = observations
    throw error
  }
  return observations
})
for (const [index, width] of [250, 290, 352, 440].entries()) add(`R0${index + 6}`, 'responsive', `overlay${width}px截图与无横溢出`, () => recorder.withPage(async page => {
  await page.setViewportSize({ width, height: 800 })
  const comp = family(fixture, 'stats')
  await overlay(page, cfg, comp)
  const dimensions = await noOverflow(page)
  await recorder.shot(page, `overlay-${width}`)
  return dimensions
}))
add('E01', 'fault', '首次comps503触发全局bootstrap错误并重试恢复', () => recorder.withPage(async page => {
  const url = new URL('api/comps', cfg.base).href
  await expectFault(page, url)
  await boot(page, cfg)
  const error = page.getByRole('alert').filter({ hasText: '本地数据读取失败' })
  await error.waitFor()
  await error.getByRole('button', { name: '重新读取数据', exact: true }).click()
  await page.locator('.kimi-comp-card').first().waitFor()
  await error.waitFor({ state: 'hidden' })
  return { simulated: true, endpoint: url, status: 503, retry: 'passed' }
}))
add('E02', 'fault', '详情503局部失败保留列表并可重试', () => withComp('recommended', async (page, comp) => {
  await expectFault(page, endpointOf(comp))
  const view = await detail(page, cfg, comp)
  const error = view.getByRole('alert').filter({ hasText: '详情读取失败' })
  await error.waitFor()
  assert.ok(await cardOf(page, comp).count(), '底层已加载列表仍存在')
  await error.getByRole('button', { name: '重新读取', exact: true }).click()
  await error.waitFor({ state: 'hidden' })
  await readyPanel(view.locator('[role="tabpanel"]:visible'))
  return { simulated: true, compId: comp.compId, retainedList: true }
}))
add('E03', 'fault', 'overlay详情503显示重试且保留身份', () => recorder.withPage(async page => {
  const comp = family(fixture, 'recommended')
  await expectFault(page, endpointOf(comp))
  await page.goto(new URL(`overlay.html?comp=${encodeURIComponent(comp.compId)}`, cfg.base).href, { waitUntil: 'domcontentloaded' })
  await page.locator('#content .is-error').waitFor()
  assert.equal(await page.locator('#comp-picker').getAttribute('data-comp-id'), comp.compId)
  await page.locator('#content .retry-button').click()
  await page.locator('#content .is-error').waitFor({ state: 'hidden' })
  await healthyText(page.locator('#content'))
  return { simulated: true, compId: comp.compId, retry: 'passed' }
}))
add('E04', 'fault', '真实img加载404呈现缺图状态而非猫图', () => recorder.withPage(async page => {
  const { record, element } = await openCatalog(page, 'units')
  const source = await element.locator('img').first().getAttribute('src')
  requireFixture(source, '英雄真实图片src')
  const url = new URL(source, cfg.base).href
  page.__expectFault(url, 404, 20)
  await page.route(url, route => route.fulfill({ status: 404, contentType: 'text/plain', body: 'ACCEPTANCE_MISSING_IMAGE' }))
  await page.reload({ waitUntil: 'domcontentloaded' })
  const target = page.locator(attr('data-champion-id', record.apiName)).first()
  await target.waitFor()
  await target.locator('.km-asset-fallback[role="img"]').first().waitFor()
  const missing = await target.locator('.km-asset-fallback').first().getAttribute('aria-label')
  assert.ok(missing.includes(record.name) && missing.includes('图标缺失'))
  assert.equal(await target.locator('img[src*="hachimi"],img[src*="cat"]').count(), 0, '英雄缺图没有猫替代')
  await recorder.shot(page, 'real-image-failure')
  return { simulatedNetworkFailure: true, actualImgOnError: true, apiName: record.apiName, url, missing }
}))
add('E05', 'fault', '同步bridge模拟changed=false保留已载入页面', () => recorder.withPage(async (page, context) => {
  const comp = family(fixture, 'recommended')
  await context.addInitScript(bridgeDouble, recorder.proof.manifest)
  await pinned(page, cfg, comp)
  const before = await cardOf(page, comp).innerText()
  let navigations = 0
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++ })
  await page.getByRole('button', { name: '设置与数据更新' }).click()
  const dialog = page.getByRole('dialog', { name: '你的基米助手' })
  await dialog.getByRole('button', { name: '检查并同步数据', exact: true }).click()
  assert.equal(await page.evaluate(() => window.__bridgeAcceptance.calls.filter(c => c.method === 'syncData').length), 1)
  const message = '验收模拟：同步失败，保留已载入数据'
  await page.evaluate(message => window.dispatchEvent(new CustomEvent('kimi-sync-finished', { detail: { changed: false, message } })), message)
  await dialog.getByText(message, { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '关闭设置' }).click()
  assert.equal(await cardOf(page, comp).innerText(), before)
  assert.equal(navigations, 0, 'changed=false保持当前文档')
  return { simulated: true, nativeVerified: false, event: 'kimi-sync-finished', changed: false, message, retainedCompId: comp.compId }
}, { favorites: [family(fixture, 'recommended').compId] }))
add('H01', 'health', '真实HTTP与请求失败计数断言', async () => {
  if (!recorder.health.images.length) await recorder.withPage(async page => {
    await boot(page, cfg)
    await page.locator('.kimi-comp-card').first().waitFor()
  })
  assert.deepEqual(recorder.health.external, [], '隔离浏览器没有越界HTTP请求')
  const unexpectedHttp = recorder.health.http.filter(row => !row.expected)
  const unexpectedRequests = recorder.health.requestfailed.filter(row => !row.expected)
  assert.deepEqual(unexpectedHttp, [], JSON.stringify(unexpectedHttp))
  assert.deepEqual(unexpectedRequests, [], JSON.stringify(unexpectedRequests))
  return { httpFailures: recorder.health.http.length, expectedFaults: recorder.health.http.filter(row => row.expected).length, unexpectedHttp: 0, requestFailures: 0 }
})
add('H02', 'health', 'pageerror与console error计数断言', async () => {
  const errors = recorder.health.console.filter(row => !row.expected)
  assert.deepEqual(recorder.health.pageerror, [], JSON.stringify(recorder.health.pageerror))
  assert.deepEqual(errors, [], JSON.stringify(errors))
  return { pageerror: 0, consoleError: errors.length, expectedControlledConsole: recorder.health.console.filter(row => row.expected).length }
})
add('H03', 'health', '已观察可见图片成功解码', async () => {
  requireFixture(recorder.health.images.length, '此分组需要至少一个浏览器场景')
  const broken = recorder.health.images.flatMap(row => row.broken.map(image => ({ check: row.check, ...image })))
  assert.deepEqual(broken, [], JSON.stringify(broken))
  return { observations: recorder.health.images.length, visibleImages: recorder.health.images.reduce((sum, row) => sum + row.visibleCount, 0), broken: broken.length }
})
add('H04', 'health', '浏览器实际JS与API逐字匹配隔离构建及manifest', async () => {
  await Promise.all(recorder.pending)
  requireFixture(recorder.health.scripts.length, '浏览器脚本响应证据')
  const mismatches = recorder.health.scripts.filter(row => !row.matchesBuild)
  assert.deepEqual(mismatches, [], JSON.stringify(mismatches))
  requireFixture(recorder.health.api.length, '浏览器实际API响应证据')
  const apiMismatches = recorder.health.api.filter(row => !row.matchesFixture)
  assert.deepEqual(apiMismatches, [], JSON.stringify(apiMismatches))
  return { scripts: [...new Map(recorder.health.scripts.map(row => [row.url, row])).values()], api: [...new Map(recorder.health.api.map(row => [row.endpoint || row.url, row])).values()], controlledFailuresExcludedFromHash: recorder.health.http.filter(row => row.expected).length }
})

const metadata = tests.map(({ run, ...test }) => test)
assert.ok(metadata.length >= 30 && metadata.length <= 50, `限定30–50条，目前${metadata.length}`)
async function main() {
  const { groups, selectors } = selectedCases(process.argv.slice(2), metadata)
  const selectedIds = new Set(selectors.effectiveCaseIds)
  if (process.argv.includes('--help')) {
    console.log('TEST_BASE=http://127.0.0.1:[隔离端口] TEST_OUT=[证据父目录] TEST_WEB_ROOT=[build/web] FIXTURE_MANIFEST=[build/fixture/manifest.json] KIMI_ROOT=[源码根] PLAYWRIGHT_MODULE=[已安装index.mjs] node tests/opgg-ui.acceptance.mjs --group main,detail\n分组: ' + GROUPS.join(',') + '\n--case M01,O01 可定向选择，自动带 F01/H01–H04；与显式 --group 冲突时报错。每次新run目录；浏览器场景自动连带health检查。--list仅列清单；与--case一起时还列选择结果。')
    return
  }
  if (process.argv.includes('--list')) {
    console.log(JSON.stringify(selectors.requestedCaseIds ? { selectors, selectedGroups: [...groups], cases: metadata.map(test => ({ ...test, selected: selectedIds.has(test.id) })) } : metadata, null, 2))
    return
  }
  cfg = await config()
  cfg.selectors = selectors
  recorder = new Recorder(cfg, groups, metadata)
  const browserGroups = metadata.some(test => selectedIds.has(test.id) && test.group !== 'fixture')
  let bootstrap = false
  try {
    // Identity gates always run before opening a browser, even for a single focused group.
    await recorder.run(metadata[0], tests[0].run)
    if (recorder.results.at(-1).status !== 'passed') throw new Error('构建/fixture身份门失败，浏览器未启动')
    fixture = await loadFixture(cfg)
    if (browserGroups) {
      const { chromium } = await loadPlaywright(cfg)
      recorder.browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], timeout: 30000 })
    }
    bootstrap = true
    for (const test of tests.slice(1)) {
      if (!selectedIds.has(test.id)) { recorder.results.push({ id: test.id, group: test.group, name: test.name, status: 'not-selected' }); continue }
      await recorder.run({ id: test.id, group: test.group, name: test.name }, test.run)
    }
  } catch (error) {
    recorder.results.push({ id: 'BOOT', group: 'fixture', name: '执行环境准备', status: 'failed', error: error.stack })
  } finally {
    await recorder.browser?.close()
    const result = await recorder.save()
    const exitCode = !bootstrap ? 2 : result.counts.failed ? 1 : result.counts.skipped ? 3 : 0
    await recorder.save({ exitCode })
    console.log(JSON.stringify({ output: cfg.out, checks: path.join(cfg.out, 'checks.json'), counts: result.counts, elapsedMs: result.elapsedMs, exitCode }))
    process.exitCode = exitCode
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 2 })
