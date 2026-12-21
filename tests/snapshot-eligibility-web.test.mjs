// t41 W1/W2定向回归；真实客户端负向/实际函数呈现/显式状态机隔离分账。
// t50 真实入口负向测试片段（未运行）。合入 tests/snapshot-eligibility-web.test.mjs 后使用。
// 前置：B1 恢复、shared 三导出实施独审、AWS 重建 api-client 真正 dist/index.js。
// 不用 plain context / eligible stub；Axios adapter 仅返回仓库历史原 bytes 或明确负向损坏。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  SNAPSHOT_BOOTSTRAP_PATHS, validateSnapshotBootstrap,
} from '../shared/snapshot-eligibility.mjs'
import * as actualApiClient from '../frontend/packages/api-client/dist/index.js'
const { createApiClient, setApiClient, getQualifiedSnapshot, readQualifiedDocument } = actualApiClient

const historicalAssets = new URL('../android/assets/', import.meta.url)
const originalBytes = path => readFileSync(new URL(path, historicalAssets))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const arrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
const bootstrapOriginal = () => ({
  manifest: JSON.parse(originalBytes('api/manifest.json')),
  documents: Object.fromEntries(SNAPSHOT_BOOTSTRAP_PATHS.map(path => [path, JSON.parse(originalBytes(path))])),
  // facts 必须重新核原 bytes，不照抄 manifest。
  fileFacts: Object.fromEntries(SNAPSHOT_BOOTSTRAP_PATHS.map(path => {
    const bytes = originalBytes(path)
    return [path, { size: bytes.length, sha256: digest(bytes) }]
  })),
})
function transport(mutate = (_path, bytes) => bytes) {
  const ledger = []
  const client = createApiClient('http://127.0.0.1:1/api')
  client.defaults.adapter = async config => {
    const path = `api/${String(config.url).replace(/^\//, '')}`
    ledger.push({ path, responseType: config.responseType })
    const bytes = mutate(path, originalBytes(path))
    return { status: 200, statusText: 'OK', config, headers: {}, data: arrayBuffer(bytes) }
  }
  setApiClient(client)
  return ledger
}

test('t50 真实client读取历史PBE原bytes：完整issues等于共享启动门，启动不遍历详情', { concurrency: false }, async () => {
  const input = bootstrapOriginal()
  const expected = validateSnapshotBootstrap(input)
  assert.equal(expected.status, 'rejected', '历史PBE不准被升级为ready')
  const ledger = transport()
  await assert.rejects(getQualifiedSnapshot(), error => {
    assert.equal(error.code, expected.issues[0].code)
    assert.deepEqual(error.issues, expected.issues)
    assert.deepEqual(error.cause, expected)
    return true
  })
  assert.deepEqual(ledger.map(row => row.path).sort(), ['api/manifest.json', ...SNAPSHOT_BOOTSTRAP_PATHS].sort())
  assert.ok(ledger.every(row => row.responseType === 'arraybuffer'))
  assert.ok(ledger.every(row => !/^api\/comps\//.test(row.path)))
})

test('t50 同解析内容但原bytes多一个换行：先SHA拒绝，不重序列化洗白', { concurrency: false }, async () => {
  const path = 'api/seasons.json'
  const raw = originalBytes(path)
  const damaged = Buffer.concat([raw, Buffer.from('\n')])
  assert.deepEqual(JSON.parse(damaged), JSON.parse(raw))
  transport((name, bytes) => name === path ? damaged : bytes)
  await assert.rejects(getQualifiedSnapshot(), error => {
    assert.equal(error.code, 'CONTENT_BINDING_MISMATCH', '尚无handle不升级为SNAPSHOT_CHANGED')
    assert.deepEqual(error.issues, [{ code: 'CONTENT_BINDING_MISMATCH', path }])
    assert.deepEqual(error.cause.actual, { size: damaged.length, sha256: digest(damaged) })
    return true
  })
})

test('t50 网络错误保原对象，不返回空集合也不伪造资格cause', { concurrency: false }, async () => {
  const original = new Error('t50-original-network-failure')
  transport((path, bytes) => { if (path === 'api/meta.json') throw original; return bytes })
  await assert.rejects(getQualifiedSnapshot(), error => error === original)
})

test('t50 plain/普通原型伪造对象无私有handle身份：不发送网络', { concurrency: false }, async () => {
  const ledger = transport()
  for (const handle of [null, {}, { identity: { version: 'fake', bundleSha256: '0'.repeat(64) } }, Object.create(Object.prototype)]) {
    await assert.rejects(readQualifiedDocument(handle, 'api/comps.json'), error => {
      assert.equal(error.code, 'ELIGIBILITY_INVALID')
      assert.deepEqual(error.issues, [{ code: 'ELIGIBILITY_INVALID', path: 'handle' }])
      return true
    })
  }
  assert.deepEqual(ledger, [])
})

// 当前缺可信正式lookup，不能制造ready正包或伪核context给产品验收。
// UNVERIFIED（需真实合格pack后追加，不以skip当通过）：CORE8正向network ledger；
// readQualifiedDocument首次/缓存前后换identity/triple/摘要/meta；同version换bundle；
// known失败封闭并行迟到缓存；运行时runtime-only变化不拒；store真实epoch单次发布。
// store A/B迟到的隔离double只能另标“状态机测试”，不算真实client/bootstrap资格成功。

// t55 待集成片段；本任务未运行、无通过计数。由 t41 合入 tests/snapshot-eligibility-web.test.mjs。
// 前置：B1 恢复、t38 独审、t50/t52/t55 串行应用及 AWS 构建实际 api-client dist。
// 本片段只读取真实页面文本/实际 ahooks 插件并调用真实 client 拒绝入口。
// 插件机制和 render predicate 使用显式隔离 double，不构造 QualifiedSnapshot/context，
// 不把 token/缓存载荷当 ready 数据包，不替代真实 React/浏览器/正式 lookup 正向门。
import pageTest from 'node:test'
import pageAssert from 'node:assert/strict'
import { readFileSync as pageRead } from 'node:fs'
const { createApiClient: pageCreateClient, setApiClient: pageSetClient, readQualifiedDocument: pageReadDocument } = actualApiClient

const pageRoot = new URL('../', import.meta.url)
const pageSource = path => pageRead(new URL(path, pageRoot), 'utf8')
const consumerSources = [
  'frontend/apps/react/src/pages/CompsPage/index.tsx',
  'frontend/apps/react/src/pages/CompDetailsPage/content.tsx',
  'frontend/apps/react/src/pages/ChampionsPage/index.tsx',
  'frontend/apps/react/src/pages/ItemsPage/index.tsx',
  'frontend/apps/react/src/pages/AugmentsPage/index.tsx',
]
const consumerPaths = [
  'api/comps.json', 'api/comps/comp_19_1_1_ranked.json',
  'api/units.json', 'api/items.json', 'api/augmentRanking.json', 'api/datatft.json',
]

pageTest('t55 NONE：六个真实 client 文档入口均拒绝 null handle，零网络', { concurrency: false }, async () => {
  const calls = []
  const client = pageCreateClient('http://127.0.0.1:1/api')
  client.defaults.adapter = async config => {
    calls.push(config.url)
    throw new Error('t55-NONE-must-not-send')
  }
  pageSetClient(client)
  for (const path of consumerPaths) {
    await pageAssert.rejects(pageReadDocument(null, path), error => {
      pageAssert.equal(error.code, 'ELIGIBILITY_INVALID')
      pageAssert.deepEqual(error.issues, [{ code: 'ELIGIBILITY_INVALID', path: 'handle' }])
      return true
    })
  }
  pageAssert.deepEqual(calls, [])
})

pageTest('t55 真实五页面入口：无旧 wrapper/裸 fetch，cache/ready/refreshDeps 均绑定快照', () => {
  for (const path of consumerSources) {
    const text = pageSource(path)
    pageAssert.match(text, /readQualifiedDocument\(snapshot,/)
    pageAssert.match(text, /snapshotStatus === 'ready'/)
    pageAssert.match(text, /cacheKey: JSON\.stringify\(\[snapshotKey,/)
    pageAssert.match(text, /refreshDeps: \[snapshot, snapshotKey, snapshotStatus,/)
    pageAssert.match(text, /getCache: \(\) => undefined, setCache: \(\) => \{\}/)
    pageAssert.match(text, /throwOnError: false/)
    pageAssert.doesNotMatch(text, /\b(?:getComps|getCompDetails|getDatatft|getUnits|getItems)\(/)
    pageAssert.doesNotMatch(text, /\bfetch\(/)
  }
  const detail = pageSource(consumerSources[1])
  pageAssert.match(detail, /guideReady = selectedReady && guideDeclared && wantsDatatft && activeTab === 'guide'/)
  pageAssert.match(detail, /opggSourceData: data\?\.opggGuide \? data : undefined, snapshot/)
  pageAssert.doesNotMatch(detail, /sourceData: data \?\? comp/)
})

// 隔离插件环境：加载实际 useCachePlugin 函数体；仅其 React hook 生命周期/缓存服务为 double。
// 没有核 API 替身、没有来源 state 改写、没有 bootstrap ready 或产品成功声明。
function isolatedActualCachePlugin() {
  const path = 'frontend/node_modules/ahooks/es/useRequest/src/plugins/useCachePlugin.js'
  const text = pageSource(path).replace(/^import .*\n/gm, '').replace('export default useCachePlugin;', 'return useCachePlugin;')
  const cache = new Map()
  const pending = new Map()
  const subscribers = new Map()
  const trigger = (key, data) => { for (const fn of subscribers.get(key) ?? []) fn(data) }
  const subscribe = (key, fn) => {
    const set = subscribers.get(key) ?? new Set()
    subscribers.set(key, set); set.add(fn)
    return () => set.delete(fn)
  }
  const plugin = new Function(
    '__read', '__spreadArray', 'useRef', 'useCreation', 'useUnmount',
    'setCache', 'getCache', 'setCachePromise', 'getCachePromise', 'trigger', 'subscribe', text,
  )(
    value => [...value], (left, right) => [...left, ...right],
    value => ({ current: value }), fn => fn(), () => {},
    (key, _time, value) => cache.set(key, value), key => cache.get(key),
    (key, promise) => pending.set(key, promise), key => pending.get(key), trigger, subscribe,
  )
  const makeFetch = () => ({ state: {}, setState(value) { Object.assign(this.state, value) } })
  return { plugin, cache, pending, trigger, makeFetch }
}
function actualVisiblePredicate() {
  const text = pageSource(consumerSources[0])
  const line = text.match(/^  const hasCurrentResponse = (.+)$/m)?.[1]
  pageAssert.ok(line, '从实际 Comps 页面提取原表达式，不手写替代逻辑')
  return new Function('ready', 'response', 'scope', 'error', `return (${line})`)
}
function actualPageKey(requestId, generation) {
  const text = pageSource(consumerSources[0])
  const expression = text.match(/cacheKey: (JSON\.stringify\(\[snapshotKey, 'api\/comps\.json', requestId, scope\.generation\]\))/)?.[1]
  pageAssert.ok(expression)
  // snapshotKey 只是 namespace 测试字符串；不是 QualifiedSnapshot、来源证明或真实数据。
  return new Function('snapshotKey', 'requestId', 'scope', `return ${expression}`)('["namespace-only","hash-only"]', requestId, { generation })
}

pageTest('t55 隔离机制：实际 ahooks fresh returnNow 被页面 custom getCache 关闭', () => {
  const env = isolatedActualCachePlugin()
  const key = actualPageKey('component-a', 1)
  env.cache.set(key, { data: 'not-a-qualified-document', params: [], time: Date.now() })
  const old = env.plugin(env.makeFetch(), { cacheKey: key, staleTime: 60000 })
  pageAssert.equal(old.onBefore([]).returnNow, true, '真实旧机制确会跳过 service')
  const next = env.plugin(env.makeFetch(), { cacheKey: key, staleTime: 0, getCache: () => undefined, setCache: () => {} })
  pageAssert.deepEqual(next.onBefore([]), {}, '候选不能从 hook 值缓存绕过真实 readQualifiedDocument')
})

pageTest('t55 隔离机制：同 key inflight 可复用，组件/handle代次 key 必须分离', async () => {
  const env = isolatedActualCachePlugin()
  const keyA = actualPageKey('component-a', 1)
  const keyNextHandle = actualPageKey('component-a', 2)
  const keyOtherComponent = actualPageKey('component-b', 1)
  pageAssert.notEqual(keyA, keyNextHandle)
  pageAssert.notEqual(keyA, keyOtherComponent)
  let calls = 0
  const service = async () => { calls += 1; return 'mechanics-only' }
  const opts = key => ({ cacheKey: key, getCache: () => undefined, setCache: () => {} })
  const first = env.plugin(env.makeFetch(), opts(keyA)).onRequest(service, []).servicePromise
  const reused = env.plugin(env.makeFetch(), opts(keyA)).onRequest(service, []).servicePromise
  pageAssert.equal(first, reused, '实际插件同 key 会跳 service；不是假设')
  const isolated = env.plugin(env.makeFetch(), opts(keyNextHandle)).onRequest(service, []).servicePromise
  pageAssert.notEqual(first, isolated)
  await Promise.all([first, reused, isolated])
  pageAssert.equal(calls, 2, '仅插件机制调用计数，不是产品数据通过计数')
})

pageTest('t55 隔离机制：空 setCache 仍触发订阅，render gate 不能只靠 effect', () => {
  const env = isolatedActualCachePlugin()
  const keyA = actualPageKey('component-a', 1)
  const fetch = env.makeFetch()
  const publisher = env.makeFetch()
  const plugin = env.plugin(publisher, { cacheKey: keyA, getCache: () => undefined, setCache: () => {} })
  env.plugin(fetch, { cacheKey: keyA, getCache: () => undefined, setCache: () => {} })
  // onSuccess 在 trigger 前会取消发布者自身订阅；真实传播对象是另一个同 key hook。
  // 两个纯身份 token 无 identity/manifest/context 字段，绝不传 client 或冒充核 handle。
  const priorScope = Object.freeze({ token: 'prior-render' })
  const currentScope = Object.freeze({ token: 'current-render' })
  const payload = { scope: priorScope, document: { label: 'unqualified-mechanics-payload' } }
  plugin.onSuccess(payload, [])
  pageAssert.equal(env.cache.has(keyA), false)
  pageAssert.equal(publisher.state.data, undefined, '发布者先取消自身订阅，不把同一hook当作传播对象')
  pageAssert.equal(fetch.state.data, payload, '实际 trigger/subscribe 仍把载荷送到另一个同 key hook')
  const visible = actualVisiblePredicate()
  pageAssert.equal(visible(true, payload, currentScope, undefined), false, '跨代次订阅载荷在 render 当下不可见')
  pageAssert.equal(visible(false, payload, priorScope, undefined), false, '未 ready 不显示')
  pageAssert.equal(visible(true, payload, priorScope, Object.assign(new Error('rejected'), { issues: [{}] })), false, '已知资格失败不复用旧载荷')
  // 仅谓词布尔行为；不把 visible=true 当合格文档或包级结果。
  const text = pageSource(consumerSources[0])
  pageAssert.match(text, /const selectedComp = hasCurrentResponse && selected\?\.scope === scope \? selected\.comp : null/)
  pageAssert.match(text, /if \(hasCurrentResponse && snapshotReady && isCurrent\(\)\) setSelected/)
  pageAssert.match(text, /key=\{JSON\.stringify\(\[snapshotKey, scope\.generation, selected\?\.serial, selectedComp\?\.compId\]\)\}/)
})

// 下列必须由 t41/AWS 后续使用真实 factory 签发 handle + 实际 React/浏览器补齐。
// 没有正向材料就保留 UNVERIFIED，不能将上面隔离 double 的通过计入这些门。
export const UNVERIFIED_PAGE_SCENARIOS = Object.freeze([
  '真实合格 A 打开详情后切 B：effect 前首帧 rows/selected/外层详情关闭，不出现 A详情+B lookup；同identity新handle也隔离。',
  'A detail/guide 请求和旧 hook 订阅迟到；B 返回前后均不可发布 A；同 handle 重试 last-request wins。',
  'CORE8 不含详情首次读；初始 overview 不读 datatft，guide 激活才读；离开攻略后不新发；六 tab 懒组件与已访问页签保留。',
  '真实首次/缓存返回周围 active version/bundle/file triple/摘要/meta 承诺改变，原 SNAPSHOT_CHANGED/issues/cause 可见；网络错误保原对象。',
  '普通行 CompCard 显式 snapshot 与低选取行省略 snapshot fallback 同 handle；显式 null 不借 store，LowPickrateAccordion 字节不变。',
  'detail base/facet/GuideTab opggSourceData 只用同 handle 已核 data，统计19.1b不写给未知攻略；SourceStamp 多来源/未知/冲突不造总补丁。',
  'T16 搜索/筛选/收折/重置/收藏ID及原偏好键不迁移；评级算法/池/零与缺值不变；英雄装备强化图鉴全记录保留。',
])

// t52：未执行的测试片段，不是独立测试入口。
// 原 t41 owner 在既定 tests/snapshot-eligibility-web.test.mjs 中，传入 AWS 同候选构建的真实模块。
// 本文件不编译源码、不读网络、不构造 QualifiedSnapshot / SourceQualification / eligible / ready。

export function registerSourceDisplayTests({ presentation, processComps, formatPatchLabel }) {
  const { formatMetric, formatSourceRaw, formatSourceTime, sourcePatchRows, sourceTimeLabel, validSourceDate } = presentation

  test('t52：旧三参时间调用兼容，源更新/生成导入/抓取不混', () => {
    const source = '2026-12-10T08:30:00+08:00'
    const fetched = '2026-12-10T00:45:00Z'
    const imported = formatSourceTime(source, fetched, 'generation-imported')
    assert.match(imported, /^生成\/导入于 /)
    assert.match(imported, / · 抓取于 /)
    assert.doesNotMatch(imported, /源更新/)
    assert.match(formatSourceTime(source, fetched, 'source-updated'), /^源更新于 .+ · 抓取于 /)
    assert.match(formatSourceTime(source, fetched), /^源时间（角色未披露） .+ · 抓取于 /)
    assert.equal(sourceTimeLabel('generation-imported'), '生成/导入时间')
    assert.equal(sourceTimeLabel('source-updated'), '源更新时间')
    assert.equal(sourceTimeLabel(), '源时间（角色未披露）')
  })

  test('t52：时间缺失、无时区和坏值不按本机时区补证', () => {
    assert.equal(validSourceDate('2026-12-10 08:30:00'), null)
    assert.equal(validSourceDate('2026-12-10T08:30:00'), null)
    assert.equal(validSourceDate('not-a-date'), null)
    assert.equal(validSourceDate(null), null)
    assert.ok(validSourceDate('2026-12-10T00:30:00Z') instanceof Date)
    assert.ok(validSourceDate('2026-12-10T08:30:00+08:00') instanceof Date)
    assert.equal(formatSourceTime('2026-12-10 08:30:00'), '更新时间未知')
    assert.match(formatSourceTime('bad', '2026-12-10T00:45:00Z'), /^抓取于 /)
    assert.doesNotMatch(formatSourceTime('bad', 'also-bad'), /Invalid Date/)
    assert.equal(formatSourceTime(undefined, undefined), '更新时间未知')
  })

  test('t52：没有真实 handle/binding 时不把描述 patchRef 升格', () => {
    const compId = 'comp_19_3457_1_ranked'
    const rows = sourcePatchRows(null, 'api/comps.json', compId, ['metatft-stats', 'lookup'])
    assert.deepEqual(rows.map(row => [row.sourceId, row.patchInfo.status, row.label]), [
      ['metatft-stats', 'unknown', '补丁未披露'], ['lookup', 'unknown', '补丁未披露'],
    ])
    assert.ok(rows.every(row => row.source === undefined))
    assert.equal(sourcePatchRows(undefined)[0].label, '补丁未披露')
    assert.equal(sourcePatchRows(undefined, undefined, undefined, [])[0].label, '补丁未披露')
  })

  test('t52：原 formatter 四精度向量；这不是来源资格正向 fixture', () => {
    // 仅 PatchInfo 描述值；不构造来源 state、资格 context 或正式快照。
    const basis = []
    assert.equal(formatPatchLabel({ status: 'exact', base: '19.1', sub: 'a', basis }), '19.1a')
    assert.equal(formatPatchLabel({ status: 'exact', base: '19.1', sub: 'b', basis }), '19.1b')
    assert.equal(formatPatchLabel({ status: 'base-only', base: '19.1', sub: null, basis }), '19.1 · 子版本未披露')
    assert.equal(formatPatchLabel({ status: 'unknown', base: null, sub: null, basis }), '补丁未披露')
    assert.equal(formatPatchLabel({ status: 'conflict', base: '19.1', sub: null, basis }), '补丁冲突')
  })

  test('t52：raw patch 对象/时间保原值；0 不当缺失', () => {
    assert.equal(formatSourceRaw({ patch: '19.1', b_patch_version: 'b' }), '{"patch":"19.1","b_patch_version":"b"}')
    assert.equal(formatSourceRaw('2026-12-10 08:30:00'), '2026-12-10 08:30:00')
    assert.equal(formatSourceRaw(undefined), '未披露')
    assert.equal(formatSourceRaw(null), 'null')
    assert.equal(formatSourceRaw(0), '0')
    assert.equal(formatMetric(0, 'percent'), '0.0%')
    assert.equal(formatMetric(undefined, 'percent'), '—')
  })

  test('t52：缺 source 只识别真实 ranked ID，_pbe/任意 ID 不入 Meta 百分位池', () => {
    // 纯评分消费者边界输入，不走/替代快照准入，不声明这些记录是正式合格数据。
    const base = { id: 1, avg: 3.8, top4Rate: 0, firstRate: 0, pickRate: 1.2 }
    const flatten = groups => groups.flatMap(group => [...group.normal, ...group.lowPickrate])
    const lookup = rows => new Map(flatten(processComps(rows)).map(row => [row.compId, row]))
    const rows = lookup([
      { ...base, compId: 'comp_19_3457_1_ranked' },
      { ...base, id: 2, compId: 'comp_19_3457_2_pbe' },
      { ...base, id: 3, compId: 'unknown-origin' },
      { ...base, id: 4, compId: 'comp_19_3457_4_ranked', source: '' },
      { ...base, id: 5, compId: 'opgg_stats_5', source: 'opgg', sourceKind: 'stats', sourceTier: 'OP' },
    ])
    assert.equal(rows.get('comp_19_3457_1_ranked').source, 'metatft')
    assert.equal(rows.get('comp_19_3457_1_ranked').ratingSource, 'metatft')
    assert.ok(Number.isFinite(rows.get('comp_19_3457_1_ranked').score))
    for (const id of ['comp_19_3457_2_pbe', 'unknown-origin', 'comp_19_3457_4_ranked']) {
      assert.equal(rows.get(id).ratingSource, 'unknown')
      assert.equal(rows.get(id).score, null)
      assert.notEqual(rows.get(id).source, 'metatft')
    }
    assert.equal(rows.get('opgg_stats_5').calculatedTier, 'OP')
    assert.equal(rows.get('opgg_stats_5').score, null)
    const alone = flatten(processComps([{ ...base, compId: 'comp_19_3457_1_ranked' }]))[0]
    assert.equal(rows.get('comp_19_3457_1_ranked').score, alone.score)
    assert.equal(rows.get('comp_19_3457_1_ranked').calculatedTier, alone.calculatedTier)
  })
}

/**
 * 真实 DOM 模块可用时并入同一 Web 测试。renderX 只是同候选 React 组件的真实静态渲染适配器，
 * 不是资格替身；不要在适配器内补 patch/sourceMeta 或构造 handle。
 */
export function registerSourceDisplayDomTests({ renderSourceStamp, renderSourceDetails, renderGuideTab }) {
  test('t52 DOM：旧调用 patch=19.1b 不冒充 exact；角色和抓取时间直接可见', () => {
    const html = renderSourceStamp({ source: 'metatft', patch: '19.1b', sourceUpdatedAt: '2026-12-10T00:30:00Z', fetchedAt: '2026-12-10T00:45:00Z', sourceTimeRole: 'generation-imported' })
    assert.match(html, /km-patch-label[^>]*data-patch-status="unknown"[^>]*>补丁未披露/)
    assert.doesNotMatch(html, /data-patch-status="exact"/)
    assert.match(html, /生成\/导入于/)
    assert.match(html, /抓取于/)
    assert.doesNotMatch(html, /源更新于/)
  })

  test('t52 DOM：来源明细 raw patch/run/revision/角色不混', () => {
    const html = renderSourceDetails({ data: { source: 'opgg', sourceUpdatedAt: '2026-12-10 08:30:00', sourceMeta: { set: 19, patch: '19.1b', revision: 'revision-raw', artifactVersion: 'artifact-raw', runId: 'run-raw', sourceTimeRole: 'generation-imported' } } })
    assert.match(html, /记录原补丁字段/)
    assert.match(html, /revision（非补丁\/时间）/)
    assert.match(html, /artifactVersion（非补丁\/时间）/)
    assert.match(html, /runId（非补丁\/时间）/)
    assert.match(html, /生成\/导入时间/)
    assert.match(html, /更新时间未知/)
    assert.doesNotMatch(html, /data-patch-status="exact"/)
  })

  test('t52 DOM：OP.GG 攻略不借 sourceData 的 Meta stats 补丁/时间', () => {
    const html = renderGuideTab({ compId: 'comp_19_3457_1_ranked', opggGuide: { title: '攻略正文', summary: '真实文本展示不代表资格' }, sourceData: { source: 'metatft', sourceUpdatedAt: '2026-12-10T00:30:00Z', sourceMeta: { set: 19, patch: '19.1b', sourceTimeRole: 'source-updated' } }, wantsDatatft: false, onRetry() {} })
    assert.match(html, /补丁未披露/)
    assert.match(html, /更新时间未知/)
    assert.doesNotMatch(html, /19\.1b/)
    assert.doesNotMatch(html, /源更新于/)
    assert.doesNotMatch(html, /data-patch-status="exact"/)
  })

  test('t52 DOM：独立 dataTFT updateTime 无时区保原值而不借列表统计', () => {
    const html = renderGuideTab({ compId: 'datatft_19_1', guide: { datatftId: 1, title: '独立攻略', updateTime: '2026-12-10 08:30:00' }, sourceData: { source: 'metatft', sourceMeta: { set: 19, patch: '19.1b' } }, wantsDatatft: true, onRetry() {} })
    assert.match(html, /2026-12-10 08:30:00/)
    assert.match(html, /源时间（角色未披露）/)
    assert.match(html, /更新时间未知/)
    assert.doesNotMatch(html, /19\.1b/)
    assert.doesNotMatch(html, /data-patch-status="exact"/)
  })
}

/**
 * 只能由真实 getQualifiedSnapshot + readQualifiedDocument 成功结果调用；当前无真实完整合格
 * lookup 的正向资格证据，本片段没有此 fixture，也未执行以下断言。不要用 object spread/as any/
 * ready 模型/伪造 sources 来调用。给定真实 handle 时，额外核精确 record/facet 与 formatter 一致。
 */
export function assertSourceDisplayForVerifiedDocument({ snapshot, path, recordId, patchRef, presentation, formatPatchLabel, renderSourceStamp }) {
  assert.ok(snapshot)
  assert.ok(snapshot.qualification.bindings[path]?.records?.[recordId])
  const bound = snapshot.qualification.bindings[path].records[recordId]
  const refs = patchRef === undefined ? bound : typeof patchRef === 'string' ? [patchRef] : patchRef
  const rows = presentation.sourcePatchRows(snapshot, path, recordId, patchRef)
  assert.deepEqual(rows.map(row => row.sourceId), refs)
  for (const row of rows) {
    assert.ok(bound.includes(row.sourceId))
    assert.equal(row.label, formatPatchLabel(snapshot.qualification.sources[row.sourceId].patchInfo))
  }
  const html = renderSourceStamp({ snapshot, documentPath: path, recordId, patchRef })
  for (const row of rows) {
    assert.ok(html.includes(row.sourceId))
    assert.ok(html.includes(row.label))
  }
  if (new Set(rows.map(row => row.label)).size > 1) assert.match(html, /多来源补丁/)
  return rows
}

import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** t56 未运行片段。只能由 t41/t43 owner 在已审 AWS 隔离 build/out 注册/调用。
 * 三层严格分列：
 * 1. runOverlayNegativeCases：原 overlay.html -> 原 overlay.ts -> 真实 client/shared 的 NONE/坏深链负向；
 * 2. runOverlayRenderOnlyCases：原源码只在内存追加一个显式隔离渲染入口；不构造 handle/ready，
 *    不替换任何 import/核/组件，不证明产品资格成功，也不把直调 drawBoard 当完整入口通过；
 * 3. runOverlayRealReadyCases：自行调真实 client 取真实 handle，未 ready 就失败，不接受 caller fake。
 * 本文件不自动运行、无新产品模块、无资格正向 fixture、无 mock eligible 或 test-only proof。
 */
export const overlayPath = 'frontend/apps/react/src/overlay.ts'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const attr = (name, value) => `[${name}=${JSON.stringify(String(value))}]`
const prefValues = {
  'kimi-tab': 'comps',
  'kimi-favorites': JSON.stringify({ state: { favorites: ['comp_19_1_2_pbe', 'opgg_19_recommended_999999'] }, version: 0 }),
  'kimi-global-storage': JSON.stringify({ state: { curSeason: 'S18' }, version: 0 }),
}

async function sourceIdentity(root, sourceHashes) {
  assert.ok(path.isAbsolute(root), '必须显式传原 checkout/已审 AWS 候选绝对根')
  for (const relative of [overlayPath, 'frontend/apps/react/overlay.html', 'frontend/apps/react/src/overlay.css', 'frontend/apps/react/src/tokens.css', 'frontend/apps/react/src/config/apiClient.ts', 'frontend/apps/react/src/utils/presentation.ts', 'frontend/apps/react/src/utils/compRating.ts', 'frontend/apps/react/src/utils/traitCounts.ts', 'frontend/apps/react/src/utils/itemAppearance.ts', 'frontend/apps/react/src/pages/CompDetailsPage/detailModel.ts', 'frontend/packages/types/src/tft.ts', 'frontend/packages/api-client/src/client.ts', 'frontend/packages/api-client/src/types.ts', 'frontend/packages/api-client/src/index.ts', 'shared/snapshot-eligibility.mjs', 'shared/snapshot-eligibility.d.mts', 'tests/helpers/opgg-ui/ui.mjs']) {
    assert.match(sourceHashes?.[relative] ?? '', /^[a-f0-9]{64}$/, `缺实际输入 SHA：${relative}`)
    assert.equal(sha(await fs.readFile(path.join(root, relative))), sourceHashes[relative], `输入漂移：${relative}`)
  }
}
async function hostedIdentity(page, baseUrl, hostedArtifacts) {
  const base = new URL(baseUrl)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), '只在显式隔离非生产 HTTP origin 验证')
  assert.ok(Array.isArray(hostedArtifacts) && hostedArtifacts.length > 1, '必须提供实际 main/overlay 构建 HTTP 产物清单，不能仅核源文件')
  assert.ok(hostedArtifacts.some(row => new URL(row.url, base).pathname.endsWith('/overlay.html')))
  assert.ok(hostedArtifacts.some(row => new URL(row.url, base).pathname.endsWith('.js')))
  for (const artifact of hostedArtifacts) {
    assert.match(artifact.sha256, /^[a-f0-9]{64}$/)
    const url = new URL(artifact.url, base)
    assert.equal(url.origin, base.origin)
    const response = await page.request.get(url.href)
    assert.equal(response.status(), 200, url.href)
    assert.equal(sha(await response.body()), artifact.sha256, `HTTP 与冻结产物不同：${url.href}`)
  }
}

/** 可合入 tests/snapshot-eligibility-web.test.mjs：browser 是原 Playwright Browser。
 * bridgeDouble 直接复用原 tests/helpers/opgg-ui/ui.mjs，不另造 native API。
 * 截获只给显式负向字节/网络失败；绝不提供可通过的 synthetic 正包。
 */
export async function runOverlayNegativeCases({ browser, baseUrl, root, sourceHashes, hostedArtifacts }) {
  await sourceIdentity(root, sourceHashes)
  const { bridgeDouble } = await import(pathToFileURL(path.join(root, 'tests/helpers/opgg-ui/ui.mjs')).href)
  const reports = []
  const none = Buffer.from(JSON.stringify({ runtime: { available: false, reason: 't56-negative-none' } }))
  const cases = [
    { name: 'NONE 无 comp', query: '', mode: 'none', bridge: false },
    { name: 'NONE 显式空 comp', query: '?comp=', mode: 'none', bridge: false },
    { name: 'NONE 非法深链', query: '?comp=%2Fbad%3Fid', mode: 'none', bridge: false },
    { name: 'NONE 旧 PBE ID', query: '?comp=comp_19_1_2_pbe', mode: 'none', bridge: true },
    { name: 'NONE 非当前成员深链', query: '?comp=opgg_19_recommended_999999', mode: 'none', bridge: false },
    { name: 'manifest 原格式错误', query: '?comp=', mode: 'invalid-json', bridge: false },
    { name: 'manifest 普通网络错', query: '', mode: 'network', bridge: false },
    { name: '真实历史 PBE 原包拒绝', query: '?comp=comp_19_1_2_pbe', mode: 'historical-pbe', bridge: true },
  ]
  for (const scenario of cases) {
    const context = await browser.newContext({ viewport: { width: 352, height: 640 } })
    const page = await context.newPage()
    const requests = [], pageErrors = []
    try {
      await hostedIdentity(page, baseUrl, hostedArtifacts)
      await context.addInitScript(values => { for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value) }, prefValues)
      if (scenario.bridge) await context.addInitScript(bridgeDouble, { runtime: { available: false, reason: 'bridge-runtime-is-not-proof' } })
      page.on('pageerror', error => pageErrors.push(error.message))
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url())
        const relative = url.pathname.slice(url.pathname.lastIndexOf('/api/') + 1)
        requests.push(relative)
        if (scenario.mode === 'network') return route.abort('failed')
        if (scenario.mode === 'historical-pbe') {
          assert.ok(/^api\/(?:manifest|seasons|lookups|comps|units|items|augments|unitItems|meta)\.json$/.test(relative), `启动越过固定 CORE：${relative}`)
          return route.fulfill({ status: 200, contentType: 'application/json', body: await fs.readFile(path.join(root, 'android/assets', relative)) })
        }
        assert.equal(relative, 'api/manifest.json', 'NONE/坏manifest不应发业务请求')
        return route.fulfill({ status: 200, contentType: 'application/json', body: scenario.mode === 'invalid-json' ? Buffer.from('{not-json') : none })
      })
      const url = new URL('overlay.html' + scenario.query, baseUrl)
      await page.goto(url.href, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => document.querySelector('#overlay')?.dataset.snapshotStatus === 'none' && document.querySelector('#content')?.getAttribute('aria-busy') === 'false')
      const body = await page.locator('#content').innerText()
      assert.match(body, /当前没有合格正式 S19 数据/)
      if (scenario.mode === 'none') assert.match(body, /NO_ELIGIBLE_SNAPSHOT/)
      if (scenario.mode === 'invalid-json') assert.match(body, /ELIGIBILITY_INVALID/)
      assert.match(body, /设置与数据更新/)
      const query = new URLSearchParams(url.search)
      if (query.has('comp')) {
        assert.ok(body.includes(JSON.stringify(query.get('comp'))), '拒绝态仍保精确显式ID')
        assert.match(body, /不会回退为第一条/)
      }
      assert.equal(await page.locator('#comp-picker').getAttribute('data-comp-id'), null)
      assert.equal(await page.locator('#comp-picker').isDisabled(), true)
      assert.equal(await page.locator('#comp-options .comp-option').count(), 0)
      for (const selector of ['#metrics .metric', '.board', '.board-row', '.cell', '.legend']) assert.equal(await page.locator(selector).count(), 0)
      assert.equal(await page.locator('#overlay').getAttribute('data-snapshot-version'), null)
      assert.equal(await page.locator('#overlay').getAttribute('data-snapshot-bundle-sha256'), null)
      assert.doesNotMatch(await page.locator('#source-stamp').innerText(), /S19\s*·\s*正式服|已核启动内容/)
      const firstReads = requests.length
      await page.getByRole('button', { name: '重新读取', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('#overlay')?.dataset.snapshotStatus === 'none' && document.querySelector('#content')?.getAttribute('aria-busy') === 'false')
      assert.ok(requests.length > firstReads, '原重试可达且真实再读')
      for (const tab of ['board', 'items', 'early', 'late']) {
        await page.locator('#tabs ' + attr('data-tab', tab)).click()
        assert.equal(await page.locator('#tabs ' + attr('data-tab', tab)).getAttribute('aria-selected'), 'true')
        assert.equal(await page.locator('.cell').count(), 0, '切tab不绕资格门')
      }
      const storage = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(prefValues))
      assert.deepEqual(storage, prefValues, '原偏好与未匹配收藏字节保持')
      assert.equal(await page.locator('#comp-menu').getAttribute('hidden'), '')
      const tabs = await page.locator('#tabs [data-tab]').evaluateAll(nodes => nodes.map(el => ({
        tab: el.dataset.tab, width: el.getBoundingClientRect().width,
      })))
      assert.deepEqual(tabs.slice(0, 4).map(row => row.tab), ['board', 'items', 'early', 'late'])
      assert.equal(tabs.length, 5)
      assert.equal(tabs[4].tab, 'tools')
      assert.equal(await page.locator('#tab-tools').isEnabled(), true, '无快照时仍可使用独立工具入口')
      assert.ok(tabs.every(row => row.width > 0 && Math.abs(row.width - tabs[0].width) < 0.1))
      if (scenario.bridge) assert.deepEqual(await page.evaluate(() => window.__bridgeAcceptance.calls), [], '小窗不能借NONE申请权限/同步/关闭/新桥')
      assert.ok(requests.every(relative => !relative.startsWith('api/comps/')), '启动拒绝不遍历详情')
      assert.deepEqual(pageErrors, [], '原入口无未捕获异常')
      reports.push({ name: scenario.name, status: 'passed', domain: 'real overlay/client negative only', requests, sourceHashes, hostedArtifacts, nativeWindowVerified: false })
    } finally { await context.close() }
  }
  return { reports, realReadyPositiveProved: false, nativeWindowVerified: false, visualVerdict: 'not-assessed' }
}



// t41 product boundary: no synthetic source/eligibility/context/ready acceptance.
// T41_OBSERVERS contains only AWS-built real formatter/React SSR functions.
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const evidenceRoot = process.env.T41_EVIDENCE_ROOT
const webRoot = process.env.TEST_WEB_ROOT
assert.ok(evidenceRoot && webRoot && process.env.T41_OBSERVERS && process.env.PLAYWRIGHT_MODULE, '显式AWS本run输入/产物必填')
assert.ok(path.isAbsolute(evidenceRoot) && path.isAbsolute(webRoot))
assert.ok(!webRoot.includes('/data/') && !webRoot.endsWith('/dist'))
const observer = await import(pathToFileURL(process.env.T41_OBSERVERS).href)
registerSourceDisplayTests(observer)
registerSourceDisplayDomTests(observer)
const browserReports = []
const sourceHashes = JSON.parse(await fs.readFile(path.join(evidenceRoot, 'source-hashes.json'), 'utf8'))
let server, browser, baseUrl
const hostedArtifacts = []
const shaFile = async filename => sha(await fs.readFile(filename))
function requireFrontend(id) { return createRequire(path.join(root, 'frontend/package.json'))(id) }

test('t41 seam：真实构建client新API及原wrapper同时存在，原source没有资格开关', () => {
  for (const name of ['getQualifiedSnapshot','readQualifiedDocument','createApiClient','setApiClient','getSeasons','getLookups','getComps','getCompDetails','getUnits','getItems','getAugments','getUnitItems','getDatatft']) assert.equal(typeof actualApiClient[name], 'function', name)
  const text = pageSource('frontend/packages/api-client/src/client.ts')
  assert.match(text, /validateSnapshotBootstrap\(\{ manifest, documents, fileFacts \}\)/)
  assert.match(text, /validateSnapshotDocument\(\{ context: state\.qualification, path, document, fileFact: raw\.fact \}\)/)
  assert.doesNotMatch(text, /skipEligibility|forceEligible|testOnlyProof/)
})

// Isolated actual store state machine: compiled source body unchanged; ONLY loader is a double.
// Payload has no qualification/source proof and is NEVER passed to real client/shared APIs.
// A 'ready' store flag here proves state transitions only, NOT actual package readiness.
function isolatedActualStore(loader) {
  const ts = requireFrontend('typescript')
  const text = pageSource('frontend/apps/react/src/store/globalStore.ts')
  const withoutImports = text.replace(/^import .*\n/gm, '')
  const compiled = ts.transpileModule(withoutImports, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText
    .replace('export const useGlobalStore', 'const useGlobalStore')
  const { create } = requireFrontend('zustand')
  const { persist } = requireFrontend('zustand/middleware')
  // The persist storage adapter is the existing middleware; absence of browser storage is intentional.
  return new Function('getQualifiedSnapshot', 'create', 'persist', compiled + '\nreturn useGlobalStore;')(loader, create, persist)
}
const deferred = () => { let resolve, reject; const promise = new Promise((yes,no) => { resolve=yes;reject=no });return { promise, resolve, reject } }
function mechanicsPayload(label) {
  return {
    identity: { version: 'state-machine-only-' + label, bundleSha256: 'not-a-qualified-digest-' + label },
    documents: {
      'api/seasons.json': { data: [{ season:'S19',queue:'RANKED_TFT' }] },
      'api/lookups.json': { data: { units:[{apiName:label}],items:[],traits:[],augments:[] } },
      'api/comps.json': { data: [{ compId:'state-machine-row-' + label, source:'mechanics-only' }] },
      'api/unitItems.json': { data: { itemNames:{},units:{} } },
    },
  }
}
test('t41 状态机隔离double：epoch迟到丢弃、单set原子发布、B失败只保A内存', { concurrency:false }, async () => {
  const pending=[];const store=isolatedActualStore(() => { const call=deferred();pending.push(call);return call.promise })
  const observed=[];const unsubscribe=store.subscribe(s => observed.push({ snapshot:s.snapshot,units:Object.keys(s.lookupsIndex.unitsById),key:s.snapshotKey,status:s.snapshotStatus,error:s.snapshotError }))
  try {
    const slow=store.getState().initGlobalStore(), fast=store.getState().refreshData()
    const B=mechanicsPayload('B'), A=mechanicsPayload('A')
    pending[1].resolve(B);await fast;assert.equal(store.getState().snapshot,B)
    pending[0].resolve(A);await slow;assert.equal(store.getState().snapshot,B,'迟到A不可覆盖B')
    const published=observed.filter(s=>s.snapshot)
    assert.ok(published.length>0)
    for(const row of published) { assert.equal(row.snapshot,B);assert.deepEqual(row.units,['B']);assert.equal(row.key,JSON.stringify([B.identity.version,B.identity.bundleSha256]));assert.equal(row.status,'ready') }
    const failure=Object.assign(new Error('mechanics-only-qualification-error'),{issues:[{code:'MECHANICS_ONLY'}]})
    const failed=store.getState().refreshData();pending[2].reject(failure);await failed
    assert.equal(store.getState().snapshot,B);assert.equal(store.getState().snapshotError,failure)
    const sameSeason=store.getState().setSeason('S19');assert.equal(pending.length,4,'同season也必须实调loader')
    pending[3].resolve(A);await sameSeason;assert.equal(store.getState().snapshot,A)
  } finally { unsubscribe() }
})
test('t41 状态机隔离double：没有A的失败不把持久化偏好造为ready', async () => {
  const original=Object.assign(new Error('mechanics-only-network'),{code:'MECHANICS_ONLY'})
  const store=isolatedActualStore(async () => { throw original })
  store.setState({curSeason:'S18'})
  await store.getState().initGlobalStore()
  assert.equal(store.getState().snapshot,null);assert.equal(store.getState().snapshotKey,null)
  assert.equal(store.getState().snapshotStatus,'none');assert.equal(store.getState().curSeason,'S18')
  assert.equal(store.getState().snapshotError,original);assert.deepEqual(store.getState().lookupsIndex.unitsById,{})
})

async function ensureBrowser() {
  if(browser)return
  server=createServer(async(req,res)=>{
    try {
      const u=new URL(req.url,'http://127.0.0.1');let rel=decodeURIComponent(u.pathname).replace(/^\//,'')||'index.html'
      assert.ok(!rel.split('/').includes('..'))
      let target=path.resolve(webRoot,rel);assert.ok(target.startsWith(path.resolve(webRoot)+path.sep))
      const bytes=await fs.readFile(target)
      const contentType=rel.endsWith('.html')?'text/html':rel.endsWith('.js')?'application/javascript':rel.endsWith('.css')?'text/css':rel.endsWith('.webp')?'image/webp':rel.endsWith('.png')?'image/png':rel.endsWith('.svg')?'image/svg+xml':'application/octet-stream'
      res.writeHead(200,{'Content-Type':contentType,'Cache-Control':'no-store'});res.end(bytes)
    }catch(error){res.writeHead(404);res.end('test-only static file not found')}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));baseUrl=`http://127.0.0.1:${server.address().port}/`
  assert.notEqual(server.address().port,8798)
  const walk=async(dir,prefix='')=>{for(const entry of await fs.readdir(dir,{withFileTypes:true})){const rel=prefix+entry.name;if(entry.isDirectory())await walk(path.join(dir,entry.name),rel+'/');else hostedArtifacts.push({url:rel,sha256:await shaFile(path.join(dir,entry.name)),bytes:(await fs.stat(path.join(dir,entry.name))).size})}}
  await walk(webRoot)
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
  assert.ok(process.env.CHROMIUM_PATH && path.isAbsolute(process.env.CHROMIUM_PATH), '显式记录真实已安装 Chromium 路径，不猜系统默认位置')
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
}
const preferences={ 'kimi-tab':'comps', 'kimi-favorites':JSON.stringify({state:{favorites:['comp_19_1_2_pbe','unknown-old-favorite']},version:0}), 'kimi-global-storage':JSON.stringify({state:{curSeason:'S18'},version:0}) }
test('t41 main真实入口：HTTP与12桥double均NONE；假正式标签为0且设置/偏好/重试可达', {concurrency:false,timeout:90000}, async t=>{
  await ensureBrowser()
  const {bridgeDouble}=await import(new URL('./helpers/opgg-ui/ui.mjs',import.meta.url))
  for(const mode of ['none-http','none-native','historical-pbe-http']) await t.test(mode,async()=>{
    const context=await browser.newContext({viewport:{width:390,height:844}});const page=await context.newPage();const calls=[],errors=[],responses=[]
    try{
      page.setDefaultTimeout(7000)
      await hostedIdentity(page,baseUrl,hostedArtifacts)
      await context.addInitScript(values=>{for(const[k,v]of Object.entries(values))localStorage.setItem(k,v)},preferences)
      const none={runtime:{available:false,reason:'t41-original-none'}}
      if(mode==='none-native')await context.addInitScript(bridgeDouble,none)
      page.on('pageerror',e=>errors.push(e.message))
      page.on('response',r=>responses.push({url:r.url(),status:r.status()}))
      await page.route('**/api/**',async route=>{
        const rel=new URL(route.request().url()).pathname.slice(1);calls.push(rel)
        if(mode==='historical-pbe-http'){
          assert.ok(/^api\/(?:manifest|seasons|lookups|comps|units|items|augments|unitItems|meta)\.json$/.test(rel))
          return route.fulfill({status:200,contentType:'application/json',body:await fs.readFile(path.join(root,'android/assets',rel))})
        }
        assert.equal(rel,'api/manifest.json','未过门绝不读业务doc')
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(none)})
      })
      await page.goto(baseUrl,{waitUntil:'domcontentloaded'})
      await page.getByText('暂无可用的合格数据包',{exact:true}).waitFor()
      assert.equal(await page.locator('.kimi-season').innerText(),'无合格数据包')
      assert.doesNotMatch(await page.locator('.kimi-status-strip').innerText(),/S19\s*·\s*正式服|0 套/)
      assert.equal(await page.locator('.kimi-comp-card,.km-details,.board,.legend').count(),0)
      const pre=calls.length
      const retried=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/manifest.json')
      await page.getByRole('button',{name:'重新读取数据',exact:true}).click();await retried
      await page.getByText('暂无可用的合格数据包',{exact:true}).waitFor();assert.ok(calls.length>pre)
      await page.getByRole('button',{name:'设置与数据更新',exact:true}).click()
      await page.getByRole('dialog').waitFor()
      assert.match(await page.getByRole('dialog').innerText(),/无已核内存快照/)
      const sync=page.getByRole('button',{name:'检查并同步数据',exact:true});assert.equal(await sync.isEnabled(),true)
      if(mode==='none-native'){
        await sync.click();assert.deepEqual(await page.evaluate(()=>window.__bridgeAcceptance.calls),[{method:'syncData',args:[]}])
        assert.equal(await page.evaluate(()=>Object.keys(window.Kimi).length),12)
      }
      await page.getByRole('button',{name:'关闭设置',exact:true}).click()
      await page.getByRole('navigation',{name:'主要功能'}).getByRole('button',{name:'装备',exact:true}).click()
      assert.equal(await page.locator('.kimi-comp-card,.km-details,.board,.legend').count(),0)
      const actual=await page.evaluate(keys=>Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)])),Object.keys(preferences))
      assert.equal(actual['kimi-global-storage'],preferences['kimi-global-storage']);assert.equal(actual['kimi-favorites'],preferences['kimi-favorites']);assert.equal(actual['kimi-tab'],'items')
      assert.ok(calls.every(p=>!p.startsWith('api/comps/')));assert.deepEqual(errors,[])
      const screenshot=path.join(evidenceRoot,`main-${mode}.png`);await page.screenshot({path:screenshot,fullPage:true})
      browserReports.push({name:mode,domain:'actual main App/client/shared negative only',calls,errors,responses,screenshot,sourceHashes,hostedArtifacts,realReady:false,nativeDevice:false})
    }finally{await context.close()}
  })
})
test('t41 overlay真实入口：NONE/显式空非法PBE非成员/网络格式错与历史原包拒绝', {concurrency:false,timeout:180000},async()=>{
  await ensureBrowser()
  const result=await runOverlayNegativeCases({browser,baseUrl,root,sourceHashes,hostedArtifacts})
  assert.equal(result.reports.length,8);assert.equal(result.realReadyPositiveProved,false)
  browserReports.push(result)
  const context=await browser.newContext({viewport:{width:352,height:640}});const page=await context.newPage()
  try{
    await page.route('**/api/**',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({runtime:{available:false,reason:'t41-screenshot-none'}})}))
    await page.goto(new URL('overlay.html?comp=comp_19_1_2_pbe',baseUrl).href);await page.waitForFunction(()=>document.querySelector('#overlay')?.dataset.snapshotStatus==='none')
    await page.screenshot({path:path.join(evidenceRoot,'overlay-none-352.png'),fullPage:true})
  }finally{await context.close()}
})
test.after(async()=>{
  try{if(browser)await browser.close()}finally{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}}
  await fs.writeFile(path.join(evidenceRoot,'web-browser-results.json'),JSON.stringify({root,webRoot,baseUrl,sourceHashes,hostedArtifacts,browserReports,formalReadyProved:false,nativeDeviceProved:false,visualReview:'not performed by implementation owner'},null,2)+'\n')
})

// 实际 drawBoard 内存追加入口，不是合格数据/真实 ready 的测试替身。
test('t6 render-only：原 drawBoard 无有效英雄站位时棋盘级 DOM 为0；有位保原28格与方向', { concurrency: false, timeout: 60000 }, async () => {
  await ensureBrowser()
  const compiled = path.join(evidenceRoot, 'board-observer.js')
  const built = JSON.parse(await fs.readFile(path.join(evidenceRoot, 'board-observer-build.json'), 'utf8'))
  assert.equal(await shaFile(compiled), built.sha256)
  assert.equal(await shaFile(path.join(root, overlayPath)), built.originalSha256)
  assert.deepEqual(built.importsReplaced, [])
  assert.deepEqual(built.qualificationReplacements, [])
  const context = await browser.newContext({ viewport: { width: 352, height: 640 } })
  const page = await context.newPage()
  const calls = [], errors = [], reports = []
  try {
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', route => {
      const relative = new URL(route.request().url()).pathname.slice(1)
      calls.push(relative)
      assert.equal(relative, 'api/manifest.json')
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runtime: { available: false, reason: 't6-render-only-stays-NONE' } }) })
    })
    await page.goto(new URL('overlay.html', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector('#overlay')?.dataset.snapshotStatus === 'none' && document.querySelector('#content')?.getAttribute('aria-busy') === 'false')
    await page.addScriptTag({ path: compiled })
    await page.waitForFunction(() => typeof globalThis.__t6BoardRenderer === 'function' && document.querySelector('#overlay')?.dataset.snapshotStatus === 'none' && document.querySelector('#content')?.getAttribute('aria-busy') === 'false')
    const rows = [
      { name: '缺positioning', detail: { source: 'metatft' }, positioned: false },
      { name: '空positioning', detail: { source: 'metatft', positioning: [] }, positioned: false },
      { name: '只有无英雄或越界记录', detail: { source: 'metatft', positioning: [{ position: 1 }, { unit: 'render-only-alpha', position: 0 }, { unit: 'render-only-alpha', position: 29 }] }, positioned: false },
      { name: '实际原英雄坐标', detail: { source: 'metatft', positioning: [{ unit: 'render-only-alpha', position: 22, unitOrdinal: 0 }] }, positioned: true },
    ]
    for (const row of rows) {
      await page.evaluate(input => globalThis.__t6BoardRenderer(input), {
        comp: { compId: 'render-only-not-eligible', source: 'metatft', units: ['render-only-alpha', 'render-only-beta'] },
        detail: row.detail,
        units: { 'render-only-alpha': { apiName: 'render-only-alpha', name: '渲染弈子甲', cost: 1 }, 'render-only-beta': { apiName: 'render-only-beta', name: '渲染弈子乙', cost: 2 } },
      })
      assert.equal(await page.locator('#overlay').getAttribute('data-snapshot-status'), 'none', '直调渲染绝不发布 ready')
      assert.equal(await page.locator('#overlay').getAttribute('data-snapshot-version'), null)
      assert.equal(await page.locator('#overlay').getAttribute('data-snapshot-bundle-sha256'), null)
      assert.equal(await page.locator('.board').count(), row.positioned ? 1 : 0)
      assert.equal(await page.locator('.board-row').count(), row.positioned ? 4 : 0)
      assert.equal(await page.locator('.cell').count(), row.positioned ? 28 : 0)
      assert.equal(await page.locator('.legend').count(), row.positioned ? 2 : 0)
      assert.equal(await page.locator('.roster .unit').count(), 2, '无位仍保完整队伍而不是整块消失')
      const text = await page.locator('#content').innerText()
      assert.match(text, /成型队伍/)
      if (row.positioned) {
        assert.equal(await page.locator('.cell[data-unit-id="render-only-alpha"]').getAttribute('data-position'), '22')
        assert.equal(await page.locator('.cell[data-position="22"]').getAttribute('data-board-row'), '0')
        assert.equal(await page.locator('.cell[data-position="22"]').getAttribute('data-board-col'), '0')
        assert.equal(await page.locator('.cell.empty').count(), 27)
        assert.doesNotMatch(text, /暂无站位数据/)
      } else {
        assert.match(text, /暂无站位数据/)
        assert.doesNotMatch(text, /前排|后排|来源站位/)
      }
      reports.push({ name: row.name, positioned: row.positioned, board: await page.locator('.board').count(), cells: await page.locator('.cell').count(), legends: await page.locator('.legend').count(), roster: 2, status: 'passed' })
    }
    assert.deepEqual(errors, [])
    browserReports.push({ name: 't6 drawBoard render-only', domain: built.domain, reports, calls, errors, sourceSha256: built.originalSha256, observerSha256: built.sha256, qualifiedHandleConstructed: false, formalReadyProved: false, nativeDeviceProved: false, importsReplaced: [] })
  } finally { await context.close() }
})


// T18 actual component/actual drawBoard rendering of archived OP.GG source inputs.
// All variations below are render-only: never create a QualifiedSnapshot, ready context,
// source witness or eligible fixture, and never substitute the real client/shared module.
const t18Fixture = (async () => {
  const oracle = JSON.parse(await fs.readFile(path.join(root, 'server/fixtures/opgg/coordinate-oracle-t17.json'), 'utf8'))
  const lookup = JSON.parse(await fs.readFile(path.join(root, 'server/fixtures/opgg/lookups.json'), 'utf8'))
  assert.equal(lookup._metadata.seededFrom, 'pbe')
  lookup.units.push(structuredClone(oracle.tokenMetadata))
  const { transformDesktopStats, applyDesktopDetail } = await import('../server/opgg-model.mjs')
  const result = transformDesktopStats(oracle.list, lookup, '2026-12-04T17:35:23.357Z')
  assert.deepEqual(result.rejected, [])
  const comp = result.comps[0], detail = result.details.get(comp.compId)
  applyDesktopDetail(comp, detail, oracle.detail, oracle.build, lookup, result.issues)
  const token = detail.boardObjects[0]
  assert.equal(token.position, 9); assert.equal(token.metadataId, 'TFT19_Rainstick')
  assert.equal(token.boardSource.boardId, oracle.provenance.selector.boardDeckId)
  assert.deepEqual(token.rawCell, { x: 2, y: 2 })
  return { oracle, lookup, comp, detail, token, units: Object.fromEntries(lookup.units.map(x => [x.apiName, x])), items: Object.fromEntries(lookup.items.map(x => [x.apiName, x])), traits: Object.fromEntries(lookup.traits.map(x => [x.apiName, x])) }
})()
function t18Overview(input, detail) {
  return { kind: 'overview', props: { data: detail, units: input.comp.units, builds: detail.builds, traits: input.comp.traits, unitInstances: input.comp.unitInstances, source: 'opgg' }, units: input.units, items: input.items, traits: input.traits, objects: detail.boardObjects }
}
async function t18ComponentPage() {
  await ensureBrowser()
  const compiled = path.join(evidenceRoot, 't18-component.js'), build = JSON.parse(await fs.readFile(path.join(evidenceRoot, 't18-component-build.json'), 'utf8'))
  assert.equal(await shaFile(compiled), build.sha256); assert.deepEqual(build.importsReplaced, []); assert.deepEqual(build.qualificationReplacements, [])
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }), page = await context.newPage(), calls = [], errors = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/api/**', route => { calls.push(new URL(route.request().url()).pathname); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runtime: { available: false, reason: 'T18-render-only-actual-app-stays-NONE' } }) }) })
  await page.route('**/cdn/**', route => route.fulfill({ status: 404, body: 'deliberate render-only image failure' }))
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' }); await page.getByText('暂无可用的合格数据包', { exact: true }).waitFor()
  // Frozen original CSS, not new styles or a geometry implementation.
  await page.addStyleTag({ content: (await fs.readFile(path.join(root, 'frontend/apps/react/src/tokens.css'), 'utf8')) + '\n' + (await fs.readFile(path.join(root, 'frontend/apps/react/src/pages/CompDetailsPage/details.css'), 'utf8')) })
  await page.addScriptTag({ path: compiled })
  return { context, page, calls, errors, build }
}
async function t18OpenDetails(page, selector) { await page.locator(`${selector} details`).evaluateAll(rows => rows.forEach(el => { el.open = true })) }
async function t18SourceChecks(row, object) {
  assert.equal(await row.getAttribute('data-board-object-id'), object.objectId)
  assert.equal(await row.getAttribute('data-board-source'), JSON.stringify(object.boardSource))
  const text = await row.innerText()
  for (const value of [object.sourceId, object.metadataId, object.slot, object.kind, JSON.stringify(object.rawCell), JSON.stringify(object.boardSource)]) if (value != null) assert.ok(text.includes(value), `可见身份/原值缺失：${value}`)
  for (const issue of object.issues) assert.ok(text.includes(issue), `原 issue 不得吞掉：${issue}`)
}

test('t18 component：历史雨棍进入真实概览格9、独立明细与原英雄/装备/羁绊分账', { concurrency: false, timeout: 60000 }, async () => {
  const input = await t18Fixture, { context, page, calls, errors, build } = await t18ComponentPage()
  try {
    const status = await page.evaluate(props => globalThis.__t18Render(props), t18Overview(input, input.detail))
    assert.equal(status.snapshotStatus, 'none'); assert.equal(status.snapshot, null)
    const board = page.locator('#t18-component .km-board-grid'), object = board.locator('[data-board-object-id]')
    assert.equal(await object.count(), 1); assert.equal(await object.getAttribute('data-board-object-id'), input.token.objectId)
    const cell = board.locator('.km-board-cell[data-position="9"]')
    assert.equal(await cell.getAttribute('data-board-row'), '2'); assert.equal(await cell.getAttribute('data-board-col'), '1')
    assert.equal(await board.locator('.km-board-cell').count(), 28); assert.equal(await board.locator('.km-board-row').count(), 4)
    assert.equal(await board.locator('.km-board-unit[data-unit-id]').count(), input.detail.positioning.length)
    assert.equal(await object.locator('[data-unit-id],.km-board-stars,.km-board-items').count(), 0)
    await object.getByRole('img', { name: `${input.token.name} · 图标缺失`, exact: true }).waitFor()
    const heroesBefore = await board.locator('.km-board-unit[data-unit-id]').evaluateAll(nodes => nodes.map(el => ({ id: el.dataset.unitId, ordinal: el.dataset.unitOrdinal, stars: el.dataset.unitStars, items: el.dataset.unitItems })))
    const traitsBefore = await page.locator('#t18-component .km-details-traits').innerText()
    await t18OpenDetails(page, '#t18-component')
    assert.equal(await page.locator('#t18-component .km-board-roster .km-board-detail').count(), input.comp.units.length)
    const row = page.locator('#t18-component .km-board-objects li[data-board-object-id]')
    await t18SourceChecks(row, input.token)
    assert.match(await row.innerText(), /来源站位 9 · 源底边第2行第2列/)
    assert.match(status.modelText[0], /源底边第2行第2列/)
    const before = await board.locator('.km-board-cell').evaluateAll(nodes => nodes.map(el => ({ position: el.dataset.position, x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y, width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height })))
    const baseline = structuredClone(input.detail); baseline.boardObjects = []; baseline.boardObjectsComplete = true
    await page.evaluate(props => globalThis.__t18Render(props), t18Overview(input, baseline))
    const after = await board.locator('.km-board-cell').evaluateAll(nodes => nodes.map(el => ({ position: el.dataset.position, x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y, width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height })))
    assert.deepEqual(after, before, '增加对象不改28格几何')
    assert.deepEqual(await board.locator('.km-board-unit[data-unit-id]').evaluateAll(nodes => nodes.map(el => ({ id: el.dataset.unitId, ordinal: el.dataset.unitOrdinal, stars: el.dataset.unitStars, items: el.dataset.unitItems }))), heroesBefore, '对象不改变英雄实例、星级或装备')
    assert.equal(await page.locator('#t18-component .km-details-traits').innerText(), traitsBefore, '对象不改变羁绊统计')
    assert.ok(calls.every(x => x === '/api/manifest.json')); assert.deepEqual(errors, [])
    browserReports.push({ name: 't18 actual OverviewTab archived rainstick', domain: build.domain, calls, errors, cells: before, object: input.token, realAppReady: false, formalReadyProved: false, importsReplaced: [] })
  } finally { await context.close() }
})

test('t18 component：合法对象独板、无位DOM0、unknown/冲突/图标失败与完整性不补true', { concurrency: false, timeout: 90000 }, async () => {
  const input = await t18Fixture, { context, page, calls, errors } = await t18ComponentPage(), reports = []
  try {
    const rows = [
      { name: 'object-only', detail: { ...structuredClone(input.detail), positioning: [], boardComplete: false }, board: true },
      { name: 'missing-position', detail: { ...structuredClone(input.detail), positioning: [], boardObjects: [{ ...structuredClone(input.token), position: null, placementAvailable: false, icon: null, issues: ['object-position-missing-or-invalid', 'object-icon-missing', 'future-t18-issue'] }], boardObjectsComplete: false, boardComplete: false, missingFields: ['boardObjects.position'], coverage: { boardObjects: false, positioning: false } }, board: false },
      { name: 'invalid-position', detail: { source: 'opgg', positioning: [], boardObjects: [{ ...structuredClone(input.token), position: 29, placementAvailable: false, issues: ['object-position-missing-or-invalid'] }], boardObjectsComplete: false }, board: false },
      { name: 'object-conflict', detail: { source: 'opgg', positioning: [], boardObjects: [0, 1].map(index => ({ ...structuredClone(input.token), objectId: `render-only-conflict-${index}`, placementAvailable: false, issues: ['object-object-cell-conflict'] })), boardObjectsComplete: false }, board: true },
      { name: 'undefined-not-true', detail: { source: 'opgg', positioning: [], boardObjects: [] }, board: false },
      { name: 'hero-conflict', detail: { ...structuredClone(input.detail), boardObjects: [{ ...structuredClone(input.token), position: input.detail.positioning[0].position, placementAvailable: false, issues: ['object-hero-cell-conflict'] }], boardObjectsComplete: false }, board: true },
      { name: 'unknown-legal-object', detail: { source: 'opgg', positioning: [], boardObjects: [{ ...structuredClone(input.token), objectId: 'render-only-unknown-id', sourceId: 'render-only-unmapped-source', metadataId: null, name: '未知源对象', icon: null, kind: 'unclassified', slot: null, issues: ['unknown-board-entity', 'future-t18-issue'] }] }, board: true },
    ]
    for (const row of rows) {
      const status = await page.evaluate(props => globalThis.__t18Render(props), t18Overview(input, row.detail))
      assert.equal(status.snapshot, null); assert.equal(status.snapshotStatus, 'none')
      const rootEl = page.locator('#t18-component'), object = rootEl.locator('.km-board-objects')
      assert.equal(await rootEl.locator('.km-formation').count(), row.board ? 1 : 0, row.name)
      assert.equal(await rootEl.locator('.km-board-cell').count(), row.board ? 28 : 0, row.name)
      assert.equal(await rootEl.locator('.km-board-edge').count(), row.board ? 2 : 0, row.name)
      assert.equal(await object.getAttribute('data-objects-state'), row.detail.boardObjectsComplete === true ? 'complete' : row.detail.boardObjectsComplete === false ? 'partial' : 'unknown')
      assert.equal(await object.getAttribute('data-board-complete'), row.detail.boardComplete === undefined ? 'unknown' : String(row.detail.boardComplete))
      await t18OpenDetails(page, '#t18-component')
      for (const [index, obj] of row.detail.boardObjects.entries()) await t18SourceChecks(rootEl.locator('.km-board-objects li[data-board-object-id]').nth(index), obj)
      const text = await rootEl.innerText()
      if (!row.board) { assert.match(text, /暂无站位数据/); assert.equal(await rootEl.locator('.km-board-roster').count(), 0) }
      if (row.name === 'object-only') assert.equal(await rootEl.locator('.km-board-grid [data-board-object-id]').count(), 1)
      if (row.name === 'object-conflict') { assert.equal(await rootEl.locator('.km-board-grid [data-board-object-id]').count(), 0); assert.equal(await rootEl.locator('.km-board-objects li[data-board-object-id]').count(), 2) }
      if (row.name === 'missing-position') { assert.match(text, /future-t18-issue/); assert.match(text, /boardObjects.position/); assert.match(text, /"positioning":false/) }
      if (row.name === 'hero-conflict') { assert.equal(await rootEl.locator('.km-board-grid [data-board-object-id]').count(), 0); assert.equal(await rootEl.locator('.km-board-grid [data-unit-id]').count(), input.detail.positioning.length) }
      if (row.name === 'unknown-legal-object') { assert.equal(await rootEl.locator('.km-board-grid [data-board-object-id]').count(), 1); assert.match(text, /unknown-board-entity/); assert.equal(await rootEl.getByRole('img', { name: '未知源对象 · 图标缺失', exact: true }).count() >= 1, true) }
      reports.push({ name: row.name, board: row.board, detail: row.detail, text, status: 'passed' })
    }
    assert.deepEqual(errors, []); assert.ok(calls.every(x => x === '/api/manifest.json'))
    await page.screenshot({ path: path.join(evidenceRoot, 't18-main-unknown-render-only.png'), fullPage: true })
    browserReports.push({ name: 't18 component edge states', domain: 'actual components, isolated ordinary props only', reports, calls, errors, formalReadyProved: false })
  } finally { await context.close() }
})

test('t18 component：buildup原route/variant/level独立，合法对象成板；诊断不复活E1空level', { concurrency: false, timeout: 90000 }, async () => {
  const input = await t18Fixture, { context, page, errors, calls } = await t18ComponentPage()
  try {
    const object = structuredClone(input.token)
    // Synthetic consumer projections of the real object: NOT an observed recommendation or default selection.
    object.boardSource = { ...object.boardSource, kind: 'recommended-buildup', variantIndex: 1, level: '6', revision: 'render-only-source-revision' }; object.objectId = 'render-only-route1-level6'
    const missing = { ...structuredClone(object), objectId: 'render-only-route0-level4-missing', position: null, placementAvailable: false, issues: ['object-position-missing-or-invalid', 'future-t18-route-issue'], boardSource: { ...object.boardSource, variantIndex: 0, level: '4' } }
    const props = { kind: 'transition', units: input.units, items: input.items, traits: input.traits, props: { source: 'opgg', buildup: [
      { name: '原路线甲', levelSet: '4-5', boards: { '4': [{ unit: input.comp.units[0], items: [] }], '5': [] }, notes: { '4': '不得出现的无位说明', '5': '不得出现的notes-only' }, boardObjects: { '4': [missing] }, boardObjectsComplete: { '4': false } },
      { name: '原路线乙', levelSet: '6-8', boards: { '6': [] }, boardObjects: { '6': [object] }, boardObjectsComplete: { '6': true }, notes: { '6': '真实有位level说明' } },
    ] } }
    const status = await page.evaluate(x => globalThis.__t18Render(x), props); assert.equal(status.snapshotStatus, 'none')
    const rootEl = page.locator('#t18-component')
    assert.equal(await rootEl.locator('.km-buildup-route').count(), 1)
    assert.equal(await rootEl.locator('.km-buildup-level').count(), 1)
    assert.equal(await rootEl.locator('.km-buildup-route').getAttribute('data-route-index'), '1')
    assert.equal(await rootEl.locator('.km-buildup-level').getAttribute('data-board-level'), '6')
    assert.equal(await rootEl.locator('.km-board-cell').count(), 28)
    assert.equal(await rootEl.locator('.km-board-grid [data-board-object-id]').count(), 1)
    assert.equal(await rootEl.getByRole('heading', { name: '4 人口', exact: true }).count(), 0)
    assert.equal(await rootEl.getByRole('heading', { name: '原路线甲', exact: true }).count(), 0)
    assert.doesNotMatch(await rootEl.innerText(), /不得出现/)
    await t18OpenDetails(page, '#t18-component')
    const diagnostics = rootEl.locator('[data-buildup-diagnostics]')
    assert.equal(await diagnostics.getAttribute('data-route-index'), '0'); assert.equal(await diagnostics.getAttribute('data-board-level'), '4')
    await t18SourceChecks(diagnostics.locator('li[data-board-object-id]'), missing)
    assert.match(await diagnostics.innerText(), /原路线甲/); assert.match(await diagnostics.innerText(), /future-t18-route-issue/)
    assert.equal(await diagnostics.locator('h3,h4,.km-formation,.km-board-roster,.km-buildup-level').count(), 0)
    // Diagnostics-only route preserves evidence without an empty operations heading or phantom cells.
    props.props.buildup = [props.props.buildup[0]]
    await page.evaluate(x => globalThis.__t18Render(x), props)
    assert.equal(await rootEl.getByRole('heading', { name: 'OP.GG 运营路线', exact: true }).count(), 0)
    assert.equal(await rootEl.locator('.km-buildup-route,.km-buildup-level,.km-formation,.km-board-cell,.km-board-edge').count(), 0)
    assert.equal(await rootEl.locator('[data-buildup-diagnostics]').count(), 1)
    assert.deepEqual(errors, []); assert.ok(calls.every(x => x === '/api/manifest.json'))
    await t18OpenDetails(page, '#t18-component'); const text = await rootEl.innerText()
    browserReports.push({ name: 't18 actual TransitionTab route and diagnostics', domain: 'synthetic consumer props based on real archived object; NOT website selection proof', text, props, calls, errors, formalReadyProved: false })
  } finally { await context.close() }
})

test('t18 overlay：原drawBoard接对象独板/冲突/无位诊断，真实入口始终NONE且队伍装备保留', { concurrency: false, timeout: 90000 }, async () => {
  const input = await t18Fixture; await ensureBrowser()
  const compiled = path.join(evidenceRoot, 'board-observer.js'), build = JSON.parse(await fs.readFile(path.join(evidenceRoot, 'board-observer-build.json'), 'utf8'))
  assert.equal(await shaFile(compiled), build.sha256); assert.equal(await shaFile(path.join(root, overlayPath)), build.originalSha256); assert.deepEqual(build.importsReplaced, [])
  const context = await browser.newContext({ viewport: { width: 352, height: 640 } }), page = await context.newPage(), calls = [], errors = [], reports = []
  try {
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/api/**', route => { calls.push(new URL(route.request().url()).pathname); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runtime: { available: false, reason: 't18-overlay-stays-NONE' } }) }) })
    await page.route('**/cdn/**', route => route.fulfill({ status: 404, body: 'deliberate render-only image failure' }))
    await page.goto(new URL('overlay.html', baseUrl).href); await page.waitForFunction(() => document.querySelector('#overlay')?.dataset.snapshotStatus === 'none')
    await page.addScriptTag({ path: compiled }); await page.waitForFunction(() => typeof globalThis.__t6BoardRenderer === 'function')
    const rows = [
      { name: 'archived-object', detail: input.detail, board: true, visible: 1 },
      { name: 'object-only', detail: { ...structuredClone(input.detail), positioning: [], boardComplete: false }, board: true, visible: 1 },
      { name: 'missing-position', detail: { ...structuredClone(input.detail), positioning: [], boardObjects: [{ ...structuredClone(input.token), position: null, placementAvailable: false, icon: null, issues: ['object-position-missing-or-invalid', 'future-t18-overlay-issue'] }], boardObjectsComplete: false, boardComplete: false, coverage: { boardObjects: false }, missingFields: ['boardObjects.position'] }, board: false, visible: 0 },
      { name: 'undefined-not-true', detail: { source: 'opgg', positioning: [], boardObjects: [] }, board: false, visible: 0 },
      { name: 'hero-conflict', detail: { ...structuredClone(input.detail), boardObjects: [{ ...structuredClone(input.token), position: input.detail.positioning[0].position, placementAvailable: false, issues: ['object-hero-cell-conflict'] }], boardObjectsComplete: false }, board: true, visible: 0 },
      { name: 'unknown-object', detail: { source: 'opgg', positioning: [], boardObjects: [{ ...structuredClone(input.token), objectId: 'render-only-overlay-unknown', sourceId: 'render-only-unmapped', metadataId: null, kind: 'unclassified', icon: null, name: '未知源对象', issues: ['unknown-board-entity', 'future-t18-overlay-issue'] }] }, board: true, visible: 1 },
    ]
    for (const row of rows) {
      await page.evaluate(x => globalThis.__t6BoardRenderer(x), { comp: input.comp, detail: row.detail, units: input.units, items: input.items, traits: input.traits })
      assert.equal(await page.locator('#overlay').getAttribute('data-snapshot-status'), 'none'); assert.equal(await page.locator('#overlay').getAttribute('data-snapshot-version'), null)
      assert.equal(await page.locator('.board').count(), row.board ? 1 : 0, row.name); assert.equal(await page.locator('.cell').count(), row.board ? 28 : 0); assert.equal(await page.locator('.legend').count(), row.board ? 2 : 0)
      assert.equal(await page.locator('.board [data-board-object-id]').count(), row.visible, row.name)
      assert.equal(await page.locator('.roster .unit').count(), input.comp.units.length)
      assert.equal(await page.locator('.build-card').count(), input.detail.builds.length)
      assert.equal(await page.locator('.board-objects').getAttribute('data-objects-state'), row.detail.boardObjectsComplete === true ? 'complete' : row.detail.boardObjectsComplete === false ? 'partial' : 'unknown')
      await t18OpenDetails(page, '#content')
      for (const [index, object] of row.detail.boardObjects.entries()) await t18SourceChecks(page.locator('.board-objects [data-board-object-id]').nth(index), object)
      if (row.name === 'archived-object' || row.name === 'object-only') {
        const cell = page.locator('.cell[data-board-object-id]'); assert.equal(await cell.getAttribute('data-position'), '9'); assert.equal(await cell.getAttribute('data-board-row'), '2'); assert.equal(await cell.getAttribute('data-board-col'), '1'); assert.equal(await cell.getAttribute('data-unit-id'), null); assert.equal(await cell.locator('.star').count(), 0)
      }
      if (row.name === 'hero-conflict') assert.equal(await page.locator(`.cell[data-position="${input.detail.positioning[0].position}"]`).getAttribute('data-unit-id'), input.detail.positioning[0].unit)
      const text = await page.locator('#content').innerText()
      if (!row.board) assert.match(text, /暂无站位数据/)
      for (const issue of row.detail.boardObjects.flatMap(x => x.issues)) assert.ok(text.includes(issue))
      if (row.name === 'missing-position') assert.match(text, /boardObjects.position/)
      reports.push({ name: row.name, board: row.board, visible: row.visible, text, detail: row.detail, status: 'passed' })
    }
    assert.deepEqual(errors, []); assert.ok(calls.every(x => x === '/api/manifest.json'))
    await page.screenshot({ path: path.join(evidenceRoot, 't18-overlay-unknown-render-only.png'), fullPage: true })
    browserReports.push({ name: 't18 actual drawBoard objects', domain: build.domain, reports, calls, errors, sourceSha256: build.originalSha256, importsReplaced: [], formalReadyProved: false, nativeDeviceProved: false })
  } finally { await context.close() }
})

test('工具页：NONE 独立挂载、重绘保留、精确超时、外链和释放', { concurrency: false, timeout: 60000 }, async () => {
  await ensureBrowser()
  const context = await browser.newContext({ viewport: { width: 352, height: 640 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  const url = 'https://hezo17.pages.dev/'
  const calls = [], errors = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  try {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
    await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'))
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', async route => {
      const target = new URL(route.request().url())
      if (target.href === url) return // 挂起请求测超时，不向第三方发送数据。
      if (target.origin !== new URL(baseUrl).origin) { errors.push(target.origin); return route.abort() }
      if (!target.pathname.startsWith('/api/')) return route.continue()
      calls.push(target.pathname)
      await pending
      return route.fulfill({ json: { runtime: { available: false, reason: 'NO_ELIGIBLE_SNAPSHOT' } } })
    })
    await page.goto(new URL('overlay.html', baseUrl).href, { waitUntil: 'domcontentloaded' })
    const click = selector => page.locator(selector).evaluate(el => el.click())
    await page.locator('#overlay[data-snapshot-status="loading"]').waitFor()
    await click('#tab-items')
    await click('#tab-tools')
    const frame = page.locator('.tools-frame'), fail = page.locator('.tools-fail')
    const original = await frame.elementHandle()
    assert.equal(await frame.getAttribute('src'), url)
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-same-origin allow-forms')
    assert.equal(await frame.getAttribute('referrerpolicy'), 'no-referrer')
    await frame.evaluate(el => {
      globalThis.srcChanges = 0
      new MutationObserver(rows => { globalThis.srcChanges += rows.length }).observe(el, { attributes: true, attributeFilter: ['src'] })
    })
    release()
    await page.locator('#overlay[data-snapshot-status="none"]').waitFor()
    const scale = () => frame.evaluate(el => el.style.transform)
    const before = await scale()
    await click('[aria-label="放大工具箱"]')
    assert.notEqual(await scale(), before)
    await click('[aria-label="重置工具箱缩放至100%"]')
    assert.equal(await scale(), before)
    assert.ok(await original.evaluate(el => el === document.querySelector('.tools-frame')))
    for (const attempt of [0, 1]) {
      if (attempt) await click('.tools-fail .retry-button')
      await page.clock.runFor(7999)
      assert.equal(await fail.isVisible(), false)
      await page.clock.runFor(1)
      assert.equal(await fail.isVisible(), true)
      assert.equal(await page.evaluate(() => globalThis.srcChanges), attempt)
    }
    await page.evaluate(() => {
      globalThis.opened = []
      globalThis.open = (...args) => globalThis.opened.push(args)
    })
    const open = page.getByRole('button', { name: '用浏览器打开' })
    await open.evaluate(el => el.click())
    await page.evaluate(() => { window.Kimi = { openExternal: value => globalThis.opened.push(value) } })
    await open.evaluate(el => el.click())
    assert.deepEqual(await page.evaluate(() => globalThis.opened), [[url, '_blank', 'noopener,noreferrer'], url])
    await click('.tools-fail .retry-button')
    await frame.dispatchEvent('error')
    assert.equal(await fail.isVisible(), true)
    await page.clock.runFor(9000)
    assert.equal(await page.evaluate(() => globalThis.srcChanges), 2)
    await click('[aria-label="关闭工具箱，返回原悬浮窗"]')
    assert.equal(await frame.count(), 0)
    assert.equal(await page.locator('#tab-items').getAttribute('aria-selected'), 'true')
    assert.deepEqual(calls, ['/api/manifest.json'])
    assert.deepEqual(errors, [])
  } finally { release(); await context.close() }
})
