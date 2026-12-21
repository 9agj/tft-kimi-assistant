import type { DatatftGuide, QualifiedSnapshot } from 'api-client'
import type { CompSource, OpggGuide } from 'types'
import { MetricValue, SourceStamp, StatePanel } from '@/components'
import AssetImage from '@/components/common/AssetImage'
import { useGlobalStore } from '@/store/globalStore'
import { finiteNumber } from '../../detailModel'
import { SourceDetails, SourceLink } from '../SourceDetails'

export type GuideSource = 'datatft' | 'metatft' | 'opgg'
export interface GuideSection { h: string, body: string }
export interface GuideStats { winRate?: number, appearanceRate?: number, top4Rate?: number, avgRank?: number }

export interface GuideExtraGuide {
  source: GuideSource
  compId: string
  title: string
  derived: boolean
  guideSections: GuideSection[]
  summary?: string
  equips?: DatatftGuide['equips'] | null
  tips?: DatatftGuide['tips'] | null
  provenance?: { sourceUrl?: string, sourceFetchedAt?: string }
}

export interface GuideTabProps {
  compId: string
  guide?: DatatftGuide
  /** comp.guide（或同一详情内的旧 OP.GG guide），优先级低于 datatft.guides。 */
  compGuide?: DatatftGuide | OpggGuide
  guideExtra?: GuideExtraGuide
  /** 随包回退模块加载失败时，明确保持空态。 */
  guideExtraUnavailable?: boolean
  /** 兼容旧调用；在本地 extra 缺席时保留原 OP.GG 详情正文。 */
  opggGuide?: OpggGuide
  guideStats?: GuideStats
  sourceData: CompSource
  /** 只能由 content 传同 handle 已核详情；不得传 comp fallback。 */
  opggSourceData?: CompSource
  snapshot?: QualifiedSnapshot | null
  wantsDatatft: boolean
  loading?: boolean
  error?: Error
  onRetry: () => void
}

const GUIDE_HEADINGS = ['开局', '核心装', '中期', '后期', '站位', '变阵', '克制', '运营'] as const

type GuideCandidate = DatatftGuide | OpggGuide

function isDatatftGuide(guide: GuideCandidate): guide is DatatftGuide {
  return 'datatftId' in guide
}

/** 只将已知筛选结构转为文字，保留原文以免吞掉旧快照内容。 */
function formatConditions(raw?: string): string {
  if (!raw?.trim()) return ''
  const text = raw.trim()
  if (!text.startsWith('{')) return text
  try {
    const obj = JSON.parse(text) as { filterOptionResults?: { name?: string, levelValue?: string, equipValue?: string, attackEquipValue?: string }[], exclusionFilterOptionResults?: { name?: string }[] }
    const required = (obj.filterOptionResults ?? []).filter(row => row.name).map((row) => {
      const bits = [row.name]
      if (row.levelValue && row.levelValue !== '任意') bits.push(`${row.levelValue} 星`)
      if (row.attackEquipValue && row.attackEquipValue !== '任意') bits.push(`${row.attackEquipValue} 件攻击装`)
      else if (row.equipValue && row.equipValue !== '任意') bits.push(`${row.equipValue} 件装备`)
      return bits.join('，')
    })
    const excluded = (obj.exclusionFilterOptionResults ?? []).map(row => row.name).filter(Boolean)
    return [required.length ? `需要：${required.join('；')}` : '', excluded.length ? `避免：${excluded.join('、')}` : ''].filter(Boolean).join('\n') || text
  }
  catch { return text }
}

function sectionsFromDatatft(guide: DatatftGuide): GuideSection[] {
  return [
    { h: '开局', body: guide.open ?? '' },
    { h: '核心装', body: guide.core ?? '' },
    { h: '中期', body: guide.mid ?? '' },
    { h: '后期', body: guide.final ?? '' },
    { h: '站位', body: '' },
    { h: '变阵', body: '' },
    { h: '克制', body: formatConditions(guide.conditions) },
    { h: '运营', body: guide.early ?? '' },
  ]
}

function sectionsFromOpgg(guide: OpggGuide): GuideSection[] {
  return [
    { h: '开局', body: guide.sections?.early ?? guide.summary ?? '' },
    { h: '核心装', body: guide.sections?.key ?? '' },
    { h: '中期', body: guide.sections?.mid ?? '' },
    { h: '后期', body: guide.sections?.late ?? '' },
    { h: '站位', body: '' },
    { h: '变阵', body: guide.augmentPriority?.join('、') ?? '' },
    { h: '克制', body: '' },
    { h: '运营', body: guide.augmentGuide ?? '' },
  ]
}

function readExtraStats(summary?: string): GuideStats {
  if (!summary) return {}
  try {
    const value: unknown = JSON.parse(summary)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const row = value as Record<string, unknown>
    return {
      ...(finiteNumber(row.firstRate) ? { winRate: row.firstRate } : {}),
      ...(finiteNumber(row.pickRate) ? { appearanceRate: row.pickRate } : {}),
      ...(finiteNumber(row.top4Rate) ? { top4Rate: row.top4Rate } : {}),
      ...(finiteNumber(row.avg) ? { avgRank: row.avg } : {}),
    }
  }
  catch { return {} }
}

/** DataTFT 的部分 API 版本把 playRate 以 0..1 小数提供；统计字段最终以百分数显示。 */
function displayRate(value?: number | null): number | undefined {
  if (!finiteNumber(value)) return undefined
  return value >= 0 && value <= 1 ? value * 100 : value
}

/** dataTFT 装备段的编号多为源站原始数字 id；快照若附带编号→apiName 映射，这里就能解析出名字与图标。 */
export interface EquipIdIndex {
  hero?: Record<string, string>
  item?: Record<string, string>
}

function EquipPlans({ equips, index }: { equips: { heroId: string, equips: string[][] }[], index?: EquipIdIndex }) {
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  const resolve = (id: string, kind: 'hero' | 'item') => {
    const mapped = (kind === 'hero' ? index?.hero : index?.item)?.[id]
    const apiName = mapped ?? (id.startsWith('DA_') || id.startsWith('TFT_') ? id : undefined)
    if (!apiName) return { apiName: undefined, name: `${kind === 'hero' ? '英雄' : '装备'} ${id}` }
    const name = (kind === 'hero' ? unitsById[apiName]?.name : itemsById[apiName]?.name) || apiName
    return { apiName, name }
  }
  const unresolved = equips.some(entry => entry.equips?.some(set => set.some(id => !((id.startsWith('DA_') || id.startsWith('TFT_')) || index?.item?.[id]))))
  return <section className="km-guide-chapter km-equip-section" data-guide-section="datatft-equips">
    <h3>装备</h3>
    <div className="km-equip-plans">{equips.map((entry, planIndex) => {
      const hero = resolve(entry.heroId, 'hero')
      return <div className="km-equip-plan" key={`${entry.heroId}-${planIndex}`}>
        <p className="km-equip-hero">{hero.name}</p>
        <ol className="km-equip-sets">{(entry.equips ?? []).map((set, setIndex) => <li className="km-equip-set" key={`set-${setIndex}`}>
          {set.map((itemId, itemIndex) => {
            const item = resolve(itemId, 'item')
            return <span className="km-equip-item" key={`${itemId}-${itemIndex}`}>
              <AssetImage src={item.apiName ? `/cdn/file/metatft/items/${item.apiName.toLowerCase()}.png` : undefined} alt={item.name} className="km-equip-icon" />
              <span className="km-equip-item-name">{item.name}</span>
            </span>
          })}
        </li>)}</ol>
      </div>
    })}</div>
    {unresolved && <p className="km-details-note">该快照未提供英雄/装备编号到名称的映射，暂显示 dataTFT 原始编号；接入映射后自动显示名称与图标。</p>}
  </section>
}

function GuideSectionView({ section, derived }: { section: GuideSection, derived: boolean }) {
  return <section className="km-guide-chapter" data-guide-section={section.h}>
    <h4>{section.h}</h4>
    <p>{section.body.trim() || '暂无可核验内容。'}{derived && <small className="km-guide-derived-note">据站位/装备数据生成</small>}</p>
  </section>
}

function guideMetricRows(guide: DatatftGuide | undefined, compGuide: GuideCandidate | undefined, extra: GuideExtraGuide | undefined, comp: GuideStats) {
  const extraStats = readExtraStats(extra?.summary)
  const datatft = guide ?? (compGuide && isDatatftGuide(compGuide) ? compGuide : undefined)
  const values = [
    { label: '胜率', value: datatft && finiteNumber(datatft.won) ? datatft.won : extraStats.winRate ?? comp.winRate },
    { label: '登场率', value: datatft && finiteNumber(datatft.playRate) ? displayRate(datatft.playRate) : extraStats.appearanceRate ?? comp.appearanceRate },
    { label: '前四率', value: datatft && finiteNumber(datatft.top4) ? datatft.top4 : extraStats.top4Rate ?? comp.top4Rate },
    { label: '平均排名', value: datatft && finiteNumber(datatft.place) ? datatft.place : extraStats.avgRank ?? comp.avgRank },
  ]
  return values.filter((row): row is { label: string, value: number } => finiteNumber(row.value))
}

export default function GuideTab({ guide, compGuide, guideExtra, guideExtraUnavailable, opggGuide, guideStats = {}, sourceData, opggSourceData, snapshot, compId, loading, error, onRetry }: GuideTabProps) {
  const selectedLegacyGuide = guide ?? compGuide
  const selectedExtra = selectedLegacyGuide ? undefined : guideExtra
  const selectedOpgg = selectedLegacyGuide || selectedExtra ? undefined : opggGuide
  const selectedGuideSections = selectedLegacyGuide
    ? isDatatftGuide(selectedLegacyGuide) ? sectionsFromDatatft(selectedLegacyGuide) : sectionsFromOpgg(selectedLegacyGuide)
    : selectedExtra?.guideSections ?? (selectedOpgg ? sectionsFromOpgg(selectedOpgg) : [])
  const activeExtra = selectedExtra
  const activeGuide = selectedLegacyGuide && isDatatftGuide(selectedLegacyGuide) ? selectedLegacyGuide : undefined
  const source = activeGuide ? 'datatft' : selectedLegacyGuide ? 'opgg' : activeExtra?.source ?? (selectedOpgg ? 'opgg' : sourceData.source)
  const sourceInfo: CompSource = activeExtra ? {
    source: activeExtra.source,
    sourceUrl: activeExtra.provenance?.sourceUrl,
    sourceUpdatedAt: activeExtra.provenance?.sourceFetchedAt ?? null,
  } : activeGuide ? {
    source: 'datatft', sourceUrl: activeGuide.teamUrl ?? undefined, sourceUpdatedAt: activeGuide.updateTime ?? null,
  } : (selectedLegacyGuide || selectedOpgg) ? { ...(selectedLegacyGuide ? sourceData : opggSourceData ?? { source: 'opgg' }), source } : sourceData
  const title = activeGuide?.title || (selectedLegacyGuide && !isDatatftGuide(selectedLegacyGuide) ? selectedLegacyGuide.title : undefined) || activeExtra?.title || selectedOpgg?.title || '阵容攻略'
  const hasGuide = selectedGuideSections.length === GUIDE_HEADINGS.length
  const stats = guideMetricRows(guide, compGuide, activeExtra, guideStats)
  const equips = activeGuide?.equips ?? activeExtra?.equips ?? undefined
  const tips = activeGuide?.tips ?? activeExtra?.tips ?? undefined
  const sourcePath = activeExtra ? 'data/extra/guides-extra.json' : activeGuide ? 'api/datatft.json' : `api/comps/${compId}.json`
  const sourceRecordId = activeExtra ? compId : activeGuide ? compId : `${compId}#/opggGuide`
  const derived = activeExtra?.derived === true
  return <div className="km-guide-tab">
    {loading && <StatePanel kind="loading" title="正在读取攻略" description="来源独立读取，已缓存内容继续显示。" />}
    {error && <StatePanel kind={hasGuide ? 'partial' : 'error'} title="攻略读取失败" description={error.message} actionLabel="重试攻略" onAction={onRetry} />}
    {hasGuide && <article className="km-source-guide" aria-label={`${source ?? '阵容'} 攻略`}>
      <header className="km-guide-heading">
        <span className="km-details-eyebrow">{source} · 阵容攻略</span>
        <h2>{title}</h2>
        {activeExtra
          ? <p className="km-details-note" data-guide-binding="unqualified">补充攻略 · 未绑定当前数据快照 manifest/files，仅作参考</p>
          : <SourceDetails data={sourceInfo} snapshot={snapshot} documentPath={sourcePath} recordId={sourceRecordId} scope="攻略内容" />}
        <SourceLink url={sourceInfo.sourceUrl} children={`打开 ${source} 原始攻略`} />
      </header>
      {stats.length > 0 && <div className="km-details-metrics" aria-label="攻略统计">
        {stats.map(metric => <MetricValue key={metric.label} value={metric.value} format={metric.label === '平均排名' ? 'rank' : 'percent'} label={metric.label} />)}
      </div>}
      <div className="km-guide-sections">
        {selectedGuideSections.map((section, index) => <GuideSectionView key={`${section.h}-${index}`} section={section} derived={derived} />)}
      </div>
      {equips?.length ? <EquipPlans equips={equips} /> : null}
      {tips && <section className="km-guide-chapter" data-guide-section="tips"><h3>补充提示</h3>{typeof tips === 'string'
        ? <p>{tips.trim() || '该段暂无内容。'}</p>
        : tips.length ? <ul className="km-guide-tips">{tips.map((tip, index) => <li key={`${tip.id ?? 'tip'}-${index}`}><p>{tip.description || '此提示正文暂缺。'}</p>{tip.author && <span className="km-guide-author">— {tip.author}</span>}{tip.updateTime && <SourceStamp source="datatft" sourceUpdatedAt={tip.updateTime} scope="提示来源时间 · 补丁依据未单独披露" />}</li>)}</ul>
          : <p className="km-details-note">该来源暂缺补充提示。</p>}</section>}
    </article>}
    {!hasGuide && !loading && !error && <StatePanel kind="partial" title={guideExtraUnavailable ? '补充攻略未加载' : '该阵容暂无攻略数据'} description={guideExtraUnavailable ? '随包补充攻略资源无法读取；未显示未绑定内容。' : '当前快照未核验到匹配的攻略条目；未匹配内容保持空态。'} actionLabel="重新读取" onAction={onRetry} />}
  </div>
}
