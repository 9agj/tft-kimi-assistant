import type { ApiResponse, DatatftResponse, QualifiedSnapshot } from 'api-client'
import type { AugmentClass, BoardObject, Build, CompDetail, CompSource, Item, Lookups, LookupsUnit, PatchReference, Positioning, TierList, Trait } from 'types'
import type { AugmentRanking } from './utils/augmentRanking'
import type { EnhancedCompData } from './utils/compRating'
import type { LookupView } from './utils/presentation'
import { getLooseSnapshot, getQualifiedSnapshot, readQualifiedDocument } from 'api-client'
import { initApiClient } from './config/apiClient'
import { carousel, swaps } from './overlayAdvice'
import { gearPlan, lineupCode, matchesTrait, newGame, openingHints, progress, recommendations, tempo } from './overlayGuide'
import { boardObjectIssueLabel, boardObjectPositionText, boardObjectsState, boardObjectsStateLabel, hasPosition, objectsAtPosition } from './pages/CompDetailsPage/detailModel'
import { processComps } from './utils/compRating'
import { isRadiantItem, RADIANT_FRAME } from './utils/itemAppearance'
import { assetFallbackLabel, compDisplayName, formatMetric, formatSourceRaw, formatSourceTime, isFiniteMetric, LOOKUP_DETAIL_TITLE, LOOKUP_EXPLANATION, LOOKUP_HIDDEN, LOOKUP_PARTIAL, lookupTableNames, lookupView, sourceLabel, sourcePatchRows, sourceTimeLabel, STAR_PATH, unitAppearance } from './utils/presentation'
import { countCompTraits } from './utils/traitCounts'
import './tokens.css'
import './overlay.css'

type OverlayComp = EnhancedCompData & { compId: string }
type Tab = 'board' | 'items' | 'early' | 'late' | 'tools' | 'picks' | 'guide' | 'augments'
let game = newGame()
let augments = new Map<string, AugmentClass>()
let tiers: TierList[] = []
let guides: DatatftResponse | undefined
let ranking: AugmentRanking | undefined
let editing: { slot: number, list: 'choices' | 'augments' } | undefined
let groupIndex = 0
const extraState = new Map<string, 'loading' | 'done' | 'error'>()
const content = document.querySelector<HTMLElement>('#content')!
const picker = document.querySelector<HTMLButtonElement>('#comp-picker')!
const compName = document.querySelector<HTMLElement>('#comp-name')!
const compTier = document.querySelector<HTMLElement>('#comp-tier')!
const sourceStamp = document.querySelector<HTMLElement>('#source-stamp')!
const menu = document.querySelector<HTMLElement>('#comp-menu')!
const options = document.querySelector<HTMLElement>('#comp-options')!
const filters = document.querySelector<HTMLElement>('#tier-filters')!
const sourceFilters = document.querySelector<HTMLElement>('#source-filters')!
const optionCount = document.querySelector<HTMLElement>('#option-count')!
const metrics = document.querySelector<HTMLElement>('#metrics')!
const tabs = document.querySelector<HTMLElement>('#tabs')!
let comps: OverlayComp[] = []
let comp: OverlayComp | undefined
let detail: CompDetail | null = null
let tab: Tab = 'board'
let tierFilter = 'all'
let request = 0
let detailState: 'loading' | 'ready' | 'error' = 'loading'
let detailError: unknown = null
let snapshot: QualifiedSnapshot | null = null
let selectedSnapshot: QualifiedSnapshot | null = null
let detailSnapshot: QualifiedSnapshot | null = null
let snapshotFailure: unknown = null
// 资格门拒绝时退回宽松快照只读展示；与主界面一致，资格失败单独暴露。
let degraded: unknown = null
let poolFailure: unknown = null
let poolLoading = false
let selectionError = ''
let units: Record<string, LookupsUnit> = {}
let traits: Record<string, Trait> = {}
let items: Record<string, Item> = {}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) {
  const element = document.createElement(tag)
  element.className = cls
  if (text !== undefined)
    element.textContent = text
  return element
}

/** 原 transport cause 可能有循环引用；保原对象，只保证描述不会再次抛错。 */
function errorValue(value: unknown): string {
  try {
    return formatSourceRaw(value)
  }
  catch {
    return String(value)
  }
}
/** 原错误对象留在状态中；这里只把 code/issues/cause 全量展开供用户读取。 */
function errorMessage(error: unknown, seen = new Set<unknown>()): string {
  if (seen.has(error))
    return '（同一错误引用）'
  seen.add(error)
  const parts = [error instanceof Error ? error.message : typeof error === 'string' ? error : errorValue(error)]
  if (error && typeof error === 'object') {
    if ('code' in error && typeof error.code === 'string')
      parts.unshift(error.code)
    if ('issues' in error && Array.isArray(error.issues))
      parts.push(...error.issues.map(issue => errorValue(issue)))
    if ('cause' in error && error.cause !== undefined)
      parts.push(`原始原因：${errorMessage(error.cause, seen)}`)
  }
  return [...new Set(parts)].join('\n')
}
function hasSnapshotIssues(error: unknown): boolean {
  // client 的已知资格/承诺/内容错误带完整 issues；普通 transport 错误不反判已核内存污染。
  return !!error && typeof error === 'object' && 'issues' in error && Array.isArray(error.issues)
}
function identityText(handle: QualifiedSnapshot) {
  if (degraded)
    return `只读展示 · 未通过资格核对 · ${handle.identity.version}`
  return `已核启动内容 ${handle.identity.version} · 包 SHA-256 ${handle.identity.bundleSha256}（详情逐项核验）`
}
function publishIdentity() {
  const overlay = document.querySelector<HTMLElement>('#overlay')!
  overlay.dataset.snapshotStatus = snapshot ? snapshotFailure ? 'blocked' : 'ready' : poolLoading ? 'loading' : 'none'
  if (snapshot) {
    overlay.dataset.snapshotVersion = snapshot.identity.version
    overlay.dataset.snapshotBundleSha256 = snapshot.identity.bundleSha256
  }
  else {
    delete overlay.dataset.snapshotVersion
    delete overlay.dataset.snapshotBundleSha256
  }
}
function selectionQueryText() {
  const params = new URLSearchParams(location.search)
  return params.has('comp') ? `显式阵容 ID：${JSON.stringify(params.get('comp'))}；未匹配时不会回退为第一条。` : ''
}
const syncHelp = '可重新读取；数据同步仍在主界面「设置与数据更新」。原生悬浮窗可从原通知返回主界面，不在小窗申请系统权限。'

function statePanel(title: string, message: string, retry?: () => void) {
  const panel = node('section', retry ? 'state-panel is-error' : 'state-panel')
  panel.setAttribute('role', retry ? 'alert' : 'status')
  panel.append(node('strong', '', title), node('p', '', message))
  if (retry) {
    const button = node('button', 'retry-button', '重新读取')
    button.type = 'button'
    button.addEventListener('click', retry)
    panel.append(button)
  }
  return panel
}

function nameOf(row: OverlayComp) {
  return compDisplayName(row, units, traits)
}
function isOpgg(row: OverlayComp) {
  return row.source === 'opgg'
}
function tierOf(row: OverlayComp) {
  return (isOpgg(row) ? row.sourceTier : row.calculatedTier) || 'Unrated'
}
function tierText(tier: string) {
  return tier === 'Unrated' ? '未评级' : tier
}
function applyTier(badge: HTMLElement, row: OverlayComp) {
  const tier = tierOf(row)
  badge.textContent = tierText(tier)
  badge.dataset.tier = tier
  badge.dataset.ratingSource = isOpgg(row) ? 'opgg' : row.ratingSource
  badge.setAttribute('aria-label', `${isOpgg(row) ? 'OP.GG 原始评级' : '阵容评级'} ${tierText(tier)}`)
  badge.title = badge.getAttribute('aria-label')!
}
function tierBadge(row: OverlayComp) {
  const badge = node('span', 'comp-tier')
  applyTier(badge, row)
  return badge
}

function sourceText(source: CompSource) {
  const kind = source.sourceKind === 'recommended' ? '精选推荐' : source.sourceKind === 'stats' ? '统计榜' : ''
  return [sourceLabel(source.source), kind].filter(Boolean).join(' · ')
}
function stampText(source: CompSource, path: string, recordId: string, patchRef = source.sourceMeta?.patchRef) {
  const patches = sourcePatchRows(snapshot, path, recordId, patchRef)
  const labels = patches.map(row => `${row.sourceId ? `${row.sourceId} · ` : ''}${row.label}`)
  return [sourceText(source), new Set(patches.map(row => row.label)).size > 1 ? '多来源补丁' : '', ...labels, formatSourceTime(source.sourceUpdatedAt, source.fetchedAt, source.sourceMeta?.sourceTimeRole)].filter(Boolean).join(' · ')
}
function writeStamp(target: HTMLElement, source: CompSource, path: string, recordId: string, patchRef?: PatchReference) {
  target.replaceChildren(node('span', '', sourceText(source)))
  const patches = sourcePatchRows(snapshot, path, recordId, patchRef)
  if (new Set(patches.map(row => row.label)).size > 1)
    target.append(node('span', 'km-patch-label', ' · 多来源补丁'))
  for (const row of patches) {
    const label = node('span', 'km-patch-label', ` · ${row.sourceId ? `${row.sourceId} · ` : ''}${row.label}`)
    if (row.sourceId)
      label.dataset.sourceRef = row.sourceId
    label.dataset.patchStatus = row.patchInfo.status
    target.append(label)
  }
  target.append(node('span', 'km-source-time', ` · ${formatSourceTime(source.sourceUpdatedAt, source.fetchedAt, source.sourceMeta?.sourceTimeRole)}`))
}
/** 详情不合并列表来源；统计的 patch/time 永远不能补给未知详情。 */
function detailSource(): CompSource {
  return detail ?? {}
}
function appendProvenance() {
  if (!comp || !snapshot || detailSnapshot !== snapshot || !detail)
    return
  const path = `api/comps/${comp.compId}.json`
  const contexts: Array<{ label: string, source: CompSource, path: string, recordId: string, patchRef?: PatchReference }> = [
    { label: '详情原记录', source: detail, path, recordId: comp.compId, patchRef: detail.sourceMeta?.patchRef },
  ]
  const appendFacet = (facet: keyof CompDetail, label: string) => {
    const value = detail![facet]
    if (value === undefined || value === null || (Array.isArray(value) && !value.length) || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length))
      return
    const ownSource = typeof value === 'object' && !Array.isArray(value) && 'sourceMeta' in value ? value as CompSource : undefined
    // 数组的 metadata 只来自本份已核 detail；patchRef 缺失时由 t52 helper 精确取本 facet binding。
    contexts.push({ label, source: ownSource ?? detail!, path, recordId: `${comp!.compId}#/${facet}`, patchRef: ownSource?.sourceMeta?.patchRef })
  }
  if (tab === 'board') {
    appendFacet('positioning', '站位')
  }
  else if (tab === 'items') {
    if (detail.builds?.length)
      appendFacet('builds', '出装')
    else if (comp.builds?.length)
      contexts.push({ label: '列表成型推荐（独立于详情）', source: comp, path: 'api/comps.json', recordId: comp.compId, patchRef: comp.sourceMeta?.patchRef })
  }
  else if (tab === 'guide') {
    appendFacet('opggGuide', '运营')
  }
  else {
    appendFacet(tab === 'early' ? 'early_options' : 'options', tab === 'early' ? '过渡' : '变阵')
  }
  const disclosure = node('details', 'provenance')
  disclosure.append(node('summary', '', '来源与数据范围'))
  for (const context of contexts) {
    const { source, label, path, recordId, patchRef } = context
    const stamp = node('p', 'section-source')
    writeStamp(stamp, source, path, recordId, patchRef)
    stamp.prepend(document.createTextNode(`${label} · `))
    content.append(stamp)
    const meta = source.sourceMeta
    const rows: Array<[string, unknown]> = [
      ['内容', label],
      ['已核文档', path],
      ['精确记录/facet', recordId],
      ['来源', sourceText(source)],
      [sourceTimeLabel(meta?.sourceTimeRole), source.sourceUpdatedAt],
      ['抓取时间', source.fetchedAt],
      ['源时间角色', meta?.sourceTimeRole ?? '未披露'],
      ['数据类型', source.sourceKind],
      ['源评级', source.sourceTier],
      ['原始来源 ID', source.sourceId],
      ['来源网址', source.sourceUrl],
    ]
    if (meta) {
      const opgg = source.source === 'opgg'
      rows.push(['赛季', `S${meta.set}`], ['记录原补丁字段（非资格证明）', meta.patch], ['区域', meta.region], ['段位范围', meta.tier], [opgg ? '请求窗口' : '时间窗口', isFiniteMetric(meta.windowHours) ? `${meta.windowHours} 小时` : undefined], ['样本范围', typeof meta.population === 'string' ? meta.population : [meta.population?.scope, meta.population?.tiers?.join(' / '), meta.population?.phase].filter(Boolean).join(' · ')], [opgg ? meta.statScope === 'label' ? '阵容样本数' : '样本数' : '对局数', formatMetric(meta.gameCount, 'count')], ['登场分母', meta.pickRateBasis === 'player-games' ? opgg ? '玩家阵容观测（player-games）' : '玩家对局' : '未知'], ['revision（非补丁/时间）', meta.revision], ['artifactVersion（非补丁/时间）', meta.artifactVersion], ['runId（非补丁/时间）', meta.runId])
      if ('sourceUpdatedAtRaw' in meta)
        rows.push(['原始源时间（未作时区推断）', formatSourceRaw(meta.sourceUpdatedAtRaw)])
      if (opgg)
        rows.push(['统计口径', meta.statScope], ['样本分母', formatMetric(meta.sampleDenominator, 'count')])
    }
    const list = node('dl')
    list.dataset.documentPath = path
    list.dataset.recordId = recordId
    const appendRows = (values: Array<[string, unknown]>) => {
      for (const [name, value] of values) {
        if (value === undefined || value === null || value === '')
          continue
        list.append(node('dt', '', name), node('dd', '', formatSourceRaw(value)))
      }
    }
    appendRows(rows)
    for (const row of sourcePatchRows(snapshot, path, recordId, patchRef)) {
      appendRows([['本内容来源 key', row.sourceId || '未披露'], ['本来源补丁', row.label], ['补丁精度', row.patchInfo.status]])
      if (row.source) {
        appendRows([['来源族', row.source.family], ['已记录继承出处', row.patchInfo.inheritedFrom]])
        for (const basis of row.patchInfo.basis) {
          const evidence = row.source.evidence.find(entry => entry.id === basis.evidenceId)
          appendRows([['补丁原值与出处', `${basis.evidenceId} · ${basis.pointer}：${formatSourceRaw(evidence?.observed[basis.pointer])}`], ['证据捕获时间（非源更新）', evidence?.capturedAt]])
        }
      }
    }
    disclosure.append(list)
  }
  disclosure.append(node('p', 'sub', identityText(snapshot)))
  disclosure.append(node('p', 'sub', '顶部比率按接口百分数显示；原始比例元数据保留原口径。'))
  content.append(disclosure)
}

function lookupDisclosure(view: LookupView, ids: string[], equipment: string[]) {
  const disclosure = node('details', 'provenance lookup-provenance')
  disclosure.append(node('summary', '', LOOKUP_DETAIL_TITLE))
  if (view.partial)
    disclosure.append(node('p', 'lookup-conflict', `⚠ ${LOOKUP_PARTIAL}`))
  const appendRows = (table: 'units' | 'items', values: string[]) => {
    for (const id of new Set(values)) {
      const entry = view.entry(table, id)
      const name = table === 'units' ? units[id]?.name || id : items[id]?.name || id
      const heading = node('p', 'lookup-row', `${lookupTableNames[table]} ${name} · `)
      heading.append(node('span', entry?.badge ? 'lookup-badge' : '', entry?.badge ? `✓ ${entry.badge}` : '未纳入此表交叉核对'))
      disclosure.append(heading)
      if (!entry)
        continue
      const missing = entry.row.notCoveredSources.map(sourceLabel)
      if (missing.length)
        disclosure.append(node('p', 'lookup-conflict', `未覆盖：${missing.join('、')}`))
      for (const message of entry.warnings) disclosure.append(node('p', 'lookup-conflict', message))
    }
  }
  appendRows('units', ids)
  appendRows('items', equipment)
  disclosure.append(node('p', 'sub', LOOKUP_EXPLANATION))
  return disclosure
}
function appendLookupDisclosure() {
  if (!comp || !snapshot || detailSnapshot !== snapshot)
    return
  const view = lookupView(snapshot)
  if (!view)
    return
  // 先按未排序、未去重的原队伍解析副本，然后才汇总基础资料。过渡和变阵只列本页实体。
  const options = tab === 'early' ? detail?.early_options : tab === 'late' ? detail?.options : undefined
  const ids = tab === 'board' || tab === 'guide'
    ? comp.units ?? []
    : tab === 'items'
      ? currentBuilds().flatMap(build => build.unit ? [build.unit] : [])
      : Object.values(options ?? {}).flatMap(group => group.flatMap(row => row.unit_list?.split('&').filter(Boolean) ?? []))
  const equipment = tab === 'board' ? ids.flatMap((id, ordinal) => appearance(id, ordinal).items) : []
  if (tab === 'items' || tab === 'board') {
    for (const build of currentBuilds()) {
      equipment.push(...(build.buildName ?? []))
      if (tab === 'items' && build.unit)
        equipment.push(...appearance(build.unit, build.unitOrdinal).items)
    }
  }
  content.append(lookupDisclosure(view, ids, equipment))
}

/** 原生静态资源仍以 apiName.png 请求，.png → .webp 由 LocalServer 兼容。 */
function image(category: string, id: string, name = id) {
  const asset = node('span', 'asset-image')
  const img = node('img')
  img.loading = 'lazy'
  img.alt = name
  img.draggable = false
  const normalized = id.toLowerCase().trim()
  const assetId = category === 'items' ? normalized.replace(/^da_/, 't_') : normalized
  img.src = new URL(`./cdn/file/metatft/${category}/${assetId}.png`, document.baseURI).href
  img.addEventListener('error', () => {
    const trait = category === 'items' && name.includes('纹章') && items[id]?.associatedTraits?.[0]
    if (trait && !img.dataset.traitFallback) {
      img.dataset.traitFallback = trait
      img.alt = `${name} · 羁绊图标`
      img.src = new URL(`./cdn/file/metatft/traits/${encodeURIComponent(trait.toLowerCase())}.png`, document.baseURI).href
      return
    }
    asset.classList.add('asset-missing')
    asset.setAttribute('role', 'img')
    asset.setAttribute('aria-label', `${name} · 图标缺失`)
    asset.title = `${name} · 图标缺失`
    asset.replaceChildren(node('span', 'asset-initials', assetFallbackLabel(name)))
  })
  asset.append(img)
  return asset
}
/** 使用对象本身的图标；不经英雄 ID 猜图，不把未知对象映射为英雄。 */
function boardObjectImage(object: BoardObject) {
  const asset = node('span', 'asset-image')
  const missing = () => {
    asset.classList.add('asset-missing')
    asset.setAttribute('role', 'img')
    asset.setAttribute('aria-label', `${object.name} · 图标缺失`)
    asset.title = `${object.name} · 图标缺失`
    asset.replaceChildren(node('span', 'asset-initials', assetFallbackLabel(object.name)))
  }
  if (!object.icon) {
    missing()
  }
  else {
    const img = node('img')
    img.loading = 'lazy'
    img.alt = object.name
    img.draggable = false
    img.src = object.icon
    img.addEventListener('error', missing, { once: true })
    asset.append(img)
  }
  return asset
}
function boardObjectsDetails() {
  const objects = detail?.boardObjects ?? []
  const disclosure = node('details', 'provenance board-objects')
  disclosure.dataset.objectsState = boardObjectsState(detail?.boardObjectsComplete)
  disclosure.dataset.boardComplete = detail?.boardComplete === undefined ? 'unknown' : String(detail.boardComplete)
  disclosure.append(node('summary', '', `棋盘对象（${objects.length}） · ${boardObjectsStateLabel(detail?.boardObjectsComplete)} · ${detail?.boardComplete === true ? '整板完整' : detail?.boardComplete === false ? '整板不完整' : '整板完整性未知'}`))
  if (detail?.coverage)
    disclosure.append(node('p', 'note', `coverage：${formatSourceRaw(detail.coverage)}`))
  if (detail?.missingFields?.length)
    disclosure.append(node('p', 'note', `missingFields：${formatSourceRaw(detail.missingFields)}`))
  const list = node('ol')
  for (const object of objects) {
    const row = node('li', 'state-panel')
    row.dataset.boardObjectId = object.objectId
    row.dataset.boardSource = JSON.stringify(object.boardSource)
    row.append(node('strong', '', `${object.name} · ${object.slot ?? '槽位未知'}`), node('p', 'note', `${boardObjectPositionText(object)} · ${object.placementAvailable ? '位置可用' : '位置不可用'}`), node('p', 'note', `对象 ID：${object.objectId} · 源 ID：${formatSourceRaw(object.sourceId)} · 元数据 ID：${formatSourceRaw(object.metadataId)} · 类型：${object.kind}`), node('p', 'note', `rawCell：${formatSourceRaw(object.rawCell)}`), node('p', 'note', `boardSource：${formatSourceRaw(object.boardSource)}`), node('p', 'note', object.issues.length ? object.issues.map(code => `${boardObjectIssueLabel(code)}（${code}）`).join('；') : '来源未记录对象问题'))
    const icon = node('span', 'unit-avatar')
    icon.append(boardObjectImage(object))
    row.append(icon)
    list.append(row)
  }
  disclosure.append(list)
  return disclosure
}
function appearance(id: string, ordinal?: number) {
  if (!comp)
    return { items: [], stars: undefined }
  return unitAppearance({ ...comp, unitInstances: detail?.unitInstances ?? comp.unitInstances, builds: detail?.builds ?? comp.builds }, id, ordinal)
}
function appendPortrait(frame: HTMLElement, host: HTMLElement, id: string, ordinal?: number) {
  const { stars, items: equipment } = appearance(id, ordinal)
  if (stars) {
    frame.dataset.stars = host.dataset.stars = String(stars)
    const row = node('span', 'star')
    row.setAttribute('role', 'img')
    row.setAttribute('aria-label', `${stars}星`)
    for (let i = 0; i < stars; i++) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('viewBox', '0 0 24 24')
      svg.setAttribute('fill', 'currentColor')
      svg.setAttribute('aria-hidden', 'true')
      svg.setAttribute('focusable', 'false')
      const path = document.createElementNS(svg.namespaceURI!, 'path')
      path.setAttribute('d', STAR_PATH)
      svg.append(path)
      row.append(svg)
    }
    frame.append(row)
  }
  host.dataset.itemCount = String(equipment.length)
  host.dataset.unitItems = equipment.join(',')
  if (equipment.length) {
    frame.dataset.equipped = 'true'
    const row = node('span', 'unit-items')
    for (const item of equipment.slice(0, 3)) row.append(itemIcon(item))
    frame.append(row)
  }
  return { stars, equipment }
}
function setCost(element: HTMLElement, id: string) {
  const cost = units[id]?.cost
  element.dataset.cost = isFiniteMetric(cost) ? String(cost) : 'unknown'
}
function validOrdinal(ordinal: number | undefined): ordinal is number {
  return Number.isInteger(ordinal) && ordinal! >= 0 && ordinal! < (comp?.units?.length ?? 0)
}
function unit(id: string, showInstance = false, ordinal?: number, roster = false) {
  const element = node('div', 'unit')
  element.dataset.unitId = id
  if (validOrdinal(ordinal))
    element.dataset.unitOrdinal = String(ordinal)
  const avatar = node('span', 'unit-avatar')
  setCost(avatar, id)
  avatar.append(image('champions', id, units[id]?.name || id))
  const labels = node('span', 'unit-labels')
  labels.append(node('span', 'unit-name', units[id]?.name || id))
  if (validOrdinal(ordinal) && (comp?.units?.filter(unitId => unitId === id).length ?? 0) > 1) {
    const copy = comp!.units!.slice(0, ordinal + 1).filter(unitId => unitId === id).length
    labels.append(node('small', 'unit-meta', `副本 ${copy}`))
  }
  const cost = units[id]?.cost
  const state = lookupView(snapshot)?.entry('units', id)?.row.fields.cost?.state
  const price = state === 'hidden-conflict' ? LOOKUP_HIDDEN : state === 'missing' ? '— · 源资料缺失' : `${isFiniteMetric(cost) ? cost : '—'}费${state === 'unchecked' ? ' · 未交叉核对' : ''}`
  labels.append(node('small', state && state !== 'checked' ? 'unit-meta lookup-conflict' : 'unit-meta', price))
  element.append(avatar, labels)
  if (showInstance) {
    avatar.classList.add('instance-avatar')
    const { stars, equipment } = appendPortrait(avatar, element, id, ordinal)
    if (roster) {
      if (!stars)
        labels.append(node('small', 'unit-meta', '星级暂缺'))
      const position = detail?.positioning?.find(p => p.unit === id && (p.unitOrdinal === ordinal || (p.unitOrdinal == null && comp?.units?.filter(x => x === id).length === 1)))?.position
      labels.append(node('small', 'unit-meta', hasPosition(position) ? `来源站位 ${position} · 第${4 - Math.floor((position - 1) / 7)}行第${(position - 1) % 7 + 1}列` : '站位暂缺'))
      labels.append(node('small', 'unit-meta', equipment.length ? equipment.map(key => items[key]?.name || key).join('、') : '暂无随身装备'))
    }
  }
  return element
}
function itemIcon(id: string) {
  const frame = node('span', 'kimi-item-icon')
  frame.dataset.itemId = id
  frame.title = items[id]?.name || id
  const radiant = isRadiantItem(items[id])
  frame.dataset.itemFrame = radiant ? 'Radiant' : 'Normal'
  frame.append(image('items', id, items[id]?.name || id))
  if (radiant) {
    const border = node('img', 'radiant-frame')
    border.src = new URL(RADIANT_FRAME, document.baseURI).href
    border.alt = ''
    border.draggable = false
    border.setAttribute('aria-hidden', 'true')
    border.addEventListener('error', () => border.remove(), { once: true })
    frame.append(border)
  }
  return frame
}
function itemTile(id: string) {
  const tile = node('span', 'item-tile')
  tile.append(itemIcon(id), node('small', 'item-name', items[id]?.name || id))
  return tile
}

function action(label: string, run: () => void, cls = 'guide-action') {
  const button = node('button', cls, label)
  button.type = 'button'
  button.addEventListener('click', run)
  return button
}

const shortcuts = node('div', 'guide-nav')
const fixed = action('固定', () => openGuide(game.pinned), 'guide-action guide-fixed')
fixed.id = 'overlay-fixed'
shortcuts.append(fixed)
for (const [id, label] of [['picks', '推荐'], ['guide', '攻略'], ['augments', '强化']] as const) {
  const button = action(label, () => go(tab === id ? 'board' : id))
  button.id = `tab-${id}`
  button.dataset.tab = id
  button.setAttribute('aria-controls', 'content')
  shortcuts.append(button)
}
picker.after(shortcuts)
const facts = node('section', 'guide-facts')
facts.append(sourceStamp, metrics)

function setMenu(open: boolean) {
  shortcuts.inert = open
  menu.hidden = !open
  picker.setAttribute('aria-expanded', String(open))
  // 内容失活后，短窗内展开列表也只有一个可滚动交互区域。
  content.inert = open
  tabs.inert = open
}
function matchesFilter(row: OverlayComp) {
  if (tierFilter === 'all')
    return true
  if (tierFilter === 'opgg')
    return isOpgg(row)
  if (tierFilter === 'Unrated')
    return tierOf(row) === 'Unrated'
  return !isOpgg(row) && tierOf(row) === tierFilter
}
function renderOptions() {
  options.replaceChildren()
  const filtered = comps.filter(matchesFilter)
  optionCount.textContent = `${filtered.length} / ${comps.length} 套阵容`
  for (const row of filtered) {
    const option = node('button', 'comp-option')
    option.type = 'button'
    option.setAttribute('role', 'option')
    const selected = row.compId === comp?.compId
    option.setAttribute('aria-selected', String(selected))
    option.dataset.compId = row.compId
    option.dataset.tier = tierOf(row)
    const copy = node('span', 'option-copy')
    copy.append(node('span', 'option-name', nameOf(row)), node('span', 'option-source', stampText(row, 'api/comps.json', row.compId)))
    const right = node('span', 'option-numbers')
    right.append(node('span', 'option-avg', `均排 ${formatMetric(row.statsAvailable === false ? undefined : row.avg, 'rank')}`))
    if (selected)
      right.append(node('span', 'option-selected', '✓ 当前'))
    option.append(tierBadge(row), copy, right)
    option.addEventListener('click', () => {
      setMenu(false)
      if (tab === 'picks' || tab === 'augments')
        go('guide', false)
      void select(row.compId)
    })
    options.append(option)
  }
  if (!filtered.length) {
    const empty = statePanel('暂无匹配阵容', '当前快照在此筛选下为空。')
    const reset = node('button', 'retry-button', '查看全部')
    reset.type = 'button'
    reset.addEventListener('click', () => changeFilter('all'))
    empty.append(reset)
    options.append(empty)
  }
}
function changeFilter(grade: string) {
  tierFilter = grade
  for (const button of menu.querySelectorAll<HTMLButtonElement>('[data-filter]')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === grade))
  }
  renderOptions()
  options.scrollTop = 0
}
function renderFilters() {
  filters.replaceChildren()
  sourceFilters.replaceChildren()
  const grades = [['all', '全部'], ['S', 'S'], ['A', 'A'], ['B', 'B'], ['C', 'C'], ['D', 'D']]
  if (comps.some(isOpgg))
    grades.push(['opgg', 'OP.GG 原评级'])
  if (comps.some(row => tierOf(row) === 'Unrated'))
    grades.push(['Unrated', '未评级'])
  for (const [grade, label] of grades) {
    const button = node('button', '', label)
    button.type = 'button'
    button.dataset.filter = grade
    button.setAttribute('aria-pressed', String(grade === tierFilter))
    button.addEventListener('click', () => changeFilter(grade!))
    ;(grade === 'opgg' || grade === 'Unrated' ? sourceFilters : filters).append(button)
  }
  sourceFilters.hidden = !sourceFilters.childElementCount
}

function buildCard(build: Build, showStatistics: boolean) {
  const card = node('div', 'build-card')
  if (validOrdinal(build.unitOrdinal))
    card.dataset.unitOrdinal = String(build.unitOrdinal)
  const icons = node('div', 'item-icons')
  for (const id of build.buildName ?? []) icons.append(itemTile(id))
  if (!icons.childElementCount)
    icons.append(node('span', 'sub', '来源暂缺装备明细'))
  card.append(unit(build.unit!, true, build.unitOrdinal), icons)
  const hasStatistics = (detail?.statsAvailable ?? comp?.statsAvailable) !== false && (isFiniteMetric(build.count) || isFiniteMetric(build.avg))
  if (showStatistics) {
    const meta = node('div', 'build-meta')
    meta.append(node('span', 'recommendation', hasStatistics ? '出装统计' : '成型推荐'), node('span', 'sub', `样本 ${formatMetric(hasStatistics ? build.count : undefined, 'count')} · 均排 ${formatMetric(hasStatistics ? build.avg : undefined, 'rank')}`))
    card.append(meta)
  }
  return card
}
function currentBuilds() {
  const builds = detail?.builds?.length ? detail.builds : comp?.builds ?? []
  return builds.filter((build) => {
    if (!build.unit)
      return false
    if (build.unitOrdinal !== undefined)
      return validOrdinal(build.unitOrdinal) && comp?.units?.[build.unitOrdinal] === build.unit
    return comp?.source !== 'opgg' && comp?.units?.includes(build.unit)
  })
}
function drawBoard() {
  if (!comp)
    return
  const cells = new Map<number, Positioning>()
  for (const position of detail?.positioning ?? []) {
    if (position.unit && Number.isInteger(position.position) && position.position! >= 1 && position.position! <= 28) {
      cells.set(position.position!, position)
    }
  }
  const boardObjects = detail?.boardObjects ?? []
  const hasObjects = boardObjects.some(object => hasPosition(object.position))
  if (!cells.size && !hasObjects) {
    content.append(statePanel('暂无站位数据', `${sourceText(detailSource())} 暂未提供站位，以下保留完整队伍与推荐出装。`))
  }
  else {
    content.append(node('div', 'legend', '前排'))
    const board = node('div', 'board')
    board.setAttribute('aria-label', '4行7列棋盘，上方前排，下方后排')
    // 接口已归一到1..28；屏幕行=3-row 与公共 getRowCol 一致，绝不二次转换源站坐标。
    for (let row = 3; row >= 0; row--) {
      const line = node('div', 'board-row')
      line.dataset.boardRow = String(3 - row)
      for (let col = 1; col <= 7; col++) {
        const position = row * 7 + col
        const placedUnit = cells.get(position)
        const id = placedUnit?.unit
        const objects = objectsAtPosition(boardObjects, position)
        const object = !id && objects.length === 1 && objects[0]!.placementAvailable ? objects[0] : undefined
        const cell = node('div', id || object ? 'cell' : 'cell empty')
        cell.dataset.position = String(position)
        cell.dataset.boardRow = String(3 - row)
        cell.dataset.boardCol = String(col - 1)
        if (id) {
          cell.dataset.unitId = id
          if (validOrdinal(placedUnit?.unitOrdinal))
            cell.dataset.unitOrdinal = String(placedUnit.unitOrdinal)
          setCost(cell, id)
          cell.title = units[id]?.name || id
          const face = node('span', 'cell-face')
          face.append(image('champions', id, units[id]?.name || id))
          cell.append(face)
          appendPortrait(cell, cell, id, placedUnit?.unitOrdinal)
        }
        else if (object) {
          cell.dataset.boardObjectId = object.objectId
          cell.title = `${object.name} · ${object.slot ?? '槽位未知'}`
          const face = node('span', 'cell-face')
          face.append(boardObjectImage(object))
          cell.append(face)
        }
        else {
          cell.setAttribute('aria-label', `${position}号空格`)
        }
        line.append(cell)
      }
      board.append(line)
    }
    content.append(board, node('div', 'legend', '后排 · 来源站位，非实时对局识别'))
  }
  const disclosure = node('details', 'provenance roster-details')
  disclosure.append(node('summary', '', `棋子明细（${comp.units?.length ?? 0}） · 成型队伍`))
  const roster = node('div', 'units roster')
  for (const [ordinal, id] of (comp.units ?? []).entries()) roster.append(unit(id, true, ordinal, true))
  disclosure.append(roster)
  content.append(disclosure, boardObjectsDetails())
  const placedCounts = new Map<string, number>()
  for (const placedUnit of cells.values()) {
    const id = placedUnit.unit!
    placedCounts.set(id, (placedCounts.get(id) ?? 0) + 1)
  }
  const missing = (comp.units ?? []).filter((id) => {
    const remaining = placedCounts.get(id) ?? 0
    if (remaining > 0) {
      placedCounts.set(id, remaining - 1)
      return false
    }
    return true
  })
  if (cells.size && missing.length)
    content.append(node('p', 'note', `来源暂缺 ${missing.length} 个弈子站位：${missing.map(id => units[id]?.name || id).join('、')}`))
  const tags = node('div', 'traits')
  for (const trait of countCompTraits(comp.units ?? [], comp.traits ?? [], units, traits)) {
    const tag = node('span', 'trait')
    tag.dataset.traitId = trait.id
    tag.dataset.count = String(trait.count)
    tag.title = trait.sourceThreshold ? '数量按源站激活档位显示' : trait.threshold ? `实际弈子数量；激活档位 ${trait.threshold}` : '实际弈子数量'
    tag.append(image('traits', trait.id, trait.name), node('span', 'trait-count', String(trait.count)), document.createTextNode(trait.name))
    tags.append(tag)
  }
  if (tags.childElementCount)
    content.append(tags)
  const builds = currentBuilds()
  if (builds.length) {
    content.append(node('h2', 'section-heading', '核心出装'))
    for (const build of builds) content.append(buildCard(build, false))
  }
}
function drawItems() {
  const builds = currentBuilds()
  if (!builds.length) {
    content.append(statePanel('暂无出装明细', `${sourceText(detailSource())} 暂未提供该阵容的推荐装备。`))
    return
  }
  if (!comp)
    return
  const plan = gearPlan(comp.compId, builds, items, game)
  const label = (key: string) => items[key]?.name || key
  const craftable = plan.slots.flatMap(slot => slot.pieces.filter(p => p.craftable).map(p => label(p.id)))
  const gap = plan.missing.map(p => `${label(p.id)} ×${p.count}`).join('、')
  content.append(node('p', 'guide-tempo', `抢件：${gap || (plan.parts.length ? '已知配方无缺口' : '配方暂缺')}`), node('p', 'note', `单件可合：${craftable.join('、') || '暂无'}。按每人首套计算，点成装标记已有；只记录手上未使用的散件。`))
  if (plan.parts.length) {
    const parts = node('details', 'provenance')
    parts.append(node('summary', '', '记录散件'))
    for (const id of plan.parts) parts.append(rowOf(itemIcon(id), node('span', 'guide-grow', label(id)), counter(label(id), game.parts, id)))
    content.append(parts)
  }
  for (const hint of carousel(plan.slots, game.parts, id => units[id]?.role ?? '', label)) {
    content.append(node('p', 'note', hint))
  }
  for (const slot of plan.slots) {
    const { primary, alternatives, pieces } = slot
    if (!primary?.unit)
      continue
    const role = units[primary.unit]?.role
    const tag = role?.endsWith('Tank') ? '坦克' : role?.endsWith('Carry') || role?.endsWith('Caster') ? '输出' : ''
    const card = buildCard(primary, true)
    if (tag)
      card.querySelector('.unit-labels')?.append(node('small', 'unit-meta', tag))
    const icons = card.querySelector('.item-icons')
    icons?.replaceChildren()
    for (const piece of pieces) {
      const button = action('', () => {
        if (!game.equipped.delete(piece.key))
          game.equipped.add(piece.key)
        redraw()
      }, 'guide-gear')
      button.setAttribute('aria-pressed', String(piece.owned))
      button.append(itemTile(piece.id), node('small', 'sub', piece.owned ? '已拥有' : piece.recipe.map(label).join(' + ') || '配方暂缺'))
      icons?.append(button)
    }
    content.append(card)
    if (alternatives.length) {
      const pairs = swaps(slot, label)
      if (pairs.length)
        content.append(node('p', 'note', `单件平替：${pairs.join('；')}`))
      const more = node('details', 'provenance')
      more.append(node('summary', '', `${units[primary.unit]?.name || primary.unit} · 备选出装 ${alternatives.length} 套`))
      for (const build of alternatives) more.append(buildCard(build, true))
      content.append(more)
    }
  }
  if (!plan.slots.length) {
    for (const build of builds) content.append(buildCard(build, true))
  }
}
function drawOptions(early: boolean) {
  const data = (early ? detail?.early_options : detail?.options) ?? {}
  const levels = Object.keys(data).filter(level => data[level]?.length).sort((a, b) => Number(a) - Number(b))
  if (!levels.length) {
    content.append(statePanel(`暂无${early ? '过渡' : '变阵'}数据`, `${sourceText(detailSource())} 暂未提供该阵容的${early ? '过渡' : '变阵'}方案。`))
    return
  }
  for (const level of levels) {
    content.append(node('h2', 'section-heading', `${level} 人口`))
    for (const row of data[level] ?? []) {
      const card = node('div', 'option-card')
      const list = node('div', 'units')
      for (const id of row.unit_list?.split('&').filter(Boolean) ?? []) list.append(unit(id))
      if (!list.childElementCount)
        list.append(node('p', 'sub', '来源暂缺队伍明细'))
      const meta = node('div', 'option-meta')
      meta.append(node('span', '', `样本 ${formatMetric(row.count, 'count')}`), node('span', '', `均排 ${formatMetric(row.avg, 'rank')}`))
      card.append(list, meta)
      content.append(card)
    }
  }
}
const TOOL_URL = 'https://hezo17.pages.dev/'
const TOOL_LOGICAL_WIDTH = 420
const TOOL_LOAD_TIMEOUT_MS = 8000
const TOOL_SCALE_KEY = 'kimi.tools.scale'
let toolScale = readToolScale()
let previousContentTab: Exclude<Tab, 'tools'> = 'board'
let activeToolsResources: { timeout?: ReturnType<typeof globalThis.setTimeout>, observer?: ResizeObserver } | undefined

function disposeTools() {
  if (!activeToolsResources)
    return
  if (activeToolsResources.timeout !== undefined)
    globalThis.clearTimeout(activeToolsResources.timeout)
  activeToolsResources.observer?.disconnect()
  activeToolsResources = undefined
}

function readToolScale() {
  try {
    const raw = Number(globalThis.localStorage.getItem(TOOL_SCALE_KEY))
    if (Number.isFinite(raw) && raw >= 0.6 && raw <= 1.4)
      return raw
  }
  catch { /* localStorage 不可用时保持 1 */ }
  return 1
}

function writeToolScale(next: number) {
  toolScale = next
  try {
    globalThis.localStorage.setItem(TOOL_SCALE_KEY, String(next))
  }
  catch { /* 忽略持久化失败 */ }
}

/** 工具箱：实时加载线上站，按容器宽度等比缩放（逻辑宽 420 CSS px），三档 ±/% 记忆。 */
function drawTools() {
  const stage = node('section', 'tools-stage')
  const bar = node('div', 'tools-bar')
  const title = node('span', 'tools-title', '弈士工具箱 · 金铲铲 S19 求解器')
  const minus = node('button', 'tools-zoom', '−')
  const percent = node('button', 'tools-zoom tools-zoom-value', `${Math.round(toolScale * 100)}%`)
  const plus = node('button', 'tools-zoom', '+')
  minus.type = 'button'
  percent.type = 'button'
  plus.type = 'button'
  minus.setAttribute('aria-label', '缩小工具箱')
  percent.setAttribute('aria-label', '重置工具箱缩放至100%')
  plus.setAttribute('aria-label', '放大工具箱')

  const viewport = node('div', 'tools-viewport')
  const frame = document.createElement('iframe')
  frame.className = 'tools-frame'
  frame.title = '弈士工具箱'
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.loading = 'eager'
  let loaded = false
  let layout = () => {}
  const resources: { timeout?: ReturnType<typeof globalThis.setTimeout>, observer?: ResizeObserver } = {}
  activeToolsResources = resources

  const fail = node('div', 'tools-fail', '工具加载失败，可使用浏览器打开或重试。')
  fail.hidden = true
  fail.setAttribute('role', 'alert')
  const retry = node('button', 'retry-button', '重试')
  retry.type = 'button'
  const clearLoadTimeout = () => {
    if (resources.timeout !== undefined)
      globalThis.clearTimeout(resources.timeout)
    resources.timeout = undefined
  }
  const armLoadTimeout = () => {
    clearLoadTimeout()
    loaded = false
    fail.hidden = true
    resources.timeout = globalThis.setTimeout(() => {
      if (!loaded)
        fail.hidden = false
    }, TOOL_LOAD_TIMEOUT_MS)
  }
  retry.addEventListener('click', () => {
    armLoadTimeout()
    frame.src = TOOL_URL
  })
  fail.append(retry)
  frame.addEventListener('load', () => {
    loaded = true
    clearLoadTimeout()
    fail.hidden = true
    layout()
  })
  frame.addEventListener('error', () => {
    loaded = false
    clearLoadTimeout()
    fail.hidden = false
  })

  const open = node('button', 'tools-zoom', '用浏览器打开')
  open.type = 'button'
  open.addEventListener('click', () => {
    if (window.Kimi?.openExternal)
      window.Kimi.openExternal(TOOL_URL)
    else globalThis.open?.(TOOL_URL, '_blank', 'noopener,noreferrer')
  })
  const close = node('button', 'tools-zoom', '关闭')
  close.type = 'button'
  close.setAttribute('aria-label', '关闭工具箱，返回原悬浮窗')
  close.addEventListener('click', () => {
    go(previousContentTab)
    document.getElementById(`tab-${previousContentTab}`)?.focus()
  })
  bar.append(title, minus, percent, plus, open, close)

  layout = () => {
    const width = viewport.clientWidth || TOOL_LOGICAL_WIDTH
    const height = viewport.clientHeight || 640
    const scale = (width / TOOL_LOGICAL_WIDTH) * toolScale
    frame.style.width = `${TOOL_LOGICAL_WIDTH}px`
    frame.style.height = `${Math.ceil(height / scale)}px`
    frame.style.transform = `scale(${scale})`
  }
  minus.addEventListener('click', () => {
    writeToolScale(Math.max(0.6, Math.round((toolScale - 0.1) * 10) / 10))
    updateZoomControls()
    layout()
  })
  plus.addEventListener('click', () => {
    writeToolScale(Math.min(1.4, Math.round((toolScale + 0.1) * 10) / 10))
    updateZoomControls()
    layout()
  })
  percent.addEventListener('click', () => {
    writeToolScale(1)
    updateZoomControls()
    layout()
  })
  function updateZoomControls() {
    percent.textContent = `${Math.round(toolScale * 100)}%`
    minus.disabled = toolScale <= 0.6
    plus.disabled = toolScale >= 1.4
  }

  frame.src = TOOL_URL
  viewport.append(frame, fail)
  stage.append(bar, viewport)
  content.append(stage)
  armLoadTimeout()
  if (typeof globalThis.ResizeObserver === 'function') {
    resources.observer = new globalThis.ResizeObserver(layout)
    resources.observer.observe(viewport)
  }
  updateZoomControls()
  layout()
}

function redraw() {
  const top = content.scrollTop
  render()
  content.scrollTop = top
}

function rowOf(...children: HTMLElement[]) {
  const line = node('div', 'guide-line')
  line.append(...children)
  return line
}

function counter(label: string, counts: Map<string, number>, id: string) {
  const n = counts.get(id) ?? 0
  const minus = action('−', () => {
    counts.set(id, n - 1)
    redraw()
  })
  const plus = action('+', () => {
    counts.set(id, n + 1)
    redraw()
  })
  minus.disabled = n === 0
  minus.setAttribute('aria-label', `${label} 减一`)
  plus.setAttribute('aria-label', `${label} 加一`)
  return rowOf(minus, node('strong', 'guide-count', String(n)), plus)
}

function openGuide(id: string) {
  go('guide', false)
  void select(id)
}

function avoid(id: string) {
  game.excluded.add(id)
  if (game.locked === id)
    game.locked = ''
  go('picks')
}

let openLedger = ''
function drawPicks() {
  const owned = game.augments.flatMap(id => augments.get(id) ?? [])
  const picks = recommendations(comps, game, owned, items)
  const bar = rowOf(node('strong', 'guide-grow', `推荐 ${picks.length} 套`))
  if (game.locked)
    bar.append(action('返回锁阵', () => openGuide(game.locked)))
  if (game.pinned)
    bar.append(action('固定详情', () => openGuide(game.pinned)))
  if (game.excluded.size) {
    bar.append(action(`恢复 ${game.excluded.size} 套`, () => {
      game.excluded.clear()
      render()
    }))
  }
  content.append(bar)
  for (const { row, matches, ready, emblems, parts, score } of picks) {
    const card = action('', () => openGuide(row.compId), 'guide-pick')
    const copy = node('span', 'guide-grow')
    copy.append(node('strong', '', nameOf(row)), node('small', '', `${tempo(row)} · 已购 ${ready}/${row.units?.length ?? 0} · 强化关联 ${matches}`), node('small', '', `${sourceText(row)} · 均排 ${formatMetric(row.statsAvailable === false ? undefined : row.avg, 'rank')}`))
    copy.append(node('small', '', `纹章 ${emblems} · 散件 ${parts} · 匹配分 ${score}`))
    card.append(tierBadge(row), copy)
    content.append(rowOf(card, action('避同行', () => avoid(row.compId))))
  }
  if (!picks.length)
    content.append(statePanel('已避开所有阵容', '点上方恢复，再选择要看的阵容。'))
  content.append(node('p', 'note', '关联强化、纹章各 3 分，已购棋子每张 2 分，匹配散件每件 1 分。同分沿用阵容榜顺序。'))
  const ledger = (title: string, ids: string[], counts: Map<string, number>, champions = false) => {
    const list = node('details', 'provenance')
    list.append(node('summary', '', title))
    const fill = () => {
      if (list.childElementCount > 1)
        return
      for (const id of ids) {
        const label = (champions ? units[id]?.name : items[id]?.name) || id
        const hint = champions ? openingHints(counts.get(id) ?? 0) : ''
        list.append(rowOf(champions ? unit(id) : itemIcon(id), node('span', 'guide-grow', hint || (champions ? '' : label)), counter(label, counts, id)))
      }
    }
    list.open = openLedger === title
    if (list.open)
      fill()
    list.ontoggle = () => {
      if (!list.isConnected)
        return
      if (list.open) {
        openLedger = title
        fill()
      }
      else if (openLedger === title) {
        openLedger = ''
      }
    }
    content.append(list)
  }
  ledger('开局散件', Object.keys(items).filter(id => id.includes('_Component_')), game.parts)
  ledger('转职纹章', Object.keys(items).filter(id => items[id]?.name?.includes('纹章')), game.emblems)
  const costs = new Set(Object.values(units).map(u => u.cost ?? 0).filter(n => n > 0))
  for (const cost of [...costs].sort((a, b) => a - b)) {
    ledger(`${cost} 费棋子`, Object.keys(units).filter(id => units[id]?.cost === cost), game.bought, true)
  }
  const reset = action('重置本局', () => {
    reset.replaceWith(action('确认清空本局记录', () => {
      game = newGame()
      editing = undefined
      render()
    }), action('取消', render))
  })
  content.append(rowOf(action('刷新数据', () => {
    void loadPool(comp?.compId)
  }), reset))
}

// 可选文档只在打开对应面板时读取；切换阵容复用本代文档，切换快照不复用。
async function readExtra(handle: QualifiedSnapshot, path: 'api/datatft.json' | 'api/augmentRanking.json') {
  if (extraState.has(path) || !handle.manifest.files.some(file => file.path === path))
    return
  extraState.set(path, 'loading')
  try {
    const doc = await readQualifiedDocument(handle, path)
    if (handle !== snapshot || snapshotFailure)
      return
    if (path === 'api/datatft.json') {
      const data = doc as DatatftResponse
      if (data.success && data.guides)
        guides = data
    }
    else {
      const data = doc as ApiResponse<AugmentRanking>
      if (data.success && data.data?.isCurrentSet && data.data.rankingSet === 'TFTSet19' && Array.isArray(data.data.groups))
        ranking = data.data
    }
    extraState.set(path, 'done')
  }
  catch (error) {
    if (handle !== snapshot)
      return
    extraState.set(path, 'error')
    if (hasSnapshotIssues(error)) {
      ++request
      poolLoading = false
      snapshotFailure = error
      picker.disabled = true
      setMenu(false)
      render()
      return
    }
  }
  if (!poolLoading && tab === (path === 'api/datatft.json' ? 'guide' : 'augments'))
    redraw()
}

function extra(path: 'api/datatft.json' | 'api/augmentRanking.json') {
  if (!snapshot || poolLoading || snapshotFailure)
    return
  void readExtra(snapshot, path)
  if (extraState.get(path) === 'loading')
    content.append(node('p', 'sub', '正在读取补充资料…'))
  if (extraState.get(path) === 'error') {
    content.append(action('补充资料读取失败，重试', () => {
      extraState.delete(path)
      redraw()
    }))
  }
}

function drawGuide(row: OverlayComp) {
  const id = row.compId
  const locked = game.locked === id
  const pinned = game.pinned === id
  const roster = row.units ?? []
  const { ready, missing } = progress(roster, game.bought)
  const names = (list: string[]) => list.map(key => units[key]?.name || key).join('、')
  const stars = roster.filter((key, ordinal) => (appearance(key, ordinal).stars ?? 0) >= 3 || row.stars?.includes(key))
  const lock = action(locked ? '解锁' : game.locked ? '改锁此阵' : '锁阵', () => {
    game.locked = locked ? '' : id
    game.excluded.delete(id)
    render()
  })
  lock.setAttribute('aria-pressed', String(locked))
  const pin = action(pinned ? '取消固定' : '固定', () => {
    game.pinned = pinned ? '' : id
    redraw()
  })
  pin.setAttribute('aria-pressed', String(pinned))
  content.append(rowOf(node('strong', 'guide-grow', `${locked ? '已锁 · ' : ''}成型 ${ready}/${roster.length}`), lock, pin, action(game.excluded.has(id) ? '恢复推荐' : '避同行', () => {
    if (game.excluded.delete(id))
      redraw()
    else
      avoid(id)
  })))
  content.append(node('p', 'guide-tempo', `${tempo(row)} · ${roster.length} 人口 · ${missing.length ? `缺 ${names(missing)}` : roster.length ? '已集齐' : '名单暂缺'}`), node('p', 'note', `追三：${names(stars) || '来源未标记'}。按上阵副本手动记牌，不推断星级。`))
  if (game.locked && !locked)
    content.append(action('返回锁阵', () => openGuide(game.locked)))
  const upgrades = [...game.bought].filter(([, count]) => count >= 2).map(([key, count]) => `${names([key])} ${openingHints(count)}`)
  const parts = [...game.parts].filter(([, count]) => count > 0).map(([key, count]) => `${items[key]?.name || key} ×${count}`)
  content.append(node('h2', 'section-heading', '开局手记 · 当前卡池'))
  content.append(rowOf(node('span', 'guide-grow', upgrades.join('、') || '暂无对子或可升星棋子'), action('记棋子', () => go('picks'))))
  content.append(rowOf(node('span', 'guide-grow', `散件：${parts.join('、') || '暂无'}`), action('记散件', () => go('items'))))
  const code = lineupCode(roster, units)
  const copy = action(code ? '复制阵容码' : '复制棋子名单', async () => {
    const text = code || names(roster)
    try {
      await navigator.clipboard.writeText(text)
      copy.textContent = '已复制'
    }
    catch {
      copy.replaceWith(node('p', 'guide-text', `复制受限，请手动复制：${text}`))
    }
  })
  copy.disabled = !roster.length
  content.append(rowOf(copy, action('记强化', () => go('augments')), action('看推荐', () => go('picks'))))
  if (!code)
    content.append(node('p', 'sub', '无可核验的导入码，棋子名单仅供查看。'))
  const op = detail?.opggGuide
  if (!isOpgg(row) || row.sources?.includes('datatft'))
    extra('api/datatft.json')
  const guide = guides?.guides[id]
  const tips = typeof guide?.tips === 'string' ? guide.tips : guide?.tips?.map(tip => tip.description).filter(Boolean).join('\n')
  const sections = [
    ['开局', guide?.open],
    ['运营', guide?.early],
    ['核心装', guide?.core],
    ['中期', guide?.mid],
    ['后期', guide?.final],
    ['局内细节', tips],
    ['条件', guide?.conditions],
  ]
  if (guide)
    content.append(node('h2', 'section-heading', `dataTFT · ${guide.title}`), node('p', 'sub', stampText({ source: 'datatft', sourceUpdatedAt: guide.updateTime }, 'api/datatft.json', id)))
  for (const [title, body] of sections) {
    if (body)
      content.append(node('p', 'guide-text', `${title}：${body}`))
  }
  if (op) {
    content.append(node('h2', 'section-heading', `OP.GG · ${op.title || '运营'}`))
    for (const body of [op.summary, op.sections?.key, op.sections?.early, op.sections?.mid, op.sections?.late, op.augmentGuide, op.augmentPriority?.join('、')]) {
      if (body)
        content.append(node('p', 'guide-text', body))
    }
    for (const variant of op.buildup ?? []) {
      for (const [level, note] of Object.entries(variant.notes ?? {})) {
        content.append(node('p', 'guide-text', `${variant.name || '过渡'} ${level} 人口：${note}`))
      }
    }
  }
  if (!guide && !op) {
    for (const level of [4, 6, 8]) {
      const line = (level === 8 ? detail?.options : detail?.early_options)?.[level]?.[0]?.unit_list
      if (line)
        content.append(node('p', 'guide-text', `${level} 人口参考：${names(line.split('&').filter(Boolean))}`))
    }
  }
  const nine = detail?.options?.[9]?.[0]?.unit_list?.split('&').filter(Boolean)
  if (nine?.length) {
    const delta = (target: string[], current: string[]) => {
      const counts = new Map<string, number>()
      for (const key of current) counts.set(key, (counts.get(key) ?? 0) + 1)
      return progress(target, counts).missing
    }
    const add = delta(nine, roster)
    const drop = delta(roster, nine)
    content.append(node('p', 'guide-text', `9 人口参考：${add.length ? `上 ${names(add)}${drop.length ? `，换下 ${names(drop)}` : ''}` : names(nine)}`))
  }
  const holders = new Set<string>()
  for (const build of currentBuilds()) {
    for (const key of build.buildName ?? []) {
      if (build.unit && items[key]?.name?.includes('纹章'))
        holders.add(`${items[key]?.name} → ${names([build.unit])}`)
    }
  }
  if (holders.size)
    content.append(node('p', 'guide-text', `转职去向：${[...holders].slice(0, 4).join('；')}`))
  content.append(node('h2', 'section-heading', '本局已购'))
  for (const key of new Set(roster)) content.append(rowOf(unit(key), counter(units[key]?.name || key, game.bought, key)))
}

function drawAugments() {
  const edit = editing
  if (edit) {
    content.append(rowOf(action('返回', () => {
      editing = undefined
      render()
    }), ...tiers.map((tier, i) => {
      const button = action(tier.label || `组 ${i + 1}`, () => {
        groupIndex = i
        render()
      })
      button.setAttribute('aria-pressed', String(i === groupIndex))
      return button
    })))
    const grid = node('div', 'augment-grid')
    const ids = tiers[groupIndex]?.content?.flatMap(row => row.id ?? []) ?? [...augments.keys()]
    for (const id of ids) {
      const aug = augments.get(id)
      if (!aug)
        continue
      const choice = action(aug.name || id, () => {
        game[edit.list][edit.slot] = id
        editing = undefined
        render()
      })
      choice.disabled = game[edit.list].includes(id) || (edit.list === 'choices' && game.augments.includes(id))
      grid.append(choice)
    }
    if (!grid.childElementCount)
      content.append(node('p', 'note', '暂无可选强化。'))
    content.append(grid)
    return
  }
  const locked = comps.find(row => row.compId === game.locked)
  const back = action('返回阵容', () => go('guide'))
  content.append(rowOf(node('strong', 'guide-grow', locked ? `联动：${nameOf(locked)}` : '未锁阵 · 仅看通用评级'), back))
  extra('api/augmentRanking.json')
  if (ranking)
    content.append(node('p', 'sub', `${ranking.source} · ${formatSourceTime(ranking.sourceUpdatedAt, undefined)}`))
  const rounds = ['2-1', '3-2', '4-2']
  for (const list of ['choices', 'augments'] as const) {
    content.append(node('h2', 'section-heading', list === 'choices' ? '强化三选一 · 手动填候选' : '已选强化 · 点名称更换'))
    game[list].forEach((id, slot) => {
      const aug = augments.get(id)
      const round = list === 'choices' ? `候选 ${slot + 1}` : rounds[slot]
      const choose = action(`${round} · ${aug?.name || (list === 'choices' ? '选择' : '补记')}`, () => {
        editing = { list, slot }
        render()
      }, 'guide-action guide-grow')
      const line = rowOf(choose)
      if (aug) {
        const grade = ranking?.groups.find(group => group.content.some(entry => entry.id === id))?.label ?? '未评级'
        line.append(node('strong', 'sub', grade))
        if (list === 'choices') {
          const take = action('选它', () => {
            const index = game.augments.indexOf('')
            if (index >= 0) {
              game.augments[index] = id
              game.choices.fill('')
              render()
            }
          })
          take.disabled = !game.augments.includes('') || game.augments.includes(id)
          line.append(take)
        }
        line.append(action('删', () => {
          game[list][slot] = ''
          render()
        }))
      }
      content.append(line)
      if (aug) {
        const linked = locked && (matchesTrait(locked, aug) || (locked === comp && aug.name && detail?.opggGuide?.augmentPriority?.includes(aug.name)))
        content.append(node('p', 'guide-text', `${linked ? '锁阵关联 · ' : ''}${aug.desc || '说明暂缺'}`))
      }
    })
  }
}

function render() {
  publishIdentity()
  shortcuts.hidden = !comp || !!snapshotFailure || poolLoading
  const pinnedRow = comps.find(row => row.compId === game.pinned)
  fixed.hidden = !pinnedRow
  fixed.textContent = pinnedRow ? `已固定 · ${nameOf(pinnedRow)}` : ''
  fixed.setAttribute('aria-pressed', String(!!pinnedRow && pinnedRow === comp && tab === 'guide'))
  if (degraded)
    content.setAttribute('aria-description', '数据未通过资格核对，仅只读展示')
  else content.removeAttribute('aria-description')
  content.classList.toggle('is-tools', tab === 'tools')
  // 工具是独立网页，不经过阵容/快照状态门；数据回调重绘时保留现有 iframe。
  if (tab === 'tools') {
    content.setAttribute('aria-busy', 'false')
    if (!activeToolsResources) {
      content.replaceChildren()
      drawTools()
    }
    content.scrollTop = 0
    return
  }
  disposeTools()
  // 错误、未匹配及载入态也必须保留可读的快照身份和来源。
  content.replaceChildren(facts)
  content.setAttribute('aria-busy', String(poolLoading || (!!comp && detailState === 'loading')))
  if (poolLoading) {
    content.append(statePanel('正在核验本机数据…', snapshot ? `候选未发布；仍保留 ${identityText(snapshot)}。` : '尚无已核快照；不会按旧赛季偏好填充正式数据。'))
    return
  }
  if (degraded)
    content.append(node('p', 'km-source-time', '只读展示 · 未通过资格核对'))
  if (poolFailure) {
    content.append(statePanel(snapshot ? '数据读取异常' : '当前没有合格正式 S19 数据', `${errorMessage(poolFailure)}\n${snapshot ? identityText(snapshot) : selectionQueryText()}\n${syncHelp}`, () => {
      void loadPool()
    }))
  }
  if (selectionError) {
    content.setAttribute('aria-busy', 'false')
    content.append(statePanel('阵容未匹配当前已核快照', selectionError, () => {
      void loadPool()
    }))
    return
  }
  if (!snapshot || !comp || selectedSnapshot !== snapshot) {
    content.setAttribute('aria-busy', 'false')
    if (!poolFailure) {
      content.append(statePanel(snapshot ? '暂无阵容数据' : '当前没有合格正式 S19 数据', `${selectionQueryText()}\n${syncHelp}`, () => {
        void loadPool()
      }))
    }
    return
  }
  if (snapshotFailure) {
    content.setAttribute('aria-busy', 'false')
    content.append(statePanel('此快照的新读取已中止', `${errorMessage(snapshotFailure)}\n保留的仅是 ${identityText(snapshot)}。\n${syncHelp}`, () => {
      void loadPool()
    }))
    return
  }
  if (tab === 'picks') {
    drawPicks()
  }
  else if (tab === 'augments') {
    drawAugments()
  }
  else if (detailState === 'loading') {
    content.append(statePanel('正在读取阵容…', '同一已核快照的详情逐项核验中'))
  }
  else if (detailState === 'error') {
    content.append(statePanel('详情读取失败', errorMessage(detailError), () => {
      void select(comp?.compId)
    }))
  }
  else if (detailSnapshot === snapshot) {
    if (tab === 'board')
      drawBoard()
    else if (tab === 'items')
      drawItems()
    else if (tab === 'guide')
      drawGuide(comp)
    else drawOptions(tab === 'early')
    appendProvenance()
    appendLookupDisclosure()
  }
  content.append(facts)
  content.scrollTop = 0
}
async function select(id?: string | null) {
  const handle = snapshot
  if (!handle || poolLoading || snapshotFailure)
    return
  // 只有真正未传 comp 才保留原默认；空串、非法、旧 _pbe 或非当前成员绝不回落首条。
  const selected = id === undefined ? comps[0] : comps.find(row => row.compId === id)
  if (!selected) {
    ++request
    comp = undefined
    detail = null
    selectedSnapshot = null
    detailSnapshot = null
    selectionError = `显式阵容 ID ${JSON.stringify(id)} 未匹配当前已核快照；没有自动选择第一条。可从原阵容菜单手动选择当前成员；旧收藏与原 ID 不会被删除。`
    compName.textContent = '阵容未匹配当前快照'
    picker.title = selectionError
    delete picker.dataset.compId
    compTier.textContent = '—'
    delete compTier.dataset.tier
    delete compTier.dataset.ratingSource
    compTier.setAttribute('aria-label', '未选择阵容')
    compTier.title = ''
    metrics.replaceChildren()
    sourceStamp.textContent = identityText(handle)
    sourceStamp.title = ''
    renderOptions()
    render()
    return
  }
  const token = ++request
  selectionError = ''
  comp = selected
  selectedSnapshot = handle
  compName.textContent = nameOf(selected)
  picker.dataset.compId = selected.compId
  picker.title = nameOf(selected)
  picker.disabled = false
  applyTier(compTier, selected)
  writeStamp(sourceStamp, selected, 'api/comps.json', selected.compId, selected.sourceMeta?.patchRef)
  sourceStamp.setAttribute('aria-description', identityText(handle))
  sourceStamp.title = `${stampText(selected, 'api/comps.json', selected.compId)}${selected.statsAvailable === false ? ' · 推荐阵容，暂无独立统计' : ''}`
  renderOptions()
  metrics.replaceChildren()
  for (const [label, value, format] of [['均排', selected.avg, 'rank'], ['前四', selected.top4Rate, 'percent'], ['登顶', selected.firstRate, 'percent'], ['登场', selected.pickRate, 'percent']] as const) {
    const metric = node('div', 'metric')
    metric.append(node('dt', '', label), node('dd', '', formatMetric(selected.statsAvailable === false ? undefined : value, format)))
    metrics.append(metric)
  }
  metrics.setAttribute('aria-label', selected.statsAvailable === false ? '推荐阵容，暂无独立统计' : '阵容战绩')
  detail = null
  detailSnapshot = null
  detailError = null
  detailState = 'loading'
  render()
  try {
    const document = await readQualifiedDocument(handle, `api/comps/${selected.compId}.json`)
    if (token !== request || snapshot !== handle || selectedSnapshot !== handle || comp !== selected)
      return
    // 原 client 已核同 bytes 与精确 record/facet；仅克隆业务视图，不重写封装或资格事实。
    detail = (structuredClone(document) as ApiResponse<CompDetail>).data
    detailSnapshot = handle
    detailState = 'ready'
    render()
  }
  catch (error) {
    if (snapshot !== handle)
      return
    // 同 handle 的已知失败即使来自旧选择，也必须封闭当前所有新读；旧 A 不能污染已换成的 B。
    if (hasSnapshotIssues(error)) {
      ++request
      poolLoading = false
      snapshotFailure = error
      detailError = error
      detailState = 'error'
      picker.disabled = true
      setMenu(false)
      render()
      return
    }
    if (token !== request || selectedSnapshot !== handle || comp !== selected)
      return
    detailError = error
    detailState = 'error'
    render()
  }
}

picker.addEventListener('click', () => {
  const open = menu.hidden
  if (open && comp && !matchesFilter(comp))
    changeFilter('all')
  renderOptions()
  setMenu(open)
  if (open)
    options.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
})
document.addEventListener('click', (event) => {
  if (!menu.contains(event.target as Node) && !picker.contains(event.target as Node))
    setMenu(false)
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !menu.hidden) {
    setMenu(false)
    picker.focus()
  }
})
tabs.addEventListener('keydown', (event) => {
  const buttons = Array.from(tabs.querySelectorAll('button'))
  const current = buttons.indexOf(event.target as HTMLButtonElement)
  if (current < 0)
    return
  const target = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: buttons.length - 1 }[event.key]
  if (target == null)
    return
  event.preventDefault()
  const next = buttons[(target + buttons.length) % buttons.length]!
  next.focus()
  next.click()
})
tabs.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-tab]')
  const next = button?.dataset.tab
  if (next !== 'board' && next !== 'items' && next !== 'early' && next !== 'late' && next !== 'tools')
    return
  go(next)
})
function go(next: Tab, draw = true) {
  editing = undefined
  const button = document.getElementById(`tab-${next}`)
  shortcuts.querySelectorAll('button').forEach(entry => entry.setAttribute('aria-pressed', String(entry === button)))
  if (next === 'tools' && tab !== 'tools')
    previousContentTab = tab
  if (tab === 'tools' && next !== 'tools')
    disposeTools()
  tab = next
  tabs.querySelectorAll('button').forEach((entry) => {
    entry.classList.toggle('active', entry === button)
    entry.setAttribute('aria-selected', String(entry === button))
    entry.tabIndex = entry === button || (button && shortcuts.contains(button) && entry.dataset.tab === 'board') ? 0 : -1
  })
  content.setAttribute('aria-labelledby', `tab-${next}`)
  if (draw)
    render()
}
async function loadPool(refreshId?: string) {
  const token = ++request
  poolLoading = true
  poolFailure = null
  picker.disabled = true
  setMenu(false)
  if (!snapshot) {
    compName.textContent = '正在核验数据包…'
    sourceStamp.textContent = '尚无已核快照'
  }
  render()
  try {
    let handle: QualifiedSnapshot
    let qualifiedFailure: unknown = null
    try {
      handle = await getQualifiedSnapshot()
    }
    catch (error) {
      // 资格门拒绝不伪装成合格快照：退回宽松快照只读展示原包内容，资格失败单独暴露。
      qualifiedFailure = error
      handle = await getLooseSnapshot(error)
    }
    if (token !== request)
      return
    // 固定 CORE8 原封装来自同一个真实 handle；不再裸 fetch，也不遍历详情。
    const lookups = (structuredClone(handle.documents['api/lookups.json']) as ApiResponse<Lookups>).data
    const pool = (structuredClone(handle.documents['api/comps.json']) as ApiResponse<EnhancedCompData[]>).data
    const nextUnits = Object.fromEntries((lookups.units ?? []).map(unit => [unit.apiName!, unit]))
    const nextTraits = Object.fromEntries((lookups.traits ?? []).map(trait => [trait.apiName!, trait]))
    const nextItems = Object.fromEntries((lookups.items ?? []).map(item => [item.apiName!, item]))
    const nextComps = processComps(pool).flatMap(group => [...group.normal, ...group.lowPickrate]).filter((row): row is OverlayComp => typeof row.compId === 'string' && row.compId.length > 0)
    if (token !== request)
      return
    // handle、lookup、pool、selected 与 detail 的世代在同一同步段切换，不发布半份 B。
    if (snapshot?.identity.bundleSha256 !== handle.identity.bundleSha256 || !handle.identity.bundleSha256)
      game = newGame()
    editing = undefined
    groupIndex = 0
    guides = undefined
    ranking = undefined
    extraState.clear()
    augments = new Map((lookups.augments ?? []).flatMap(aug => aug.apiName && !aug.disabled ? [[aug.apiName, aug] as const] : []))
    const groups = (handle.documents['api/augments.json'] as ApiResponse<TierList[]> | undefined)?.data
    tiers = Array.isArray(groups) ? groups.filter(group => group.content?.length) : []
    snapshot = handle
    units = nextUnits
    traits = nextTraits
    items = nextItems
    comps = nextComps
    comp = undefined
    detail = null
    selectedSnapshot = null
    detailSnapshot = null
    snapshotFailure = null
    degraded = qualifiedFailure
    selectionError = ''
    detailState = 'loading'
    poolLoading = false
    metrics.replaceChildren()
    renderFilters()
    renderOptions()
    picker.disabled = !comps.length
    if (!comps.length) {
      compName.textContent = '当前已核快照暂无阵容'
      picker.title = '当前已核快照暂无阵容'
      compTier.setAttribute('aria-label', '未选择阵容')
      compTier.title = ''
      sourceStamp.title = ''
      delete picker.dataset.compId
      compTier.textContent = '—'
      delete compTier.dataset.tier
      delete compTier.dataset.ratingSource
      sourceStamp.textContent = identityText(handle)
      render()
      return
    }
    const params = new URLSearchParams(location.search)
    await select(refreshId ?? (params.has('comp') ? params.get('comp') : undefined))
  }
  catch (error) {
    if (token !== request)
      return
    poolLoading = false
    poolFailure = error
    if (snapshot && selectedSnapshot === snapshot && detailState === 'loading') {
      // 被候选读取token取消的旧详情不悬挂为永远loading；普通网络失败可重试同一A。
      detailState = 'error'
      detailError = error
    }
    picker.disabled = !snapshot || !!snapshotFailure || !comps.length
    if (!snapshot) {
      compName.textContent = '当前没有合格正式 S19 数据'
      sourceStamp.textContent = 'NONE · 未发布正式数据身份'
      delete picker.dataset.compId
      compTier.textContent = '—'
      delete compTier.dataset.tier
      delete compTier.dataset.ratingSource
      metrics.replaceChildren()
    }
    else if (comp && selectedSnapshot === snapshot) {
      writeStamp(sourceStamp, comp, 'api/comps.json', comp.compId, comp.sourceMeta?.patchRef)
      sourceStamp.append(node('span', 'km-source-time', ` · 候选未替换；保留 ${identityText(snapshot)}`))
    }
    render()
  }
}
initApiClient()
void loadPool()
