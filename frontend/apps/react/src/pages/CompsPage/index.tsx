import type { CompSortField, EnhancedCompData, GroupedComps } from '@/utils/compRating'
import type { CompsResponse } from 'api-client'
import { readQualifiedDocument } from 'api-client'
import { ChevronDown, SlidersHorizontal, Star } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRequest } from 'react-helper'
import { matchPinyinSearch } from 'utils'
import { VList } from 'virtua'
import { FilterBar, SearchInput, StatePanel } from '@/components'
import { PublicReferencePanel } from '@/components/common/PublicReferencePanel'
import { useFavoritesStore } from '@/store/favoritesStore'
import { useGlobalStore } from '@/store/globalStore'
import { normalizeCompTier, processComps } from '@/utils/compRating'
import { compDisplayName, sourceLabel } from '@/utils/presentation'
import CompDetailPage from '../CompDetailsPage'
import { CompCard, LowPickrateAccordion } from './components'

type VirtualItem = { type: 'comp', comp: EnhancedCompData } | { type: 'accordion', comps: EnhancedCompData[], tier: string }
function flattenGroups(groups: GroupedComps[]): VirtualItem[] {
  return groups.flatMap(group => [
    ...group.normal.map(comp => ({ type: 'comp' as const, comp })),
    ...(group.lowPickrate.length ? [{ type: 'accordion' as const, comps: group.lowPickrate, tier: group.tier }] : []),
  ])
}
export default function CompRankingsPage() {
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
  const globalLoading = useGlobalStore(s => s.loading)
  const favorites = useFavoritesStore(s => s.favorites)
  const units = useGlobalStore(s => s.lookupsIndex.unitsById)
  const traits = useGlobalStore(s => s.lookupsIndex.traitsById)
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<CompSortField>('composite')
  const [source, setSource] = useState('all')
  const [tier, setTier] = useState('all')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [showReference, setShowReference] = useState(false)
  const filterPanelId = useId()
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const [selected, setSelected] = useState<{ scope: typeof scope, serial: number, comp: EnhancedCompData } | null>(null)
  const selectionSerial = useRef(0)
  const ready = snapshotReady
  const { data: response, loading: requestLoading, error: requestError, refresh } = useRequest(async () => {
    if (!snapshot || !ready || !isCurrent()) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
    const request = ++scope.request
    try {
      const document = await readQualifiedDocument(snapshot, 'api/comps.json') as CompsResponse
      if (!isCurrent() || request !== scope.request) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
      scope.failure = undefined
      return { scope, document }
    } catch (reason) {
      if (isCurrent() && request === scope.request) scope.failure = reason
      throw reason
    }
  }, {
    cacheKey: JSON.stringify([snapshotKey, 'api/comps.json', requestId, scope.generation]),
    // ahooks 的值缓存会在 service 之前 returnNow；只让真实 client 缓存且每次核对承诺。
    getCache: () => undefined, setCache: () => {}, staleTime: 0,
    refreshDeps: [snapshot, snapshotKey, snapshotStatus, season], ready, throwOnError: false,
  })
  const error = ready && scope.failure === requestError ? requestError : undefined
  const hasCurrentResponse = ready && response?.scope === scope && !(error && 'issues' in error)
  const data = hasCurrentResponse ? response?.document.data : undefined
  const loading = ready && (requestLoading || (!hasCurrentResponse && !error))
  // render 同步失效；effect 只回收旧引用，不承担首帧隔离。
  const selectedComp = hasCurrentResponse && selected?.scope === scope ? selected.comp : null
  const selectComp = (comp: EnhancedCompData) => {
    if (hasCurrentResponse && snapshotReady && isCurrent()) setSelected({ scope, serial: ++selectionSerial.current, comp })
  }
  useEffect(() => { setSelected(previous => previous?.scope === scope ? previous : null) }, [scope])
  // 百分位先计算，再做搜索/来源/收藏筛选，筛选不会改变已有评级。
  const groups = useMemo(() => processComps(data || [], sort), [data, sort])
  // 缺 source 的唯一兼容归属由已批准的 processComps helper 负责；页面不猜来源。
  const sources = useMemo(() => [...new Set(groups.flatMap(group => [...group.normal, ...group.lowPickrate]).map(comp => comp.source ?? ''))], [groups])
  const opggTiers = useMemo(() => [...new Set((data || []).filter(comp => comp.source === 'opgg' && comp.sourceTier).map(comp => normalizeCompTier(comp).sourceTier).filter((value): value is string => typeof value === 'string' && value.length > 0))], [data])
  const matchedFavorites = useMemo(() => (data || []).filter(comp => comp.compId && favorites.has(comp.compId)).length, [data, favorites])
  const filtered = useMemo(() => {
    const matches = (comp: EnhancedCompData) => {
      if (favoritesOnly && (!comp.compId || !favorites.has(comp.compId))) return false
      if (source !== 'all' && (comp.source ?? '') !== source) return false
      if (tier.startsWith('opgg:') && (comp.ratingSource !== 'opgg' || comp.calculatedTier !== tier.slice(5))) return false
      if (tier !== 'all' && !tier.startsWith('opgg:') && (comp.calculatedTier !== tier || (comp.ratingSource === 'opgg' && tier !== 'Unrated'))) return false
      const names = [compDisplayName(comp, units, traits), ...(comp.units || []).map(id => units[id]?.name || id), ...(comp.traits || []).map(id => traits[id.replace(/_\d+$/, '')]?.name || id)]
      return !query || names.some(name => matchPinyinSearch(name, query))
    }
    return groups.map(group => ({ ...group, normal: group.normal.filter(matches), lowPickrate: group.lowPickrate.filter(matches) })).filter(group => group.normal.length + group.lowPickrate.length > 0)
  }, [groups, favoritesOnly, favorites, source, tier, query, units, traits])
  const rows = useMemo(() => flattenGroups(filtered), [filtered])
  const count = filtered.reduce((total, group) => total + group.normal.length + group.lowPickrate.length, 0)
  const filterCount = [Boolean(query), source !== 'all', tier !== 'all', favoritesOnly, sort !== 'composite'].filter(Boolean).length
  const filterSummary = [
    source !== 'all' ? sourceLabel(source) : '',
    tier !== 'all' ? tier.startsWith('opgg:') ? `OP.GG ${tier.slice(5)}` : tier === 'Unrated' ? '未评级' : `评级 ${tier}` : '',
    sort !== 'composite' ? ({ rank: '均排', matches: '选取率', source: '来源排序' } as const)[sort] : '',
  ].filter(Boolean).join(' · ') || '全部阵容 · 综合排序'
  const reset = () => {
    setInput(''); setQuery(''); setTier('all'); setSource('all'); setSort('composite'); setFavoritesOnly(false)
    filterTrigger.current?.focus()
  }
  if (showReference) return <div className="km-comps-page">
    <button type="button" className="km-filter-toggle" onClick={() => setShowReference(false)}>返回阵容列表</button>
    <div className="km-comps-list"><PublicReferencePanel /></div>
  </div>
  return <>
    <div className="km-comps-page">
      <header className="sr-only"><h2>阵容</h2><span className="km-result-count" role="status">{loading ? '读取中' : `${count} 套阵容`}</span></header>
      <div className="km-comps-controls" onKeyDown={event => {
        if (!filtersOpen || event.key !== 'Escape') return
        event.preventDefault(); event.stopPropagation(); setFiltersOpen(false); filterTrigger.current?.focus()
      }}>
        <div className="km-search-row"><SearchInput value={input} onValueChange={setInput} onSearchChange={setQuery} placeholder="阵容、英雄、羁绊 / 拼音" ariaLabel="搜索阵容、英雄或羁绊" />
          <button type="button" className="km-favorites" aria-label={favoritesOnly ? '显示全部阵容' : '仅显示收藏'} aria-pressed={favoritesOnly} onClick={() => setFavoritesOnly(!favoritesOnly)}><Star size={18} fill={favoritesOnly ? 'currentColor' : 'none'} aria-hidden="true" /><span>收藏 {favorites.size}</span></button>
        </div>
        <div className="km-filter-toolbar">
          <button ref={filterTrigger} type="button" className="km-filter-toggle" aria-expanded={filtersOpen} aria-controls={filterPanelId} onClick={() => setFiltersOpen(open => !open)}><SlidersHorizontal size={16} aria-hidden="true" /><span>{filterCount ? `筛选 · ${filterCount}` : '筛选'}</span><ChevronDown size={16} className="km-filter-chevron" aria-hidden="true" /></button>
          <p className="km-filter-summary">{filterCount > 0 && !loading && `${count} 套 · `}{filterSummary}</p>
          <button type="button" className="km-filter-toggle" onClick={() => setShowReference(true)}>三源参考</button>
          {filterCount > 0 && <button type="button" className="km-filter-reset" onClick={reset}>重置</button>}
        </div>
        <div id={filterPanelId} className="km-filter-panel" hidden={!filtersOpen}>
          {filtersOpen && <>
            <FilterBar showContainer={false} groups={[
              { title: '阵容来源', value: source, options: [{ value: 'all', label: '全部' }, ...sources.map(value => ({ value, label: sourceLabel(value) }))], onChange: setSource },
              { title: '阵容评级', value: tier, options: [...['all', 'S', 'A', 'B', 'C', 'D', 'Unrated'].map(value => ({ value, label: value === 'all' ? '全部' : value === 'Unrated' ? '未评级' : value })), ...opggTiers.map(value => ({ value: `opgg:${value}`, label: `OP.GG ${value}` }))], onChange: setTier },
              { title: '阵容排序', value: sort, options: [{ value: 'composite', label: '综合' }, { value: 'rank', label: '均排' }, { value: 'matches', label: '选取率' }, { value: 'source', label: '来源' }], onChange: (value: string) => setSort(value as CompSortField) },
            ]} />
            <p className="km-inline-note">评级按来源独立展示 · OP.GG 保留原始评级 · — 表示暂无统计</p>
          </>}
        </div>
      </div>
      {!loading && error && <StatePanel kind="error" title="数据读取异常" description={error.message} actionLabel="重新读取数据" onAction={refresh} />}
      {loading || globalLoading ? <StatePanel kind="loading" title="正在读取阵容" description="整理阵容、来源与统计信息…" /> : error && !rows.length ? null : !rows.length ? <StatePanel kind="empty" title={favoritesOnly && !favorites.size ? '还没有收藏阵容' : favoritesOnly && !matchedFavorites ? '收藏的阵容暂未匹配' : data?.length ? '没有匹配的阵容' : '当前数据包暂无阵容'} description={favoritesOnly && !matchedFavorites ? '收藏标识仍然保留。可切回全部查看当前阵容。' : '试试其他英雄、羁绊或筛选条件。'} actionLabel={favoritesOnly && !matchedFavorites ? '显示全部阵容' : '清除筛选'} onAction={favoritesOnly && !matchedFavorites ? () => setFavoritesOnly(false) : reset} /> : <VList className="km-comps-list virtual-scrollbar">{rows.map((row, index) => <div className="km-comp-row" data-last={index === rows.length - 1 || undefined} key={row.type === 'comp' ? row.comp.compId : `low-${row.tier}`}>{row.type === 'comp' ? <CompCard comp={row.comp} snapshot={snapshot} onClick={selectComp} /> : <LowPickrateAccordion comps={row.comps} onCompClick={selectComp} />}</div>)}</VList>}
    </div>
    <CompDetailPage key={JSON.stringify([snapshotKey, scope.generation, selected?.serial, selectedComp?.compId])} comp={selectedComp} onClose={() => setSelected(null)} />
  </>
}
