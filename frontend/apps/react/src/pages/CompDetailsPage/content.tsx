import type { ReactNode } from 'react'
import type { EnhancedCompData } from '@/utils/compRating'
import type { CompDetailResponse, DatatftGuide, DatatftResponse } from 'api-client'
import type { CompSource, OpggGuide } from 'types'
import type { GuideExtraGuide } from './components/GuideTab'
import { readQualifiedDocument } from 'api-client'
import { useEffect, useId, useRef, useState } from 'react'
import { selectGuideExtraEntry } from './guideExtraSelection.mjs'
import { useRequest } from 'react-helper'
import { AppTabs, MetricValue, StatePanel } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { sourceLabel, sourcePatchRows } from '@/utils/presentation'
import { LookupCrossCheckNote } from '@/components/common/SourceStamp'
import { SourceDetails } from './components/SourceDetails'
import { DETAIL_TABS } from './detailModel'
import { FinalCompTab, GuideTab, HeroesBuildTab, HeroesTab, ItemsTab, LazyTabContent, OverviewTab, TransitionTab } from './components'

interface CompDetailContentProps { comp: EnhancedCompData | null }

const GUIDE_EXTRA_HEADINGS = ['开局', '核心装', '中期', '后期', '站位', '变阵', '克制', '运营'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readGuideExtraGuide(document: unknown, compId: string, snapshotCompIds: readonly string[] | undefined): GuideExtraGuide | undefined {
  const entry = selectGuideExtraEntry(document, compId, snapshotCompIds)
  if (!entry) return undefined
  const source = entry.source

  const rawGuideSections = Array.isArray(entry.guideSections) ? entry.guideSections : []
  if (!rawGuideSections.length) return undefined
  const guideSections = GUIDE_EXTRA_HEADINGS.map((h) => {
    const match = rawGuideSections.find(row => isRecord(row) && row.h === h)
    return { h, body: isRecord(match) && typeof match.body === 'string' ? match.body : '' }
  })

  const equips: GuideExtraGuide['equips'] = Array.isArray(entry.equips)
    ? entry.equips.flatMap((row) => {
      if (!isRecord(row) || typeof row.heroId !== 'string' || !Array.isArray(row.equips)) return []
      const plans = row.equips.filter(Array.isArray).map((set) => set.filter((id): id is string => typeof id === 'string'))
      return [{ heroId: row.heroId, equips: plans }]
    })
    : undefined
  const tips: GuideExtraGuide['tips'] = typeof entry.tips === 'string'
    ? entry.tips
    : Array.isArray(entry.tips)
      ? entry.tips.flatMap((row) => {
        if (!isRecord(row)) return []
        return [{
          ...(typeof row.id === 'string' || typeof row.id === 'number' ? { id: row.id } : {}),
          ...(typeof row.description === 'string' ? { description: row.description } : {}),
          ...(typeof row.author === 'string' ? { author: row.author } : {}),
          ...(typeof row.updateTime === 'string' ? { updateTime: row.updateTime } : {}),
        }]
      })
      : undefined
  const provenance = isRecord(entry.provenance) ? {
    sourceUrl: typeof entry.provenance.sourceUrl === 'string' ? entry.provenance.sourceUrl : undefined,
    sourceFetchedAt: typeof entry.provenance.sourceFetchedAt === 'string' ? entry.provenance.sourceFetchedAt : undefined,
  } : undefined

  return {
    source: source as GuideExtraGuide['source'], compId, title: entry.title,
    derived: entry.derived === true, guideSections,
    summary: typeof entry.summary === 'string' ? entry.summary : undefined,
    equips, tips, provenance,
  }
}

export function CompDetailContent({ comp }: CompDetailContentProps) {
  const snapshot = useGlobalStore(s => s.snapshot)
  const snapshotKey = useGlobalStore(s => s.snapshotKey)
  const snapshotStatus = useGlobalStore(s => s.snapshotStatus)
  const requestId = useId()
  // Comps 同步 gate 后按 handle 代次/选择序号 remount；这里再锁定同一 selected 对象。
  const selection = useRef({ snapshot, snapshotKey, comp, detailRequest: 0, guideRequest: 0, guideExtraRequest: 0, detailFailure: undefined as unknown, guideFailure: undefined as unknown })
  const selectedReady = snapshotStatus === 'ready' && snapshot !== null && snapshotKey !== null
    && selection.current.snapshot === snapshot && selection.current.snapshotKey === snapshotKey && selection.current.comp === comp
    && Boolean(comp?.compId && (snapshot.qualification.compIds?.includes(comp.compId) ?? true))
  const isCurrent = () => {
    const state = useGlobalStore.getState()
    return selectedReady && state.snapshotStatus === 'ready' && state.snapshot === snapshot && state.snapshotKey === snapshotKey
  }
  const detailPath = `api/comps/${comp?.compId ?? ''}.json`
  const detailDeclared = snapshot?.manifest.files.some(file => file.path === detailPath) === true
  const guideDeclared = snapshot?.manifest.files.some(file => file.path === 'api/datatft.json') === true
  const initialTab = comp?.source === 'datatft' ? 'guide' : 'overview'
  const [activeTab, setActiveTab] = useState<string>(initialTab)
  const [activatedTabs, setActivatedTabs] = useState(() => new Set([initialTab]))
  const detailReady = selectedReady && detailDeclared
  const { data: detailResponse, loading: detailLoading, error: detailRequestError, refresh, cancel } = useRequest(async () => {
    if (!snapshot || !detailReady || !isCurrent()) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
    const request = ++selection.current.detailRequest
    try {
      const document = await readQualifiedDocument(snapshot, detailPath) as CompDetailResponse
      if (!isCurrent() || request !== selection.current.detailRequest) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
      if (!document.success || !document.data) throw new Error('详情接口未返回有效数据')
      selection.current.detailFailure = undefined
      return { snapshot, snapshotKey, comp, document }
    } catch (reason) {
      if (isCurrent() && request === selection.current.detailRequest) selection.current.detailFailure = reason
      throw reason
    }
  }, {
    cacheKey: JSON.stringify([snapshotKey, detailPath, requestId, 'detail']), staleTime: 0,
    getCache: () => undefined, setCache: () => {},
    refreshDeps: [snapshot, snapshotKey, snapshotStatus, comp], ready: detailReady, throwOnError: false,
  })
  const error = selectedReady && selection.current.detailFailure === detailRequestError ? detailRequestError : undefined
  const hasDetail = selectedReady && detailResponse?.snapshot === snapshot && detailResponse.snapshotKey === snapshotKey && detailResponse.comp === comp && !(error && 'issues' in error)
  const response = hasDetail ? detailResponse?.document : undefined
  const loading = detailReady && (detailLoading || (!hasDetail && !error))

  const wantsDatatft = comp?.source !== 'opgg' || comp.sources?.includes('datatft') === true
  const guideReady = selectedReady && guideDeclared && wantsDatatft && activeTab === 'guide'
  const { data: guideResponse, loading: guideRequestLoading, error: guideRequestError, refresh: refreshGuide, cancel: cancelGuide } = useRequest(async () => {
    if (!snapshot || !guideReady || !isCurrent()) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
    const request = ++selection.current.guideRequest
    try {
      const document = await readQualifiedDocument(snapshot, 'api/datatft.json') as DatatftResponse
      if (!isCurrent() || request !== selection.current.guideRequest) throw Object.assign(new Error('SNAPSHOT_CHANGED'), { code: 'SNAPSHOT_CHANGED' })
      if (!document.success) throw new Error('dataTFT 攻略接口未返回有效数据')
      selection.current.guideFailure = undefined
      return { snapshot, snapshotKey, comp, document }
    } catch (reason) {
      if (isCurrent() && request === selection.current.guideRequest) selection.current.guideFailure = reason
      throw reason
    }
  }, {
    cacheKey: JSON.stringify([snapshotKey, 'api/datatft.json', requestId, 'guide']), staleTime: 0,
    getCache: () => undefined, setCache: () => {},
    refreshDeps: [snapshot, snapshotKey, snapshotStatus, comp, activeTab], ready: guideReady, throwOnError: false,
  })
  const guideError = selectedReady && selection.current.guideFailure === guideRequestError ? guideRequestError : undefined
  const hasGuideDocument = selectedReady && guideResponse?.snapshot === snapshot && guideResponse.snapshotKey === snapshotKey && guideResponse.comp === comp && !(guideError && 'issues' in guideError)
  const datatft = hasGuideDocument ? guideResponse?.document : undefined
  const guideLoading = guideReady && (guideRequestLoading || (!hasGuideDocument && !guideError))
  const guideExtraReady = selectedReady && activeTab === 'guide'
  const { data: guideExtraResponse, loading: guideExtraLoading, error: guideExtraRequestError, refresh: refreshGuideExtra, cancel: cancelGuideExtra } = useRequest(async () => {
    if (!snapshot || !guideExtraReady || !isCurrent()) return undefined
    const request = ++selection.current.guideExtraRequest
    const result = (document: unknown, unavailable = false) => ({ snapshot, snapshotKey, comp, document, unavailable })
    // Bundled as an ESM chunk so Electron loadFile resolves it as a local script,
    // not as a renderer fetch against file://.
    let documentData: unknown
    try {
      ({ default: documentData } = await import('./data/extra/guides-extra.json'))
    }
    catch {
      if (!isCurrent() || request !== selection.current.guideExtraRequest) return undefined
      return result(undefined, true)
    }
    if (!isCurrent() || request !== selection.current.guideExtraRequest) return undefined
    return result(documentData)
  }, {
    cacheKey: JSON.stringify([snapshotKey, 'data/extra/guides-extra.json', requestId, 'guide-extra']), staleTime: 0,
    getCache: () => undefined, setCache: () => {},
    refreshDeps: [snapshot, snapshotKey, snapshotStatus, comp, activeTab], ready: guideExtraReady, throwOnError: false,
  })
  const hasGuideExtraDocument = selectedReady && guideExtraResponse?.snapshot === snapshot && guideExtraResponse.snapshotKey === snapshotKey && guideExtraResponse.comp === comp
  const guideExtraDocument = hasGuideExtraDocument ? guideExtraResponse.document : undefined
  const guideExtraUnavailable = hasGuideExtraDocument && guideExtraResponse.unavailable
  const compId = comp?.compId
  const guideExtra = compId ? readGuideExtraGuide(guideExtraDocument, compId, snapshot?.qualification?.compIds) : undefined
  const retryGuide = () => {
    refreshGuideExtra()
    if (wantsDatatft) refreshGuide()
    else refresh()
  }

  useEffect(() => () => { cancel(); cancelGuide(); cancelGuideExtra() }, [cancel, cancelGuide, cancelGuideExtra])
  if (!comp) return null
  if (!selectedReady) return <StatePanel kind="partial" title="快照已切换" description="请从当前快照重新选择阵容；旧详情不会与新图鉴拼接。" />
  const rawData = response?.data
  // OP.GG 详情把 positioning 写成对象（49/49 为 {}）；前端只按数组读取，统一成数组，避免 .find/.flatMap 崩。
  const data = rawData && !Array.isArray(rawData.positioning) ? { ...rawData, positioning: [] } : rawData
  const builds = data?.builds ?? comp.builds ?? []
  const unitInstances = data?.unitInstances ?? comp.unitInstances
  // 只按契约的三层数据顺序择攻略正文；extra 是独立来源数据，不能混入 dataTFT extra 列表。
  const guide = comp.compId ? datatft?.guides?.[comp.compId] : undefined
  const compGuide = (comp as EnhancedCompData & { guide?: DatatftGuide | OpggGuide | null }).guide ?? data?.opggGuide
  const dataTftRate = typeof comp.datatftPlayRate === 'number'
    ? (comp.datatftPlayRate >= 0 && comp.datatftPlayRate <= 1 ? comp.datatftPlayRate * 100 : comp.datatftPlayRate)
    : comp.pickRate
  const guideStats = comp.statsAvailable === false ? {} : {
    winRate: comp.firstRate,
    appearanceRate: comp.source === 'datatft' ? dataTftRate : comp.pickRate,
    top4Rate: comp.top4Rate,
    avgRank: comp.avg,
  }
  const stats = comp.statsAvailable === false ? undefined : comp
  const source = sourceLabel(comp.source)
  const fallback = <StatePanel kind="loading" title="正在读取页签" description="保留来源、阵容与操作入口。" />
  const retryPanel = <StatePanel kind={error ? 'error' : loading ? 'loading' : 'partial'} title={error ? '详情读取失败' : loading ? '正在读取详情' : '该来源暂缺详情'} description={error?.message || '当前阵容身份和已缓存内容仍然保留。'} actionLabel={loading ? undefined : '重新读取'} onAction={refresh} />
  const needsData = (content: ReactNode) => data ? <>{error && <StatePanel kind="partial" title="刷新暂未完成，正在显示缓存详情" description={error.message} actionLabel="重新读取" onAction={refresh} />}{content}</> : retryPanel
  const missing = (title: string, description: string) => <StatePanel kind="partial" title={title} description={description} />
  const facetSource = (facet: string, value: unknown, scope: string) => {
    if (!data || !snapshot || !comp.compId) return null
    const recordId = `${comp.compId}#/${facet}`
    // 资格上下文可能不含 bindings（rejected/loose）；缺登记表时只降级为「无来源明细」，不能整页崩。
    if (!snapshot.qualification?.bindings?.[detailPath]?.records?.[recordId]) return null
    const sourceData = value && typeof value === 'object' && 'sourceMeta' in value ? value as CompSource : data
    return <SourceDetails data={sourceData} snapshot={snapshot} documentPath={detailPath} recordId={recordId} scope={scope} />
  }
  const roster = { builds, units: comp.units, stars: comp.stars, stars4: comp.stars_4, unitInstances, source: comp.source }
  const positionId = `${comp.compId}#/positioning`
  const positionSources = sourcePatchRows(snapshot, detailPath, positionId)
  const positionLabel = `${sourceLabel(data?.source)} · ${[...new Set(positionSources.map(row => row.label))].join(' / ')}`
  const metrics = <section className="km-details-metrics" aria-label={`${source} 阵容统计`}><MetricValue value={stats?.avg} format="rank" label="平均排名" /><MetricValue value={stats?.top4Rate} format="percent" label="前四率" /><MetricValue value={stats?.firstRate} format="percent" label="登顶率" /><MetricValue value={stats?.pickRate} format="percent" label="登场率" /></section>
  const bodies: Record<string, ReactNode> = {
    overview: <>
      {needsData(<LazyTabContent shouldRender={activatedTabs.has('overview')} component={OverviewTab} props={{ ...roster, data: data ?? {}, traits: comp.traits, positionLabel, metrics }} fallback={fallback} />)}
      {!data && metrics}
      <p className="km-details-note">{source}{comp.statsAvailable === false ? ' · 站点推荐，暂无战绩统计' : ' · 数据口径详见下方来源详情'}</p>
      <SourceDetails data={comp} snapshot={snapshot} documentPath="api/comps.json" recordId={comp.compId} scope="列表统计与阵容身份" />
      {data && <SourceDetails data={data} snapshot={snapshot} documentPath={detailPath} recordId={comp.compId} scope="当前详情内容" />}
      {facetSource('positioning', data?.positioning, '站位内容')}{facetSource('boardObjects', data?.boardObjects, '棋盘对象')}
    </>,
    guide: <LazyTabContent shouldRender={activatedTabs.has('guide')} component={GuideTab} props={{ compId: comp.compId ?? '', guide, compGuide, guideExtra, guideExtraUnavailable, opggGuide: data?.opggGuide, guideStats, sourceData: comp, opggSourceData: data?.opggGuide ? data : undefined, snapshot, loading: (wantsDatatft && guideLoading) || guideExtraLoading || loading, error: (wantsDatatft ? guideError : error) ?? guideExtraRequestError, onRetry: retryGuide, wantsDatatft }} fallback={fallback} />,
    heroes: <>
      {facetSource('builds', data?.builds, '成型推荐')}{facetSource('item', data?.item, '逐英雄装备样本')}
      <LazyTabContent shouldRender={activatedTabs.has('heroes')} component={HeroesBuildTab} props={roster} fallback={fallback} />
      {needsData(data?.item?.length ? <LazyTabContent shouldRender={activatedTabs.has('heroes')} component={HeroesTab} props={{ items: data.item }} fallback={fallback} /> : missing('暂无英雄出装统计', `${source} 当前未提供逐英雄装备样本；上方阵容构成与常见推荐独立保留。`))}
    </>,
    items: <>
      {facetSource('builds', data?.builds, '装备推荐')}{facetSource('item', data?.item, '装备战绩样本')}
      {needsData(data?.item?.length ? <LazyTabContent shouldRender={activatedTabs.has('items')} component={ItemsTab} props={{ items: data.item }} fallback={fallback} /> : <><LazyTabContent shouldRender={activatedTabs.has('items')} component={HeroesBuildTab} props={{ ...roster, equipmentOnly: true }} fallback={fallback} />{missing('暂无装备战绩统计', `${source} 的成型装备属于常见推荐；胜率、排名与样本量暂缺。`)}</>)}
    </>,
    transition: needsData(<>{facetSource('early_options', data?.early_options, '前期过渡')}{facetSource('options', data?.options, '过渡选项')}{facetSource('opggGuide', data?.opggGuide, '运营攻略')}<LazyTabContent shouldRender={activatedTabs.has('transition')} component={TransitionTab} props={{ earlyOptions: data?.early_options, options: data?.options, buildup: data?.opggGuide?.buildup, source: comp.source }} fallback={fallback} /></>),
    final: needsData(<>{facetSource('options', data?.options, '后期选项')}<LazyTabContent shouldRender={activatedTabs.has('final')} component={FinalCompTab} props={{ options: data?.options, source: comp.source }} fallback={fallback} /></>),
  }

  return <AppTabs className="km-details-tabs" value={activeTab} onValueChange={(value) => {
    setActiveTab(value)
    setActivatedTabs(previous => new Set([...previous, value]))
  }} tabs={DETAIL_TABS.map(tab => ({ ...tab, content: <div className="km-details-scroll" data-details-panel={tab.value}>{bodies[tab.value]}<LookupCrossCheckNote snapshot={snapshot} table="units" context="panel" /></div> }))} enableAnimation={false} />
}
