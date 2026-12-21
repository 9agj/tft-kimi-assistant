import type { ApiResponse, QualifiedSnapshot } from 'api-client'
import type { AugmentClass, Comp, Item, ItemName, Lookups, LookupsUnit, Trait, UnitItemsProcessed, UnitValue } from 'types'
import { getLooseSnapshot, getQualifiedSnapshot } from 'api-client'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type QualificationState = 'ok' | 'loading' | 'unauthorized'
type QualifiedSeason = { season: string, queue: 'RANKED_TFT' }
function buildSeasonData(snapshot: QualifiedSnapshot, requested?: string, strict = false) {
  // 资格/facts 来自原字节；克隆只供既有业务类型/派生计算使用，不回填核或 hash。
  const documents = (snapshot as { documents?: Record<string, unknown> } | null)?.documents
  if (!documents) throw new Error(`快照缺少 documents（仅有 ${Object.keys(snapshot ?? {}).join(',') || '空对象'}），不能构建赛季索引`)
  const clone = (path: string) => structuredClone(documents[path])
  const { data: seasons } = clone('api/seasons.json') as ApiResponse<QualifiedSeason[]>
  const { data: lookups } = clone('api/lookups.json') as ApiResponse<Lookups>
  const { data: comps } = clone('api/comps.json') as ApiResponse<Comp[]>
  const { data: unitItems } = clone('api/unitItems.json') as ApiResponse<UnitItemsProcessed>
  const season = requested && seasons.some(entry => entry.season === requested) ? requested : seasons[0]?.season
  if (!season || (strict && requested !== season)) throw new Error('当前已核数据包不包含所选赛季。')
  const itemNames = unitItems.itemNames ?? {}
  const units = unitItems.units ?? {}
  const itemNamesById: Record<string, ItemName> = Object.fromEntries(Object.entries(itemNames).map(([key, value]) => [String(value?.itemName ?? key), value]))
  const unitsByIdFromItems: Record<string, UnitValue> = Object.fromEntries(Object.entries(units).map(([key, value]) => [String(value?.unit ?? key), value]))
  const itemsById = Object.fromEntries((lookups.items ?? []).filter(item => item.apiName).map(item => [String(item.apiName), item]))
  const unitsById = Object.fromEntries((lookups.units ?? []).filter(unit => unit.apiName).map(unit => [String(unit.apiName), unit]))
  const traitsById = Object.fromEntries((lookups.traits ?? []).filter(trait => trait.apiName).map(trait => [String(trait.apiName), trait]))
  const augmentsById = Object.fromEntries((lookups.augments ?? []).filter(augment => augment.apiName).map(augment => [String(augment.apiName), augment]))
  const sourceCounts: Record<string, number> = {}
  for (const comp of comps) { const source = comp.source ?? ''; sourceCounts[source] = (sourceCounts[source] || 0) + 1 }
  return {
    snapshot, snapshotKey: JSON.stringify([snapshot.identity.version, snapshot.identity.bundleSha256]),
    seasons, curSeason: season, lookups, lookupsIndex: { itemsById, unitsById, traitsById, augmentsById },
    unitItemsByName: itemNames, unitItemsIndex: { itemNamesById, unitsById: unitsByIdFromItems },
    compsUpdatedAt: comps[0]?.updatedAt ?? null, sourceCounts,
  }
}
interface GlobalState {
  snapshot: QualifiedSnapshot | null
  snapshotKey: string | null
  snapshotStatus: 'none' | 'ready'
  qualification: QualificationState
  qualificationReason: string | null
  snapshotError: unknown
  lookups: Lookups | null
  lookupsIndex: { itemsById: Record<string, Item>, unitsById: Record<string, LookupsUnit>, traitsById: Record<string, Trait>, augmentsById: Record<string, AugmentClass> }
  curSeason: string | undefined
  seasons: QualifiedSeason[]
  loading: boolean
  error: string | null
  sourceCounts: Record<string, number>
  compsUpdatedAt: Date | null
  initGlobalStore: () => Promise<void>
  refreshData: () => Promise<void>
  setSeason: (season: string) => Promise<void>
  unitItemsByName: Record<string, ItemName>
  unitItemsIndex: { itemNamesById: Record<string, ItemName>, unitsById: Record<string, UnitValue> }
}
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)
function runtimeState(snapshot: QualifiedSnapshot | null, cause?: unknown): { qualification: QualificationState, qualificationReason: string | null } {
  const runtime = snapshot?.manifest && typeof snapshot.manifest === 'object' && !Array.isArray(snapshot.manifest)
    ? (snapshot.manifest as Record<string, unknown>).runtime
    : undefined
  const status = runtime && typeof runtime === 'object' && !Array.isArray(runtime) ? runtime as Record<string, unknown> : undefined
  if (status?.loading === true || status?.display === 'waiting' || status?.reason === 'SNAPSHOT_LOADING') return { qualification: 'loading', qualificationReason: String(status.reason ?? 'SNAPSHOT_LOADING') }
  if (cause) return { qualification: 'unauthorized', qualificationReason: errorMessage(cause) }
  if (status?.display === 'degraded') return { qualification: 'unauthorized', qualificationReason: String(status.reason ?? 'NO_ELIGIBLE_SNAPSHOT') }
  if (status?.available === false) return { qualification: 'unauthorized', qualificationReason: String(status.reason ?? 'NO_ELIGIBLE_SNAPSHOT') }
  return { qualification: 'ok', qualificationReason: null }
}
export const useGlobalStore = create<GlobalState>()(persist((set, get) => {
  let epoch = 0
  const load = async (requested?: string, strict = false): Promise<void> => {
    const token = ++epoch
    set({ loading: true, qualification: 'loading', qualificationReason: null, error: null, snapshotError: null })
    try {
      const snapshot = await getQualifiedSnapshot()
      if (token !== epoch) return
      const next = buildSeasonData(snapshot, requested, strict)
      if (token !== epoch) return
      // CORE、identity、season 和所有派生索引一起发布；显示态 ready 与资格态分离。
      set({ ...next, snapshotStatus: 'ready', qualification: 'ok', qualificationReason: null, loading: false, error: null, snapshotError: null })
    } catch (error) {
      if (token !== epoch) return
      if (error && typeof error === 'object' && 'code' in error && error.code === 'SNAPSHOT_LOADING') {
        set({ loading: true, qualification: 'loading', qualificationReason: 'SNAPSHOT_LOADING', snapshotStatus: 'none', snapshotError: error })
        return
      }
      // 资格拒绝不伪装成合格快照；保留本包原件作只读展示，资格态单独暴露。
      try {
        const loose = await getLooseSnapshot(error)
        if (token !== epoch) return
        const next = buildSeasonData(loose, get().curSeason)
        if (token !== epoch) return
        const qualification = runtimeState(loose, error)
        set({ ...next, snapshotStatus: 'ready', ...qualification, loading: false, error: qualification.qualificationReason, snapshotError: error })
      } catch (looseError) {
        if (token !== epoch) return
        const qualification = runtimeState(null, error)
        set({ loading: false, snapshotStatus: 'none', ...qualification, error: `${errorMessage(error)} | display: ${errorMessage(looseError)}`, snapshotError: error })
      }
    }
  }
  return {
    snapshot: null, snapshotKey: null, snapshotStatus: 'none', qualification: 'loading', qualificationReason: null, snapshotError: null,
    curSeason: undefined, seasons: [], lookups: null,
    lookupsIndex: { itemsById: {}, unitsById: {}, traitsById: {}, augmentsById: {} },
    loading: true, error: null, sourceCounts: {}, compsUpdatedAt: null,
    unitItemsByName: {}, unitItemsIndex: { itemNamesById: {}, unitsById: {} },
    initGlobalStore: () => load(get().curSeason),
    refreshData: () => load(get().curSeason),
    // 同 season 也重新核 active；不能用旧 season 相等跳过同版换 bundle 的资格门。
    setSeason: season => load(season, true),
  }
}, { name: 'kimi-global-storage', partialize: state => ({ curSeason: state.curSeason }) }))
