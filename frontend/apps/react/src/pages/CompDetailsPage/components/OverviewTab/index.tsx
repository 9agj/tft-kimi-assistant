import type { ReactNode } from 'react'
import type { Build, Comp, CompDetail } from 'types'
import { memo, useMemo, useState } from 'react'
import { MetricValue, StatePanel, Trait } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { sourceLabel, unitAppearance } from '@/utils/presentation'
import { countCompTraits } from '@/utils/traitCounts'
import { hasPosition, rosterEntries } from '../../detailModel'
import { BoardObjectsDetails, FormationBoard } from './FormationBoard'

export interface OverviewTabProps {
  data: CompDetail
  builds?: Build[]
  traits?: string[]
  units?: string[]
  stars?: string[]
  stars4?: string[]
  unitInstances?: Comp['unitInstances']
  source?: string
  positionLabel?: string
  metrics?: ReactNode
}

export const OverviewTab = memo(({ data, builds = [], traits = [], units = [], stars = [], stars4 = [], unitInstances, source, positionLabel, metrics }: OverviewTabProps) => {
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const traitsById = useGlobalStore(s => s.lookupsIndex.traitsById)
  const [highlightedTrait, setHighlightedTrait] = useState<string | null>(null)
  const roster = useMemo(() => rosterEntries(units.length ? units : (data.positioning ?? []).flatMap(entry => entry.unit ? [entry.unit] : []), builds, data.positioning, unitInstances), [units, builds, data.positioning, unitInstances])
  const countedTraits = useMemo(() => countCompTraits(units, traits, unitsById, traitsById), [units, traits, unitsById, traitsById])
  const placed = roster.filter(entry => hasPosition(entry.position?.position))
  const missing = roster.filter(entry => !hasPosition(entry.position?.position))
  const hasBoard = placed.length > 0 || !!data.boardObjects?.some(object => hasPosition(object.position))
  const objectProps = { objects: data.boardObjects, complete: data.boardObjectsComplete, boardComplete: data.boardComplete, coverage: data.coverage, missingFields: data.missingFields }
  const highlightedName = highlightedTrait ? traitsById[highlightedTrait]?.name : undefined
  const sourceName = sourceLabel(source || data.source)
  return <div className="km-overview">
    <section className="km-details-section"><header className="km-section-heading"><h2>阵容站位</h2><span>{positionLabel || sourceName}</span></header>
      {hasBoard ? <FormationBoard {...objectProps} entries={roster.map(entry => ({ unit: entry.unit, ordinal: entry.ordinal, position: entry.position?.position, ...unitAppearance({ units, builds, unitInstances, source: source || data.source, stars, stars_4: stars4 }, entry.unit, entry.ordinal) }))} highlighted={highlightedName ? unit => !!unitsById[unit]?.traits?.includes(highlightedName) : undefined} /> : <div data-testid="details-position-missing"><StatePanel kind="partial" title="暂无站位数据" description={`${sourceName} 暂未提供可核对的棋盘格；英雄与出装仍可在对应页签查看。`} /></div>}
      {!hasBoard && <BoardObjectsDetails {...objectProps} />}
      {hasBoard && !!missing.length && <p className="km-details-note" data-testid="details-position-missing">暂缺以下英雄站位：{missing.map(entry => `${unitsById[entry.unit]?.name || entry.unit}${roster.filter(other => other.unit === entry.unit).length > 1 ? `（副本${entry.occurrence + 1}）` : ''}`).join('、')}。棋盘保留空格。</p>}
    </section>
    {metrics}
    <section className="km-details-section"><header className="km-section-heading"><h2>羁绊构成</h2><span>点选高亮对应英雄</span></header>{countedTraits.length ? <div className="km-details-traits">{countedTraits.map(trait => <button type="button" key={trait.id} className="km-details-trait" aria-pressed={highlightedTrait === trait.id} onClick={() => setHighlightedTrait(value => value === trait.id ? null : trait.id)}><Trait id={traits.find(raw => raw === trait.id || raw.startsWith(`${trait.id}_`)) || trait.id} variant="with-label" showTooltip={false} /><span>{trait.count}名</span>{trait.sourceThreshold && <span className="km-details-note">含源站加成</span>}</button>)}</div> : <p className="km-details-note">当前来源暂缺可核对的羁绊记录。</p>}</section>
    {!!data.final_level?.length && <section className="km-details-section"><header className="km-section-heading"><h2>成型人口</h2><span>来源样本分布</span></header><div className="km-level-grid">{data.final_level.map((level, index) => <div className="km-level-stat" key={`${level.level}-${index}`}><strong>{level.level ?? '—'} 人口</strong><MetricValue value={level.avg} format="rank" label="平均排名" /><MetricValue value={level.count} format="count" label="样本量" /></div>)}</div></section>}
  </div>
})
OverviewTab.displayName = 'OverviewTab'
