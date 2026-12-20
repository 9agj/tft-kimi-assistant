import type { QualifiedSnapshot } from 'api-client'
import type { Comp, PatchInfo, PatchReference } from 'types'
import { formatPatchLabel } from '../../../../../shared/snapshot-eligibility.mjs'

export type MetricFormat = 'number' | 'percent' | 'rank' | 'count'
export type LookupTable = 'units' | 'items' | 'traits' | 'augments'
export function augmentIconUrl(id: string, localIcon: string | undefined, baseUri: string): string {
  const icon = localIcon || `/cdn/file/metatft/augments/${id.toLowerCase()}.png`
  return new URL('.' + icon.replace(/\+/g, '%2B'), baseUri).href
}
export const LOOKUP_EXPLANATION = '一致仅指已覆盖的身份与字段；未覆盖不代表相同。未交叉核对的值来自 dataTFT，数值冲突已隐藏。'
export const LOOKUP_DETAIL_TITLE = '英雄/装备等基础资料：dataTFT，经交叉核对'
export const LOOKUP_PARTIAL = '部分条目/字段未覆盖'
export const LOOKUP_HIDDEN = '— · 数值冲突，已隐藏'
export const LOOKUP_PROVIDERS = ['datatft', 'metatft', 'opgg'] as const
export const LOOKUP_TABLES = ['units', 'items', 'traits', 'augments'] as const
export const lookupTableNames = { units: '英雄', items: '装备', traits: '羁绊', augments: '强化' }
const fieldNames: Record<string, string> = {
  name: '名称', cost: '费用', shopUnit: '可购买单位', traits: '羁绊', description: '效果描述', desc: '效果描述',
  'stats.hp': '生命值', 'stats.damage': '攻击力', 'stats.attackSpeed': '攻击速度', 'stats.armor': '护甲',
  'stats.magicResist': '魔抗', 'stats.range': '攻击距离', 'stats.initialMana': '初始法力', 'stats.mana': '法力上限',
  ability: '技能', effects: '效果', en_name: '英文名称', units: '关联英雄', tags: '标签', texture: '图标', rounds: '出现阶段',
}
export const lookupFieldName = (field: string) => Object.prototype.hasOwnProperty.call(fieldNames, field) ? fieldNames[field]! : field

type LookupSource = NonNullable<QualifiedSnapshot['qualification']['sources']['lookup']>
type Report = NonNullable<LookupSource['crossCheck']>
type LookupRow = Report['rows'][number]
type Provider = typeof LOOKUP_PROVIDERS[number]

/** 仅投影已签发 handle 里的报告与实际图鉴。组件直接消费投影，不触碰原始观察值或资格状态。 */
export function makeLookupView(report: Report, document: unknown) {
  const data = property(document, 'data')
  const records = new Map<string, unknown>()
  for (const table of LOOKUP_TABLES) {
    const entries = property(data, table)
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      const id = property(entry, 'apiName')
      if (typeof id === 'string') records.set(`${table}:${id}`, entry)
    }
  }
  const rows = new Map(report.rows.map(row => [row.key, row] as const))
  function entry(table: LookupTable, id: string) {
    const key = `${table}:${id}`, row = rows.get(key), value = records.get(key)
    if (!row || row.table !== table || row.canonicalId !== id || row.disposition !== 'accepted' || !value) return undefined
    const providers = [...new Set(row.matchedSources)]
    const label = providers.includes('datatft') && providers.some(source => source === 'opgg' || source === 'metatft')
      ? providers.length === 3 ? '三方一致' : '两方一致' : undefined
    const badge = label ? `${label}：${providers.map(sourceLabel).join('、')}` : undefined
    const warnings: string[] = []
    for (const [field, result] of Object.entries(row.fields)) {
      const name = lookupFieldName(field)
      if (result.state === 'hidden-conflict') warnings.push(`${name}：${LOOKUP_HIDDEN}`)
      if (result.state === 'unchecked') {
        const actual = field.split('.').reduce<unknown>(property, value)
        if (isFiniteMetric(actual)) warnings.push(`${name}：${actual} · 未交叉核对`)
      }
    }
    return { row, label, badge, warnings }
  }
  const partial = report.rows.some(row => row.disposition === 'excluded' || row.notCoveredSources.length > 0
    || Object.values(row.fields).some(field => field.state !== 'checked'))
  return { report, entry, partial }
}
function property(value: unknown, name: string): unknown {
  return value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, name) ? (value as Record<string, unknown>)[name] : undefined
}
export type LookupView = ReturnType<typeof makeLookupView>
export type LookupEntry = NonNullable<ReturnType<LookupView['entry']>>
const lookupViews = new WeakMap<QualifiedSnapshot, LookupView>()
export function lookupView(snapshot?: QualifiedSnapshot | null) {
  const lookup = snapshot?.qualification?.sources?.lookup
  if (!snapshot || lookup?.method !== 'cross-check' || !lookup.crossCheck) return undefined
  let view = lookupViews.get(snapshot)
  if (!view) {
    view = makeLookupView(lookup.crossCheck, snapshot.documents?.['api/lookups.json'])
    lookupViews.set(snapshot, view)
  }
  return view
}

export function lookupCoverage(row: LookupRow) {
  return [row.matchedSources.length ? `覆盖：${row.matchedSources.map(sourceLabel).join('、')}` : '无覆盖来源',
    row.notCoveredSources.length ? `未覆盖：${row.notCoveredSources.map(sourceLabel).join('、')}` : ''].filter(Boolean).join(' · ')
}

// 这里只格式化本方身份引用中的补丁。绝不借用报告 target、其他家或阵容统计的版本。
function providerPatch(provider: Provider, pointer: string, value: unknown): string | undefined {
  if (provider === 'datatft' ? pointer !== '/platforms/tft/versions/19'
    : provider === 'metatft' ? pointer !== '/resolved_patch' : !/\/(?:patch|version|currentPatch)$/.test(pointer)) return undefined
  const unknown: PatchInfo = { status: 'unknown', base: null, sub: null, basis: [] }
  if (typeof value === 'string' && provider !== 'metatft') {
    const match = /^(19\.\d+)([abc])?$/.exec(value)
    if (match) return formatPatchLabel({ ...unknown, status: match[2] ? 'exact' : 'base-only', base: match[1]!, sub: match[2] ?? null })
  }
  const base = property(value, 'patch'), sub = property(value, 'b_patch_version')
  if (typeof base === 'string' && /^19\.\d+$/.test(base)) {
    if (typeof sub === 'string' && /^[abc]$/.test(sub)) return formatPatchLabel({ ...unknown, status: 'exact', base, sub })
    if (sub == null || sub === '') return formatPatchLabel({ ...unknown, status: 'base-only', base })
  }
  return formatPatchLabel(unknown)
}

/** 设置页按身份引用追溯到同一 HTTP 原件，逐个显示原件捕获时间。 */
export function lookupProviderRows(report: Report, evidence: LookupSource['evidence']) {
  const artifacts = new Map(report.artifacts.map(artifact => [artifact.id, artifact] as const))
  const captures = new Map(evidence.map(capture => [capture.id, capture] as const))
  return LOOKUP_PROVIDERS.map(provider => {
    const { state, identityRefs } = report.providers[provider]
    const roots = new Set<string>(), seen = new Set<string>(), patches = new Set<string>()
    function trace(id: string) {
      if (seen.has(id)) return
      seen.add(id)
      const artifact = artifacts.get(id)
      if (artifact?.kind === 'http-body') roots.add(id)
      else artifact?.parentIds.forEach(trace)
    }
    for (const { artifactId, pointer } of identityRefs) {
      trace(artifactId)
      const observed = artifacts.get(artifactId)?.observed
      if (!observed) continue
      const raw = Object.prototype.hasOwnProperty.call(observed, pointer) ? observed[pointer]
        : pointer.slice(1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~')).reduce<unknown>(property, observed[''])
      const label = providerPatch(provider, pointer, raw)
      if (label) patches.add(label)
    }
    const times = [...roots].flatMap(id => {
      const capture = captures.get(id), artifact = artifacts.get(id)
      return capture && capture.sha256 === artifact?.sha256 && capture.bytes === artifact.bytes && validSourceDate(capture.capturedAt)
        ? [`${id} · ${capture.capturedAt}`] : []
    })
    const status = { usable: '可用', unavailable: '不可用', rejected: '已拒绝', unknown: '未知' }[state]
    const patch = report.providers[provider].issues.some(issue => issue.code === 'PATCH_CONFLICT') ? '补丁冲突' : [...patches].join(' / ') || '补丁未披露'
    return { provider, status, patch, times }
  })
}

export function isFiniteMetric(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 展示层只格式化既有单位；顶层比率是百分数，真实零值保留。 */
export function formatMetric(value: unknown, format: MetricFormat = 'number'): string {
  if (!isFiniteMetric(value)) return '—'
  if (format === 'percent') return `${value.toFixed(1)}%`
  if (format === 'count') return value >= 10000 ? `${(value / 10000).toFixed(1)}万` : value.toLocaleString('zh-CN')
  return value.toFixed(2)
}

export function sourceLabel(source?: string): string {
  return ({ metatft: 'MetaTFT', datatft: 'dataTFT', opgg: 'OP.GG' } as Record<string, string>)[source ?? ''] ?? (source || '来源待标注')
}

/** 只选择同 handle 的精确 record/facet 引用，不判断或生成来源资格。 */
export function sourcePatchRows(snapshot?: QualifiedSnapshot | null, documentPath?: string, recordId?: string, patchRef?: PatchReference) {
  const binding = documentPath ? snapshot?.qualification?.bindings?.[documentPath] : undefined
  const bound = recordId ? binding?.records?.[recordId] : binding?.sourceIds
  const refs = patchRef === undefined ? bound ?? [] : typeof patchRef === 'string' ? [patchRef] : patchRef
  const rows = refs.map(sourceId => {
    const source = bound?.includes(sourceId) ? snapshot?.qualification?.sources?.[sourceId] : undefined
    const info = source?.patchInfo
    // formatter 的既有可变 TS 参数不能直接接核内 DeepReadonly；仅复制描述值，不重算 patch。
    const patchInfo: PatchInfo = info ? { ...info, basis: info.basis.map(basis => ({ ...basis })) } : { status: 'unknown', base: null, sub: null, basis: [] }
    return { sourceId, source, patchInfo, label: formatPatchLabel(patchInfo) }
  })
  const unknownPatch: PatchInfo = { status: 'unknown', base: null, sub: null, basis: [] }
  return rows.length ? rows : [{ sourceId: '', source: undefined, patchInfo: unknownPatch, label: formatPatchLabel(unknownPatch) }]
}

/** 原值只作出处明细，不解析 revision/runId、日期或描述 patch 来补 a/b。 */
export function formatSourceRaw(value: unknown): string {
  if (value === undefined) return '未披露'
  return typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)
}

export function sourceTimeLabel(sourceTimeRole?: 'generation-imported' | 'source-updated'): string {
  return sourceTimeRole === 'generation-imported' ? '生成/导入时间' : sourceTimeRole === 'source-updated' ? '源更新时间' : '源时间（角色未披露）'
}

export function validSourceDate(value?: string | null): Date | null {
  // 无时区原值保留在来源明细，不按设备时区猜测源时间。
  if (!value || !/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

export function formatSourceTime(sourceUpdatedAt?: string | null, fetchedAt?: string | null, sourceTimeRole?: 'generation-imported' | 'source-updated'): string {
  const format = (date: Date) => date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  const sourceDate = validSourceDate(sourceUpdatedAt)
  const fetchedDate = validSourceDate(fetchedAt)
  const sourcePrefix = sourceTimeRole === 'generation-imported' ? '生成/导入于' : sourceTimeRole === 'source-updated' ? '源更新于' : '源时间（角色未披露）'
  return [sourceDate && `${sourcePrefix} ${format(sourceDate)}`, fetchedDate && `抓取于 ${format(fetchedDate)}`].filter(Boolean).join(' · ') || '更新时间未知'
}

export function assetFallbackLabel(name: string): string {
  return Array.from(name.trim() || '?').slice(0, 2).join('')
}

export function compDisplayName(comp: Comp, units: Record<string, { name?: string, en_name?: string }>, traits: Record<string, { name?: string, en_name?: string }>): string {
  // 三源合并后 opgg(49)/datatft(9) 的 name 是纯字符串，metaTFT(68) 才是 {type,name}[]。
  // 旧前端只吃 metaTFT，所以这里必须容忍字符串，否则 58 条一渲染就 TypeError 白屏（t118/t121 复现）。
  const rawName: unknown = (comp as { name?: unknown }).name
  if (typeof rawName === 'string' && rawName.trim()) return rawName.trim()
  const nameSource = Array.isArray(rawName) ? rawName as Array<{ type?: string, name?: string }> : []
  const name = nameSource.map(part => {
    const id = part.name ?? ''
    const entity = part.type === 'unit' ? units[id] : part.type === 'trait' ? traits[id] : undefined
    return entity?.name || entity?.en_name || id
  }).filter(Boolean).join(' ')
  return name || comp.units?.map(id => units[id]?.name || id).slice(0, 3).join(' · ') || '未命名阵容'
}

export interface CompUnitRow { id: string, unitOrdinal: number, items: string[], stars?: 1 | 2 | 3 | 4 }
export const STAR_PATH = 'M12 0.7 15.4 8l8 1-5.9 5.7 1.5 8-7-3.9-7 3.9 1.5-8L.6 9l8-1Z'

type Roster = Pick<Comp, 'units' | 'unitInstances' | 'source' | 'stars' | 'stars_4' | 'builds'>
/** 只按未排序队伍中的原序取同一实例。缺实例与显式空装备均不能借用推荐。 */
export function unitAppearance(team: Roster, id: string, ordinal?: number): Pick<CompUnitRow, 'stars' | 'items'> {
  const unique = team.units?.filter(unit => unit === id).length === 1
  const index = ordinal ?? (unique ? team.units?.indexOf(id) : undefined)
  if (index == null || team.units?.[index] !== id) return { items: [] }
  if (team.unitInstances) {
    const instance = team.unitInstances.find(unit => unit.unitOrdinal === index && unit.unit === id)
    const stars = instance?.stars
    return { items: instance?.items ?? [], stars: stars === 1 || stars === 2 || stars === 3 || stars === 4 ? stars : undefined }
  }
  if (team.source === 'opgg') return { items: [] }
  const stars = !unique ? undefined : team.stars_4?.includes(id) ? 4 : team.stars?.includes(id) ? 3 : undefined
  // 旧 dataTFT 的 toBuilds 由站位逐格派生，过滤了空装行。无序号时只接受全队唯一的同名英雄。
  const placed = team.source === 'datatft' ? team.builds?.filter(build => build.unit === id
    && (build.unitOrdinal === index || (build.unitOrdinal == null && unique))
    && build.count === 1 && build.avg == null) : undefined
  return { stars, items: placed?.length === 1 ? placed[0]!.buildName ?? [] : [] }
}

/** 展示排序不改变源站序号。 */
export function compUnitRows(comp: Comp, units: Record<string, { cost?: number }>): CompUnitRow[] {
  return (comp.units || []).map((id, unitOrdinal) => ({ id, unitOrdinal, ...unitAppearance(comp, id, unitOrdinal) }))
    .sort((a, b) => (units[a.id]?.cost ?? 999) - (units[b.id]?.cost ?? 999) || a.id.localeCompare(b.id))
}

export function levellingLabel(value?: string): string {
  return ({ 'Fast 8': '8级速升', 'Fast 9': '9级速升', 'lvl 5': '5级追三', 'lvl 6': '6级追三', 'lvl 7': '7级追三', Standard: '常规运营' } as Record<string, string>)[value ?? ''] ?? (value || '')
}
