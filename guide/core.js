export function newRound() {
  return { locked:'', pinned:'', excluded:[], parts:{}, bought:{}, emblems:{}, equipped:[], choices:['','',''], selected:['','',''] }
}

export function tally(list) {
  const result = {}
  for (const id of list) result[id] = (result[id] || 0) + 1
  return result
}

export function consume(list, stock) {
  const left = {...stock}, missing = []
  for (const id of list) {
    if (left[id] > 0) left[id]--
    else missing.push(id)
  }
  return { left, missing, matched:list.length - missing.length }
}

export function toggle(round, action, id) {
  if (action === 'excluded') {
    const i = round.excluded.indexOf(id)
    if (i >= 0) round.excluded.splice(i,1)
    else {
      round.excluded.push(id)
      if (round.locked === id) round.locked = ''
    }
  } else {
    round[action] = round[action] === id ? '' : id
    if (action === 'locked') round.excluded = round.excluded.filter(x => x !== id)
  }
}

export function take(round, id) {
  const free = round.selected.indexOf('')
  if (!id || free < 0 || !round.choices.includes(id) || round.selected.includes(id)) return false
  round.selected[free] = id
  round.choices.fill('')
  return true
}

export function gear(comp, items, round) {
  const groups = new Map()
  for (const build of comp.builds || []) {
    if (!build.items?.length) continue
    const key = `${build.unit}:${build.unitOrdinal ?? ''}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(build)
  }
  const materials = [], slots = []
  for (const [group, [first,...alternatives]] of groups) {
    const pieces = first.items.map((id,i) => {
      const key = [comp.source,comp.id,group,i,id].join('/')
      const owned = round.equipped.includes(key)
      const recipe = items.get(id)?.components || []
      if (!owned) materials.push(...recipe)
      const swaps = new Set()
      if (!owned && !items.get(id)?.trait && !/无尽之刃|珠光护手|鬼索|朔极之矛|蓝霸符|石像鬼|纹章|转职/.test(items.get(id)?.name)) {
        const others = first.items.filter((_,j) => j !== i)
        for (const alt of alternatives) {
          if (alt.items.length !== first.items.length) continue
          const {missing} = consume(alt.items,tally(others))
          const to = items.get(missing[0])
          if (missing.length === 1 && to && to.id !== id && !to.trait && !/纹章|转职/.test(to.name)) swaps.add(to.id)
        }
      }
      return {id,key,owned,recipe,swaps:[...swaps],can:!owned && recipe.length > 0 && !consume(recipe,round.parts).missing.length}
    })
    slots.push({first,alternatives,pieces})
  }
  return {slots,materials,...consume(materials,round.parts)}
}

export function recommend(snapshot, source, round) {
  const items = new Map(snapshot.items.map(item => [item.id,item]))
  return snapshot.comps.filter(c => c.source === source && !round.excluded.includes(c.id)).map(comp => {
    const progress = consume(comp.units, round.bought)
    const parts = gear(comp,items,round).matched
    const emblems = Object.keys(round.emblems).filter(id => round.emblems[id] > 0 && comp.traits.includes(items.get(id)?.trait)).length
    return {comp,progress,parts,emblems,score:progress.matched*2 + parts + emblems*3}
  }).sort((a,b) => b.score-a.score).slice(0,3)
}

// 同名副本在基础羁绊中只计一次；纹章必须有尚未持有该羁绊的可用弈子。
export function synergies(roster, champions, traits, items, emblems) {
  const units = [...new Set(roster)].map(id => champions.get(id)).filter(Boolean)
  return traits.flatMap(trait => {
    const base = units.filter(u => u.traits.includes(trait.id)).length
    const targets = units.filter(u => !u.special && !u.traits.includes(trait.id)).map(u => u.id)
    const copies = Object.entries(emblems).reduce((n,[i,count]) => n + (items.get(i)?.trait === trait.id ? count : 0),0)
    if (!base && !copies) return []
    const total = base + Math.min(copies,targets.length)
    // 星级门槛与无有效档位的特殊羁绊不参与按人数求解。
    const thresholds = /虚拟女团|K\/DA|神秘乐器/i.test(trait.name) ? [] : (trait.thresholds || []).filter(n => Number.isInteger(n) && n > 0)
    const next = thresholds.filter(n => n > total).sort((a,b) => a-b)[0]
    return [{trait,base,total,targets,copies,next,thresholds}]
  })
}

// 从已购阵容出发，枚举单张补位或单换；候选按达标、跨档数、费用排序。
export function solveSlot(snapshot, round, limit, target = '') {
  const units = new Map(snapshot.champions.map(u => [u.id,u]))
  const items = new Map(snapshot.items.map(i => [i.id,i]))
  const roster = snapshot.champions.filter(u => !u.special && round.bought[u.id] > 0).map(u => u.id)
  if (roster.length > limit) return {roster,results:[]}
  const evaluate = list => {
    const levels = new Map()
    for (const {trait,total,thresholds} of synergies(list,units,snapshot.traits,items,round.emblems)) {
      levels.set(trait.id,Math.max(0,...thresholds.filter(n => n <= total)))
    }
    return levels
  }
  const before = evaluate(roster), results = []
  for (const drop of roster.length === limit ? roster : ['']) {
    const kept = roster.filter(id => id !== drop)
    for (const add of snapshot.champions) {
      if (add.special || roster.includes(add.id) || (target && !add.traits.includes(target))) continue
      const levels = evaluate([...kept,add.id])
      const gains = [], losses = []
      for (const t of snapshot.traits) {
        const delta = (levels.get(t.id) || 0) - (before.get(t.id) || 0)
        if (delta > 0) gains.push(t.id)
        if (delta < 0) losses.push(t.id)
      }
      if (target || gains.length) results.push({add,drop,gains,losses,hits:!!target && gains.includes(target)})
    }
  }
  results.sort((a,b) => Number(b.hits)-Number(a.hits) || (b.gains.length-b.losses.length)-(a.gains.length-a.losses.length) || a.add.cost-b.add.cost)
  return {roster,results}
}

export function operations(comp, bought) {
  const hints = []
  if (comp.tips) hints.push(comp.tips)
  const chase = (comp.stars || []).filter(id => (bought[id] || 0) < 9)
  const early = (comp.early || []).map(row => ({row,n:consume(row.units,bought).matched})).sort((a,b) => b.n-a.n)[0]
  return {hints,chase,early:early?.n ? early.row : undefined}
}
