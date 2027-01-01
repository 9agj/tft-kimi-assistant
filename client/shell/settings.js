import { el } from './ui.js'
import { sources, patchText } from './state.js'

export function settings({ data, sites, bridge, toast, sync, pending, reload }) {
  function read(method, fallback) {
    try { return bridge[method]() } catch { return fallback }
  }
  let info
  try { info = JSON.parse(read('getDataStatus', '{}')) } catch { info = {} }
  const version = String(read('getVersion', ''))
  const busy = pending || info?.syncing === true
  const button = (label, onclick, disabled = false, type = '') => el('button', { class: 'km-action ' + type, onclick, disabled }, label)
  const invoke = method => () => {
    try { bridge[method]() } catch { toast('应用暂时无法执行此操作，请稍后重试') }
  }
  const permission = (name, method) => {
    const granted = read(`has${method}Permission`, false)
    return button(name + (granted ? '已授权' : '授权'), invoke(`request${method}Permission`), granted)
  }
  const section = (title, ...body) => el('section', {}, el('h2', {}, title), ...body)
  const actions = (...buttons) => el('div', { class: 'km-actions' }, buttons)
  const origin = ['内置资料', '离线缓存'].includes(info?.origin) ? info.origin : '本地资料'
  const stamp = data && new Date(data.generatedAt).toLocaleString('zh-CN', { hour12: false })
  return el('div', { class: 'km-settings' },
    section('数据与同步', data ? [
      el('strong', {}, `第 ${data.set} 赛季　${patchText(data.patch)}`),
      el('p', {}, `${origin}生成于 ${stamp}`),
      el('div', { class: 'km-counts' }, Object.entries(sources).map(([key, label]) => el('div', {}, el('p', {}, label),
        el('b', {}, sites[key].comps.length), '套'))),
    ] : el('p', {}, '本地资料不可用，请重新读取或联网同步。'),
    actions(bridge && button(busy ? '正在同步…' : '检查并同步数据', sync, busy, 'km-primary'),
      (!data || !bridge) && button('重新读取', reload))),
    section('悬浮攻略', bridge ? actions(permission('悬浮窗', 'Overlay'), permission('通知', 'Notification'), button('关闭悬浮窗', invoke('closeOverlay')))
      : el('p', {}, '请在安卓应用中使用悬浮窗、数据同步和应用更新。')),
    section('基米助手' + (/^\d+(?:\.\d+){1,3}(?:\s*\(\d+\))?$/.test(version) ? '　' + version : bridge ? '' : '网页版'),
      bridge && actions(button('检查更新', invoke('checkUpdate')), button('问题反馈', invoke('openFeedback')),
        button('最小化', invoke('minimize')), button('退出应用', invoke('exit')))))
}
