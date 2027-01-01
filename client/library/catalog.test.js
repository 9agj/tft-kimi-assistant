import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches, snapshot } from '../shell/state.js'

test('分站后同名英雄的出装、装备统计和强化不跨榜回填', () => {
  const { meta, op } = snapshot({
    schema: 5,
    set: 19,
    patch: '19.1',
    generatedAt: '2027-01-01T00:00:00Z',
    comps: ['meta', 'op'].map((source, i) => ({ source, id: String(i + 1), name: '测试', units: [] })),
    champions: [
      { source: 'meta', id: '3', name: '测试甲' },
      { source: 'op', id: '4', name: '测试甲', builds: [{ items: ['6'] }] },
    ],
    items: [
      { source: 'meta', id: '5', name: '测试乙' },
      { source: 'op', id: '6', name: '测试乙', users: ['4'], stats: { count: 25 } },
    ],
    augments: [{ source: 'op', id: '7', name: '测试丙' }],
    traits: [],
  })
  assert.deepEqual(meta.augments, [])
  assert.equal(meta.champions[0].builds, undefined)
  assert.equal(meta.items[0].stats, undefined)
  assert.equal(catalog(meta).maps.items.has('6'), false)
  assert.deepEqual(catalog(op).users(op.items[0]), op.champions)
})
import { catalog, list, stages } from './catalog.js'

const sword = { id: '1', name: '暴风大剑', category: '散件', components: [] }
const edge = {
  id: '2',
  name: '无尽之刃',
  category: '核心',
  components: ['1', '3'],
  stats: { count: 3, avg: 4 },
}
const data = {
  items: [
    sword,
    edge,
    { id: '3', name: '拳套', components: [] },
    { id: '4', name: '光明版无尽之刃', category: '光明', components: [], stats: { count: 9, avg: 5 } },
    { id: '5', name: '锐利之刃', components: ['1', '1'] },
  ],
  traits: [{ id: '6', name: '编舞师' }],
  champions: [
    {
      id: '7',
      name: '阿狸',
      cost: 4,
      traits: ['6'],
      builds: [
        { items: ['2'], count: 10 },
        { items: ['1', '2'], count: 6 },
      ],
    },
    { id: '8', name: '砂槌', traits: [], cost: 0, special: true },
  ],
  augments: [
    { id: '9', name: '盲盒', stages: [], grade: '进阶' },
    { id: '10', name: '盲盒', stages: [3], grade: '稳健' },
  ],
}
const index = catalog(data)
const search = (tab, state) =>
  list({ data, state, route: { tab }, match: (x) => matches(x, state.q) }, index).map((x) => x.name)

test('先找普通版，拼音全拼、首字母可用，统计不回退', () => {
  for (const q of ['无尽', 'wujin', 'wjzr']) assert.equal(search('items', { q })[0], '无尽之刃')
  assert.deepEqual(
    search('items', {}),
    data.items.map((row) => row.name),
  )
  assert.equal(search('items', { category: '光明' })[0], '光明版无尽之刃')
})
test('反查保留重复材料，常用英雄不累计重叠样本', () => {
  assert.deepEqual(
    index.results(sword).map((x) => x.other[0].name),
    ['拳套', '暴风大剑'],
  )
  assert.deepEqual(index.users(edge), [])
  assert.deepEqual(index.users({ ...edge, users: ['8', '7'] }), [data.champions[1], data.champions[0]])
  const other = catalog({ ...data, champions: [] })
  assert.deepEqual(other.users({ ...edge, users: ['7'] }), [])
})
test('羁绊与成员互查；特殊单位可直接查找或筛选', () => {
  assert.deepEqual(search('champions', { q: 'bws' }), ['阿狸'])
  assert.deepEqual(search('traits', { q: 'ali' }), ['编舞师'])
  assert.deepEqual(search('champions', { cost: '特殊单位' }), ['砂槌'])
  assert.deepEqual(search('champions', { q: '砂槌' }), ['砂槌'])
})
test('同名强化保留变体；没有证据不标阶段', () => {
  assert.equal(index.variants.get('盲盒').length, 2)
  assert.deepEqual(stages(data.augments[0]), [])
  assert.equal(search('augments', { stage: '3-2' }).length, 1)
})
