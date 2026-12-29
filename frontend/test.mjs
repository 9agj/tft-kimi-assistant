import { test } from 'node:test'
import assert from 'node:assert/strict'
import { entries, load, reader } from './src/snapshot.js'
import { solve, lineup, grades, newGame, recommend, missing, matches } from './src/model.js'
import { specimen } from './specimen.mjs'

function serve(t, files) {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.match(url, /^\.\/data\//)
    const bytes = files.get(url.slice(7))
    return new Response(bytes, { status: bytes ? 200 : 404 })
  })
}
test('single live generation, every icon bound to bytes', async (t) => {
  const { files, icon, data } = specimen()
  serve(t, files)
  assert.deepEqual((await load()).data, data)
  files.set(icon, Buffer.from('bad'))
  await assert.rejects(load(), /DIGEST/)
  files.delete(icon)
  await assert.rejects(load(), /READ/)
  files.set('manifest.json', Buffer.from('{'))
  await assert.rejects(load(), SyntaxError)
})
test('reject foreign or malformed manifest', () => {
  const { manifest: m } = specimen()
  for (const bad of [
    { source: 'other' },
    { channel: 'test' },
    { patch: '98.2' },
    { files: m.files.concat(m.files) },
    { files: [m.files[1], { ...m.files[0], path: '../icon' }] },
  ])
    assert.throws(() => entries({ ...m, ...bad }))
})
test('no stale publication; failed reload leaves prior generation active', async (t) => {
  const { files } = specimen()
  serve(t, files)
  const seen = []
  let errors = 0
  const refresh = reader(
    (r) => seen.push(r.key),
    () => errors++,
  )
  await Promise.all([refresh(), refresh()])
  assert.equal(seen.length, 1)
  files.clear()
  await refresh()
  assert.equal(errors, 1)
  assert.equal(seen.length, 1)
  for (const [k, v] of specimen('冲突').files) files.set(k, v)
  await refresh()
  assert.equal(seen.length, 1)
  assert.equal(errors, 2)
  for (const [k, v] of specimen('更新','2025-06-01T00:00:01.000Z').files) files.set(k, v)
  await refresh()
  assert.notEqual(seen[0], seen[1])
})
test('search and rating are independent; invalid codes cannot be copied', () => {
  const { data } = specimen()
  for (const q of ['羁绊', 'jiban', 'jb']) assert.ok(matches(q, ['测试羁绊']))
  assert.equal(grades(data.comps).get('line'), 'S')
  assert.equal(lineup(data, ['u1']), '02001' + '0'.repeat(27) + 'TFTSet97')
  assert.equal(lineup(data, ['unknown']), '')
})
test('manual game state, duplicate materials and exclusions', () => {
  const { data } = specimen(),
    game = newGame()
  game.parts.set('part', 1)
  game.avoid.add('other')
  game.bought.set('u0', 2)
  assert.deepEqual(missing(game.parts, ['part', 'part']), ['part'])
  const rows = recommend(data, game)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].have, 1)
  assert.equal(rows[0].craft, false)
  game.parts.set('part', 2)
  // 无正式配方，不能根据散件数量推断可合成。
  assert.equal(recommend(data, game)[0].craft, false)
})
test('local solver respects size, requirements and emblem counts', () => {
  const { data } = specimen(),
    required = new Set(['u1']),
    targets = new Set(['t'])
  assert.equal(solve(data, required, targets, new Map(), 1).length, 0)
  assert.equal(solve(data, required, targets, new Map([['t', 1]]), 1)[0].team[0].id, 'u1')
  assert.equal(solve(data, required, targets, new Map(), 8)[0].team.length, 8)
})
