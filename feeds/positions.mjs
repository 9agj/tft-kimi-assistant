import assert from 'node:assert/strict'
import {positive} from './sources.mjs'

export function checkPositions(units,positions) {
  const available=units.slice(), occupied=new Set()
  for (const {cell,unit} of positions) {
    const i=available.indexOf(unit)
    assert(i>=0 && positive(cell) && cell<=28 && !occupied.has(cell),'站位越界、格子冲突或棋子副本超额')
    available.splice(i,1)
    occupied.add(cell)
  }
  return positions
}

// 页面实际输出了桌面、移动两套棋盘，逐个格子交叉验证，不从列表或出装推荐填充。
export function renderedBoard(html,p) {
  const section=html.replace(/<script[\s\S]*?<\/script>/g,'').split('>站位</h4>')[1]?.split('</section>')[0]??''
  const cells=section.split(/<span class="shrink-0"><svg|<div data-slot="tft-avatar"/).slice(1)
  if(p.available===false && p.reason==='source_unavailable') {
    assert(!cells.some(x=>x.includes('/meta-trends/champion/')),'未披露标记与棋盘冲突')
    return []
  }
  assert(p.available===true && p.scope==='global_unit_positions_deck_independent' && p.rows===4 && p.columns===7 && p.displayRowOrder==='front_to_back' && p.units.length,'全球站位口径异常')
  assert(cells.length===56,'站位页面结构变化')
  const keys=cells.map(x=>x.match(/\/meta-trends\/champion\/([^?"/]+)/)?.[1]??null)
  assert.deepEqual(keys.slice(0,28),keys.slice(28),'两套棋盘不一致')
  assert(!section.includes('/tft-item/') && !section.includes('/meta-trends/item/'),'棋盘出现独立装备，需核查')
  const expected=Array(28).fill(null)
  for(const {unit,cell} of p.units) {
    assert(Number.isInteger(cell) && cell>=0 && cell<28 && expected[cell]===null,'格子错位')
    expected[cell]=unit.key
  }
  if(keys.every(x=>x===null) && section.includes('aria-hidden="true"')) return []
  assert.deepEqual(keys.slice(0,28),expected,'详情字段与页面格子不一致')
  return expected
}
export function globalBoard(units,p,hero,rendered) {
  if(!rendered.length) return []
  const byCell=new Map(p.units.map(u=>[u.cell,u]))
  return checkPositions(units,rendered.flatMap((key,i)=>key?[{unit:hero(key),cell:i+1,items:[],rawCell:byCell.get(i).cell,rawUnit:key,rawItems:[],displayOrder:byCell.get(i).displayOrder}]:[]))
}
export function distributions(keys,units,data) {
  return [...new Set(keys)].flatMap(key=>{
    const cells=(data[key]?.positions??[]).map(({cell,count})=>{
      const rawCell=Number(/^cell_([1-9]\d*)$/.exec(cell)?.[1])
      assert(positive(rawCell) && rawCell<=28 && positive(count),'聚类站位频次无效')
      return {rawCell,count}
    })
    assert(new Set(cells.map(x=>x.rawCell)).size===cells.length,'聚类站位重复记录')
    return cells.length?[{unit:units[keys.indexOf(key)],cells}]:[]
  })
}
