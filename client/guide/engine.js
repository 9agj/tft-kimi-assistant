export const indexById = rows => new Map(rows.map(row => [row.id,row]))

// 只按站点给出的格号读取；不依据名单推断站位、装备或副本。
export function boardRows(comp) {
  const grid = new Map()
  for (const p of comp.positions ?? []) {
    if (!Number.isInteger(p.cell) || p.cell < 1 || p.cell > 28 || grid.has(p.cell)) return new Map()
    grid.set(p.cell,p)
  }
  return grid
}
export function slotId(source,id,p,index) {
  return [source,id,p.cell,p.unit,index,p.items[index]].join(':')
}
export function visibleRows(pool,game) {
  return pool.filter(c => !game.avoid.includes(c.id))
}
export function readGame(saved, data, pool) {
  const ids = new Set(pool.map(c => c.id))
  const augments = new Set(data.augments.map(a => a.id))
  const used = new Set()
  function slots(key) {
    return Array.from({length:3}, (_,i) => {
      const id = saved?.[key]?.[i]
      if (!augments.has(id) || used.has(id)) return ''
      used.add(id)
      return id
    })
  }
  function bag(key, rows) {
    const counts = Object.create(null)
    for (const {id} of rows) {
      const n = saved?.[key]?.[id]
      if (Number.isInteger(n) && n > 0 && n <= 99) counts[id] = n
    }
    return counts
  }
  const avoid = Array.isArray(saved?.avoid) ? saved.avoid.filter(id => ids.has(id)) : []
  return {
    lock: ids.has(saved?.lock) && !avoid.includes(saved.lock) ? saved.lock : '',
    pin: ids.has(saved?.pin) ? saved.pin : '', avoid,
    bag: bag('bag',data.items.filter(i => i.category === '散件')),
    badges: bag('badges',data.items.filter(i => i.category === '转职')),
    roster: bag('roster',data.champions.filter(u => !u.special)),
    taken: slots('taken'), offered: slots('offered'),
    worn: Array.isArray(saved?.worn) ? saved.worn.filter(k => typeof k === 'string' && k.length < 240) : []
  }
}
export function mark(game,key,id) {
  if (key === 'avoid' || key === 'worn') {
    if (key === 'avoid' && game.lock === id) game.lock = ''
    game[key] = game[key].includes(id) ? game[key].filter(v => v !== id) : game[key].concat(id)
  } else {
    game[key] = game[key] === id ? '' : id
    if (key === 'lock') game.avoid = game.avoid.filter(v => v !== id)
  }
}
export function choose(game,id) {
  const i = game.taken.indexOf('')
  if (i === -1 || !id || game.taken.includes(id) || game.taken[i] || !game.offered.includes(id)) return false
  game.taken[i] = id
  game.offered.fill('')
  return true
}
