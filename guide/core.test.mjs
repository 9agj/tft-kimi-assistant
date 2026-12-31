import test from 'node:test'
import assert from 'node:assert/strict'
import {newRound,tally,consume,gear,recommend,toggle,take,solveSlot,synergies,operations} from './core.js'
const champions = ['1','2','3','4'].map((id,i)=>({id,traits:[i===2?'6':'5'],cost:i+1,special:i===3}))
const items=[{id:'7',components:[]},{id:'8',components:['7','7'],name:'甲'},{id:'9',components:[],trait:'5',name:'纹章'},{id:'10',components:['7','7'],name:'乙'}]
const byId = rows => new Map(rows.map(r=>[r.id,r]))
const base={units:['1','1','3'],traits:['5'],builds:[{unit:'1',items:['8']},{unit:'1',items:['10']}],source:'meta',id:'1'}
const data={champions,items,traits:[{id:'5',thresholds:[2,3]},{id:'6',thresholds:[2]}],comps:[base,{...base,id:'2',traits:[],units:['2']},{...base,source:'op'}]}
test('重复棋子逐一抵扣，不拿多余副本填其他位置',()=>{
  assert.deepEqual(consume(base.units,tally(['1','1','1'])),{matched:2,missing:['3'],left:{1:1}})
})
test('同件配方、单换与备选不叠算',()=>{
  const r=newRound();r.parts[7]=1
  const p=gear(base,byId(items),r)
  assert.deepEqual(p.missing,['7']);assert.equal(p.slots[0].pieces[0].can,false)
  assert.deepEqual(p.slots[0].pieces[0].swaps,['10'])
  r.parts[7]=2;assert.equal(gear(base,byId(items),r).slots[0].pieces[0].can,true)
})
test('装备标记按榜单、阵容、副本隔离',()=>{
  const r=newRound(), first=gear(base,byId(items),r).slots[0].pieces[0]
  r.equipped.push(first.key)
  assert.equal(gear(base,byId(items),r).missing.length,0)
  for(const c of data.comps.slice(1)) assert.equal(gear(c,byId(items),r).missing.length,2)
  assert.equal(gear({...base,builds:[{...base.builds[0],unitOrdinal:2}]},byId(items),r).missing.length,2)
})
test('保护核心和纹章',()=>{
  for(const id of ['8','9']) {
    const p=gear({...base,builds:[{unit:'1',items:[id]},base.builds[1]]},byId(items.map(x=>x.id==='8'?{...x,name:'无尽之刃'}:x)),newRound())
    assert.deepEqual(p.slots[0].pieces[0].swaps,[])
  }
})
test('分榜同分稳定、纹章按种类、避同行解除锁不取消置顶',()=>{
  const r=newRound();assert.deepEqual(recommend(data,'meta',r).map(x=>x.comp.id),['1','2'])
  r.bought[2]=2;r.emblems[9]=3;r.parts[7]=1
  assert.deepEqual(recommend(data,'meta',r).map(x=>x.score),[4,3])
  for (const key of ['locked','pinned','excluded']) toggle(r,key,'1')
  assert.equal(r.locked,'');assert.equal(r.pinned,'1');assert.equal(recommend(data,'meta',r).length,1)
  toggle(r,'locked','1');assert.deepEqual(r.excluded,[])
})
test('强化选用清空候选，不重复、不越界',()=>{
  const r=newRound();r.choices=['1','2','3'];assert.ok(take(r,'2'));assert.deepEqual(r.choices,['','',''])
  r.choices[0]='2';assert.ok(!take(r,'2'));r.selected=['1','2','3'];r.choices[0]='4';assert.ok(!take(r,'4'))
})
test('纹章仅分配给不具备该羁绊的非特殊单位',()=>{
  const [r]=synergies(['1','1','3'],byId(champions),data.traits,byId(items),{9:2})
  assert.deepEqual(r.targets,['3']);assert.equal(r.total,2);assert.equal(r.next,3)
})
test('补位、满员单换、超员不求解',()=>{
  const r=newRound();r.bought[1]=3
  assert.equal(solveSlot(data,r,2).results[0].add.id,'2')
  r.bought[3]=1;assert.equal(solveSlot(data,r,2,'5').results[0].drop,'3')
  assert.equal(solveSlot(data,r,1).results.length,0)
})
test('运营只用已知过渡与追星名单',()=>{
  const c={early:[{level:4,units:['1']},{level:5,units:['2']}],stars:['1','2']}
  assert.equal(operations(c,{}).early,undefined)
  const p=operations(c,{2:9});assert.equal(p.early.level,5);assert.deepEqual(p.chase,['1'])
})
