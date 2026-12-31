// node qa/check.mjs <静态根>；独立校验，不导入生产转换或校验函数。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const sha = data => createHash('sha256').update(data).digest('hex')
const icon = /^icons\/[0-9a-f]{64}\.png$/
const placeholder = /(?:待补充|占位符|待翻译|敬请期待|暂无数据|未命名|未知(?:英雄|羁绊|装备|强化|阵容)|测试服|体验服|模拟数据|示例数据|�|\{\{|\}\}|[<>@_]|#{2,}|^[\s—–\-…？?.]+$)/u
export function checkText(value, where, requireHan = true) {
  assert.equal(typeof value, 'string', where)
  const s = value.normalize('NFKC').trim()
  assert(s && (!requireHan || /\p{Script=Han}/u.test(s)) && !/\p{Script=Latin}/u.test(s) && !placeholder.test(s), `${where}: ${s.slice(0, 100)}`)
}
function fields(row, path, required, optional = '') {
  assert(row && typeof row === 'object' && !Array.isArray(row), path)
  const allowed = new Set(`${required} ${optional}`.split(' ').filter(Boolean))
  for (const key of required.split(' ').filter(Boolean)) assert(Object.hasOwn(row, key), `${path}.${key} 缺失`)
  for (const [key, value] of Object.entries(row)) assert(allowed.has(key) && value != null, `${path}.${key} 未分类或空值`)
}
function list(value, path, min = 0) {
  assert(Array.isArray(value) && value.length >= min, `${path} 数组缺失或不足 ${min} 条`)
  return value
}
function number(value, path, min, max, integer = false) {
  assert(Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isSafeInteger(value)), `${path}: ${value}`)
}
function metrics(row, path, full = false) {
  if (full) fields(row, path, 'count avg top4 win', 'pick')
  if (row.count !== undefined) number(row.count, `${path}.count`, 1, Number.MAX_SAFE_INTEGER, true)
  if (row.avg !== undefined) number(row.avg, `${path}.avg`, 1, 8)
  if (full) {
    for (const key of ['top4', 'win', 'pick']) if (row[key] !== undefined) number(row[key], `${path}.${key}`, 0, 1)
    assert(row.top4 >= row.win, `${path} 前四率低于登顶率`)
  }
}
const shapes = {
  champions: ['icon cost traits ability special builds', 'stats opStats'],
  items: ['icon category description components', 'trait stats opStats'],
  traits: ['icon thresholds description'],
  augments: ['icon rarity description stages grade'],
  comps: ['source grade units traits stats positions builds early late counters trends stars tips code']
}
const grades = ['顶尖','强势','稳健','进阶','挑战','未评级']
const tables = Object.keys(shapes)
export function snapshot(data) {
  fields(data, '快照', `schema set patch generatedAt ${tables.join(' ')}`)
  assert.equal(data.schema, 4)
  assert.equal(data.set, 19)
  assert.equal(data.patch, '19.2b')
  number(data.set, '赛季', 1, 99, true)
  assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(data.generatedAt) && Number.isFinite(Date.parse(data.generatedAt)), '采集时间')
  const ids = {}, icons = new Set(), counts = {meta:0,op:0}
  for (const table of tables) {
    ids[table] = new Set()
    const [required, optional] = shapes[table]
    for (const [index, row] of list(data[table], table, 1).entries()) {
      const path = `${table}[${index}]`
      fields(row, path, `id name ${required}`, optional)
      assert(typeof row.id === 'string' && /^\d+$/.test(row.id), `${path}.id`)
      const key = table === 'comps' ? `${row.source}:${row.id}` : row.id
      assert(!ids[table].has(key), `${path} 标识重复`)
      ids[table].add(key)
      if (table !== 'comps') {
        assert(typeof row.icon === 'string' && icon.test(row.icon), `${path}.icon`)
        icons.add(row.icon)
      }
      for (const key of ['name','category','description','ability','tips','grade','rarity']) {
        if (row[key] !== undefined) checkText(row[key], `${path}.${key}`)
      }
      if (row.grade !== undefined) assert(grades.includes(row.grade), `${path}.grade`)
      for (const key of ['stats','opStats']) if (row[key] !== undefined) metrics(row[key], `${path}.${key}`, true)
    }
  }
  function refs(rows, table, path, min = 0) {
    for (const id of list(rows, path, min)) assert(ids[table].has(id), `${path} 无对应 ${table}: ${id}`)
  }
  for (const table of tables) for (const [index, row] of data[table].entries()) {
    const path = `${table}[${index}]`
    if (table === 'champions') {
      number(row.cost, `${path}.cost`, 0, 10, true)
      assert.equal(typeof row.special, 'boolean', path)
      refs(row.traits, 'traits', `${path}.traits`)
    } else if (table === 'items') {
      refs(row.components, 'items', `${path}.components`)
      assert(!row.components.includes(row.id), `${path} 自身配方`)
      if (row.trait !== undefined) refs([row.trait], 'traits', `${path}.trait`)
    } else if (table === 'traits') {
      let previous = 0
      for (const n of list(row.thresholds, path)) {
        number(n, path, previous + 1, 100, true)
        previous = n
      }
    } else if (table === 'augments') {
      assert(['白银','黄金','棱彩'].includes(row.rarity), `${path}.rarity`)
      for (const n of list(row.stages, path)) number(n, path, 2, 4, true)
    } else {
      assert(['meta','op'].includes(row.source), `${path}.source`)
      counts[row.source]++
      refs(row.units, 'champions', `${path}.units`, 1)
      refs(row.traits, 'traits', `${path}.traits`)
      refs(row.stars, 'champions', `${path}.stars`)
      assert(row.stars.every(id => row.units.includes(id)), `${path} 追星不在阵容中`)
      assert(typeof row.code === 'string' && !/pbe|datatft|https?:/i.test(row.code), `${path}.code`)
      const cells = new Set(), free = row.units.slice()
      for (const pos of list(row.positions, `${path}.positions`)) {
        fields(pos, path, 'unit cell')
        number(pos.cell, path, 1, 28, true)
        assert(!cells.has(pos.cell) && free.includes(pos.unit), `${path} 重复站位或多余副本`)
        free.splice(free.indexOf(pos.unit), 1)
        cells.add(pos.cell)
      }
      for (const key of ['early','late']) for (const group of list(row[key], `${path}.${key}`)) {
        fields(group, path, 'level units', 'avg count')
        number(group.level, path, 1, 12, true)
        refs(group.units, 'champions', `${path}.${key}.units`, 1)
        metrics(group, path)
      }
      for (const counter of list(row.counters, path)) {
        fields(counter, path, 'id', 'delta reason')
        assert(typeof counter.id === 'string' && ids.comps.has(`${row.source}:${counter.id}`) && counter.id !== row.id, `${path} 克制跨榜或无效`)
        if ('delta' in counter) assert(Number.isFinite(counter.delta), path)
        if ('reason' in counter) checkText(counter.reason, `${path}.reason`)
      }
      const periods = new Set()
      for (const trend of list(row.trends, path)) {
        const op = row.source === "op"
        fields(trend, path, op ? "window count avg" : "day count avg")
        const period = op ? trend.window : trend.day
        if (op) assert([24,48,72].includes(period), `${path} 非法重叠窗口`)
        else assert(typeof period === "string" && /^\d{4}-\d\d-\d\d$/.test(period) && new Date(period).toISOString().startsWith(period), `${path}.day`)
        assert(!periods.has(period), `${path} 重复时段`)
        periods.add(period)
        metrics(trend, path)
      }
    }
    if (table === 'champions' || table === 'comps') for (const build of list(row.builds, `${path}.builds`)) {
      if (table === 'champions') fields(build, path, 'items count avg')
      else {
        fields(build, path, 'unit items', 'count avg')
        assert(row.units.includes(build.unit), `${path} 装备指向非队内棋子`)
      }
      refs(build.items, 'items', `${path}.builds.items`, 1)
      metrics(build, path)
    }
  }
  assert(counts.meta && counts.op, '缺少独立正式榜单')
  assert(data.items.some(row => row.components.length === 2), '无可用配方')
  assert(data.traits.some(row => row.thresholds.length), '无羁绊档位')
  assert(data.champions.some(row => !row.special && row.traits.length), '无英雄关系')
  return {counts, icons}
}
export function verify(root) {
  const json = name => JSON.parse(readFileSync(join(root, name), 'utf8'))
  const data = json('snapshot.json'), manifest = json('manifest.json')
  const {counts, icons} = snapshot(data)
  fields(manifest, '清单', 'schema set patch generatedAt files')
  for (const key of ['schema','set','patch','generatedAt']) assert.equal(manifest[key], data[key], key)
  assert.deepEqual(readdirSync(join(root,'icons')).map(x => `icons/${x}`).sort(), [...icons].sort())
  const expected = new Set([...icons,'snapshot.json'])
  let hash
  for (const entry of list(manifest.files, '清单', 1)) {
    fields(entry, '文件', 'path sha256 size')
    assert(expected.delete(entry.path), `重复或未引用文件 ${entry.path}`)
    const bytes = readFileSync(join(root,entry.path)), digest = sha(bytes)
    assert.equal(entry.size, bytes.length, entry.path)
    assert.equal(entry.sha256, digest, entry.path)
    if (entry.path === 'snapshot.json') hash = digest
    else {
      assert.equal(entry.path, `icons/${digest}.png`)
      assert.equal(bytes.subarray(0,8).toString('hex'), '89504e470d0a1a0a', entry.path)
      assert(bytes.readUInt32BE(16) > 1 && bytes.readUInt32BE(20) > 1, entry.path)
    }
  }
  assert.equal(expected.size, 0, '清单漏项')
  return {hash, set:data.set, patch:data.patch, generatedAt:data.generatedAt, ...counts, icons:icons.size,
    ...Object.fromEntries(tables.map(t => [t,data[t].length])),
    coverage:Object.fromEntries(['positions','builds','early','late','trends','counters','stars','code'].map(k => [k,data.comps.filter(c=>c[k].length).length]))}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv[2], '需要静态根目录')
  console.log(JSON.stringify(verify(resolve(process.argv[2]))))
}
