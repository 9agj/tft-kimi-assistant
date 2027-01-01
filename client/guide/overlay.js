import {snapshot} from '../shell/state.js'
import {el} from '../shell/ui.js'
import {render} from './index.js'

const app = document.querySelector('#app')
document.body.classList.add('guide-overlay')
async function open() {
  const params = new URLSearchParams(location.search)
  const id = params.get('comp') || ''
  const source = params.get('source') || 'meta'
  const request = new AbortController()
  const timer = setTimeout(() => request.abort(),12000)
  app.textContent='正在读取本地攻略…'
  try {
    if (!/^\d*$/.test(id) || !['meta','op'].includes(source)) throw Error('route')
    const res = await fetch('./snapshot.json',{cache:'no-store',signal:request.signal})
    if (!res.ok) throw Error('snapshot')
    const value = await res.json()
    app.replaceChildren(render({data:snapshot(value)[source],source,state:{},route:{id,source},overlayMode:true}))
  } catch {
    app.replaceChildren('攻略读取失败，请返回主界面检查数据。',el('button',{onclick:open},'重试'))
  } finally { clearTimeout(timer) }
}
open()
