import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boardCells,
  key,
  rank,
  partition,
  periods,
  changes,
  chinese,
  copyValue,
} from './model.js'

test('来源和长标识均参与阵容匹配', () => {
  const id = '69700448181678277130011942667'
  assert.notEqual(key({ source: 'op', id }), key({ source: 'meta', id }))
  assert.notEqual(
    key({ source: 'op', id }),
    key({ source: 'op', id: id.slice(0, -1) + '8' }),
  )
})
test('评级与统计排序各自独立；边界值不折叠，不修改原序', () => {
  const a = { grade: '强势', stats: { avg: 3, pick: 0.01 } },
    b = { grade: '顶尖', stats: { avg: 4, pick: 0.009 } },
    c = { grade: '稳健', stats: {} }
  const rows = [a, b, c]
  assert.deepEqual(rank(rows), [b, a, c])
  assert.deepEqual(rank(rows, 'avg'), rows)
  assert.deepEqual(rank(rows, 'pick'), [a, b, c])
  assert.deepEqual(partition(rows), { regular: [a, c], rare: [b] })
  assert.deepEqual(rows, [a, b, c])
})
test('重复棋子按份数比较，不丢失换入换出', () => {
  assert.deepEqual(changes(['甲', '甲', '乙'], ['甲', '乙', '丙', '丁']), {
    out: ['甲'],
    into: ['丙', '丁'],
  })
})
test('时间窗和日点隔离，拒绝混合记录，不加总', () => {
  const day = { day: '2026-12-30' },
    x = { window: 24 },
    y = { window: 72 }
  assert.deepEqual(
    periods([x, day, y, { ...x, ...day }, { window: 0 }, { day: '标识' }]),
    { days: [day], windows: [y, x] },
  )
})
test('拦截原始标识、英文及无效阵容码', () => {
  for (const text of [
    '英雄ＴＦＴ',
    '阵容_19',
    '英文TFT',
    '棋子123456789',
    '123',
  ])
    assert.equal(chinese(text), '')
  assert.equal(chinese('快速升八。'), '快速升八。')
  assert.equal(copyValue({ code: 'TFT_123' }, ['甲', '乙']), '甲、乙')
  const code = '0244940542042442e42f430441442000TFTSet19'
  assert.equal(copyValue({ code, source: 'op' }, []), code)
  assert.equal(copyValue({ code, source: 'meta' }, ['甲']), '甲')
  assert.equal(copyValue({ code }, ['乙']), '乙')
})

test('同名副本仅用逐格装备，缺证或重叠不拼盘', () => {
  const catalogs = { champions: new Set([1]), items: new Set([2, 3]) }
  const a = { unit: 1, cell: 1, items: [2, 2] },
    b = { unit: 1, cell: 28, items: [3] }
  const cells = boardCells([b, a], catalogs)
  assert.equal(cells.length, 28)
  assert.deepEqual(cells[0], a)
  assert.deepEqual(cells[27], b)
  assert.equal(cells[1], null)
  for (const invalid of [
    [],
    [a, a],
    [{ ...a, items: undefined }],
    [{ ...a, cell: 0 }],
    [{ ...a, items: [4] }],
    [{ ...a, unit: 2 }],
  ])
    assert.equal(boardCells(invalid, catalogs), null)
})
