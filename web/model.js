import { pinyin } from 'pinyin-pro'
export const names = { meta: '排位聚类榜', op: '全球攻略榜' }
export const pages = {
  comps: '阵容',
  items: '装备',
  champions: '英雄',
  augments: '强化',
  traits: '羁绊',
  solver: '求解器',
}
export const grades = ['顶尖', '强势', '稳健', '进阶', '挑战', '未评级']
export const key = (r) => (r.source ? `${r.source}:${r.id}` : r.id)
export const low = (r) => Number.isFinite(r.stats?.pick) && r.stats.pick < 0.01
export const patch = (s) =>
  String(s).replace(
    /[a-z]/gi,
    (c) => '修订' + (c.toLowerCase().charCodeAt(0) - 96),
  )
export const copyText = (r, units) =>
  r.code || r.units.map((id) => units[id].name).join('、')
const readings = new Map()
export function matches(name, q) {
  if (!q || name.includes(q)) return true
  if (!readings.has(name)) {
    const syllables = pinyin(name, { toneType: 'none', type: 'array' }).filter(
      (s) => /[a-z0-9ü]/.test(s),
    )
    readings.set(
      name,
      (
        syllables.join('') +
        ' ' +
        syllables.map((s) => s[0]).join('')
      ).replaceAll('ü', 'v'),
    )
  }
  return readings
    .get(name)
    .includes(q.toLowerCase().replaceAll('ü', 'v').replace(/\s/g, ''))
}
export function filterRows(rows, f, related = () => [], favorites = new Set()) {
  const list = rows.filter(
    (r) =>
      (!f.source || f.source === r.source) &&
      (!f.favorites || favorites.has(key(r))) &&
      (!r.special || f.special) &&
      (!f.stage || r.stages.includes(Number(f.stage))) &&
      ['cost', 'grade', 'rarity', 'category'].every(
        (k) => !f[k] || String(r[k]) === f[k],
      ) &&
      (!f.q ||
        f.q
          .trim()
          .split(/\s+/)
          .every((q) => [r.name, ...related(r)].some((n) => matches(n, q)))),
  )
  const stat = (r) => (f.board === 'op' ? r.opStats : r.stats)
  const score = (r) => {
    const s = stat(r)
    if (f.sort === '均排' || f.sort === '影响') return s?.avg ?? Infinity
    if (f.sort === '选取率') return -(s?.pick ?? -1)
    if (f.sort === '登场') return -(s?.count ?? -1)
    if (r.grade) return grades.indexOf(r.grade)
    return s?.avg != null
      ? (s.avg - 4.5) * ((s.count || 0) / ((s.count || 0) + 1000))
      : Infinity
  }
  return f.sort === '来源原序' ? list : list.sort((a, b) => score(a) - score(b))
}
export function indexData(data) {
  if (data.schema !== 4 || !/^\d+\.\d+[a-z]?$/.test(data.patch)) throw Error()
  const idx = {}
  for (const table of Object.keys(pages).slice(0, 5)) {
    const rows = data[table]
    if (!Array.isArray(rows) || !rows.length) throw Error()
    for (const r of rows) {
      if (
        !/^\d+$/.test(r.id) ||
        !r.name ||
        (table === 'comps' && !Object.hasOwn(names, r.source))
      )
        throw Error()
      for (const field of [
        'name',
        'description',
        'ability',
        'tips',
        'grade',
        'category',
        'rarity',
      ])
        if (/[a-z<>_]/i.test(r[field] || '')) throw Error()
    }
    idx[table] = Object.fromEntries(rows.map((r) => [key(r), r]))
  }
  return idx
}
