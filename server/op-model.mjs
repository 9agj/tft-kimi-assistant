import { id, requireData as check } from './shared.mjs'

const grades = { OP: '顶尖', S: '强势', A: '稳健', B: '进阶', C: '挑战', D: '挑战' }
function sample(row) {
  const count = row.totalCount ?? row.count
  const avg = row.avgPlacement
  check(Number.isSafeInteger(count) && count > 0 && Number.isFinite(avg) && avg >= 1 && avg <= 8, '全球榜样本异常')
  return { count, avg }
}
function rates(row) {
  const { top4Rate: top4, winRate: win, pickRate: pick } = row
  check([top4,win,pick ?? 0].every(n => Number.isFinite(n) && n >= 0 && n <= 1) && win <= top4, '全球榜比率异常')
  return { ...sample(row), top4, win, ...(pick == null ? {} : { pick }) }
}

export function convertOp(data, catalog) {
  const { tables, value } = data.comps
  const { set } = value.generation
  const heroes = new Map(catalog.champions.map(row => [row.id,row]))
  const items = new Map(catalog.items.map(row => [row.id,row]))
  const traits = new Map(catalog.traits.map(row => [row.id,row]))
  function ref(table, key) {
    const target = catalog.lookup[table].get(key)
    check(target, `全球榜未关联：${table} ${key}`)
    return target
  }
  const hero = key => ref('champions',key)
  const item = key => ref('items',key)
  for (const r of data.champion.champions) {
    const h = heroes.get(hero(r.characterId))
    h.opStats = rates(r)
    h.builds = []
  }
  for (const r of data.champion.recommendations) {
    const h = heroes.get(hero(r.characterId))
    check(r.itemNames.length > 0, '推荐出装为空')
    h.builds.push({ items:r.itemNames.map(item), ...sample(r) })
  }
  for (const r of data.item.items) items.get(item(r.itemId)).opStats = rates(r)
  const windows = data.windows.map(w => ({ hours:w.filters.window, day:w.metadata.updatedAt.slice(0,10), byId:new Map(w.comps.map(c => [c.id,c])) }))
  check(windows.map(w => w.hours).join() === '72,48,24', '全球榜时间窗口不完整')
  return value.comps.map(row => {
    const { guide,comp } = data.details[row.id]
    const units = row.units.map(u => hero(tables.champions[u.champion].key))
    const traitIds = row.traits.map(t => ref('traits',tables.traits[t.trait].key))
    const builds = row.units.flatMap((u,i) => u.items.length ? [{ unit:units[i],items:u.items.map(j => item(tables.items[j].key)) }] : [])
    const stars = units.filter((_,i) => row.units[i].star === 3)
    const name = row.name.replace(/K\/DA|R&B|EMO|EDM/gi, label => {
      const original = tables.traits.find(t => t.name === label)
      return original ? traits.get(ref('traits',original.key)).name : label
    })
    check(!/[a-z]/i.test(name) && grades[row.stats.tier], '全球榜名称或评级未转换：'+name)
    check(new RegExp(`^02[0-9a-f]{30}TFTSet${set}$`,'i').test(row.teamCode), '阵容码格式异常')
    const p = guide.positioning
    const unavailable = p.available === false && p.reason === 'source_unavailable'
    check(unavailable || (p.available === true && p.rows === 4 && p.columns === 7 && p.displayRowOrder === 'front_to_back'), '站位方向未核实：'+name)
    const positions = unavailable ? [] : p.units.map(u => {
      check(Number.isInteger(u.cell) && u.cell >= 0 && u.cell < 28, '原始站位无效：'+name)
      return {unit:hero(u.unit.key), cell:u.cell+1}
    })
    check(unavailable || positions.length > 0, '站位为空：'+name)
    check(positions.every(o => units.includes(o.unit)) && new Set(positions.map(o => o.cell)).size === positions.length, '站位冲突：'+name)
    const late = guide.variants.map(v => ({level:v.level, units:v.units.map(u => hero(u.key)), ...sample(v)}))
    const trends = windows.map(w => {
      const c = w.byId.get(row.id)
      check(c && c.teamCode === row.teamCode, '趋势阵容不一致：'+name)
      return { window:w.hours, ...sample(c.stats) }
    })
    // 按低费先上、同费优先激活羁绊给出过渡建议，不附虚构统计。
    const pool = [...units], board = [], early = []
    while (pool.length && board.length < Math.min(7,units.length-1)) {
      const active = new Set(board.flatMap(k => heroes.get(k).traits))
      const score = k => heroes.get(k).cost * 10 - heroes.get(k).traits.filter(t => active.has(t)).length
      pool.sort((a,b) => score(a)-score(b))
      board.push(pool.shift())
      if (board.length >= 4) early.push({level:board.length,units:[...board]})
    }
    const carry = row.units.findIndex(u => u.role === 'carry')
    const focus = heroes.get(units[Math.max(0,carry)]).name
    const tips = `优先为${focus}准备核心装备。${comp.isReroll ? `在${comp.strategyLevel}级集中搜牌，保留对子。` : `优先提升人口，在${comp.strategyLevel}级补齐核心。`}过渡按费用和羁绊推演。${unavailable ? '该阵容未披露站位。' : '站位参考全局棋子分布。'}本榜未披露阵容间的交手统计。`
    return {id:id('op',row.id),name,source:'op',grade:grades[row.stats.tier],units,traits:traitIds,stats:rates(row.stats),positions,builds,early,late,counters:[],trends,stars,tips,code:row.teamCode}
  })
}
