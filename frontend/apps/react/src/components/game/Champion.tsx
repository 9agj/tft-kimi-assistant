import type { CSSProperties, ReactNode } from 'react'
import type { LookupsUnit } from 'types'
import { memo } from 'react'
import { cn } from 'utils'
import { useGlobalStore } from '@/store/globalStore'
import { STAR_PATH } from '@/utils/presentation'
import { getChampionCostColor } from '@/utils/styles'
import AssetImage from '../common/AssetImage'
import { WithTooltip } from '../common/WithTooltip'
import { Item } from './Item'

interface ChampionProps {
  id: string
  showTooltip?: boolean
  className?: string
  style?: CSSProperties
  items?: string[]
  showName?: boolean
  nameClassName?: string
  itemClassName?: string
  wrapperClassName?: string
  renderExtra?: (unit: LookupsUnit) => ReactNode
  starTier?: 1 | 2 | 3 | 4
  /** 源站全队序号；排序之后仍维持原身份 */
  unitOrdinal?: number
}
/** 头像与棋盘只裁脸图，星装始终在同框下沿，名称由原 Item 和星组提供。 */
export function PortraitRows({ starTier, items, showTooltip = false, itemClassName, board }: Pick<ChampionProps, 'starTier' | 'items' | 'showTooltip' | 'itemClassName'> & { board?: boolean }) {
  return <>
    {starTier && <span className={board ? 'km-board-stars' : 'km-champion-stars'} role="img" aria-label={`${starTier}星`}>
      {Array.from({ length: starTier }, (_, index) => <svg key={index} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d={STAR_PATH} /></svg>)}
    </span>}
    {!!items?.length && <span className={board ? 'km-board-items' : 'km-champion-items'}>
      {items.slice(0, 3).map((item, index) => <Item key={`${item}-${index}`} id={item} className={cn(board ? 'km-board-item' : 'km-carried-item', itemClassName)} showTooltip={showTooltip} />)}
    </span>}
  </>
}

export const Champion = memo(({ id, showTooltip = false, className = '', style, items, showName = false, wrapperClassName, nameClassName, itemClassName, renderExtra, starTier, unitOrdinal }: ChampionProps) => {
  const champion = useGlobalStore(s => s.lookupsIndex.unitsById[id])
  const name = champion?.name || id || '未知英雄'
  const colors = getChampionCostColor(champion?.cost || 1)
  const src = champion ? new URL(`./cdn/file/metatft/champions/${id.toLowerCase().trim()}.png`, document.baseURI).href : undefined
  return <div className={cn('km-champion', showName && 'km-champion-named', wrapperClassName)} data-unit-id={id} data-unit-ordinal={unitOrdinal} data-unit-stars={starTier} data-item-count={items?.length ?? 0}>
    <WithTooltip show={showTooltip && !showName} content={<span>{name}</span>}>
      <div className={cn('km-champion-portrait size-11 border-2', colors.border, className)} data-instance={unitOrdinal != null || undefined} data-stars={starTier} data-equipped={!!items?.length || undefined} style={style}>
        <span className="km-champion-face"><AssetImage src={src} alt={name} className="km-champion-image" /></span>
        <PortraitRows starTier={starTier} items={items} showTooltip={showTooltip} itemClassName={itemClassName} />
      </div>
    </WithTooltip>
    {showName && <span className={cn('km-champion-name', nameClassName)}>{name}</span>}
    {champion && renderExtra?.(champion)}
  </div>
})
Champion.displayName = 'Champion'
