import { pinyin } from 'pinyin-pro'

const searchKeys = new Map()
export function matches(query, names) {
  const q = query.toLowerCase().replace(/\s/g, '')
  return (
    !q ||
    names.some((name) => {
      if (!searchKeys.has(name)) {
        const parts = pinyin(name, { toneType: 'none', type: 'array' })
        searchKeys.set(
          name,
          [name, parts.join(''), parts.map((p) => p[0]).join('')].join('|').toLowerCase(),
        )
      }
      return searchKeys.get(name).includes(q)
    })
  )
}

export function lineup(data, roster) {
  const codes = [...new Set(roster)].map((id) => data.champions.find((c) => c.id === id)?.code)
  if (!codes.length || codes.length > 10 || codes.some((code) => !code)) return ''
  return `02${codes.join('').padEnd(30, '0')}TFTSet${data.set}`
}

export function score({ stats: s }) {
  return s ? (4.5 - s.avg) * Math.sqrt(s.count / (s.count + 100)) : -Infinity
}
export function compare(order) {
  const rank = (row) =>
    !row.stats
      ? -Infinity
      : order === '登场'
        ? row.stats.pick
        : order === '影响'
          ? -row.stats.avg
          : score(row)
  return (a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name, 'zh')
}
export function grades(rows) {
  const sorted = [...rows].sort(compare('综合'))
  return new Map(
    sorted.map((row, i) => [
      row.id,
      'SABC'[Math.floor((4 * sorted.findIndex((r) => score(r) === score(row))) / sorted.length)],
    ]),
  )
}

export function newGame() {
  return {
    bought: new Map(),
    parts: new Map(),
    emblems: new Map(),
    locked: '',
    pin: '',
    avoid: new Set(),
    chosen: new Set(),
    choices: new Set(),
  }
}
export function missing(parts, recipe) {
  const stock = new Map(parts)
  return recipe.filter((id) => {
    const have = stock.get(id) || 0
    if (!have) return true
    stock.set(id, have - 1)
    return false
  })
}
export function recommend(data, game) {
  const items = new Map(data.items.map((i) => [i.id, i]))
  return data.comps
    .filter((c) => !game.avoid.has(c.id))
    .map((c) => {
      const have = c.units.filter((id) => game.bought.get(id)).length
      const recipes = c.builds
        .flatMap((b) => b.items.map((id) => items.get(id).components))
        .filter((r) => r.length)
      const craft = recipes.some((r) => !missing(game.parts, r).length)
      const emblem = c.traits.filter((id) => game.emblems.get(id)).length
      return { c, have, craft, emblem, weight: have + Number(craft) + emblem }
    })
    .sort((a, b) => b.weight - a.weight || compare('综合')(a.c, b.c))
}

// Beam search: preserve required champions, prefer activated breakpoints over
// partial synergies. Deduplicate teams reached in different orders.
export function solve(data, required, targets, emblems, size) {
  const pool = data.champions.filter((c) => c.shopUnit !== false && c.cost > 0)
  if (required.size > size || pool.length < size) return []
  const goals = data.traits.filter((t) => targets.has(t.id))
  const evaluate = (team) => {
    const counts = new Map(emblems)
    for (const unit of team)
      for (const trait of unit.traits) counts.set(trait, (counts.get(trait) || 0) + 1)
    const active = data.traits.filter((t) => counts.get(t.id) >= t.thresholds[0])
    const progress = goals.reduce(
      (n, t) => n + Math.min(1, (counts.get(t.id) || 0) / t.thresholds[0]),
      0,
    )
    const value =
      progress * 1000 +
      active.length * 10 +
      data.traits.reduce((s, t) => s + Math.min(1, (counts.get(t.id) || 0) / t.thresholds[0]), 0)
    return { team, counts, active, value }
  }
  let beam = [evaluate(pool.filter((c) => required.has(c.id)))]
  for (let i = beam[0].team.length; i < size; i++) {
    const seen = new Set(),
      next = []
    for (const { team } of beam)
      for (const c of pool) {
        if (team.includes(c)) continue
        const group = [...team, c],
          key = group
            .map((u) => u.id)
            .sort()
            .join('/')
        if (seen.has(key)) continue
        seen.add(key)
        next.push(evaluate(group))
      }
    beam = next.sort((a, b) => b.value - a.value).slice(0, 24)
  }
  return beam.filter((r) => goals.every((t) => r.active.includes(t))).slice(0, 5)
}
