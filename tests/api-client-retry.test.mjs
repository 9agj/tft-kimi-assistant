// 旧 Android 原件仅用于拒绝与重试测试，不作为正式快照。
import test from 'node:test'
import { createHash } from 'node:crypto'
import { SNAPSHOT_BOOTSTRAP_PATHS } from '../shared/snapshot-eligibility.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createApiClient, setApiClient, getQualifiedSnapshot, getLooseSnapshot } from '../frontend/packages/api-client/dist/index.js'

test('启动核验中不误报无包，降级读取不得展示测试服或混入其他包', async () => {
  const client = createApiClient('http://127.0.0.1:1/api')
  let manifest = { runtime: { available: false, loading: true, reason: 'SNAPSHOT_LOADING' } }
  const calls = []
  client.defaults.adapter = async config => {
    calls.push(config.url)
    return { status: 200, statusText: 'OK', config, headers: {}, data: arrayBuffer(Buffer.from(JSON.stringify(manifest))) }
  }
  setApiClient(client)
  await assert.rejects(getQualifiedSnapshot(), { code: 'SNAPSHOT_LOADING' })
  const read = () => getQualifiedSnapshot().catch(getLooseSnapshot)
  manifest = { ...JSON.parse(originalBytes('api/manifest.json')), runtime: { available: false, display: 'degraded', reason: 'NO_ELIGIBLE_SNAPSHOT' } }
  await assert.rejects(read(), { code: 'NO_ELIGIBLE_SNAPSHOT' })
  assert.equal(calls.length, 2)
  manifest = { ...manifest, queue: 'RANKED_TFT', patch: '19.2' }
  await assert.rejects(read(), { code: 'CONTENT_BINDING_MISMATCH' })
})

test('只读启动包要求同代、逐文件绑定，且绝不签发正式资格', async () => {
  const client = createApiClient('http://127.0.0.1:1/api')
  const body = Buffer.from('{"success":true,"data":[]}')
  const manifest = {
    set: 'TFTSet19', queue: 'RANKED_TFT', patch: '19.2b', version: 'local-test-only',
    runtime: { available: false, display: 'degraded', loading: false, reason: 'NO_ELIGIBLE_SNAPSHOT' },
    files: SNAPSHOT_BOOTSTRAP_PATHS.map(path => ({path, size: body.length, sha256: createHash('sha256').update(body).digest('hex')})),
  }
  let replaced = false, reads = 0
  client.defaults.adapter = async config => {
    const bytes = config.url.endsWith('manifest.json') ? Buffer.from(JSON.stringify({ ...manifest, version: replaced && ++reads > 1 ? 'other' : manifest.version })) : body
    return { status: 200, statusText: 'OK', config, headers: {}, data: arrayBuffer(bytes) }
  }
  setApiClient(client)
  const read = () => getQualifiedSnapshot().catch(getLooseSnapshot)
  await assert.rejects(getQualifiedSnapshot(), { code: 'NO_ELIGIBLE_SNAPSHOT' })
  assert.equal((await read()).qualification.status, 'loose')
  replaced = true
  await assert.rejects(read(), { code: 'SNAPSHOT_CHANGED' })
})

const historicalRoot = new URL('../android/assets/', import.meta.url)
const originalBytes = path => readFileSync(new URL(path, historicalRoot))
const arrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)

test('retry re-reads unavailable manifest; historical PBE bytes remain ineligible', { concurrency: false }, async () => {
  let enabled = false
  const requests = []
  const client = createApiClient('http://127.0.0.1:1/api')
  client.defaults.adapter = async config => {
    const path = `api/${String(config.url).replace(/^\//, '')}`
    requests.push(path)
    if (!enabled) {
      const bytes = Buffer.from(JSON.stringify({ runtime: { available: false, reason: 'NO_ELIGIBLE_SNAPSHOT' } }))
      return { status: 200, statusText: 'OK', config, headers: {}, data: arrayBuffer(bytes) }
    }
    const bytes = originalBytes(path)
    return { status: 200, statusText: 'OK', config, headers: {}, data: arrayBuffer(bytes) }
  }
  setApiClient(client)
  await assert.rejects(getQualifiedSnapshot(), error => {
    assert.equal(error.code, 'NO_ELIGIBLE_SNAPSHOT')
    assert.deepEqual(error.issues, [{ code: 'NO_ELIGIBLE_SNAPSHOT', path: 'manifest/runtime' }])
    return true
  })
  assert.deepEqual(requests, ['api/manifest.json'], 'unavailable manifest cannot trigger business reads')

  enabled = true
  await assert.rejects(getQualifiedSnapshot(), error => {
    assert.ok(error.code, 'qualification refusal must retain its real code')
    assert.notEqual(error.code, 'NO_ELIGIBLE_SNAPSHOT')
    return true
  })
  assert.equal(requests.filter(path => path === 'api/manifest.json').length, 2, 'retry must re-fetch manifest')
  assert.ok(requests.includes('api/meta.json'), 'retry reaches actual historical CORE8 bytes')
  assert.ok(requests.every(path => !/^api\/comps\//.test(path)), 'bootstrap does not read detail paths')
})

test('外层正式且摘要相符也必须拒绝内层 PBE、19.1 和错误子补丁', async () => {
  const client = createApiClient('http://127.0.0.1:1/api')
  setApiClient(client)
  for (const [metadata, code] of [
    [{ patch: 'pbe' }, 'SOURCE_PBE'],
    [{ release: 'rls-19.2.0.Set19.Shipping.pbe' }, 'SOURCE_PBE'],
    [{ queue: 'PBE' }, 'SOURCE_PBE'],
    [{ patch: '19.1c' }, 'PATCH_CONFLICT'],
    [{ patchInfo: { base: '19.1', sub: 'c' } }, 'PATCH_CONFLICT'],
    [{ patch: '19.2a' }, 'PATCH_CONFLICT'],
  ]) {
    const manifest = {
      set: 'TFTSet19', queue: 'RANKED_TFT', patch: '19.2b', version: 'negative-only',
      runtime: { available: false, display: 'degraded', reason: 'NO_ELIGIBLE_SNAPSHOT' },
      files: [],
    }
    const docs = new Map()
    for (const path of SNAPSHOT_BOOTSTRAP_PATHS) {
      const body = Buffer.from(JSON.stringify({ success: true, data: path === 'api/lookups.json' ? { _metadata: metadata } : [] }))
      docs.set(path, body)
      manifest.files.push({ path, size: body.length, sha256: createHash('sha256').update(body).digest('hex') })
    }
    client.defaults.adapter = async config => {
      const body = config.url.endsWith('manifest.json') ? Buffer.from(JSON.stringify(manifest)) : docs.get(`api/${config.url.replace(/^\//, '')}`)
      return { status: 200, statusText: 'OK', config, headers: {}, data: arrayBuffer(body) }
    }
    await assert.rejects(getQualifiedSnapshot().catch(getLooseSnapshot), { code })
  }
})
