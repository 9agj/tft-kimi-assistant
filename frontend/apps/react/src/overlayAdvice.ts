import type { gearPlan } from './overlayGuide'

type Slot = ReturnType<typeof gearPlan>['slots'][number]

export function swaps(slot: Slot, label: (id: string) => string) {
  const pairs = new Set<string>()
  for (const build of slot.alternatives) {
    const extra = [...(build.buildName ?? [])]
    const removed = slot.pieces.filter((piece) => {
      const i = extra.indexOf(piece.id)
      if (i < 0)
        return true
      extra.splice(i, 1)
      return false
    })
    const [from] = removed
    const [to] = extra
    if (removed.length !== 1 || extra.length !== 1 || !from || !to || from.owned)
      continue
    if (/无尽之刃|珠光护手|鬼索|朔极之矛|蓝霸符|石像鬼|纹章|转职/.test(label(from.id)) || /纹章|转职/.test(label(to)))
      continue
    pairs.add(`${label(from.id)} → ${label(to)}`)
  }
  return [...pairs].slice(0, 3)
}

export function carousel(slots: Slot[], parts: Map<string, number>, role: (unit: string) => string, label: (id: string) => string) {
  const tank = slots.find(s => role(s.primary?.unit ?? '').endsWith('Tank'))
  const carry = slots.find(s => /Carry|Caster|Reaper/.test(role(s.primary?.unit ?? '')))
  const remaining = new Map(parts)
  const priority = new Map<string, number>()
  const reserve = new Set<string>()
  for (const slot of slots) {
    for (const piece of slot.pieces) {
      if (piece.owned)
        continue
      for (const id of piece.recipe) {
        if (slot === tank || slot === carry)
          priority.set(id, (priority.get(id) ?? 0) + 1)
        else reserve.add(id)
        remaining.set(id, (remaining.get(id) ?? 0) - 1)
      }
    }
  }
  const wanted = [...priority].filter(([id, n]) => n > (parts.get(id) ?? 0)).sort(([a, x], [b, y]) => y - (parts.get(b) ?? 0) - x + (parts.get(a) ?? 0)).slice(0, 3)
  const headline = tank && carry ? '前排 + 主C' : tank ? '主坦优先' : '主C优先'
  const secondary = [...reserve].filter(id => (parts.get(id) ?? 0) > (priority.get(id) ?? 0))
  const spare = [...remaining].filter(([, n]) => n > 0).map(([id, n]) => `${label(id)} ×${n}`)
  return [wanted.length ? `${headline}：${wanted.map(([id]) => label(id)).join('、')}` : '', spare.length ? `可考虑重铸：${spare.join('、')}（已预留全队首套用量）` : '', secondary.length ? `副C或副坦仍可用：${secondary.map(label).join('、')}` : ''].filter(Boolean)
}
