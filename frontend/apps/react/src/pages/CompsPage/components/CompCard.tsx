import type { QualifiedSnapshot } from 'api-client'
import type { EnhancedCompData } from '@/utils/compRating'
import { ChevronRight, Star } from 'lucide-react'
import { memo, useMemo } from 'react'
import { Champion, CopyButton, SourceStamp, Trait } from '@/components'
import { useUnitsUtils } from '@/hooks'
import { useFavoritesStore } from '@/store/favoritesStore'
import { useGlobalStore } from '@/store/globalStore'
import { compDisplayName, compUnitRows, levellingLabel } from '@/utils/presentation'
import { CompStats } from './CompStats'
import { TierBadge } from './TierBadge'

interface CompCardProps { comp: EnhancedCompData, onClick?: (comp: EnhancedCompData) => void, snapshot?: QualifiedSnapshot | null }
export const CompCard = memo(({ comp, onClick, snapshot }: CompCardProps) => {
  const storeSnapshot = useGlobalStore(s => s.snapshot)
  const sourceSnapshot = snapshot === undefined ? storeSnapshot : snapshot
  const units = useGlobalStore(s => s.lookupsIndex.unitsById)
  const traits = useGlobalStore(s => s.lookupsIndex.traitsById)
  const { generateCompCode } = useUnitsUtils()
  const toggle = useFavoritesStore(s => s.toggle)
  const favorite = useFavoritesStore(s => comp.compId ? s.favorites.has(comp.compId) : false)
  const ordered = useMemo(() => compUnitRows(comp, units), [comp, units])
  const code = useMemo(() => comp.units?.length ? generateCompCode(comp.units) : '', [comp.units, generateCompCode])
  const title = compDisplayName(comp, units, traits)
  const rhythm = levellingLabel(comp.levelling)
  const shortRhythm = rhythm.length <= 4
  const hasStats = comp.statsAvailable !== false
  return <article className="kimi-comp-card" data-comp-id={comp.compId} data-source={comp.source || 'unknown'} data-source-kind={comp.sourceKind}>
    <div className="km-comp-heading"><TierBadge tier={comp.calculatedTier} source={comp.ratingSource} />
      <div className="km-comp-title"><button className="km-comp-open" type="button" aria-label={`查看阵容 ${title}`} onClick={() => onClick?.(comp)}><h3>{title}</h3>{shortRhythm && rhythm && <span>{rhythm}</span>}<ChevronRight size={18} aria-hidden="true" /></button></div>
    </div>
    <CompStats avgPlace={hasStats ? comp.avg : undefined} top4Rate={hasStats ? comp.top4Rate : undefined} firstPlaceRate={hasStats ? comp.firstRate : undefined} pickRate={hasStats ? comp.pickRate : undefined} />
    {ordered.length ? <div className="km-comp-roster" aria-label="阵容英雄">{ordered.map(({ id, unitOrdinal, items, stars }) => <Champion key={`${comp.compId}-${unitOrdinal}`} id={id} unitOrdinal={unitOrdinal} className="km-roster-portrait" showName items={items} starTier={stars} />)}</div> : <p className="km-inline-note">源站尚未提供阵容英雄。</p>}
    {!!comp.traits?.length && <div className="km-comp-traits" aria-label="阵容羁绊">{comp.traits.map(id => <Trait key={id} id={id} variant="with-label" showTooltip={false} />)}</div>}
    <footer className="km-comp-footer">
      <div className="km-comp-origin">
        <div className="km-comp-tags">{!shortRhythm && <span>{rhythm}</span>}{comp.category === 'low_pickrate' && <span>低出场</span>}{comp.sourceKind && <span>{comp.sourceKind === 'recommended' ? '站点推荐' : '实战统计'}</span>}</div>
        {!hasStats && <p className="km-inline-note">源站推荐 · 暂无战绩统计</p>}
        <SourceStamp source={comp.source} snapshot={sourceSnapshot} documentPath="api/comps.json" recordId={comp.compId} patchRef={comp.sourceMeta?.patchRef} sourceUpdatedAt={comp.sourceUpdatedAt} fetchedAt={comp.fetchedAt} sourceTimeRole={comp.sourceMeta?.sourceTimeRole} set={comp.sourceMeta?.set} patch={comp.sourceMeta?.patch} scope={comp.sourceMeta?.statScope === 'label' ? `阵容标签统计${comp.sourceMeta.transport ? ` · ${comp.sourceMeta.transport}` : ''}` : undefined} />
      </div>
      <div className="km-comp-actions"><CopyButton text={code} className="kimi-icon-button" />
        <button type="button" className="kimi-icon-button" disabled={!comp.compId} aria-label={favorite ? '取消收藏' : '收藏阵容'} aria-pressed={favorite} onClick={() => comp.compId && toggle(comp.compId)}><Star size={18} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" /></button>
      </div>
    </footer>
  </article>
})
CompCard.displayName = 'CompCard'
