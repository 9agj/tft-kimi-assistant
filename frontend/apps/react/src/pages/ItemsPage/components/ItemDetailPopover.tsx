import type { ReactElement } from 'react'
import type { CatalogItem } from '@/utils/catalog'
import { Plus } from 'lucide-react'
import { memo } from 'react'
import { Champion, Item } from '@/components'
import MetricValue from '@/components/common/MetricValue'
import { LookupCrossCheckNote, LookupField, LookupStatsSource } from '@/components/common/SourceStamp'
import { ReadingSheet } from '@/pages/ChampionsPage/components/ReadingSheet'
import { useGlobalStore } from '@/store/globalStore'
import { resolveDescription } from '@/utils/description'
import { ItemStats } from './ItemStats'

function ItemDetail({ item }: { item: CatalogItem }) {
  const meta = useGlobalStore(s => s.lookupsIndex.itemsById[item.itemName])
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const snapshot = useGlobalStore(s => s.snapshot)
  const recommendation = useGlobalStore(s => s.unitItemsIndex.itemNamesById?.[item.itemName])
  const recommendedUnits = recommendation?.units?.filter(unit => unit.unit).slice(0, 5) ?? []
  return <>
    <div className="catalog-detail-identity"><Item id={item.itemName} className="catalog-detail-icon" showTooltip={false} /><div className="catalog-detail-identity-content"><p className="catalog-note">装备属性与合成配方</p>{meta?.unique && <span className="catalog-trait-chip">唯一装备</span>}</div></div>
    <LookupCrossCheckNote snapshot={snapshot} table="items" id={item.itemName} context="detail" />
    <section className="catalog-detail-section"><h3>装备效果</h3><p className="catalog-description"><LookupField snapshot={snapshot} table="items" id={item.itemName} field="desc">{resolveDescription(meta) || '装备描述暂缺。'}</LookupField></p></section>
    <section className="catalog-detail-section"><h3>合成配方</h3>{meta?.composition?.length ? <div className="catalog-recipe">{meta.composition.map((id, index) => <div className="catalog-recipe-part" key={`${id}-${index}`}>
      {index > 0 && <Plus size={20} aria-label="加" />}<div className="catalog-recommendation"><Item id={id} className="catalog-recommendation-icon" showTooltip={false} /><span>{itemsById[id]?.name || id}</span></div>
    </div>)}</div> : <p className="catalog-note">源数据未提供合成配方。</p>}</section>
    <section className="catalog-detail-section"><h3>对局统计</h3><LookupStatsSource snapshot={snapshot} documentPath="api/items.json" /><ItemStats avgPlace={item.avg} top4Rate={item.top4Rate} firstPlaceRate={item.firstRate} matches={item.pickRate} /><p className="catalog-note">源站缺失的指标显示 —，真实零值保留。</p></section>
    <section className="catalog-detail-section"><h3>推荐英雄</h3>{recommendedUnits.length ? <div className="catalog-recommendations">{recommendedUnits.map((unit, index) => <div className="catalog-recommendation" key={`${unit.unit}-${index}`}><Champion id={unit.unit!} className="catalog-recommendation-icon" showTooltip={false} /><span>{unitsById[unit.unit!]?.name || unit.unit}</span></div>)}</div> : <p className="catalog-note">当前来源暂缺该装备的推荐英雄。</p>}</section>
    {Object.keys(meta?.effects ?? {}).length > 0 && <details className="catalog-growth"><summary>装备属性数据</summary><dl className="catalog-data-list">{Object.entries(meta?.effects ?? {}).map(([name, value]) => <div key={name}><dt>{name}</dt><dd><LookupField snapshot={snapshot} table="items" id={item.itemName} field={`effects.${name}`}><MetricValue value={value} /></LookupField></dd></div>)}</dl></details>}
  </>
}

/** 兼容原调用名称，内部已替换为可完整阅读的模态 sheet。 */
export const ItemDetailPopover = memo(({ item, children }: { item: CatalogItem, children: ReactElement }) => {
  const name = useGlobalStore(s => s.lookupsIndex.itemsById[item.itemName]?.name) || item.itemName
  return <ReadingSheet title={name} description="装备图鉴 · 效果、合成与推荐英雄" trigger={children}><ItemDetail item={item} /></ReadingSheet>
})
ItemDetailPopover.displayName = 'ItemDetailPopover'
