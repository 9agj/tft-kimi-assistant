import type {
  DeepReadonly, SnapshotBootstrapPath, SnapshotEligibilityContext, SnapshotIdentity, SnapshotManifest,
} from '../../../../shared/snapshot-eligibility.mjs'
import type { Comp, CompDetail, ItemStat, Lookups, Queue, TierList, UnitItemsProcessed, UnitStat } from 'types'

export interface ApiResponse<T> {
  success: boolean
  data: T
}

export interface SeasonMapping { season: string, queue: Queue }

export interface SeasonQuery { season?: string }
export interface LookupsQuery { season?: string, queue?: Queue }

export type ItemsResponse = ApiResponse<ItemStat[]>
export type UnitsResponse = ApiResponse<UnitStat[]>
export type UnitItemsResponse = ApiResponse<UnitItemsProcessed>
export type AugmentsResponse = ApiResponse<TierList[]>
export type CompsResponse = ApiResponse<Comp[]>
export type CompDetailResponse = ApiResponse<CompDetail>
export type SeasonsResponse = ApiResponse<SeasonMapping[]>
export type LookupsResponse = ApiResponse<Lookups>

/** dataTFT 小贴士（来源 /team/findTips，按英雄/装备标签匹配到阵容） */
export interface DatatftTip {
  id?: number | string
  description?: string
  type?: string
  author?: string
  updateTime?: string
  vipStatus?: boolean
  labels?: { type?: string, key?: string, id?: string | number, level?: number, levelStyle?: string }[]
}

export interface DatatftGuide {
  datatftId: number
  title: string
  tier?: string
  score?: number
  difficulty?: number
  tags?: string[]
  playRate?: number | null
  top4?: number | null
  won?: number | null
  place?: number | null
  matchJaccard?: number
  core?: string
  open?: string
  early?: string
  mid?: string
  final?: string
  tips?: string | DatatftTip[]
  conditions?: string
  equips?: { heroId: string, equips: string[][] }[]
  updateTime?: string | null
  teamUrl?: string | null
}

export interface DatatftExtra {
  compId: string
  source: 'datatft'
  name: string
  units: string[]
  tier?: string
  score?: number
  playRate?: number | null
  top4?: number | null
  won?: number | null
  place?: number | null
  guide?: DatatftGuide | null
}

export interface DatatftResponse {
  success: boolean
  generatedAt: string
  snapshot: string | null
  counts: { guides: number, extra: number }
  guides: Record<string, DatatftGuide>
  extra: DatatftExtra[]
}

/** 仅由真实 client bootstrap 成功工厂签发；运行时身份由模块私有 WeakMap 核验。 */
declare const qualifiedSnapshotBrand: unique symbol
export interface QualifiedSnapshot {
  readonly [qualifiedSnapshotBrand]: true
  readonly identity: SnapshotIdentity
  readonly manifest: DeepReadonly<SnapshotManifest>
  readonly meta: DeepReadonly<Record<string, unknown>>
  readonly qualification: SnapshotEligibilityContext
  readonly documents: DeepReadonly<Record<SnapshotBootstrapPath, unknown>>
}
