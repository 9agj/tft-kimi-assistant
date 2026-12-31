import test from 'node:test'
import assert from 'node:assert/strict'
import { matches, filterRows, key, low, patch, copyText } from './model.js'
test('中文、首拼和全拼', () => {
  for (const q of ['风', 'jf', 'ji feng']) assert.ok(matches('疾风', q))
})
test('阶段未披露不推测，保留同名变体', () => {
  const rows = [[], [2], [3]].map((stages) => ({
    name: '疾风',
    stages,
    rarity: '黄金',
    grade: '强势',
  }))
  assert.equal(filterRows(rows, { rarity: '黄金', grade: '强势' }).length, 3)
  assert.deepEqual(filterRows(rows, { stage: '2', q: 'jf' }), [rows[1]])
  assert.equal(filterRows(rows, { stage: '4' }).length, 0)
})
test('同号跨榜隔离、缺失登场不折叠', () => {
  const a = { id: '1', name: '甲', source: 'meta', stats: { pick: 0.001 } },
    b = { ...a, source: 'op', stats: {} }
  assert.notEqual(key(a), key(b))
  assert.ok(low(a))
  assert.ok(!low(b))
  assert.deepEqual(filterRows([a, b], { source: 'op' }), [b])
})
test('补丁后缀中文化，复制保留重复单位', () => {
  assert.doesNotMatch(patch('19.2b'), /[a-z]/i)
  assert.equal(copyText({ units: ['1', '1'] }, { 1: { name: '甲' } }), '甲、甲')
  assert.equal(copyText({ code: 'abc' }, {}), 'abc')
})
