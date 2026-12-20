import type { OpggGuide, Option } from 'types'
import type { UnitAnalysis } from './helpers'
import { memo, useCallback, useMemo } from 'react'
import { Champion, MetricValue, StatePanel } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { sourceLabel } from '@/utils/presentation'
import { hasPosition, optionGroups } from '../../detailModel'
import { OptionLine } from '../OptionLine'
import { BoardObjectsDetails, FormationBoard } from '../OverviewTab/FormationBoard'
import { analyzeTransitions, parseOptions } from './helpers'

export interface TransitionTabProps { earlyOptions?: Record<string, Option[]>, options?: Record<string, Option[]>, buildup?: OpggGuide['buildup'], source?: string }
const preserveOrder = (units: string[]) => units
const CATEGORIES = [{ key: 'core', label: '核心' }, { key: 'recommended', label: '推荐' }, { key: 'optional', label: '备选' }] as const

function UnitGroup({ units }: { units: UnitAnalysis[] }) {
  return <div className="km-transition-units">{units.map(item => <div key={item.unit}><Champion id={item.unit} showName className="km-detail-portrait" /><MetricValue value={item.rate * 100} format="percent" label="占比" /><MetricValue value={item.count} format="count" label="样本量" /></div>)}</div>
}

type Buildup = NonNullable<OpggGuide['buildup']>[number]
function boardLevels(route: Buildup) {
  return [...new Set([...Object.keys(route.boards ?? {}), ...Object.keys(route.boardObjects ?? {}), ...Object.keys(route.boardObjectsComplete ?? {})])].sort((a, b) => Number(a) - Number(b))
}
function positionedLevels(route: Buildup) {
  return boardLevels(route).filter(level => route.boards?.[level]?.some(entry => hasPosition(entry.position)) || route.boardObjects?.[level]?.some(object => hasPosition(object.position)))
}
function boardContext(route: Buildup, routeIndex: number, level: string) {
  return `原路线 ${route.name ?? '名称未提供'} · variantIndex ${routeIndex} · level ${level} · levelSet ${route.levelSet ?? '未提供'}`
}
function BuildupRoute({ route, routeIndex }: { route: Buildup, routeIndex: number }) {
  const levels = positionedLevels(route)
  return <article className="km-buildup-route" data-route-index={routeIndex}><header className="km-section-heading"><h3>{route.name || '运营路线'}</h3><span>人口范围 {route.levelSet ?? '—'}</span></header>{levels.map(level => {
    const units = route.boards?.[level] ?? []
    return <section className="km-buildup-level" key={level} data-board-level={level}><h4>{level} 人口</h4>{route.notes?.[level] && <p className="km-guide-prose">{route.notes[level]}</p>}<FormationBoard entries={units.map((entry, ordinal) => ({ ...entry, ordinal: entry.unitOrdinal ?? ordinal }))} objects={route.boardObjects?.[level]} complete={route.boardObjectsComplete?.[level]} context={boardContext(route, routeIndex, level)} />{units.some(entry => !hasPosition(entry.position)) && <p className="km-details-note">部分英雄暂缺站位，仍保留在棋子明细。</p>}</section>
  })}</article>
}

export const TransitionTab = memo(({ earlyOptions, options, buildup = [], source }: TransitionTabProps) => {
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const getUnitCost = useCallback((id: string) => unitsById[id]?.cost ?? 5, [unitsById])
  const groups = useMemo(() => {
    const merged = new Map(optionGroups(earlyOptions).map(group => [group.level, group.entries]))
    for (const group of optionGroups(options)) merged.set(group.level, [...(merged.get(group.level) ?? []), ...group.entries])
    return [...merged].map(([level, entries]) => ({ level, entries })).sort((a, b) => Number(a.level) - Number(b.level))
  }, [earlyOptions, options])
  const transitions = useMemo(() => {
    const builds = parseOptions(Object.fromEntries(groups.map(group => [group.level, group.entries])), preserveOrder).filter(group => group.level !== '11')
    const final = builds[builds.length - 1]
    if (!final) return []
    const counts = new Map<string, number>()
    const top = final.builds.slice(0, 10)
    top.forEach(build => new Set(build.units).forEach(unit => counts.set(unit, (counts.get(unit) ?? 0) + 1)))
    const core = [...counts].filter(([, count]) => count >= Math.ceil(top.length * .8)).map(([unit]) => unit)
    return analyzeTransitions(builds.slice(0, -1), core, getUnitCost).filter(level => level.totalGames > 0)
  }, [groups, getUnitCost])
  const routes = buildup.map((route, routeIndex) => ({ route, routeIndex }))
  const positionedRoutes = routes.filter(({ route }) => positionedLevels(route).length > 0)
  const diagnostics = routes.flatMap(({ route, routeIndex }) => boardLevels(route).filter(level => !positionedLevels(route).includes(level) && (!!route.boardObjects?.[level]?.length || route.boardObjectsComplete?.[level] !== undefined)).map(level => ({ route, routeIndex, level })))
  if (!groups.length && !positionedRoutes.length && !diagnostics.length) return <StatePanel kind="partial" title="暂无过渡配置" description={`${sourceLabel(source)} 暂缺分人口队伍与运营路线。成型阵容仍在概览页签。`} />
  return <div className="km-details-stack">{!!positionedRoutes.length && <section className="km-details-section"><header className="km-section-heading"><h2>OP.GG 运营路线</h2><span>源站推荐 · 逐人口配置</span></header>{positionedRoutes.map(({ route, routeIndex }) => <BuildupRoute key={`${route.name}-${routeIndex}`} route={route} routeIndex={routeIndex} />)}</section>}{diagnostics.map(({ route, routeIndex, level }) => <div key={`${routeIndex}-${level}`} data-buildup-diagnostics data-route-index={routeIndex} data-board-level={level}><BoardObjectsDetails objects={route.boardObjects?.[level]} complete={route.boardObjectsComplete?.[level]} context={boardContext(route, routeIndex, level)} /></div>)}{!!transitions.length && <section className="km-details-section"><h2>过渡阵容分析</h2><p className="km-details-note">按此来源已提供的分人口样本推导核心/推荐/备选；占比的分母为该人口配置样本，独立于全局登场率。</p>{transitions.map(transition => <article className="km-transition-level" key={transition.level}><h3>{transition.level} 人口</h3>{CATEGORIES.map(category => !!transition[category.key].length && <section key={category.key}><h4>{category.label}</h4><UnitGroup units={transition[category.key]} /></section>)}</article>)}</section>}{!!groups.length && <section className="km-details-section"><h2>全部分人口配置</h2><p className="km-details-note">保留来源内每条配置及单位原顺序；缺统计显示 —。</p>{groups.map(group => <details className="km-details-expand km-option-level" key={group.level} open><summary>{group.level} 人口 · {group.entries.length} 套配置</summary>{group.entries.map((option, index) => <OptionLine key={index} option={option} index={index} />)}</details>)}</section>}</div>
})
TransitionTab.displayName = 'TransitionTab'
