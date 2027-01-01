import { pinyin } from 'pinyin-pro'
import { imagePath } from './ui.js'

export const tabs = { comps: '阵容', champions: '英雄', items: '装备', traits: '羁绊', augments: '强化', solver: '对局' }
export const sources = { meta: '排位聚类榜', op: '全球攻略榜' }
export const favoriteKey = ({ source, id }) => `${source}:${id}`
export const patchText = value => String(value).replace(/[a-z]$/i, letter => '修订' + (letter.toUpperCase().charCodeAt(0) - 64))
export function snapshot(data) {
  if (data?.schema !== 5 || !Number.isInteger(data.set) || !/^\d+\.\d+[a-z]?$/.test(data.patch) || !Number.isFinite(Date.parse(data.generatedAt))) throw Error('资料版本无效')
  const { schema, set, patch, generatedAt } = data
  const head = { schema, set, patch, generatedAt }
  const site = () => ({ ...head, comps: [], champions: [], items: [], traits: [], augments: [] })
  const sites = { meta: site(), op: site() }
  const seen = new Set()
  for (const tab of Object.keys(sites.meta)) {
    if (Object.hasOwn(head, tab)) continue
    const rows = data[tab]
    if (!Array.isArray(rows)) throw Error('缺少资料')
    for (const row of rows) {
      const key = row.id
      if (seen.has(key) || !Object.hasOwn(sources, row.source) || typeof row.id !== 'string' || !/^\d+$/.test(row.id) || typeof row.name !== 'string' || !row.name.trim() ||
        (tab === 'comps' ? !Array.isArray(row.units) : row.icon && !imagePath.test(row.icon))) throw Error('资料不完整')
      const level = { OP:'超强', S:'顶尖', A:'强势', B:'稳健', C:'进阶', D:'挑战' }
      sites[row.source][tab].push(Object.hasOwn(level,row.grade) ? {...row,grade:level[row.grade]} : row)
      seen.add(key)
    }
  }
  if (!sites.meta.comps.length || !sites.op.comps.length) throw Error('缺少榜单')
  return sites
}

const normalize = text => String(text).normalize('NFKC').toLowerCase().replace(/ü/g, 'v')
const cache = new Map()
function matchesTerm(text, term) {
  if (text.includes(term)) return true
  if (!/^[a-z0-9]+$/.test(term)) return false
  if (!cache.has(text)) {
    const sounds = pinyin(text.replace(/[^\p{L}\d]/gu, ''), { type: 'array', toneType: 'none', v: true })
    if (cache.size >= 4096) cache.clear()
    cache.set(text, [sounds.join(''), sounds.map(s => s[0]).join('')])
  }
  return cache.get(text).some(s => s.includes(term))
}
export function matches(values, query = '') {
  if (!query.trim()) return true
  const fields = [values].flat().filter(v => v != null).map(normalize)
  return normalize(query).trim().split(/\s+/).every(term => fields.some(text => matchesTerm(text, term)))
}

function frame(route) { return { route, state: { source: route.source, q: '' }, y: 0 } }
function validFrame(item, source) {
  return (Object.hasOwn(tabs, item?.route?.tab) || item?.route?.tab === 'settings') &&
    item.route.source === source && item.state?.source === source &&
    typeof item.state.q === 'string' && Number.isFinite(item.y) && item.y >= 0
}
export function navigation(saved) {
  let source = Object.hasOwn(sources, saved?.source) ? saved.source : 'meta'
  const roots = Object.create(null)
  const root = tab => roots[`${source}:${tab}`] ??= frame({ tab, source })
  for (const site of Object.keys(sources)) {
    for (const tab of Object.keys(tabs)) {
      const key = `${site}:${tab}`
      const prior = saved?.roots?.[key]
      if (validFrame(prior, site) && prior.route.tab === tab && !prior.route.id) roots[key] = prior
    }
  }
  const stack = [root(Object.hasOwn(tabs, saved?.tab) ? saved.tab : 'comps')]
  if (Array.isArray(saved?.trail) && saved.trail.every(item => validFrame(item, source))) stack.push(...saved.trail.slice(-32))
  return {
    get current() { return stack[stack.length - 1] },
    get nested() { return stack.length > 1 },
    get source() { return source },
    switchSite(next) {
      if (this.nested || !Object.hasOwn(sources, next) || next === source) return false
      source = next
      this.select(this.current.route.tab)
      return true
    },
    open(route) {
      if (route.source != null && route.source !== source) return false
      if (stack.length > 32) stack.splice(1, 1)
      stack.push(frame({ ...route, source }))
      return true
    },
    select(tab) { stack.splice(0, stack.length, root(tab)) },
    back() {
      if (this.nested) stack.pop()
      else if (this.current.route.tab !== 'comps') this.select('comps')
      else return false
      return true
    },
    save() { return { source, roots, tab: stack[0].route.tab, trail: stack.slice(1) } },
  }
}
