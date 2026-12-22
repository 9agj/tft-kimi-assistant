// Run from frontend/: node --import tsx --test scripts/overlay-guide.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { carousel, swaps } from '../apps/react/src/overlayAdvice.ts'

test('仅单件可平替，保护核心、纹章及已拥有装备', () => {
  const slot = { pieces: ['无尽之刃', '轻语', '纹章'].map(id => ({ id, owned: false })), alternatives: [
    { buildName: ['轻语', '剑', '纹章'] }, { buildName: ['无尽之刃', '剑', '纹章'] },
    { buildName: ['无尽之刃', '轻语', '弓'] }, { buildName: ['弓', '剑', '纹章'] },
  ] }
  assert.deepEqual(swaps(slot, x => x), ['轻语 → 剑'])
  slot.pieces[1].owned = true
  assert.deepEqual(swaps(slot, x => x), [])
})

test('抢件预留副坦，只有超出全队用量才建议重铸', () => {
  const slots = ['ADCarry', 'APTank', 'ADTank'].map(unit => ({ primary: { unit }, pieces: [{ recipe: ['甲'] }] }))
  const hints = n => carousel(slots, new Map([['甲', n]]), x => x, x => x)
  assert.deepEqual(hints(1), ['前排 + 主C：甲'])
  assert.deepEqual(hints(3), ['副C或副坦仍可用：甲'])
  assert.match(hints(4)[0], /重铸：甲 ×1/)
})
import { gearPlan, lineupCode, newGame, progress, recommendations, tempo } from '../apps/react/src/overlayGuide.ts'

test('副本逐个抵扣，超购不抵扣其他棋子', () => {
  const bought = new Map([['a', 1], ['b', 4]])
  assert.deepEqual(progress(['a', 'b', 'a', 'c'], bought), { ready: 2, missing: ['a', 'c'] })
  assert.equal(bought.get('a'), 1)
})

test('Top3 保留同分顺序，按强化关联、已购、避开及恢复更新', () => {
  const state = newGame()
  const pool = ['a', 'b', 'c', 'd'].map(compId => ({ compId, units: [compId], traits: [`${compId}_1`] }))
  const ids = () => recommendations(pool, state, [{ associatedTraits: ['d'] }]).map(pick => pick.row.compId)
  assert.deepEqual(ids(), ['d', 'a', 'b'])
  state.bought.set('c', 2)
  assert.deepEqual(ids(), ['d', 'c', 'a'])
  state.excluded = new Set(['a', 'b', 'c', 'd'])
  assert.deepEqual(ids(), [])
  state.excluded.clear()
  assert.deepEqual(ids(), ['d', 'c', 'a'])
  assert.equal(tempo({ levelling: 'lvl 6' }), '6 人口 D 牌')
  assert.equal(tempo({}), '节奏暂缺')
})

test('相同散件需两份，同英雄备选不叠算，标记已有只抵扣该阵容该副本', () => {
  const state = newGame()
  const builds = [0, 0, 1].map(unitOrdinal => ({ unit: 'a', unitOrdinal, buildName: ['item'] }))
  const plan = (id = 'one') => gearPlan(id, builds, { item: { composition: ['part', 'part'] } }, state)
  state.parts.set('part', 1)
  assert.deepEqual(plan().missing, [{ id: 'part', count: 3 }])
  assert.equal(plan().slots[0].pieces[0].craftable, false)
  state.parts.set('part', 2)
  assert.equal(plan().slots[0].pieces[0].craftable, true)
  state.equipped.add(plan().slots[0].pieces[0].key)
  assert.deepEqual(plan().missing, [])
  assert.equal(plan().slots[1].pieces[0].owned, false)
  assert.deepEqual(plan('two').missing, [{ id: 'part', count: 2 }])
})

test('名单缺失、未知格式不生成可导入码', () => {
  assert.equal(lineupCode(['a', 'b'], { a: { code: '012' } }), '')
  assert.equal(lineupCode(['a'], { a: { code: 'Vz' } }), '')
  assert.equal(lineupCode(['a', 'a'], { a: { code: 'abc' } }), `02abc${'0'.repeat(27)}TFTSet19`)
})
