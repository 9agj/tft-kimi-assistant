export const boards = { meta: '排位聚类榜', op: '全球攻略榜' }
export const grades = ['超强', '顶尖', '强势', '稳健', '进阶', '挑战', '未评级']
export const orders = {
  grade: '评级优先',
  avg: '平均排名',
  top4: '前四率',
  win: '登顶率',
  pick: '选取率',
  count: '场次',
  raw: '来源原序',
}
export const key = (c) => `${c.source}:${c.id}`
export const grade = (c) => (grades.includes(c.grade) ? c.grade : '未评级')
export function chinese(text, fallback = '') {
  return typeof text === 'string' &&
    /\p{Script=Han}/u.test(text) &&
    !/[\p{Script=Latin}_]|\d{9}/u.test(text.normalize('NFKC'))
    ? text
    : fallback
}
export function rank(rows, order = 'grade') {
  const field = order
  if (order === 'raw') return rows.slice()
  return rows.slice().sort((a, b) => {
    if (order === 'grade') {
      const d = grades.indexOf(grade(a)) - grades.indexOf(grade(b))
      return d
    }
    const x = a.stats[field],
      y = b.stats[field]
    if (!Number.isFinite(x) || !Number.isFinite(y))
      return Number(Number.isFinite(y)) - Number(Number.isFinite(x))
    return field === 'avg' ? x - y : y - x
  })
}
export function partition(rows) {
  const regular = [],
    rare = []
  for (const c of rows)
    (Number.isFinite(c.stats.pick) && c.stats.pick < 0.01
      ? rare
      : regular
    ).push(c)
  return { regular, rare }
}
// A second copy of a champion occupies a separate slot.
export function changes(from, to) {
  const out = from.slice(),
    into = []
  for (const id of to) {
    const i = out.indexOf(id)
    if (i < 0) into.push(id)
    else out.splice(i, 1)
  }
  return { out, into }
}
export function periods(rows) {
  const days = [],
    windows = []
  for (const row of rows) {
    if (row.window == null && /^\d{4}-\d{2}-\d{2}$/.test(row.day))
      days.push(row)
    if (row.day == null && Number.isInteger(row.window) && row.window > 0)
      windows.push(row)
  }
  return {
    days: days.sort((a, b) => a.day.localeCompare(b.day)),
    windows: windows.sort((a, b) => b.window - a.window),
  }
}
export function boardCells(positions, { champions, items }) {
  if (!Array.isArray(positions) || positions.length === 0) return null
  const cells = Array(28).fill(null)
  for (const p of positions) {
    if (
      !Number.isInteger(p?.cell) ||
      p.cell < 1 ||
      p.cell > 28 ||
      cells[p.cell - 1] ||
      !champions.has(p.unit) ||
      !Array.isArray(p.items) ||
      p.items.some((id) => !items.has(id))
    )
      return null
    cells[p.cell - 1] = p
  }
  return cells
}
export function copyValue(c, names) {
  return c.source === 'op' &&
    typeof c.code === 'string' &&
    /^[\da-f]+TFTSet\d+$/i.test(c.code)
    ? c.code
    : names.join('、')
}
