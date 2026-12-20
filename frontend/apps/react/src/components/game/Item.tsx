import type { ReactNode } from 'react'
import type { Item as ItemMeta } from 'types'
import { memo } from 'react'
import { cn } from 'utils'
import { useGlobalStore } from '@/store/globalStore'
import { isRadiantItem, RADIANT_FRAME } from '@/utils/itemAppearance'
import AssetImage from '../common/AssetImage'
import { WithTooltip } from '../common/WithTooltip'

interface ItemProps { id: string, showTooltip?: boolean, className?: string, wrapperClassName?: string, onClick?: (item: ItemMeta) => void, renderExtra?: (item: ItemMeta) => ReactNode }
export const Item = memo(({ id, showTooltip = true, className = '', wrapperClassName = '', renderExtra, onClick }: ItemProps) => {
  const item = useGlobalStore(s => s.lookupsIndex.itemsById[id])
  const name = item?.name || id || '未知装备'
  const radiant = item ? isRadiantItem(item) : false
  const content = <><WithTooltip show={showTooltip} side="bottom" content={<span>{name}</span>}>
    <span className={cn('kimi-item-icon size-8', className)} data-item-id={id} data-item-frame={radiant ? 'Radiant' : 'Normal'}>
      <AssetImage src={item ? new URL(`./cdn/file/metatft/items/${id.toLowerCase()}.png`, document.baseURI).href : undefined} alt={name} className="item-image" />
      {radiant && <img src={new URL(RADIANT_FRAME, document.baseURI).href} className="radiant-frame" alt="" aria-hidden="true" draggable={false} />}
    </span>
  </WithTooltip>{item && renderExtra?.(item)}</>
  return onClick && item
    ? <button type="button" aria-label={name} className={cn('km-item-wrapper km-entity-button', wrapperClassName)} onClick={() => onClick(item)}>{content}</button>
    : <span className={cn('km-item-wrapper', wrapperClassName)}>{content}</span>
})
Item.displayName = 'Item'
