import test from 'node:test'
import assert from 'node:assert/strict'
import {boardRows,mark,choose,readGame,slotId,visibleRows} from './engine.js'

const data = {
  champions:[{id:'a'}],items:[{id:'p',category:'散件'}],
  augments:['u','v','w','s'].map(id => ({id}))
}
const pool = ['3','1','2'].map(id => ({id}))

test('站位无证留空，有格号只显示关联装备，不补齐副本',() => {
  const comp={units:['a','a'],builds:[{unit:'a',items:['x']}],positions:[]}
  assert.equal(boardRows(comp).size,0)
  comp.positions=[{unit:'a',cell:28,items:[]},{unit:'a',cell:3,items:['y','y']}]
  const rows=boardRows(comp)
  assert.deepEqual(rows.get(28).items,[])
  assert.deepEqual(rows.get(3).items,['y','y'])
  const slots = new Set(['meta','op'].flatMap(source => [0,1].map(i => slotId(source,'1',rows.get(3),i))))
  assert.equal(slots.size,4)
  comp.positions[0].cell=3
  assert.equal(boardRows(comp).size,0)
})
test('保留站点原序，置顶仅为快捷入口；避同行解除锁阵',() => {
  const g = readGame({},data,pool)
  mark(g,'lock','1');mark(g,'pin','2');mark(g,'avoid','1')
  assert.equal(g.lock,'');assert.equal(g.pin,'2');assert.deepEqual(visibleRows(pool,g),[pool[0],pool[2]])
  mark(g,'lock','1');assert.deepEqual(visibleRows(pool,g),pool)
})
test('强化双三槽排重，已满拒绝覆盖',() => {
  const g = readGame({taken:['u','u','v'],offered:['u','w','s'],bag:{p:-2},roster:{a:900}},data,[])
  assert.deepEqual(g.offered,['','w','s']);assert.equal(g.bag.p,undefined);assert.equal(g.roster.a,undefined)
  assert.equal(choose(g,'w'),true);assert.deepEqual(g.offered,['','','']);assert.deepEqual(g.taken,['u','w','v'])
  g.offered[0]='s';assert.equal(choose(g,'s'),false)
})
