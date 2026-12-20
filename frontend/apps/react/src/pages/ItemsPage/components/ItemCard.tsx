import type { CatalogItem } from '@/utils/catalog'
import { memo } from 'react'
import { Item } from '@/components'
import { LookupCardBadge } from '@/components/common/SourceStamp'
import { useGlobalStore } from '@/store/globalStore'
import { CatalogImpact } from '@/pages/ChampionsPage/components/CatalogControls'
import { ItemDetailPopover } from './ItemDetailPopover'

export const ItemCard = memo(({ item }: { item: CatalogItem }) => {
  const name = useGlobalStore(s => s.lookupsIndex.itemsById[item.itemName]?.name) || item.itemName
  const snapshot = useGlobalStore(s => s.snapshot)
  return <ItemDetailPopover item={item}>
    <button type="button" className="catalog-card" data-item-id={item.itemName} aria-label={`查看${name}图鉴`}>
      <Item id={item.itemName} className="catalog-card-icon" showTooltip={false} />
      <span className="catalog-card-name">{name}</span>
      <LookupCardBadge snapshot={snapshot} table="items" id={item.itemName} />
      <CatalogImpact average={item.avg} />
    </button>
  </ItemDetailPopover>
})
ItemCard.displayName = 'ItemCard'
