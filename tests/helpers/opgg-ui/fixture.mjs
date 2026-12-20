import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { jsonData, requireFixture, verifyFixtureBytes } from './runtime.mjs'

export const FAMILIES = ['metatft', 'datatft', 'recommended', 'stats']
export const sourceLabel = comp => comp.source === 'opgg' ? 'OP.GG' : comp.source === 'datatft' ? 'dataTFT' : 'MetaTFT'
export const plain = text => String(text || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
export const finite = value => typeof value === 'number' && Number.isFinite(value)
export const numberText = (value, decimals = 1, percent = true) => finite(value) ? value.toFixed(decimals) + (percent ? '%' : '') : '—'
export async function loadFixture(cfg) {
  const [comps, lookups, ranking] = await Promise.all([
    jsonData(cfg, 'api/comps'), jsonData(cfg, 'api/lookups'), jsonData(cfg, 'api/augmentRanking'),
  ])
  assert.ok(Array.isArray(comps) && comps.length, 'fixture comps 非空')
  for (const name of ['units', 'items', 'traits', 'augments']) assert.ok(Array.isArray(lookups[name]) && lookups[name].length, `lookups.${name} 非空`)
  const units = new Map(lookups.units.map(unit => [unit.apiName, unit]))
  const families = {
    metatft: comps.find(c => c.source !== 'opgg' && c.source !== 'datatft' && /^comp_19_/.test(c.compId)),
    datatft: comps.find(c => c.source === 'datatft'),
    recommended: comps.find(c => c.source === 'opgg' && c.sourceKind === 'recommended'),
    stats: comps.find(c => c.source === 'opgg' && c.sourceKind === 'stats' && c.sourceTier === 'OP') || comps.find(c => c.source === 'opgg' && c.sourceKind === 'stats'),
    partial: undefined,
    complete: undefined,
    duplicate: comps.find(c => c.source === 'opgg' && c.unitInstances?.some((row, i, all) => all.some((other, j) => i !== j && row.unit === other.unit && (row.stars !== other.stars || JSON.stringify(row.items) !== JSON.stringify(other.items))))),
  }
  const details = new Map()
  const selectionAudit = []
  // positioningComplete belongs to detail, not list. Inspect bounded fixture files,
  // then request only selected representatives over HTTP; never hard-code a compId.
  for (const comp of comps.filter(c => c.source === 'opgg').slice(0, 100)) {
    if (families.complete && families.partial) break
    const file = path.join(path.dirname(cfg.manifestPath), 'api/comps', encodeURIComponent(comp.compId) + '.json')
    const localBytes = await fs.readFile(file)
    const proof = await verifyFixtureBytes(cfg, `api/comps/${encodeURIComponent(comp.compId)}`, localBytes)
    const payload = JSON.parse(localBytes.toString())
    assert.equal(payload.success, true, `fixture ${comp.compId} success`)
    const complete = payload.data?.positioningComplete
    selectionAudit.push({ compId: comp.compId, positioningComplete: complete, localOnly: true, proof })
    if (complete === false && !families.partial) families.partial = comp
    if (complete === true && !families.complete) families.complete = comp
  }
  // At most seven selected representatives, excluding duplicated families.
  for (const comp of Object.values(families).filter(Boolean)) if (!details.has(comp.compId)) details.set(comp.compId, await jsonData(cfg, `api/comps/${encodeURIComponent(comp.compId)}`))
  const require = createRequire(path.join(cfg.root, 'frontend/packages/utils/package.json'))
  const { pinyin } = require('pinyin-pro')
  const phonetic = name => pinyin(name, { toneType: 'none', type: 'array' }).join('').replace(/\s/g, '')
  return { comps, lookups, ranking, families, details, units, phonetic, selectionAudit }
}
export function family(fixture, name) { return requireFixture(fixture.families[name], `缺少 ${name} 阵容`) }
export function searchableUnit(fixture, comp) {
  return requireFixture((comp.units || []).map(id => fixture.units.get(id)).find(u => u?.name && /[\u3400-\u9fff]/.test(u.name)), `${comp.compId} 缺可搜索中文单位`)
}
export function guideTexts(detail) {
  const guide = detail?.opggGuide
  if (!guide) return []
  return [guide.summary, ...Object.values(guide.sections || {}), guide.augmentGuide].filter(value => typeof value === 'string').map(plain).filter(text => text.length >= 4)
}
export function normalizationEvidence(comp) {
  if (comp.sourceKind === 'recommended') {
    assert.equal(comp.statsAvailable, false, '推荐榜非对局统计')
    for (const key of ['avg', 'firstRate', 'top4Rate', 'pickRate', 'count']) assert.ok(comp[key] == null, `recommended.${key} 保持缺项`)
  } else {
    const pairs = [['firstRate', 'winRate'], ['top4Rate', 'top4Rate'], ['pickRate', 'pickRate']]
    assert.ok(comp.sourceStats && comp.sourceMeta, 'stats保留原始统计及来源元数据')
    assert.equal(comp.sourceMeta.rateUnit, 'fraction')
    for (const [top, raw] of pairs) {
      const value = comp.sourceStats[raw]
      if (finite(value)) assert.ok(Math.abs(comp[top] - value * 100) <= 1e-8, `${top} = sourceStats.${raw} ×100`)
      else assert.ok(comp[top] == null, `${top} 保持缺项`)
    }
  }
  return { compId: comp.compId, sourceKind: comp.sourceKind, sourceTier: comp.sourceTier, sourceMeta: comp.sourceMeta, sourceStats: comp.sourceStats }
}
