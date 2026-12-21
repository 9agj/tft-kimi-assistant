// 用真实 store 配合可控的读取顺序，只验证状态发布，不证明快照资格。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import ts from '../frontend/node_modules/typescript/lib/typescript.js'

const require = createRequire(new URL('../frontend/package.json', import.meta.url))
const { create } = require('zustand')
const { persist } = require('zustand/middleware')
const source = readFileSync(new URL('../frontend/apps/react/src/store/globalStore.ts', import.meta.url), 'utf8')
const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function isolatedActualStore() {
  const compiled = ts.transpileModule(source.replace(/^import .*\n/gm, ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText.replace('export const useGlobalStore', 'const useGlobalStore')
  const qualified = [], loose = []
  const store = new Function('getQualifiedSnapshot', 'getLooseSnapshot', 'create', 'persist', `${compiled}\nreturn useGlobalStore;`)(
    () => { const call = deferred(); qualified.push(call); return call.promise },
    () => { const call = deferred(); loose.push(call); return call.promise },
    create, persist,
  )
  return { store, qualified, loose }
}
function displaySnapshot(label, manifest = {}) {
  return {
    identity: { version: `mechanics-only-${label}`, bundleSha256: label }, manifest,
    documents: {
      'api/seasons.json': { data: [{ season: 'S19', queue: 'RANKED_TFT' }] },
      'api/lookups.json': { data: { units: [], items: [], traits: [], augments: [] } },
      'api/comps.json': { data: [] },
      'api/unitItems.json': { data: { units: {}, itemNames: {} } },
    },
  }
}

test('superseded loose-read failure cannot clear newer retry publication', { concurrency: false }, async () => {
  const { store, qualified, loose } = isolatedActualStore()
  const older = store.getState().initGlobalStore()
  const original = Object.assign(new Error('older eligibility rejection'), { code: 'ELIGIBILITY_INVALID' })
  qualified[0].reject(original)
  await Promise.resolve()
  assert.equal(loose.length, 1)

  const retry = store.getState().refreshData()
  const newerSnapshot = displaySnapshot('newer')
  qualified[1].resolve(newerSnapshot)
  await retry
  assert.equal(store.getState().snapshot, newerSnapshot)
  assert.equal(store.getState().snapshotStatus, 'ready')

  loose[0].reject(new Error('older display transport also failed'))
  await older
  assert.equal(store.getState().snapshot, newerSnapshot, 'stale failure must not replace newer data')
  assert.equal(store.getState().snapshotStatus, 'ready')
  assert.equal(store.getState().loading, false)
  assert.equal(store.getState().snapshotError, null)
})

test('explicit NO_ELIGIBLE_SNAPSHOT does not request loose business documents', { concurrency: false }, async () => {
  const { store, qualified, loose } = isolatedActualStore()
  const initial = store.getState().initGlobalStore()
  const failure = Object.assign(new Error('NO_ELIGIBLE_SNAPSHOT'), { code: 'NO_ELIGIBLE_SNAPSHOT' })
  qualified[0].reject(failure)
  await Promise.resolve()
  loose[0].reject(failure)
  await initial
  assert.equal(store.getState().snapshotStatus, 'none')
  assert.equal(store.getState().qualification, 'unauthorized')
  assert.equal(store.getState().qualificationReason, 'NO_ELIGIBLE_SNAPSHOT')
  assert.equal(store.getState().snapshotError, failure)
})

test('原生明确允许只读时保留启动内容，重试成功再切换正式快照', async () => {
  const { store, qualified, loose } = isolatedActualStore()
  const initial = store.getState().initGlobalStore()
  const failure = Object.assign(new Error('NO_ELIGIBLE_SNAPSHOT'), { code: 'NO_ELIGIBLE_SNAPSHOT', cause: { runtime: { available: false, display: 'degraded' } } })
  qualified[0].reject(failure)
  await Promise.resolve()
  assert.equal(loose.length, 1)
  loose[0].resolve(displaySnapshot('local', failure.cause))
  await initial
  assert.equal(store.getState().qualification, 'unauthorized')
  assert.equal(store.getState().snapshotStatus, 'ready')
  const retry = store.getState().refreshData()
  qualified[1].resolve(displaySnapshot('fresh'))
  await retry
  assert.equal(store.getState().qualification, 'ok')
  assert.equal(store.getState().snapshotError, null)
})

test('启动核验中不读取业务文档，也不误报永久不可用', { concurrency: false }, async () => {
  const { store, qualified, loose } = isolatedActualStore()
  const initial = store.getState().initGlobalStore()
  const failure = Object.assign(new Error('bootstrap is pending'), { code: 'SNAPSHOT_LOADING' })
  qualified[0].reject(failure)
  await initial
  assert.equal(loose.length, 0)
  assert.equal(store.getState().snapshotStatus, 'none')
  assert.equal(store.getState().qualification, 'loading', 'SNAPSHOT_LOADING must not become permanent unauthorized')
  assert.equal(store.getState().qualificationReason, 'SNAPSHOT_LOADING')
  assert.equal(store.getState().snapshotError, failure, 'preserve the real bootstrap warning')
})
