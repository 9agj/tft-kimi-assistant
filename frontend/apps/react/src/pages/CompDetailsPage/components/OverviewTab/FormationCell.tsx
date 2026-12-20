import { memo } from 'react'
import AssetImage from '@/components/common/AssetImage'
import { PortraitRows } from '@/components/game/Champion'
import { useGlobalStore } from '@/store/globalStore'
import { getChampionCostColor } from '@/utils/styles'
import { starTier } from '../../detailModel'

interface FormationCellProps {
  champion?: string
  items?: string[]
  stars?: number
  ordinal?: number
  isHighlighted?: boolean
  isDimmed?: boolean
}

export const FormationCell = memo(({ champion, items, stars, ordinal, isHighlighted, isDimmed }: FormationCellProps) => {
  const unit = useGlobalStore(s => champion ? s.lookupsIndex.unitsById[champion] : undefined)
  if (!champion) return <div className="km-board-empty" aria-hidden="true" />
  const name = unit?.name || champion
  const knownStars = starTier(stars)
  const src = unit ? new URL(`./cdn/file/metatft/champions/${champion.toLowerCase().trim()}.png`, document.baseURI).href : undefined
  return <div className="km-board-unit" title={name} data-unit-id={champion} data-unit-ordinal={ordinal} data-unit-stars={knownStars} data-equipped={!!items?.length || undefined} data-unit-items={(items ?? []).join(',')} data-highlighted={isHighlighted || undefined} data-dimmed={isDimmed || undefined}>
    <div className={`km-board-avatar ${getChampionCostColor(unit?.cost || 1).bg}`}><AssetImage src={src} alt={name} className="km-board-image" /></div>
    <PortraitRows starTier={knownStars} items={items} board />
  </div>
})
FormationCell.displayName = 'FormationCell'
