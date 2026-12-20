import type { ChampionItemEntry } from './types'
import { memo } from 'react'
import { Item, MetricValue } from '@/components'
import { useGlobalStore } from '@/store/globalStore'

interface ItemColumnProps { items: ChampionItemEntry[], maxShow: number, selectedBase?: string | null }

export const ItemColumn = memo(({ items, maxShow, selectedBase }: ItemColumnProps) => {
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  const renderEntry = (entry: ChampionItemEntry, index: number) => <div key={`${entry.itemName}-${index}`} className="km-hero-item-stat" data-base-match={selectedBase ? entry.composition.includes(selectedBase) : undefined}>
    <Item id={entry.itemName} className="km-detail-item" /><strong>{itemsById[entry.itemName]?.name || entry.itemName}</strong>
    <div className="km-build-metrics"><MetricValue value={entry.avg} format="rank" label="平均排名" /><MetricValue value={entry.count} format="count" label="样本量" /></div>
    {entry.scoreAvailable && <span className="km-details-note">相对评分 {entry.relativeScore.toFixed(2)}</span>}
  </div>
  if (!items.length) return <p className="km-details-note">暂无记录</p>
  return <div className="km-hero-item-list">{items.slice(0, maxShow).map(renderEntry)}{items.length > maxShow && <details className="km-details-expand"><summary>展开其余 {items.length - maxShow} 件</summary>{items.slice(maxShow).map(renderEntry)}</details>}</div>
})
ItemColumn.displayName = 'ItemColumn'
