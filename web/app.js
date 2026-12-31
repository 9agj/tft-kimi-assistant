import { pages, names, indexData, copyText, patch } from './model.js'
import { createViews, esc } from './views.js'
const $ = (s) => document.querySelector(s),
  main = $('#main'),
  dialog = $('dialog'),
  sheet = $('#sheet'),
  native = window.Kimi
const favorites = new Set(),
  filters = {},
  stack = []
const storage = 'kimi.saved.4'
try {
  for (const k of JSON.parse(localStorage.getItem(storage) || '[]'))
    favorites.add(k)
} catch {}
let data,
  idx,
  views,
  page = 'comps',
  dispose,
  generation = 0,
  syncing = false,
  timer
const current = () => stack[stack.length - 1]
const state = () =>
  (filters[page] ??= page === 'comps' ? { source: data.comps[0].source } : {})
function notify(text) {
  const notice = $('#notice')
  ;(dialog.open ? dialog : document.body).append(notice)
  notice.textContent = text
  clearTimeout(timer)
  timer = setTimeout(() => (notice.textContent = ''), 3200)
}
function settings() {
  let info = {},
    version = '网页版',
    overlay = false,
    notice = false
  try {
    if (native) {
      info = JSON.parse(native.getDataStatus())
      version = patch(native.getVersion())
      overlay = native.hasOverlayPermission()
      notice = native.hasNotificationPermission()
    }
  } catch {}
  const action = (method, text) =>
    `<button data-native="${method}">${text}</button>`
  return `<section class="panel"><h3>本地数据</h3>${
    data
      ? `<p>第 ${Number(data.set)} 赛季 · 补丁 ${patch(data.patch)}<br>${new Date(data.generatedAt).toLocaleString('zh-CN', { hour12: false })}<br>${['内置资料', '离线缓存'].includes(info.origin) ? info.origin : '本地快照'}</p>${Object.entries(
          names,
        )
          .map(
            ([s, n]) =>
              `<p>${n} · ${data.comps.filter((r) => r.source === s).length} 套</p>`,
          )
          .join('')}`
      : '请重新读取本地资料。'
  }<button class="primary" data-sync ${syncing || info.syncing ? 'disabled' : ''}>${syncing || info.syncing ? '同步中…' : '检查并同步数据'}</button></section>
 <section class="panel"><h3>悬浮攻略</h3><div class="wrap">${action('requestOverlayPermission', overlay ? '悬浮窗已授权' : '授权悬浮窗')}${action('requestNotificationPermission', notice ? '通知已授权' : '授权通知')}${action('closeOverlay', '关闭悬浮窗')}</div></section>
 <section class="panel"><h3>版本与反馈 · ${esc(version)}</h3><div class="wrap">${action('checkUpdate', '检查更新')}${action('openFeedback', '问题反馈')}${native ? action('minimize', '最小化') + action('exit', '退出应用') : ''}</div></section>`
}
function show() {
  const frame = current()
  if (!frame) {
    dialog.close()
    return
  }
  const { t, id, tab } = frame,
    r = idx?.[t]?.[id]
  sheet.innerHTML =
    `<div class="bar"><button data-back>${stack.length > 1 ? '返回' : '关闭'}</button><h2 id="title">${r ? esc(r.name) : '设置与数据更新'}</h2></div>` +
    (t === 'settings'
      ? settings()
      : t === 'comps'
        ? views.comp(r, tab)
        : views.catalog(t, r))
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = frame.scroll || 0
}
function open(t, id) {
  if (current()) current().scroll = dialog.scrollTop
  stack.push({ t, id, tab: '概览' })
  show()
}
function close() {
  stack.length = 0
  dialog.close()
}
function results() {
  if (idx && page !== 'solver')
    $('#results').innerHTML = views.listing(page, state())
}
async function render(next = page, comp) {
  const token = ++generation
  dispose?.()
  dispose = null
  page = next
  close()
  window.scrollTo(0, 0)
  $('nav').innerHTML = Object.entries(pages)
    .map(
      ([k, n]) =>
        `<button data-page="${k}" ${k === page ? 'aria-current="page"' : ''}>${n}</button>`,
    )
    .join('')
  if (page !== 'solver') {
    main.innerHTML = `<div class="tools">${views.filters(page, state())}</div><div id="results"></div>`
    results()
    return
  }
  main.innerHTML = '<div id="solver">正在打开本地求解器…</div>'
  try {
    const { mountSolver } = await import('./guide/solver.js')
    if (token !== generation) return
    const cleanup = mountSolver($('#solver'), data, {
      source: comp?.source || filters.comps?.source || data.comps[0].source,
      comp: comp?.id,
      onOpenComp: (source, id) => {
        const k =
          typeof source === 'object'
            ? `${source.source}:${source.id}`
            : id
              ? `${source}:${id}`
              : source
        if (idx.comps[k]) open('comps', k)
      },
    })
    if (typeof cleanup === 'function') dispose = cleanup
  } catch {
    if (token === generation)
      main.innerHTML =
        '<p>求解器载入失败，请检查本地资源。</p><button data-page="solver">重新读取</button>'
  }
}
async function load() {
  try {
    const response = await fetch('./snapshot.json', { cache: 'no-store' })
    if (!response.ok) throw Error()
    const next = await response.json(),
      index = indexData(next)
    data = next
    idx = index
    views = createViews(data, idx, favorites)
    $('#patch').textContent = `第 ${data.set} 赛季 · ${patch(data.patch)}`
    await render()
  } catch {
    main.innerHTML =
      '<section class="panel"><h2>本地资料读取失败</h2><p>请重试，或在设置中同步完整资料。</p><button data-retry>重新读取</button></section>'
  }
}
function sync() {
  if (!native) {
    location.reload()
    return
  }
  syncing = true
  show()
  try {
    native.syncData()
  } catch {
    syncing = false
    show()
    notify('无法同步，已保留本地资料')
  }
}
window.addEventListener('kimi-sync-finished', ({ detail }) => {
  syncing = false
  if (detail?.ok && detail.changed) {
    location.reload()
    return
  }
  if (current()?.t === 'settings') show()
  notify(detail?.ok ? '当前数据已是最新' : '同步失败，已保留本地资料')
})
window.addEventListener('kimi-permissions', () => {
  if (current()?.t === 'settings') show()
})
window.kimiBack = () => {
  if (dialog.open) {
    stack.pop()
    show()
    return true
  }
  if (page !== 'comps') {
    render('comps')
    return true
  }
  if (data && state().q) {
    state().q = ''
    render()
    return true
  }
  return false
}
dialog.oncancel = (e) => {
  e.preventDefault()
  window.kimiBack()
}
document.addEventListener('input', (e) => {
  if (e.target.matches('.search input') && !e.isComposing) {
    state().q = e.target.value
    results()
  }
})
document.addEventListener('change', (e) => {
  const k = e.target.dataset.filter
  if (k) {
    state()[k] = e.target.value
    results()
  }
})
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button')
  if (!b || b.closest('#solver')) return
  const d = b.dataset
  if (b.id === 'settings') return open('settings')
  if ('retry' in d) return load()
  if ('back' in d) return window.kimiBack()
  if ('sync' in d) return sync()
  if (d.native) {
    try {
      if (!native) throw Error()
      native[d.native]()
    } catch {
      notify('请在手机应用中使用此功能')
    }
    return
  }
  if (d.page) return render(d.page)
  if (d.open) return open(...d.open.split('/'))
  if (d.tab) {
    current().tab = d.tab
    current().scroll = 0
    show()
    return
  }
  if ('reset' in d) {
    const source = state().source
    filters[page] = source ? { source } : {}
    return render()
  }
  if (d.toggle) {
    state()[d.toggle] = !state()[d.toggle]
    b.setAttribute('aria-pressed', state()[d.toggle])
    results()
  }
  if (d.fav) {
    if (favorites.has(d.fav)) favorites.delete(d.fav)
    else favorites.add(d.fav)
    try {
      localStorage.setItem(storage, JSON.stringify([...favorites]))
    } catch {
      notify('仅在本次使用期间保存收藏')
    }
    for (const button of document.querySelectorAll(`[data-fav="${d.fav}"]`)) {
      button.setAttribute('aria-pressed', favorites.has(d.fav))
      button.textContent = favorites.has(d.fav) ? '取消收藏' : '收藏'
    }
    if (page === 'comps' && state().favorites) results()
  }
  if (d.copy) {
    const r = idx.comps[d.copy],
      text = copyText(r, idx.champions)
    try {
      if (native) native.copyText(text)
      else await navigator.clipboard.writeText(text)
      notify(r.code ? '阵容码已复制' : '已复制英雄名单')
    } catch {
      notify('复制失败，请允许访问剪贴板后重试')
    }
  }
  if (d.solve) return render('solver', idx.comps[d.solve])
  if (d.overlay) {
    const r = idx.comps[d.overlay]
    if (!native) return render('solver', r)
    try {
      native.openOverlay(r.id, r.name, r.source)
    } catch {
      notify('无法打开悬浮窗，请检查授权')
    }
  }
})
load()
