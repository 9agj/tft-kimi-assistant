import type { ItemCategory } from '@/utils/items'
import type { CatalogItem } from '@/utils/catalog'
import type { ItemsResponse } from 'api-client'
import { readQualifiedDocument } from 'api-client'
import { useId, useMemo, useRef, useState } from 'react'
import { useRequest } from 'react-helper'
import { matchPinyinSearch } from 'utils'
import { SearchInput } from '@/components'
import StatePanel from '@/components/common/StatePanel'
import { LookupCrossCheckNote } from '@/components/common/SourceStamp'
import { CatalogFilter } from '@/pages/ChampionsPage/components/CatalogControls'
import { useGlobalStore } from '@/store/globalStore'
import { compositeSortItems } from '@/utils/compositeSort'
import { getItemCategory } from '@/utils/items'
import { isFiniteMetric } from '@/utils/presentation'
import { ItemCard } from './components'
import '@/catalog.css'

type SortField = 'composite' | 'matches' | 'avgPlace'
const categories: { value: ItemCategory, label: string }[] = [{ value: 'core', label: '核心' }, { value: 'radiant', label: '光明' }, { value: 'artifact', label: '神器' }, { value: 'emblem', label: '转职' }, { value: 'other', label: '其他' }]

export default function ItemsPage() {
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
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  const catalogLoading = useGlobalStore(s => s.loading)
  const ready = snapshotReady
  const { data: response, loading: requestLoading, error: requestError, refresh } = useRequest(async () => {
    if (!snapshot || !ready || !isCurrent()) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
    const request = ++scope.request
    try {
      const document = await readQualifiedDocument(snapshot, 'api/items.json') as ItemsResponse
      if (!isCurrent() || request !== scope.request) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
      scope.failure = undefined
      return { scope, document }
    } catch (reason) {
      if (isCurrent() && request === scope.request) scope.failure = reason
      throw reason
    }
  }, {
    cacheKey: JSON.stringify([snapshotKey, 'api/items.json', requestId, scope.generation]),
    // ahooks 的值缓存会在 service 之前 returnNow；只让真实 client 缓存且每次核对承诺。
    getCache: () => undefined, setCache: () => {}, staleTime: 0,
    refreshDeps: [snapshot, snapshotKey, snapshotStatus, season], ready, throwOnError: false,
  })
  const error = ready && scope.failure === requestError ? requestError : undefined
  const hasCurrentResponse = ready && response?.scope === scope && !(error && 'issues' in error)
  const statistics = hasCurrentResponse ? response?.document.data : undefined
  const loading = ready && (requestLoading || (!hasCurrentResponse && !error))
  const [category, setCategory] = useState<ItemCategory>('core')
  const [sortField, setSortField] = useState<SortField>('composite')
  const [query, setQuery] = useState('')
  const catalog = useMemo<CatalogItem[]>(() => {
    const stats = new Map((statistics ?? []).map(item => [item.itemName, item]))
    return (snapshotReady ? Object.values(itemsById) : []).filter(item => item.apiName).map(item => ({ itemName: item.apiName!, ...stats.get(item.apiName!) }))
  }, [statistics, itemsById, snapshotReady])
  const sorted = useMemo(() => {
    const term = query.trim()
    const rows = catalog.filter(item => getItemCategory(item.itemName, itemsById) === category && (!term || matchPinyinSearch(itemsById[item.itemName]?.name ?? '', term)))
    let withStats = rows.filter(item => isFiniteMetric(item.avg))
    if (sortField === 'composite') withStats = compositeSortItems(withStats)
    else if (sortField === 'matches') withStats.sort((a, b) => (b.pickRate ?? 0) - (a.pickRate ?? 0))
    else withStats.sort((a, b) => a.avg! - b.avg!)
    return [...withStats, ...rows.filter(item => !isFiniteMetric(item.avg))]
  }, [catalog, itemsById, category, query, sortField])
  const categoryOptions = useMemo(() => categories.map(option => ({ ...option, count: catalog.filter(item => getItemCategory(item.itemName, itemsById) === option.value).length })), [catalog, itemsById])
  const reset = () => { setQuery(''); setCategory('core'); setSortField('composite') }
  return <section className="catalog-page" aria-labelledby="item-catalog-title">
    <header className="catalog-page-header"><h1 id="item-catalog-title">装备图鉴</h1><p className="catalog-record-count" aria-live="polite">{sorted.length} / {catalog.length} 件装备</p></header>
    <LookupCrossCheckNote snapshot={snapshot} table="items" />
    <div className="catalog-toolbar">
      <SearchInput placeholder="搜索装备 / 拼音…" ariaLabel="搜索装备" value={query} onValueChange={setQuery} />
      <CatalogFilter label="装备分类" value={category} onChange={setCategory} options={categoryOptions} />
      <CatalogFilter label="装备排序" value={sortField} onChange={setSortField} options={[{ value: 'composite', label: '综合' }, { value: 'matches', label: '登场' }, { value: 'avgPlace', label: '影响' }]} />
      <div className="catalog-toolbar-bottom"><p className="catalog-note">影响保留原算法，按平均排名升序；缺失统计以 — 显示。</p><button type="button" className="catalog-reset" onClick={reset}>重置筛选</button></div>
    </div>
    {error && <StatePanel kind="error" title="装备统计读取失败" description={`装备目录与合成信息仍可浏览。${error.message}`} actionLabel="重试统计" onAction={refresh} />}
    {loading && <StatePanel kind="loading" title="正在读取对局统计" description="装备目录与合成信息可继续浏览。" />}
    {!catalog.length ? <StatePanel kind={catalogLoading ? 'loading' : 'empty'} title={catalogLoading ? '正在读取装备目录' : '装备目录暂缺'} description="目录就绪后可查看属性与合成路线。" />
      : !sorted.length ? <StatePanel kind="empty" title="没有匹配的装备" description="试试其他装备名称、拼音或类别。" actionLabel="重置筛选" onAction={reset} />
        : <div className="catalog-grid">{sorted.map(item => <ItemCard key={item.itemName} item={item} />)}</div>}
  </section>
}
