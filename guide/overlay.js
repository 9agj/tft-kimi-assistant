import {mountSolver} from './solver.js'
const root = document.querySelector('#guide')
const params = new URLSearchParams(location.search)
try {
  const response = await fetch('./snapshot.json',{cache:'no-store'})
  if (!response.ok) throw Error()
  const data = await response.json()
  if (data.schema !== 4 || !data.comps.length) throw Error()
  mountSolver(root,data,{source:params.get('source'),comp:params.get('comp'),overlay:true})
} catch {
  root.textContent = '无法读取攻略，请从主界面重新同步数据。'
  const retry = document.createElement('button')
  retry.textContent = '重试'
  retry.onclick = () => location.reload()
  root.append(retry)
}
