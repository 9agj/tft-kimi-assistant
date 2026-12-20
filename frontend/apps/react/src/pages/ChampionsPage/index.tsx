import type { ChampionCostFilter, ChampionSortField } from './components'
import type { CatalogUnit } from '@/utils/catalog'
import type { UnitsResponse } from 'api-client'
import { readQualifiedDocument } from 'api-client'
import { useId, useMemo, useRef, useState } from 'react'
import { useRequest } from 'react-helper'
import { matchPinyinSearch } from 'utils'
import { SearchInput } from '@/components'
import StatePanel from '@/components/common/StatePanel'
import { LookupCrossCheckNote } from '@/components/common/SourceStamp'
import { useGlobalStore } from '@/store/globalStore'
import { isFiniteMetric } from '@/utils/presentation'
import { ChampionFilter, UnitCard } from './components'
import { sortChampions } from './helper'
import '@/catalog.css'

export default function ChampionsPage() {
  const [costFilter, setCostFilter] = useState<ChampionCostFilter>('all')
  const [sortField, setSortField] = useState<ChampionSortField>('composite')
  const [query, setQuery] = useState('')
  const [showSpecial, setShowSpecial] = useState(false)
  const season = useGlobalStore(s => s.curSeason)
  const snapshot = useGlobalStore(s => s.snapshot)
  const snapshotKey = useGlobalStore(s => s.snapshotKey)
  const snapshotStatus = useGlobalStore(s => s.snapshotStatus)
  const requestId = useId()
  const scopeRef = useRef({ snapshot, snapshotKey, snapshotStatus, season, generation: 0, request: 0, failure: undefined as unknown })
  if (scopeRef.current.snapshot !== snapshot || scopeRef.current.snapshotKey !== snapshotKey || scopeRef.current.snapshotStatus !== snapshotStatus || scopeRef.current.season !== season) {
    scopeRef.current = { snapshot, snapshotKey, snapshotStatus, season, generation: scopeRef.current.generation + 1, request: 0, failure: undefined }
  }
  const scope = scopeRef.current
  const snapshotReady = snapshotStatus === 'ready' && snapshot !== null && snapshotKey !== null
  const isCurrent = () => {
    const state = useGlobalStore.getState()
    return scopeRef.current === scope && state.snapshotStatus === 'ready' && state.snapshot === snapshot && state.snapshotKey === snapshotKey && state.curSeason === season
  }
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const catalogLoading = useGlobalStore(s => s.loading)
  const ready = snapshotReady
  const { data: response, loading: requestLoading, error: requestError, refresh } = useRequest(async () => {
    if (!snapshot || !ready || !isCurrent()) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
    const request = ++scope.request
    try {
      const document = await readQualifiedDocument(snapshot, 'api/units.json') as UnitsResponse
      if (!isCurrent() || request !== scope.request) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
      scope.failure = undefined
      return { scope, document }
    } catch (reason) {
      if (isCurrent() && request === scope.request) scope.failure = reason
      throw reason
    }
  }, {
    cacheKey: JSON.stringify([snapshotKey, 'api/units.json', requestId, scope.generation]),
    // ahooks 的值缓存会在 service 之前 returnNow；只让真实 client 缓存且每次核对承诺。
    getCache: () => undefined, setCache: () => {}, staleTime: 0,
    refreshDeps: [snapshot, snapshotKey, snapshotStatus, season], ready, throwOnError: false,
  })
  const error = ready && scope.failure === requestError ? requestError : undefined
  const hasCurrentResponse = ready && response?.scope === scope && !(error && 'issues' in error)
  const statistics = hasCurrentResponse ? response?.document.data : undefined
  const loading = ready && (requestLoading || (!hasCurrentResponse && !error))
  const catalog = useMemo<CatalogUnit[]>(() => {
    const stats = new Map((statistics ?? []).map(unit => [unit.unit, unit]))
    return (snapshotReady ? Object.values(unitsById) : []).filter(unit => unit.apiName).map(unit => ({ unit: unit.apiName!, ...stats.get(unit.apiName!) }))
  }, [statistics, unitsById, snapshotReady])
  const filtered = useMemo(() => {
    const term = query.trim()
    const rows = catalog.filter(unit => {
      const meta = unitsById[unit.unit] as { shopUnit?: boolean, name?: string, cost?: number, traits?: string[] }
      if (!showSpecial && !meta.shopUnit) return false
      if (costFilter !== 'all' && (costFilter === '5' ? (meta.cost ?? 0) < 5 : meta.cost !== Number(costFilter))) return false
      return !term || [meta.name, ...(meta.traits ?? [])].some(name => matchPinyinSearch(name ?? '', term))
    })
    const withStats = sortChampions(rows.filter(unit => isFiniteMetric(unit.avg)), sortField)
    const missing = rows.filter(unit => !isFiniteMetric(unit.avg)).sort((a, b) => a.unit.localeCompare(b.unit))
    return [...withStats, ...missing]
  }, [catalog, unitsById, costFilter, sortField, query, showSpecial])
  const reset = () => { setQuery(''); setCostFilter('all'); setSortField('composite'); setShowSpecial(false) }
  return <section className="catalog-page" aria-labelledby="champion-catalog-title">
    <header className="catalog-page-header"><h1 id="champion-catalog-title">英雄图鉴</h1><p className="catalog-record-count" aria-live="polite">{filtered.length} / {catalog.length} 条弈子记录</p></header>
    <LookupCrossCheckNote snapshot={snapshot} table="units" />
    <div className="catalog-toolbar">
      <SearchInput placeholder="搜索英雄 / 羁绊 / 拼音…" ariaLabel="搜索英雄" value={query} onValueChange={setQuery} />
      <ChampionFilter costFilter={costFilter} onCostFilterChange={setCostFilter} sortField={sortField} onSortFieldChange={setSortField} />
      <div className="catalog-toolbar-bottom"><button className="catalog-special-toggle" type="button" onClick={() => setShowSpecial(!showSpecial)} aria-pressed={showSpecial}>包含特殊单位</button><button type="button" className="catalog-reset" onClick={reset}>重置筛选</button></div>
      <p className="catalog-note">{showSpecial ? '展示可购买弈子及特殊单位。' : '当前展示可购买弈子。'}影响为平均排名与 4.5 的差值，升序排列；缺失统计以 — 显示并排在末尾。</p>
    </div>
    {error && <StatePanel kind="error" title="对局统计读取失败" description={`英雄目录仍可浏览。${error.message}`} actionLabel="重试统计" onAction={refresh} />}
    {loading && <StatePanel kind="loading" title="正在读取对局统计" description="英雄目录与技能可继续浏览。" />}
    {!catalog.length ? <StatePanel kind={catalogLoading ? 'loading' : 'empty'} title={catalogLoading ? '正在读取英雄目录' : '英雄目录暂缺'} description="目录就绪后可查看技能、费用与羁绊。" />
      : !filtered.length ? <StatePanel kind="empty" title="没有匹配的英雄" description="试试其他名称、拼音或费用，也可以清除筛选。" actionLabel="重置筛选" onAction={reset} />
        : <div className="catalog-grid">{filtered.map(unit => <UnitCard key={unit.unit} unit={unit} />)}</div>}
  </section>
}
