import type { Trait as TraitMeta } from 'types'
import { memo } from 'react'
import { cn } from 'utils'
import { useGlobalStore } from '@/store/globalStore'
import { getTraitStyleColor } from '@/utils/styles'
import AssetImage from '../common/AssetImage'
import { WithTooltip } from '../common/WithTooltip'

interface TraitProps { id: string, variant?: 'icon-only' | 'with-label', showTooltip?: boolean, className?: string, onClick?: (trait: TraitMeta) => void }
export const Trait = memo(({ id, variant = 'icon-only', showTooltip = true, className = '', onClick }: TraitProps) => {
  const parts = id.split('_')
  const hasLevel = /^\d+$/.test(parts[parts.length - 1] || '')
  const apiName = hasLevel ? parts.slice(0, -1).join('_') : id
  const level = hasLevel ? Number(parts[parts.length - 1]) : undefined
  const trait = useGlobalStore(s => s.lookupsIndex.traitsById[apiName])
  const effect = level == null ? undefined : trait?.effects?.[Math.max(0, Math.min((trait.effects?.length || 1) - 1, level - 1))]
  const colors = getTraitStyleColor(effect?.style)
  const name = trait?.name || apiName
  const content = <>
    <span className={cn('km-trait-icon', colors.border)}><AssetImage src={trait ? new URL(`./cdn/file/metatft/traits/${apiName.toLowerCase().trim()}.png`, document.baseURI).href : undefined} alt={name} className="km-trait-image" /></span>
    {effect?.minUnits != null && <strong className="km-trait-count">{effect.minUnits}</strong>}
    {variant === 'with-label' && <span className="km-trait-name">{name}</span>}
  </>
  return <WithTooltip show={showTooltip && variant === 'icon-only'} side="top" content={<span>{name}{effect?.minUnits != null ? ` · ${effect.minUnits}` : ''}</span>}>
    {onClick && trait ? <button type="button" className={cn('km-trait km-entity-button', className)} aria-label={name} onClick={() => onClick(trait)}>{content}</button> : <span className={cn('km-trait', className)}>{content}</span>}
  </WithTooltip>
})
Trait.displayName = 'Trait'
