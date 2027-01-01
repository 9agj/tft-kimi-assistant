import './shell.css'
import { el } from './ui.js'
import { favoriteKey, matches, navigation, snapshot, sources, tabs } from './state.js'
import { settings } from './settings.js'
import { render as lineups } from '../lineups/index.js'
import { render as library } from '../library/index.js'
import { render as solver } from '../guide/index.js'

const bridge = window.Kimi
const savedKey = 'kimi.saved.4'
const sessionKey = 'kimi.route.5'
function stored(read) {
  try { return JSON.parse(read()) } catch { return null }
}
const prior = stored(() => localStorage.getItem(savedKey))
const stars = new Set(Array.isArray(prior) ? prior.filter(v => /^(meta|op):\d+$/.test(v)) : [])
const nav = navigation(stored(() => sessionStorage.getItem(sessionKey)))
history.scrollRestoration = 'manual'
let sites, data, controller, timer, syncTimer, pending = false
const app = document.getElementById('app')
const header = el('header', { class: 'km-head' })
const main = el('main', { class: 'km-body' })
const dock = el('nav', { class: 'km-dock', 'aria-label': '主导航' })
const notice = el('div', { role: 'status', class: 'km-toast' })
app.replaceChildren(header, main, dock, notice)
function toast(message) {
  notice.textContent = message
  clearTimeout(timer)
  timer = setTimeout(() => notice.textContent = '', 3000)
}
function remember() {
  if (data) nav.current.y = window.scrollY
  try { sessionStorage.setItem(sessionKey, JSON.stringify(nav.save())) } catch { /* 会话存储不可用时保留内存状态 */ }
}
window.addEventListener('pagehide', remember)
function go(route) {
  remember()
  if (!nav.open(route)) return toast('请先返回列表切换榜单')
  draw()
}
function switchSite(source) {
  remember()
  if (!nav.switchSite(source)) return
  data = sites[source]
  draw()
  remember()
}
function back() {
  remember()
  if (!nav.back()) return false
  draw()
  return true
}
window.kimiBack = back
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) back()
})
function select(tab) {
  remember()
  if (!nav.nested && nav.current.route.tab === tab) nav.current.y = 0
  nav.select(tab)
  draw()
}
function toggleFavorite(row) {
  const key = favoriteKey(row)
  if (stars.has(key)) stars.delete(key)
  else stars.add(key)
  try {
    localStorage.setItem(savedKey, JSON.stringify([...stars]))
    toast(stars.has(key) ? '已收藏阵容' : '已取消收藏')
  } catch { toast('存储不可用，收藏仅本次有效') }
  refresh()
}
async function copy(text) {
  if (!text) return toast('没有可复制的内容')
  try {
    if (bridge) bridge.copyText(text)
    else await navigator.clipboard.writeText(text)
    toast('已复制')
  } catch { toast('复制失败，请检查剪贴板权限') }
}
function overlay(row) {
  if (!bridge) return toast('请在安卓应用中打开悬浮攻略')
  try { bridge.openOverlay(row.id, row.name, row.source) }
  catch { toast('未能打开悬浮攻略，请检查悬浮窗权限') }
}
function status() { return stored(() => bridge.getDataStatus()) }
function updateSettings() {
  if (nav.current.route.tab === 'settings') refresh()
}
function checkSync() {
  pending = status()?.syncing === true
  if (pending) syncTimer = setTimeout(checkSync, 15000)
  else toast('请核对本地资料时间，确认同步结果')
  updateSettings()
}
function sync() {
  if (pending) return
  pending = true
  updateSettings()
  try {
    syncTimer = setTimeout(checkSync, 150000)
    bridge.syncData()
  } catch {
    clearTimeout(syncTimer)
    pending = false
    updateSettings()
    toast('同步未启动，请稍后重试')
  }
}
window.addEventListener('kimi-permissions', updateSettings)
window.addEventListener('kimi-sync-finished', ({ detail }) => {
  pending = false
  clearTimeout(syncTimer)
  if (detail?.ok && detail.changed) remember()
  updateSettings()
  toast(detail?.ok ? detail.changed ? '已同步，正在载入新资料' : '数据已是最新' : data ? '同步失败，仍可查阅本地资料' : '同步失败，请检查网络后重试')
})

const query = el('input', { type: 'search', enterkeyhint: 'search', maxlength: 80, autocomplete: 'off', 'aria-label': '搜索', placeholder: '中文或拼音' })
function search() {
  if (nav.current.state.q === query.value) return
  nav.current.state.q = query.value
  refresh(true)
}
query.addEventListener('input', event => { if (!event.isComposing) search() })
query.addEventListener('compositionend', search)
query.addEventListener('keydown', event => { if (!event.isComposing && event.key === 'Enter') query.blur() })
const searchBar = el('label', { class: 'km-search' }, el('span', {}, '搜索'), query)
const offline = el('span', { class: 'km-offline' }, '离线')
function connection() {
  offline.hidden = navigator.onLine
  searchBar.firstChild.hidden = !navigator.onLine
}
window.addEventListener('online', connection)
window.addEventListener('offline', connection)
connection()
function draw() {
  const { route, state, y } = nav.current
  const { tab, id } = route
  const row = id && data?.[tab]?.find(r => r.id === id && (tab !== 'comps' || r.source === route.source))
  const title = tab === 'settings' ? '设置' : route.title || row?.name || tabs[tab]
  query.value = state.q
  header.replaceChildren()
  if (nav.nested) header.append(el('button', { 'aria-label': '返回', onclick: back }, '返回'), el('h1', {}, title, tab !== 'settings' && el('small', {}, sources[nav.source])))
  else if (data) header.append(el('div', { class: 'km-sites', role: 'group', 'aria-label': '选择榜单' },
    Object.entries(sources).map(([key, label]) => el('button', { 'data-source': key, 'aria-pressed': key === nav.source, onclick: () => switchSite(key) }, label))))
  else header.append(el('h1', {}, '基米助手'))
  if (data && !id && !route.title && tab !== 'settings' && tab !== 'solver') header.append(searchBar)
  header.append(offline)
  if (tab !== 'settings') header.append(el('button', { 'aria-label': '设置', onclick: () => go({ tab: 'settings' }) }, '设置'))
  dock.hidden = nav.nested || !data
  dock.replaceChildren(...Object.entries(tabs).map(([key, name]) => el('button', {
    'aria-current': key === tab ? 'page' : null, onclick: () => select(key),
  }, name)))
  app.classList.toggle('km-root', !dock.hidden)
  content()
  window.scrollTo(0, y)
}
function refresh(resetScroll = false) {
  const y = resetScroll ? 0 : window.scrollY
  if (query.value !== nav.current.state.q) query.value = nav.current.state.q
  content()
  window.scrollTo(0, y)
}
function errorPanel(title, text, label, action) {
  return el('section', { class: 'km-error', role: 'alert' }, el('h2', {}, title), el('p', {}, text), el('button', { class: 'km-action km-primary', onclick: action }, label))
}
function content() {
  const { route, state } = nav.current
  const ctx = { data, source: nav.source, route, state, go, back, refresh, toast, copy, overlay, toggleFavorite,
    isFavorite: row => stars.has(favoriteKey(row)), match: (values, q = state.q) => matches(values, q) }
  try {
    if (route.tab === 'settings') main.replaceChildren(settings({ bridge, data, sites, sync, pending, toast, reload: load }))
    else if (!data) main.replaceChildren(controller ? el('p', { role: 'status' }, '正在读取本地资料…') :
      errorPanel('暂时无法读取本地资料', '请重试，或打开设置同步完整资料。', '重新读取', load))
    else {
      const render = route.tab === 'comps' ? lineups : route.tab === 'solver' ? solver : library
      main.replaceChildren(render(ctx))
    }
  } catch (error) {
    console.error(error)
    main.replaceChildren(errorPanel('无法显示此页', '资料可能已更新，请返回阵容重新选择。', '返回阵容', () => select('comps')))
  }
}
async function load() {
  controller?.abort()
  const request = controller = new AbortController()
  const timeout = setTimeout(() => request.abort(), 15000)
  if (!data) draw()
  try {
    const res = await fetch('./snapshot.json', { cache: 'no-store', signal: request.signal })
    if (!res.ok) throw Error('无法读取资料')
    const value = await res.json()
    if (controller !== request) return
    sites = snapshot(value)
    data = sites[nav.source]
  } catch {
    if (controller !== request) return
    if (data) toast('读取失败，保留当前资料')
  } finally { clearTimeout(timeout) }
  controller = null
  draw()
}
load()
