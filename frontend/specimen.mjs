// Synthetic test input only. Build copies an explicit allowlist and never this module.
import { createHash } from 'node:crypto'
const hash = (b) => createHash('sha256').update(b).digest('hex')
export function specimen(label = '测试阵容', generatedAt = '2025-06-01T00:00:00.000Z') {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const icon = `icons/${hash(png)}.png`
  const header = {
    schema: 2,
    channel: 'live',
    source: 'MetaTFT',
    set: 97,
    patch: '97.2b',
    generatedAt,
  }
  const stats = { avg: 3.7, count: 123, top4: 0.65, win: 0.22, pick: 0.06 }
  const champions = Array.from({ length: 8 }, (_, i) => ({
    id: `u${i}`,
    name: `测试英雄${i}`,
    icon,
    cost: 1 + (i % 5),
    traits: ['t'],
    code: `00${i}`,
    ability: '测试技能',
  }))
  const units = champions.map((c) => c.id)
  const comp = {
    id: 'line',
    icon,
    name: label,
    units,
    stats,
    traits: ['t'],
    positions: units.map((unit, i) => ({ unit, cell: i * 3 + 1 })),
    stars: ['u1'],
    builds: [{ unit: 'u1', items: ['sword'], count: 2, avg: 3 }],
    early: [{ level: 3, units: ['u1'], avg: 3, count: 5 }],
    late: [],
    counters: [],
    trends: [],
  }
  const data = {
    ...header,
    champions,
    comps: [
      comp,
      { ...comp, name: '测试变阵', id: 'other', stats: { ...stats, avg: 4.6, pick: 0.006 } },
    ],
    traits: [{ id: 't', name: '测试羁绊', icon, thresholds: [2, 4], description: '测试阈值' }],
    items: [
      { id: 'part', icon, name: '测试散件', description: '材料', components: [] },
      { id: 'sword', icon, name: '测试装备', description: '合成', components: ['part', 'part'] },
    ],
    augments: [{ id: 'a', icon, name: '测试强化', description: '测试文本', rarity: 'Gold' }],
  }
  const files = new Map([
    [icon, png],
    ['snapshot.json', Buffer.from(JSON.stringify(data))],
  ])
  const manifest = {
    ...header,
    files: [...files].map(([path, b]) => ({ path, bytes: b.length, sha256: hash(b) })),
  }
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)))
  return { files, data, manifest, icon }
}
