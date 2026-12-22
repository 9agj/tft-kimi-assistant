import type {
  DeepReadonly, FileFact, Issue, SnapshotEligibilityContext,
} from '../../../../shared/snapshot-eligibility.mjs'
import { currentPatch, feedConflict } from '../../../../shared/feed-policy.mjs'
import {
  SNAPSHOT_BOOTSTRAP_PATHS, validateSnapshotBootstrap, validateSnapshotDocument,
} from '../../../../shared/snapshot-eligibility.mjs'

/** UI 只读展示所需的文档；资格门仍读取并核验完整 CORE8。 */
const UI_CORE = SNAPSHOT_BOOTSTRAP_PATHS.filter(path => path !== 'api/meta.json')
import type { AxiosError, AxiosInstance } from 'axios'
import type { ApiResponse, QualifiedSnapshot } from './types'
import axios from 'axios'

/**
 * 全局 API 客户端实例
 * 通过 setApiClient 设置
 */
let globalApiClient: AxiosInstance | null = null
let transportGeneration = 0

/**
 * 创建 API 客户端实例
 * @param baseURL API 基础路径，默认为 http://localhost:3000/api
 * @returns Axios 实例
 */
export function createApiClient(baseURL: string = 'http://localhost:3000/api'): AxiosInstance {
  const client = axios.create({
    baseURL,
    timeout: 10000,
    headers: {
      'Content-Type': 'application/json',
    },
  })

  client.interceptors.request.use(
    (config) => {
      return config
    },
    (error) => {
      return Promise.reject(error)
    },
  )

  client.interceptors.response.use(
    (response) => {
      return response
    },
    (error: AxiosError<ApiResponse<unknown>>) => {
      return Promise.reject(error)
    },
  )

  return client
}

/**
 * 设置全局 API 客户端实例
 * @param client Axios 实例
 */
export function setApiClient(client: AxiosInstance): void {
  globalApiClient = client
  transportGeneration++
}

/**
 * 获取 API 客户端实例
 * 如果未设置全局实例，会创建默认实例
 * @returns Axios 实例
 */
export function getApiClient(): AxiosInstance {
  if (!globalApiClient) {
    globalApiClient = createApiClient()
  }
  return globalApiClient
}

/** 固定 code 用于展示；完整 issues 与原 cause 不被空集合或普通 message 取代。 */
class SnapshotReadError extends Error {
  readonly code: string
  readonly issues: readonly Issue[]
  constructor(code: string, issues: readonly Issue[], cause: unknown) {
    super(code, { cause })
    this.name = 'SnapshotReadError'
    this.code = code
    this.issues = Object.freeze(issues.map(issue => Object.freeze({ ...issue })))
  }
}
interface RawRead { readonly bytes: ArrayBuffer, readonly fact: FileFact }
interface HandleState {
  readonly client: AxiosInstance
  readonly generation: number
  readonly qualification: SnapshotEligibilityContext
  readonly commitment: string
  readonly namespace: string
  readonly cache: Map<string, unknown>
  readonly inFlight: Map<string, Promise<unknown>>
  readonly loose?: boolean
  failure: SnapshotReadError | null
}
// 只有本模块成功 bootstrap 后登记的对象能读取；展开/JSON/借 constructor 都无此身份。
const handleStates = new WeakMap<QualifiedSnapshot, HandleState>()
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function bindingError(path: string, cause: unknown): SnapshotReadError {
  return new SnapshotReadError('CONTENT_BINDING_MISMATCH', [{ code: 'CONTENT_BINDING_MISMATCH', path }], cause)
}
function changed(cause: SnapshotReadError): SnapshotReadError {
  return new SnapshotReadError('SNAPSHOT_CHANGED', cause.issues, cause)
}
function freezeJson<T>(value: T): DeepReadonly<T> {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child)
    Object.freeze(value)
  }
  return value as DeepReadonly<T>
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isRecord(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
function manifestCommitment(manifest: unknown): string {
  if (!isRecord(manifest)) throw new SnapshotReadError('ELIGIBILITY_INVALID', [{ code: 'ELIGIBILITY_INVALID', path: 'manifest' }], manifest)
  // 只在比较副本中排除动态 runtime；原完整对象（含所有扩展承诺）原样传核/保留。
  return canonical(Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== 'runtime')))
}
function declaredFact(manifest: unknown, path: string): FileFact {
  const files: unknown[] = isRecord(manifest) && Array.isArray(manifest.files) ? manifest.files : []
  const matches = files.filter(entry => isRecord(entry) && entry.path === path)
  const entry = matches[0]
  if (matches.length !== 1 || !isRecord(entry) || typeof entry.size !== 'number' || typeof entry.sha256 !== 'string')
    throw bindingError(path, { manifest, path })
  return { size: entry.size, sha256: entry.sha256 }
}
async function readBytes(client: AxiosInstance, path: string): Promise<RawRead> {
  // 此私有通道不使用 Axios 的 JSON transform；Node adapter 的 view 也只复制原字节。
  const response = await client.get<unknown>(path.slice(3), {
    responseType: 'arraybuffer',
    transformResponse: [data => data],
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
  })
  const value = response.data
  let bytes: ArrayBuffer
  if (value instanceof ArrayBuffer) bytes = value
  else if (ArrayBuffer.isView(value)) {
    bytes = new ArrayBuffer(value.byteLength)
    new Uint8Array(bytes).set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
  } else throw new SnapshotReadError('ELIGIBILITY_INVALID', [{ code: 'ELIGIBILITY_INVALID', path }], response)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return { bytes, fact: { size: bytes.byteLength, sha256 } }
}
function checkFeed(doc: unknown, path: string): void {
  // meta.json 是资格元数据（含冻结 lookup 证据），非 feed；由资格核单独校验。
  if (path === 'api/meta.json' || path === 'meta.json') return
  const code = feedConflict(doc)
  if (code) throw new SnapshotReadError(code, [{ code, path }], path)
}
function parseBytes(raw: RawRead, path: string): unknown {
  try { return JSON.parse(new TextDecoder().decode(raw.bytes)) as unknown }
  catch (cause) { throw new SnapshotReadError('ELIGIBILITY_INVALID', [{ code: 'ELIGIBILITY_INVALID', path }], cause) }
}
function assertFact(raw: RawRead, expected: FileFact, path: string): void {
  if (raw.fact.size !== expected.size || raw.fact.sha256 !== expected.sha256)
    throw bindingError(path, { expected, actual: raw.fact })
}
async function readManifest(client: AxiosInstance): Promise<unknown> {
  return parseBytes(await readBytes(client, 'api/manifest.json'), 'manifest')
}
function invalidate(state: HandleState, error: SnapshotReadError): SnapshotReadError {
  state.failure ??= error
  state.cache.clear()
  return state.failure
}
function assertUsable(state: HandleState): void {
  if (state.failure) throw state.failure
  if (state.generation !== transportGeneration || state.client !== getApiClient())
    throw invalidate(state, changed(bindingError('manifest', 'API client changed')))
}
function stateFor(handle: QualifiedSnapshot): HandleState {
  const state = handle && typeof handle === 'object' ? handleStates.get(handle) : undefined
  if (!state) throw new SnapshotReadError('ELIGIBILITY_INVALID', [{ code: 'ELIGIBILITY_INVALID', path: 'handle' }], handle)
  assertUsable(state)
  return state
}
async function assertCurrent(state: HandleState): Promise<void> {
  assertUsable(state)
  try {
    const current = await readManifest(state.client)
    if (manifestCommitment(current) !== state.commitment)
      throw changed(bindingError('manifest', { expected: state.qualification.manifest, actual: current }))
    assertUsable(state)
  } catch (error) {
    // 网络/404/原 transport 异常原样传播，不反判已核内存污染；已知承诺/格式失败则封闭此 handle。
    if (error instanceof SnapshotReadError)
      throw invalidate(state, error.code === 'SNAPSHOT_CHANGED' ? error : changed(error))
    throw error
  }
}
const documentKey = (state: HandleState, path: string) => JSON.stringify([state.namespace, path])

/** 启动仅实读完整 manifest + 固定 CORE8；ready 不等于全部 pending 文档已验。 */
export async function getQualifiedSnapshot(): Promise<QualifiedSnapshot> {
  const client = getApiClient(), generation = transportGeneration
  const manifest = await readManifest(client)
  if (isRecord(manifest) && isRecord(manifest.runtime) && manifest.runtime.available === false) {
    const code = manifest.runtime.loading === true ? 'SNAPSHOT_LOADING' : 'NO_ELIGIBLE_SNAPSHOT'
    throw new SnapshotReadError(code, [{ code, path: 'manifest/runtime' }], manifest)
  }
  const commitment = manifestCommitment(manifest)
  const documents: Record<string, unknown> = Object.create(null)
  const fileFacts: Record<string, FileFact> = Object.create(null)
  await Promise.all(SNAPSHOT_BOOTSTRAP_PATHS.map(async (path) => {
    const expected = declaredFact(manifest, path)
    const raw = await readBytes(client, path)
    assertFact(raw, expected, path) // 尚无 handle：size/SHA 错保原 CONTENT_BINDING_MISMATCH。
    documents[path] = parseBytes(raw, path) // 只解析刚实收且核过 SHA 的同一 bytes。
    fileFacts[path] = raw.fact
  }))
  // 资格门必须在同一批原始 bytes 上运行；拒绝原样传给 store，不降级成 ready。
  const result = validateSnapshotBootstrap({ manifest, documents, fileFacts })
  if (result.status !== 'ready') {
    throw new SnapshotReadError(result.issues[0]?.code ?? 'ELIGIBILITY_INVALID', result.issues, result)
  }
  if (!isRecord(manifest) || !currentPatch(manifest.patch)) throw new SnapshotReadError('PATCH_CONFLICT', [{ code: 'PATCH_CONFLICT', path: 'manifest/patch' }], manifest)
  checkFeed(manifest, 'manifest')
  for (const [path, doc] of Object.entries(documents)) checkFeed(doc, path)
  const qualification = result.context
  const core = freezeJson(documents) as QualifiedSnapshot['documents']
  const state: HandleState = {
    client, generation, qualification, commitment,
    namespace: JSON.stringify([qualification.identity.version, qualification.identity.bundleSha256]),
    cache: new Map(), inFlight: new Map(), failure: null,
  }
  await assertCurrent(state) // 完整承诺（包括 meta 的原 triple）未变才签发 handle。
  const handle = Object.freeze({
    identity: qualification.identity, manifest: qualification.manifest, meta: qualification.meta,
    qualification, documents: core,
  }) as QualifiedSnapshot
  for (const path of UI_CORE) state.cache.set(documentKey(state, path), core[path])
  handleStates.set(handle, state)
  return handle
}

/** 仅允许原生端显式标记的只读降级；沿用本次拒绝的清单，不重新选包。 */
export async function getLooseSnapshot(error: unknown): Promise<QualifiedSnapshot> {
  if (!(error instanceof SnapshotReadError) || error.code !== 'NO_ELIGIBLE_SNAPSHOT') throw error
  const manifest = error.cause
  if (!isRecord(manifest) || !isRecord(manifest.runtime) || manifest.runtime.available !== false
    || manifest.runtime.display !== 'degraded' || manifest.runtime.reason !== 'NO_ELIGIBLE_SNAPSHOT'
    || manifest.runtime.loading === true || manifest.set !== 'TFTSet19' || manifest.queue !== 'RANKED_TFT'
    || !currentPatch(manifest.patch)) throw error
  checkFeed(manifest, 'manifest')
  const client = getApiClient(), generation = transportGeneration
  const documents: Record<string, unknown> = Object.create(null)
  const facts = UI_CORE.map(path => ({ path, expected: declaredFact(manifest, path) }))
  await Promise.all(facts.map(async ({ path, expected }) => {
    const raw = await readBytes(client, path)
    assertFact(raw, expected, path)
    documents[path] = parseBytes(raw, path)
    checkFeed(documents[path], path)
  }))
  const current = await readManifest(client)
  if (generation !== transportGeneration || !isRecord(current) || !isRecord(current.runtime)
    || current.runtime.available !== false || current.runtime.display !== 'degraded' || current.runtime.loading === true
    || current.runtime.reason !== 'NO_ELIGIBLE_SNAPSHOT' || manifestCommitment(current) !== manifestCommitment(manifest))
    throw changed(bindingError('manifest', current))
  const record = manifest
  const bundle = isRecord(record.bundle) ? record.bundle : {}
  const identity = {
    version: typeof record.version === 'string' ? record.version : 'loose',
    bundleSha256: typeof bundle.sha256 === 'string' ? bundle.sha256 : '',
  }
  const comps = (documents['api/comps.json'] as { data?: unknown } | undefined)?.data
  const compIds = Array.isArray(comps)
    ? comps.flatMap(comp => isRecord(comp) && typeof comp.compId === 'string' ? [comp.compId] : [])
    : []
  const qualification = Object.freeze({
    status: 'loose', issues: Object.freeze([]), compIds: Object.freeze(compIds),
    bindings: Object.freeze(Object.create(null)), sources: Object.freeze(Object.create(null)),
  }) as unknown as SnapshotEligibilityContext
  const handle = Object.freeze({
    identity, manifest, meta: documents['api/meta.json'],
    qualification, documents: freezeJson(documents),
  }) as unknown as QualifiedSnapshot
  // 宽松数据也必须经过本模块签发的私有 handle；它只能提供只读展示，不能冒充资格上下文。
  const state: HandleState = {
    client, generation: transportGeneration, qualification, commitment: '',
    namespace: JSON.stringify([identity.version, identity.bundleSha256]),
    cache: new Map(), inFlight: new Map(), loose: true, failure: null,
  }
  handleStates.set(handle, state)
  return handle
}

/** 每个返回（含 CORE/懒读缓存）前后都核当前承诺；路径不声明就不发业务请求。 */
export async function readQualifiedDocument(handle: QualifiedSnapshot, path: string): Promise<unknown | null> {
  const state = stateFor(handle)
  if (state.loose) {
    const looseSnapshot = handle as { documents?: Record<string, unknown>, manifest?: unknown }
    const cached = looseSnapshot.documents?.[path]
    if (cached !== undefined) return cached
    // 详情不在 CORE8 缓存内时，仅允许 manifest 已申报路径懒读，并复核同一 bytes 的 size+SHA；
    // 未申报路径直接返回 null，禁止跨包补洞或制造 404。
    let expected: FileFact
    try { expected = declaredFact(looseSnapshot.manifest, path) }
    catch { return null }
    try {
      const raw = await readBytes(state.client, path)
      assertFact(raw, expected, path)
      const document = parseBytes(raw, path)
      checkFeed(document, path)
      return freezeJson(document)
    } catch {
      return null
    }
  }
  try {
    let expected: FileFact
  try { expected = declaredFact(state.qualification.manifest, path) }
  catch (error) {
    if (error instanceof SnapshotReadError) throw invalidate(state, error)
    throw error
  }
  await assertCurrent(state)
  const key = documentKey(state, path)
  let pending = state.inFlight.get(key)
  if (!state.cache.has(key) && !pending) {
    pending = (async () => {
      try {
        const raw = await readBytes(state.client, path)
        try { assertFact(raw, expected, path) }
        catch (error) { if (error instanceof SnapshotReadError) throw changed(error); throw error }
        const document = parseBytes(raw, path)
        checkFeed(document, path)
        const result = validateSnapshotDocument({ context: state.qualification, path, document, fileFact: raw.fact })
        if (result.status !== 'verified')
          throw new SnapshotReadError(result.issues[0]?.code ?? 'ELIGIBILITY_INVALID', result.issues, result)
        return freezeJson(document)
      } catch (error) {
        if (error instanceof SnapshotReadError) throw invalidate(state, error)
        throw error
      }
    })()
    state.inFlight.set(key, pending)
  }
  try {
    const document = state.cache.has(key) ? state.cache.get(key) : await pending!
    await assertCurrent(state)
    assertUsable(state) // 并行的另一文档若已明确失败，不准迟到值发布或缓存。
    state.cache.set(key, document)
    return document
    } finally {
      if (pending && state.inFlight.get(key) === pending) state.inFlight.delete(key)
    }
  } catch {
    // 详情是可选文档；资格/绑定/网络失败留给页面既有空态，不能升级成 ErrorBoundary。
    return null
  }
}
