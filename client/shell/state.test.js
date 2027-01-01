import test from 'node:test'
import assert from 'node:assert/strict'
import { favoriteKey, navigation, matches, patchText, snapshot } from './state.js'
import { pct, num } from './ui.js'

test('中文、全拼、首字母、全角和跨字段多词', () => {
  const text = ['海之歌·扎克', '阿狸', '女神之泪']
  for (const q of ['阿狸', 'ALI', 'ＡＬ', 'hzgzk', 'nvs', '女神 ali', '  ']) assert.ok(matches(text, q), q)
  assert.equal(matches(text, '扎克 阿木木'), false)
})
test('双源收藏、数值、补丁中文修订号', () => {
  assert.equal(favoriteKey({ source: 'meta', id: '90071992547409921' }), 'meta:90071992547409921')
  assert.equal(pct(0.123), '12.3%')
  assert.equal(num(null), '—')
  assert.equal(patchText('19.2b'), '19.2修订2')
})
test('跨页后会话重载，逐级保留搜索、筛选、滚动和底栏状态', () => {
  const n = navigation()
  n.switchSite('op')
  n.current.state.q = '阿狸'
  n.current.y = 720
  n.open({ tab: 'comps', id: '41', source: 'op' })
  n.current.y = 200
  n.open({ tab: 'items', id: '7' })
  const next = navigation(JSON.parse(JSON.stringify(n.save())))
  assert.equal(next.current.route.id, '7')
  assert.ok(next.back())
  assert.equal(next.current.y, 200)
  assert.ok(next.back())
  next.select('traits')
  assert.ok(next.back())
  assert.equal(next.current.y, 720)
  assert.deepEqual(next.current.state, { q: '阿狸', source: 'op' })
  assert.equal(next.back(), false)
})
test('切站保留独立搜索与筛选，不允许详情串站', () => {
  const n = navigation()
  Object.assign(n.current.state, { q: '扎克', compare: 'meta:11' })
  n.current.y = 328
  assert.ok(n.switchSite('op'))
  assert.deepEqual(n.current.state, { source:'op', q:'' })
  assert.equal(n.current.y, 0)
  assert.equal(n.open({ tab:'items', source:'meta', id:'1' }), false)
  n.open({ tab:'items', id:'1' })
  assert.equal(n.current.route.source, 'op')
  assert.equal(n.switchSite('meta'), false)
  n.back()
  n.switchSite('meta')
  assert.equal(n.current.state.compare, 'meta:11')
  assert.equal(n.current.y, 328)
})
test('严格分站：保留各站原序、允许本站强化缺失，拒绝无来源与重复标识', () => {
  const row = (source, id) => ({ source, id, name: '测试条目', units: [] })
  const value = { schema: 5, set: 19, patch: '19.2', generatedAt: '2027-01-01T00:00:00Z',
    comps: [row('meta','5'), row('op','3'), row('meta','1')], champions: [], items: [], traits: [], augments: [row('op','4')] }
  const { meta, op } = snapshot(value)
  assert.deepEqual(meta.comps.map(r => r.id), ['5','1'])
  assert.deepEqual(meta.augments, [])
  assert.deepEqual(op.augments, value.augments)
  assert.throws(() => snapshot({ ...value, traits: [row(undefined, '6')] }))
  assert.throws(() => snapshot({ ...value, items: [row('op', '1')] }))
})
test('拒绝旧版资料及残缺会话', () => {
  assert.throws(() => snapshot({ schema: 4 }))
  assert.equal(navigation({ tab: 'invalid', trail: [null] }).current.route.tab, 'comps')
})
