import type { CompItem } from 'types'
import { memo } from 'react'
import { Champion, Impact, Item, MetricValue } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { finiteNumber } from '../../detailModel'

export const ItemCard = memo(({ item }: { item: CompItem }) => {
  const items = useGlobalStore(s => s.lookupsIndex.itemsById)
  const meta = items[item.itemNames]
  const components = meta?.composition ?? []
  return <article className="km-detail-item-card"><header className="km-hero-build-heading"><Item id={item.itemNames} className="km-detail-item-large" showTooltip={false} /><h3>{meta?.name || item.itemNames}</h3></header>
    {!!components.length && <div className="km-item-components"><span>合成</span>{components.map((id, index) => <span key={`${id}-${index}`}><Item id={String(id)} className="km-detail-item" /><span>{items[id]?.name || id}</span></span>)}</div>}
    <div className="km-build-metrics"><MetricValue value={item.avg} format="rank" label="平均排名" /><MetricValue value={item.count} format="count" label="样本量" />{finiteNumber(item.avg) && <span className="km-item-impact">排名影响 <Impact avgRank={item.avg} /></span>}</div>
    <details className="km-details-expand"><summary>装备使用英雄 · {item.units?.filter(unit => unit.units).length ?? 0}</summary>{item.units?.some(unit => unit.units) ? <div className="km-item-users">{item.units.map((unit, index) => unit.units && <div className="km-item-user" key={`${unit.units}-${index}`}><Champion id={unit.units} showName className="km-detail-portrait" /><div><MetricValue value={unit.avg} format="rank" label="平均排名" /><MetricValue value={unit.count} format="count" label="样本量" /></div></div>)}</div> : <p className="km-details-note">当前来源暂缺逐英雄样本。</p>}</details>
  </article>
})
ItemCard.displayName = 'ItemCard'
