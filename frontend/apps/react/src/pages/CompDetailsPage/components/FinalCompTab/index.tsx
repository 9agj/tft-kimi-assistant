import type { Option } from 'types'
import type { ParsedBuild } from './helpers'
import { memo, useMemo, useState } from 'react'
import { Champion, MetricValue, StatePanel, Trait } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { sourceLabel } from '@/utils/presentation'
import { optionGroups } from '../../detailModel'
import { OptionLine } from '../OptionLine'
import { analyzeFinalComp, calculateTraits, parseOptions } from './helpers'

const preserveOrder = (units: string[]) => units
function TopBuildRow({ build, index, coreUnits }: { build: ParsedBuild, index: number, coreUnits: string[] }) {
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const traitsById = useGlobalStore(s => s.lookupsIndex.traitsById)
  const [selectedTrait, setSelectedTrait] = useState<string | null>(null)
  const traits = calculateTraits(build.units, unitsById, traitsById)
  return <article className="km-option"><header><h4>热门配置 {index + 1}</h4><div className="km-build-metrics"><MetricValue value={build.avg} format="rank" label="平均排名" /><MetricValue value={build.count} format="count" label="样本量" /></div></header><div className="km-option-roster">{build.units.map((unit, ordinal) => <div key={`${unit}-${ordinal}`} data-core={coreUnits.includes(unit)} data-highlight={selectedTrait ? unitsById[unit]?.traits?.includes(selectedTrait) === true : undefined}><Champion id={unit} showName className="km-detail-portrait" /></div>)}</div><div className="km-detail-traits">{traits.map(trait => { const name = traitsById[trait.traitId.replace(/_\d+$/, '')]?.name; return <button key={trait.traitId} type="button" aria-pressed={!!name && selectedTrait === name} aria-label={`${name || trait.traitId}，${trait.count} 名英雄，点选高亮`} onClick={() => setSelectedTrait(current => current === name ? null : name ?? null)}><Trait id={trait.traitId} variant="with-label" showTooltip={false} /><span>{trait.count} 名</span></button> })}</div></article>
}

export interface FinalCompTabProps { options?: Record<string, Option[]>, source?: string }
export const FinalCompTab = memo(({ options, source }: FinalCompTabProps) => {
  const groups = useMemo(() => optionGroups(options), [options])
  const analysis = useMemo(() => {
    const levels = parseOptions(options ?? {}, preserveOrder).filter(group => group.level !== '11')
    const final = levels[levels.length - 1]
    return final ? { ...analyzeFinalComp(final.builds), level: final.level } : null
  }, [options])
  if (!groups.length) return <StatePanel kind="partial" title="暂无变阵数据" description={`${sourceLabel(source)} 当前暂缺可核对的变阵配置。保留此入口，等待来源补全。`} />
  return <div className="km-details-stack">{analysis && <section className="km-details-section"><header className="km-section-heading"><h2>{analysis.level} 人口成型分析</h2><span>原来源配置推导</span></header><p className="km-details-note">核心沿用前 10 套配置至少 80% 共现的算法；灵活位按配置样本排序。英雄图标可查看详情，羁绊可点选高亮。</p><div className="km-final-core"><h3>核心英雄</h3>{analysis.coreUnits.length ? <div className="km-option-roster">{analysis.coreUnits.map(unit => <Champion key={unit} id={unit} showName className="km-detail-portrait" />)}</div> : <p className="km-details-note">当前配置尚未形成共同核心。</p>}</div>{analysis.flexSlots.map((slot, index) => <div className="km-final-flex" key={index}><h3>灵活位</h3><div className="km-transition-units">{slot.options.map(option => <div key={option.unit}><Champion id={option.unit} showName className="km-detail-portrait" /><MetricValue value={option.avgRank} format="rank" label="平均排名" /><MetricValue value={option.count} format="count" label="配置样本量" /></div>)}</div></div>)}<h3>热门配置</h3>{analysis.topBuilds.map((build, index) => <TopBuildRow key={index} build={build} index={index} coreUnits={analysis.coreUnits} />)}</section>}<section className="km-details-section"><h2>全部来源配置</h2>{groups.map(group => <details className="km-details-expand km-option-level" key={group.level}><summary>{group.level} 人口 · {group.entries.length} 套配置</summary>{group.entries.map((option, index) => <OptionLine key={index} option={option} index={index} />)}</details>)}</section></div>
})
FinalCompTab.displayName = 'FinalCompTab'
