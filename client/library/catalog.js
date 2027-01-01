import { pinyin } from 'pinyin-pro'

const stageNames = { 2: '2-1', 3: '3-2', 4: '4-2' }
export const cost = (row) => (row.special ? '特殊单位' : Number.isInteger(row.cost) ? `${row.cost}费` : '')
export const stages = (row) => (row.stages ?? []).map((n) => stageNames[n]).filter(Boolean)

// The shell supplies one site's tables. All reverse links must stay inside them.
export function catalog(data) {
  const maps = Object.fromEntries(
    ['items', 'champions', 'augments', 'traits'].map((tab) => [
      tab,
      new Map(data[tab].map((row) => [row.id, row])),
    ]),
  )
  const variants = new Map()
  for (const row of data.augments) {
    if (!variants.has(row.name)) variants.set(row.name, [])
    variants.get(row.name).push(row)
  }
  const memberOf = (hero) => (hero.traits ?? []).map((id) => maps.traits.get(id)).filter(Boolean)
  const members = (trait) => data.champions.filter((h) => h.traits?.includes(trait.id))
  const users = (item) => (item.users ?? []).map((id) => maps.champions.get(id)).filter(Boolean)
  function results(item) {
    return data.items
      .filter((i) => i.components?.includes(item.id))
      .map((product) => {
        const other = product.components.slice()
        other.splice(other.indexOf(item.id), 1)
        return { product, other: other.map((id) => maps.items.get(id)) }
      })
  }
  return { maps, variants, memberOf, members, results, users }
}

export function list({ data, route: { tab }, state, match }, index) {
  const q = state.q?.trim()
  const rows = data[tab].filter((row) => {
    if (tab === 'champions') {
      if (state.cost && cost(row) !== state.cost) return false
      if (state.trait && !index.memberOf(row).some((t) => t.name === state.trait)) return false
    }
    if (state.category && row.category !== state.category) return false
    if (state.grade && state.grade !== row.grade) return false
    if (state.rarity && state.rarity !== row.rarity) return false
    if (state.stage && !stages(row).includes(state.stage)) return false
    if (!q) return true
    const names = [row.name]
    if (tab === 'champions') names.push(...index.memberOf(row).map((t) => t.name))
    if (tab === 'traits') names.push(...index.members(row).map((h) => h.name))
    return match(names)
  })
  // Search relevance is only applied while typing. Never re-rank the source list.
  if (q) {
    const ranks = new Map()
    for (const row of rows) {
      const forms = [row.name]
      if (/^[a-z]+$/i.test(q)) {
        const sounds = pinyin(row.name, { type: 'array', toneType: 'none', v: true })
        forms.push(sounds.join(''), sounds.map((s) => s[0]).join(''))
      }
      const term = q.toLowerCase()
      ranks.set(
        row,
        forms.includes(term) ? 0 : forms.some((s) => s.startsWith(term)) ? 1 : match(row.name) ? 2 : 3,
      )
    }
    rows.sort((a, b) => ranks.get(a) - ranks.get(b))
  }
  return rows
}
