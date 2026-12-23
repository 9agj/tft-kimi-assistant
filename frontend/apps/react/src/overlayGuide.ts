import type { AugmentClass, Build, Comp, Item, LookupsUnit } from 'types'

export function newGame() {
  return {
    locked: '',
    pinned: '',
    excluded: new Set<string>(),
    bought: new Map<string, number>(),
    parts: new Map<string, number>(),
    equipped: new Set<string>(),
    augments: ['', '', ''],
    choices: ['', '', ''],
    emblems: new Map<string, number>(),
  }
}

export function openingHints(count: number) {
  if (count >= 9)
    return '可合三星'
  if (count >= 3)
    return '可合二星'
  return count === 2 ? '对子' : ''
}

export function progress(roster: string[], bought: Map<string, number>) {
  const remaining = new Map(bought)
  const missing = roster.filter((id) => {
    const count = remaining.get(id) ?? 0
    if (!count)
      return true
    remaining.set(id, count - 1)
    return false
  })
  return { missing, ready: roster.length - missing.length }
}

export function matchesTrait(row: Comp, augment: Pick<AugmentClass, 'associatedTraits'>) {
  return augment.associatedTraits?.some(trait => row.traits?.some(id => id === trait || id.replace(/_\d+$/, '') === trait)) ?? false
}

export function recommendations<T extends Comp & { compId: string }>(pool: T[], game: ReturnType<typeof newGame>, owned: AugmentClass[], items: Record<string, Item> = {}) {
  return pool.filter(row => !game.excluded.has(row.compId)).map((row) => {
    const matches = owned.filter(augment => matchesTrait(row, augment)).length
    const emblems = Array.from(game.emblems).filter(([id, n]) => n > 0 && matchesTrait(row, items[id] ?? {})).length
    const { ready, missing } = progress(row.units ?? [], game.bought)
    const materials = Array.from(loadouts(row.builds ?? []).values()).flatMap(group => group[0]?.buildName?.flatMap(id => items[id]?.composition ?? []) ?? [])
    const parts = progress(materials, game.parts).ready
    const score = (matches + emblems) * 3 + ready * 2 + parts
    return { row, ready, missing, matches, emblems, parts, score }
  }).sort((a, b) => b.score - a.score).slice(0, 3)
}

// 同一弈子的统计变体是备选，不把所有组合累加到缺口。副本按全队序号区分。
export function loadouts(builds: Build[]) {
  const groups = new Map<string, Build[]>()
  for (const build of builds) {
    if (!build.unit || !build.buildName?.length)
      continue
    const key = `${build.unit}:${build.unitOrdinal ?? ''}`
    const group = groups.get(key) ?? []
    group.push(build)
    groups.set(key, group)
  }
  return groups
}

export function gearPlan(compId: string, builds: Build[], items: Record<string, Item>, game: ReturnType<typeof newGame>) {
  const needs = new Map<string, number>()
  const slots = Array.from(loadouts(builds), ([unitKey, group]) => {
    const primary = group[0]
    return { primary, alternatives: group.slice(1), pieces: (primary?.buildName ?? []).map((id, index) => {
      const key = JSON.stringify([compId, unitKey, id, index])
      const owned = game.equipped.has(key)
      const recipe = items[id]?.composition ?? []
      const cost = new Map<string, number>()
      for (const part of recipe) {
        cost.set(part, (cost.get(part) ?? 0) + 1)
        if (!owned)
          needs.set(part, (needs.get(part) ?? 0) + 1)
      }
      const craftable = !owned && recipe.length > 0 && Array.from(cost).every(([part, n]) => (game.parts.get(part) ?? 0) >= n)
      return { id, key, owned, recipe, craftable }
    }) }
  })
  const missing = Array.from(needs, ([id, n]) => ({ id, count: n - (game.parts.get(id) ?? 0) }))
    .filter(row => row.count > 0)
    .sort((a, b) => b.count - a.count)
  return { slots, missing, parts: [...new Set(slots.flatMap(slot => slot.pieces.flatMap(piece => piece.recipe)))] }
}

export function lineupCode(roster: string[], units: Record<string, LookupsUnit>) {
  const codes: string[] = []
  for (const id of new Set(roster)) {
    if (id === 'DA_AnnieTibbers19')
      continue
    const unit = units[id]
    if (!unit?.code && unit?.cost === 0)
      continue
    if (!unit?.code || !/^[0-9a-f]{3}$/i.test(unit.code))
      return ''
    codes.push(unit.code)
  }
  return codes.length && codes.length <= 10 ? `02${codes.join('').padEnd(30, '0')}TFTSet19` : ''
}

export function tempo(row: Comp) {
  switch (row.levelling) {
    case 'Fast 8': return '速升 8 人口'
    case 'Fast 9': return '速升 9 人口'
    case 'lvl 5': case 'lvl 6': case 'lvl 7': return `${row.levelling.slice(-1)} 人口 D 牌`
    case 'Standard': return '常规运营'
    default: return '节奏暂缺'
  }
}
