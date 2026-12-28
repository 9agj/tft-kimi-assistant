// Shared by the offline reader and the publisher. No Node dependencies.
export const policy = Object.freeze({ schema: 2, source: 'MetaTFT', channel: 'live' })
export const tables = ['champions', 'traits', 'items', 'augments', 'comps']
export const iconPath = /^icons\/[a-f0-9]{64}\.png$/
export function check(condition, code) {
  if (!condition) throw new Error(code)
}
export function shape(row, required, optional = []) {
  check(row && typeof row === 'object' && !Array.isArray(row) &&
    required.every(k => Object.hasOwn(row, k)) && Object.keys(row).every(k => required.includes(k) || optional.includes(k)), 'FIELDS')
}
export function header(doc, fields) {
  shape(doc, [...Object.keys(policy), 'set', 'patch', 'generatedAt', ...fields])
  check(Number.isSafeInteger(doc.set) && doc.set > 0 && typeof doc.patch === 'string' && /^[1-9]\d*\.[1-9]\d*[a-z]?$/.test(doc.patch) && doc.patch.startsWith(`${doc.set}.`), 'PATCH')
  for (const [key, value] of Object.entries(policy)) check(doc[key] === value, 'POLICY_' + key)
  check(iso(doc.generatedAt) && Date.parse(doc.generatedAt) <= Date.now() + 300000, 'TIMESTAMP')
}
const iso = s => typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s
const array = (a, min = 0) => Array.isArray(a) && a.length >= min
const text = s => typeof s === 'string' && s.trim().length > 0 && !/pbe|https?:\/\/|\u0000/i.test(s)
const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max
const distinct = a => new Set(a).size === a.length
const basic = ['id', 'name', 'icon']
function sample(s) {
  check(integer(s.count, 1, Number.MAX_SAFE_INTEGER) && Number.isFinite(s.avg) && s.avg >= 1 && s.avg <= 8, 'SAMPLE')
}
function stats(s) {
  shape(s, ['count', 'avg', 'top4', 'win', 'pick'])
  sample(s)
  check([s.top4, s.win, s.pick].every(n => Number.isFinite(n) && n >= 0 && n <= 1) && s.win <= s.top4, 'RATE')
}
export function validateSnapshot(doc) {
  header(doc, tables)
  const ids = {}
  for (const key of tables) {
    check(array(doc[key], 1), 'EMPTY_' + key)
    ids[key] = new Set()
    for (const row of doc[key]) {
      check(text(row.id) && /^[a-zA-Z0-9_-]{1,160}$/.test(row.id) && !ids[key].has(row.id), 'ID_' + key)
      ids[key].add(row.id)
      check(text(row.name) && typeof row.icon === 'string' && iconPath.test(row.icon), 'ENTITY')
    }
  }
  function refs(key, list, min = 0) {
    check(array(list, min) && list.every(id => ids[key].has(id)) && (key === 'items' || distinct(list)), 'REF_' + key)
  }
  for (const c of doc.champions) {
    shape(c, [...basic, 'cost', 'traits'], ['stats', 'ability', 'code', 'shopUnit'])
    refs('traits', c.traits)
    check(integer(c.cost, 0, 99) && (!('ability' in c) || text(c.ability)) && (!('code' in c) || (text(c.code) && /^[a-f0-9]{3}$/i.test(c.code))) && (!('shopUnit' in c) || typeof c.shopUnit === 'boolean'), 'CHAMPION')
    if ('stats' in c) stats(c.stats)
  }
  for (const item of doc.items) {
    shape(item, [...basic, 'description', 'components'], ['stats'])
    refs('items', item.components)
    check(text(item.description) && !item.components.includes(item.id), 'ITEM')
    if ('stats' in item) stats(item.stats)
  }
  for (const t of doc.traits) {
    shape(t, [...basic, 'description', 'thresholds'])
    check(text(t.description) && array(t.thresholds, 1) && t.thresholds.every((v, i) => integer(v, 1, 99) && (!i || v > t.thresholds[i-1])), 'TRAIT')
  }
  for (const a of doc.augments) {
    shape(a, [...basic, 'description', 'rarity'])
    check(text(a.description) && ['Silver', 'Gold', 'Prismatic'].includes(a.rarity), 'AUGMENT')
  }
  for (const c of doc.comps) {
    shape(c, [...basic, 'units', 'traits', 'stats', 'positions', 'builds', 'early', 'late', 'counters', 'trends', 'stars'])
    stats(c.stats)
    refs('champions', c.units, 1)
    refs('traits', c.traits)
    refs('champions', c.stars)
    check(array(c.positions) && c.positions.length === c.units.length && distinct(c.positions.map(p => p.unit)) && distinct(c.positions.map(p => p.cell)), 'POSITIONS')
    for (const p of c.positions) {
      shape(p, ['unit', 'cell'])
      check(c.units.includes(p.unit) && integer(p.cell, 1, 28), 'CELL')
    }
    for (const field of ['builds', 'early', 'late', 'counters', 'trends']) check(array(c[field]), 'DETAIL')
    for (const b of c.builds) {
      shape(b, ['unit', 'items', 'count', 'avg'])
      sample(b)
      refs('champions', [b.unit])
      refs('items', b.items, 1)
    }
    for (const o of [...c.early, ...c.late]) {
      shape(o, ['level', 'units', 'count', 'avg'])
      sample(o)
      check(integer(o.level, 1, 12), 'LEVEL')
      refs('champions', o.units, 1)
    }
    for (const r of c.counters) {
      shape(r, ['id', 'delta'])
      refs('comps', [r.id])
      check(Number.isFinite(r.delta), 'DELTA')
    }
    for (const t of c.trends) {
      shape(t, ['day', 'count', 'avg'])
      check(iso(t.day), 'DAY')
      sample(t)
    }
  }
  return doc
}
