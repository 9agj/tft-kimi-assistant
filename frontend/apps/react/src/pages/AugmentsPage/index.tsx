import type { AugmentLevelFilter } from './components'
import type { AugmentRanking, AugmentStage } from '@/utils/augmentRanking'
import type { ApiResponse } from 'api-client'
import { readQualifiedDocument } from 'api-client'
import { useId, useMemo, useRef, useState } from 'react'
import { useRequest } from 'react-helper'
import { matchPinyinSearch } from 'utils'
import { SearchInput } from '@/components'
import SourceStamp from '@/components/common/SourceStamp'
import { LookupCrossCheckNote } from '@/components/common/SourceStamp'
import StatePanel from '@/components/common/StatePanel'
import { CatalogFilter } from '@/pages/ChampionsPage/components/CatalogControls'
import { useGlobalStore } from '@/store/globalStore'
import { AUGMENT_RARITIES, augmentRarity } from '@/utils/augmentAppearance'
import { groupAugmentsByGrade, matchesAugmentStage } from '@/utils/augmentRanking'
import { AugmentCard, AugmentFilter } from './components'
import '@/catalog.css'

export default function AugmentsPage() {
  const [query, setQuery] = useState('')
  const [levelFilter, setLevelFilter] = useState<AugmentLevelFilter>('all')
  const [stage, setStage] = useState<AugmentStage>('all')
  const source = useGlobalStore(s => s.lookups?.augments)
  const catalogLoading = useGlobalStore(s => s.loading)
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
  const rankingDeclared = snapshot?.manifest.files.some(file => file.path === 'api/augmentRanking.json') === true
  const ready = snapshotReady && rankingDeclared
  const { data: response, loading: requestLoading, error: requestError, refresh } = useRequest(async () => {
    if (!snapshot || !ready || !isCurrent()) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
    const request = ++scope.request
    try {
      const document = await readQualifiedDocument(snapshot, 'api/augmentRanking.json') as ApiResponse<AugmentRanking>
      if (!isCurrent() || request !== scope.request) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
      if (!document.success || !Array.isArray(document.data?.groups)) throw new Error('Invalid ranking')
      scope.failure = undefined
      return { scope, document }
    } catch (reason) {
      if (isCurrent() && request === scope.request) scope.failure = reason
      throw reason
    }
  }, {
    cacheKey: JSON.stringify([snapshotKey, 'api/augmentRanking.json', requestId, scope.generation]),
    // ahooks 的值缓存会在 service 之前 returnNow；只让真实 client 缓存且每次核对承诺。
    getCache: () => undefined, setCache: () => {}, staleTime: 0,
    refreshDeps: [snapshot, snapshotKey, snapshotStatus, season], ready, throwOnError: false,
  })
  const error = ready && scope.failure === requestError ? requestError : undefined
  const hasCurrentResponse = ready && response?.scope === scope && !(error && 'issues' in error)
  const rankingData = hasCurrentResponse ? response?.document.data : undefined
  const loading = ready && (requestLoading || (!hasCurrentResponse && !error))
  const ranking = rankingData ?? null
  const all = useMemo(() => (snapshotReady ? source ?? [] : []).filter(augment => augment.apiName), [source, snapshotReady])
  const positions = useMemo(() => new Map(all.map((record, index) => [record, index])), [all])
  const duplicates = useMemo(() => {
    const counts = new Map<string, number>()
    for (const augment of all) counts.set(augment.apiName!, (counts.get(augment.apiName!) ?? 0) + 1)
    return new Set([...counts].filter(([, count]) => count > 1).map(([id]) => id))
  }, [all])
  const stageRecords = useMemo(() => all.filter(augment => matchesAugmentStage(augment, stage)), [all, stage])
  const counts = useMemo(() => Object.fromEntries([['all', stageRecords.length], ...AUGMENT_RARITIES.map(rarity => [rarity, stageRecords.filter(augment => augmentRarity(augment) === rarity).length])]), [stageRecords])
  const groups = useMemo(() => groupAugmentsByGrade(stageRecords.filter(augment =>
    (levelFilter === 'all' || augmentRarity(augment) === levelFilter) && (!query.trim() || matchPinyinSearch(augment.name || '', query.trim()))), ranking), [stageRecords, levelFilter, query, ranking])
  const matches = groups.reduce((count, group) => count + group.content.length, 0)
  const rankingSeason = ranking?.rankingSet?.replace('TFTSet', 'S')
  const catalogSeason = ranking?.catalogSet?.replace('TFTSet', 'S')
  const sameSet = Boolean(ranking?.rankingSet && ranking.rankingSet === ranking.catalogSet)
  const rankingNote = loading ? '正在读取参考评级，图鉴与筛选可继续使用。'
    : ranking?.ratedIds ? sameSet
      ? `${rankingSeason} 参考评级 · 未收录的符文单列未评级。稀有度与评级分别展示。`
      : `${rankingSeason || '历史赛季'} 参考榜 · 当前 ${catalogSeason || '赛季'} 图鉴保留该榜作对照，并非当前赛季强度结论。未收录符文单列未评级。`
    : error ? '参考评级暂时读取失败，图鉴记录完整保留并暂列未评级。'
      : '当前快照暂无评级，全部符文列入未评级。'
  const reset = () => { setQuery(''); setStage('all'); setLevelFilter('all') }
  return <section className="catalog-page" aria-labelledby="augment-catalog-title">
    <header className="catalog-page-header"><h1 id="augment-catalog-title">强化符文</h1><p className="catalog-record-count" aria-live="polite">{matches} / {all.length} 条符文记录</p></header>
    <LookupCrossCheckNote snapshot={snapshot} table="augments" />
    <div className="catalog-toolbar">
      <p className="catalog-reference-note">{rankingNote}</p>
      {ranking && <SourceStamp source={ranking.source} sourceUpdatedAt={ranking.sourceUpdatedAt} snapshot={snapshot} documentPath="api/augmentRanking.json" scope="参考评级 · S → A → B → C → D" />}
      <SearchInput placeholder="搜索强化符文 / 拼音…" ariaLabel="搜索强化符文" value={query} onValueChange={setQuery} />
      <CatalogFilter label="强化出现阶段" value={stage} onChange={setStage} options={[{ value: 'all', label: '全部阶段' }, { value: '2-1', label: '2-1' }, { value: '3-2', label: '3-2' }, { value: '4-2', label: '4-2' }]} />
      <AugmentFilter levelFilter={levelFilter} onLevelFilterChange={setLevelFilter} counts={counts} />
      <div className="catalog-toolbar-bottom"><p className="catalog-note">保留全部阶段变体；各评级内按官网稀有度与英文源名称排序。</p><button type="button" className="catalog-reset" onClick={reset}>重置筛选</button></div>
    </div>
    {error && <StatePanel kind="error" title="参考评级读取失败" description={error.message} actionLabel="重试评级" onAction={refresh} />}
    {!all.length ? <StatePanel kind={catalogLoading ? 'loading' : 'empty'} title={catalogLoading ? '正在读取强化目录' : '强化目录暂缺'} />
      : !matches ? <StatePanel kind="empty" title="没有匹配的强化符文" description="试试其他名称、拼音、阶段或稀有度。" actionLabel="重置筛选" onAction={reset} />
        : <div className="catalog-augment-groups">{groups.filter(group => group.content.length || (!query.trim() && levelFilter === 'all')).map(({ grade, content }) =>
          <section key={grade} data-grade={grade}>
            <h2 className="catalog-augment-heading"><span className="catalog-grade" data-grade={grade}>{grade === 'Unrated' ? '未评级' : `${grade}级`}</span>{grade === 'Unrated' ? '暂无参考评级' : '参考评级'}<small>{content.length} 条</small></h2>
            {!content.length && <p className="catalog-note">该档暂无匹配符文。</p>}
            <div className="catalog-augment-grid">{content.map(augment => {
              const variantKey = `${augment.apiName}-${positions.get(augment)}`
              return <AugmentCard key={variantKey} variantKey={variantKey} id={augment.apiName} record={augment} rating={grade === 'Unrated' ? undefined : grade} variant={duplicates.has(augment.apiName!)} rankingNote={rankingNote} />
            })}</div>
          </section>)}</div>}
  </section>
}
