/** T29 正式 S19 资格类型与纯核同源；不改变历史 enum 的描述能力。 */
export type {
  EligibilitySummary, SnapshotEligibility, EligibilityResult, SourceQualification,
  Evidence, Converter, OutputBinding, Issue, PatchInfo, PatchReference,
} from '../../../../shared/snapshot-eligibility.mjs'
import type { PatchReference } from '../../../../shared/snapshot-eligibility.mjs'

export enum Queue {
  PBE = 'PBE',
  FORMAL = '1100',
}

export type TFTSetString = `TFTSet${number}_latest_zh_cn`

export enum Levelling {
  Fast8 = 'Fast 8',
  Fast9 = 'Fast 9',
  Lvl5 = 'lvl 5',
  Lvl6 = 'lvl 6',
  Lvl7 = 'lvl 7',
  Standard = 'Standard',
}

export enum Trend {
  Up = 'up',
  Down = 'down',
  Steady = 'steady',
}

export interface Build {
  /** 阵容构建匹配次数 */
  count?: number
  /** 阵容构建平均排名 */
  avg?: number
  /** 阵容构建单位 */
  unit?: string
  /** 0-based 全队序号，对应 comp.units[index]；保留同名多副本 */
  unitOrdinal?: number
  /** 阵容构建装备 */
  buildName?: string[]
}

export enum NameType {
  Trait = 'trait',
  Unit = 'unit',
  Source = 'source',
}

export interface Name {
  name?: string
  type?: NameType
  score?: number
}

export interface CompSourceMeta {
  set: number
  patch: string
  /** 本记录/本 facet 实际来源资格 key；多贡献保留多个引用，不推测 a/b。 */
  patchRef?: PatchReference
  revision?: string
  artifactVersion?: string
  runId?: string
  region?: string
  tier?: string
  windowHours?: number
  population?: { scope?: string, tiers?: string[] | null, phase?: string }
  gameCount?: number
  transport?: 'desktop-v4' | 'website-ssr'
  statScope?: 'label'
  sampleDenominator?: number
  rateDenominatorVerified?: boolean
  sourceTimeRole?: 'generation-imported' | 'source-updated'
  rateUnit: 'fraction'
  pickRateBasis: 'player-games' | 'unknown'
}

export interface CompUnitInstance {
  unit: string
  /** 0-based 全队序号，顺序与 comp.units 一致 */
  unitOrdinal: number
  stars?: number
  items: string[]
}

export interface CompSource {
  unitInstances?: CompUnitInstance[]
  source?: string
  sources?: string[]
  sourceKind?: 'recommended' | 'stats'
  sourceId?: string
  sourceTier?: string | null
  tierSource?: string | null
  statsAvailable?: boolean
  sourceUrl?: string
  sourceUpdatedAt?: string | null
  fetchedAt?: string
  sourceMeta?: CompSourceMeta
}

export interface Comp extends CompSource {
  /** 阵容ID */
  compId?: string
  /** 阵容所属集群ID */
  clusterId?: number
  /** 源站原始ID，跨来源身份使用 compId */
  id: string | number
  /** 阵容单位 */
  units?: string[]
  /** 阵容羁绊 */
  traits?: string[]
  /** 阵容名称 */
  name?: Name[]

  /** 阵容选取率 */
  pickRate?: number
  /** 阵容平均排名 */
  avg?: number
  /** 阵容第一率 */
  firstRate?: number
  /** 阵容前四率 */
  top4Rate?: number

  /** 阵容3星单位 */
  stars?: string[]
  /** 阵容4星单位 */
  stars_4?: string[]

  /** 阵容构建 */
  builds?: Build[]

  /** 阵容等级 */
  levelling?: Levelling

  /** 更新时间 */
  updatedAt?: Date

  /** 数据来源：metatft / datatft（dataTFT 独有阵容为 'datatft'） */
  source?: string
  /** 数据来源列表（MetaTFT 阵容被 dataTFT 攻略覆盖时为 ['metatft','datatft']） */
  sources?: string[]
  /** dataTFT 原始登场率（与 pickRate 不同分母，仅用于攻略页展示） */
  datatftPlayRate?: number | null
  /** dataTFT 自己的分档（S/A/B/C/D） */
  tier?: string | null
  /** dataTFT 站点给的档位（S/A/B/C/D），有则优先展示 */
  datatftTier?: string | null
  /** 档位来源：datatft = 站点档位，metatft = 本地百分位计算 */
  tierSource?: string | null
}

export interface Counter {
  against?: number
  place_change?: number
  similarity?: number
}

export interface FinalLevel {
  level?: string
  count?: number
  avg?: number
}

export interface Unit {
  count?: number
  avg?: number
  units?: string
  place_change?: number
  unit_pick?: number
  item_pick?: number
}

export interface CompItem {
  itemNames: string
  count?: number
  avg?: number
  pcnt?: number
  units?: Unit[]
}

export interface Positioning {
  unit?: string
  position?: number
  /** 0-based 全队序号，对应 comp.units[index] */
  unitOrdinal?: number
}

/** t23 后端棋盘对象（非英雄）：位置已归一到公共底边 1..28，渲染端不得再次翻转。 */
export type BoardObjectKind = 'board-token' | 'unclassified'
export type BoardObjectIssue =
  | 'unknown-board-entity'
  | 'object-metadata-ambiguous'
  | 'object-metadata-missing-or-inexact'
  | 'object-icon-missing'
  | 'object-position-missing-or-invalid'
  | 'object-hero-cell-conflict'
  | 'object-object-cell-conflict'

export interface BoardObjectBoardSource {
  compId: string
  kind: 'stats-buildup' | 'recommended' | 'recommended-buildup'
  coordinateSystem: 'cell' | 'hex'
  boardId: string
  level?: number | string
  artifactVersion?: string
  runId?: string
  revision?: string
  variantIndex?: number
}

export interface BoardObject {
  /** 源棋盘/原始格身份 + 重复序号；不得解析成英雄 ordinal。 */
  objectId: string
  sourceId: string | null
  metadataId: string | null
  kind: BoardObjectKind
  slot: string | null
  name: string
  icon: string | null
  /** 公共底边 1..28；null 表示源缺位或非法。 */
  position: number | null
  rawCell: Record<string, unknown> | null
  boardSource: BoardObjectBoardSource
  /** 仅表示坐标有效且无冲突；不证明 metadata/icon 完整。 */
  placementAvailable: boolean
  issues: BoardObjectIssue[]
}

export interface Option {
  unit_list?: string
  count?: number
  avg?: number
  win?: number
}

export interface OpggGuide {
  title?: string
  summary?: string
  sections?: { key?: string, early?: string, mid?: string, late?: string }
  augmentGuide?: string
  augmentPriority?: string[]
  buildup?: Array<{
    name?: string
    levelSet?: string | number
    boards?: Record<string, Array<{ unit: string, unitOrdinal?: number, position?: number, stars?: number, items: string[], carry?: boolean }>>
    /** 每 variant-level 各自的对象与完整性；旧快照缺字段即未知，不补 true。 */
    boardObjects?: Record<string, BoardObject[]>
    boardObjectsComplete?: Record<string, boolean>
    notes?: Record<string, string>
  }>
}

export interface CompDetail extends CompSource {
  opggGuide?: OpggGuide
  /** 阵容ID */
  id?: string | number
  compId?: string
  /** 克制关系 */
  counters?: Counter[]
  /** 阵容最终等级 */
  final_level?: FinalLevel[]
  /** 阵容装备 */
  item?: CompItem[]
  /** 阵容趋势 */
  trends?: Trend
  /** 阵容站位 */
  positioning?: Positioning[]
  /** 阵容早期选项 */
  early_options?: Record<string, Option[]>
  /** 阵容后期选项 */
  options?: Record<string, Option[]>
  /** dataTFT 独有阵容：只有阵容构成与攻略，没有站位/装备统计 */
  datatftOnly?: boolean
  /** 每个英雄的成型装备（dataTFT 用，MetaTFT 的装备统计在 item/builds 接口里） */
  builds?: Build[]
  /** dataTFT 攻略更新时间 */
  sourceUpdatedAt?: string | null
  /** 后端已归一棋盘对象；缺字段即未知，不在前端读时补全或翻新旧快照。 */
  boardObjects?: BoardObject[]
  boardObjectsComplete?: boolean
  /** positioningComplete && boardObjectsComplete；缺字段不等于 true。 */
  boardComplete?: boolean
  coverage?: { positioning?: boolean, boardObjects?: boolean, items?: boolean, transition?: boolean, variants?: boolean, detail?: string }
  missingFields?: string[]
}

export interface ItemStat {
  itemName: string
  avg: number
  firstRate: number
  pickRate: number
  top4Rate: number
}

export interface UnitStat {
  unit: string
  avg: number
  firstRate: number
  pickRate: number
  top4Rate: number
}

export interface TierList {
  content?: ContentElement[]
  label?: string
  color?: string
}

export interface ContentElement {
  id?: string
  type?: Type
}

export enum Type {
  Augment = 'augment',
}
