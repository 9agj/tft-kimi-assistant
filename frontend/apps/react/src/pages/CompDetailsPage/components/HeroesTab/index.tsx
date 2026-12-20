import type { CompItem } from 'types'
import type { ChampionData, ChampionItemEntry } from './types'
import { memo, useMemo, useState } from 'react'
import { Item, StatePanel } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { getItemCategory } from '@/utils/items'
import { finiteNumber } from '../../detailModel'
import { BASE_ITEMS, calcRelativeScores, splitByImportance } from './helpers'
import { HeroRow } from './HeroRow'

export interface HeroesTabProps { items: CompItem[] }

export const HeroesTab = memo(({ items }: HeroesTabProps) => {
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  const [selectedBase, setSelectedBase] = useState<string | null>(null)
  const championsData = useMemo(() => {
    const championMap = new Map<string, { core: ChampionItemEntry[], artifact: ChampionItemEntry[], radiant: ChampionItemEntry[] }>()
    for (const item of items) {
      const category = getItemCategory(item.itemNames, itemsById)
      if (category !== 'core' && category !== 'artifact' && category !== 'radiant') continue
      const composition = (itemsById[item.itemNames]?.composition ?? []).map(String)
      for (const unit of item.units ?? []) {
        if (!unit.units) continue
        const data = championMap.get(unit.units) ?? { core: [], artifact: [], radiant: [] }
        const scoreAvailable = finiteNumber(unit.count) && finiteNumber(unit.avg)
        data[category].push({ itemName: item.itemNames, count: unit.count, avg: unit.avg, scoreAvailable, importance: scoreAvailable ? unit.count! * (4.5 - unit.avg!) : 0, relativeScore: 0, composition })
        championMap.set(unit.units, data)
      }
    }
    const result: ChampionData[] = []
    for (const [championId, data] of championMap) {
      data.core.sort((a, b) => b.importance - a.importance)
      data.artifact.sort((a, b) => b.importance - a.importance)
      data.radiant.sort((a, b) => b.importance - a.importance)
      const { important: coreImportant, optional: coreOptional } = splitByImportance(data.core)
      result.push({ championId, totalImportance: [...data.core, ...data.artifact, ...data.radiant].reduce((sum, entry) => sum + entry.importance, 0), coreImportant, coreOptional, artifact: calcRelativeScores(data.artifact), radiant: calcRelativeScores(data.radiant) })
    }
    return result.sort((a, b) => b.totalImportance - a.totalImportance)
  }, [items, itemsById])
  if (!championsData.length) return <StatePanel kind="partial" title="暂无逐英雄出装统计" description="此来源的英雄装备样本尚未提供。" />
  return <section className="km-details-section"><header className="km-section-heading"><h2>逐英雄出装统计</h2></header><p className="km-details-note">重要/可选沿用样本量与平均排名的相对评分；评分表示装备间的排序，属于独立指标。点选散件可高亮合成装备。</p><div className="km-base-filter" aria-label="按散件高亮">{BASE_ITEMS.map(id => <button type="button" className="km-base-button" key={id} aria-label={`高亮${itemsById[id]?.name || id}合成装备`} aria-pressed={selectedBase === id} onClick={() => setSelectedBase(value => value === id ? null : id)}><Item id={id} className="km-detail-item" showTooltip={false} /></button>)}{selectedBase && <button type="button" className="km-button" onClick={() => setSelectedBase(null)}>清除高亮</button>}</div><div className="km-hero-stat-list">{championsData.map(data => <HeroRow key={data.championId} data={data} selectedBase={selectedBase} />)}</div></section>
})
HeroesTab.displayName = 'HeroesTab'
