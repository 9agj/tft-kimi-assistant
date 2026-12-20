import type { CSSProperties, ReactNode } from 'react'
import type { AugmentClass } from 'types'
import { memo, useState } from 'react'
import { cn } from 'utils'
import { useGlobalStore } from '@/store/globalStore'
import { augmentMaterial, augmentRarity } from '@/utils/augmentAppearance'
import { getAugmentSizeClasses } from '@/utils/styles'
import { assetFallbackLabel, augmentIconUrl } from '@/utils/presentation'
import { WithTooltip } from '../common/WithTooltip'

interface AugmentProps { id: string, size?: 'tiny' | 'small' | 'medium' | 'large', showTooltip?: boolean, className?: string, onClick?: (augment: AugmentClass) => void, wrapperClassName?: string, renderExtra?: (augment: AugmentClass) => ReactNode, record?: AugmentClass }
export const Augment = memo(({ id, size = 'medium', showTooltip = true, className = '', wrapperClassName = '', onClick, renderExtra, record }: AugmentProps) => {
  const indexed = useGlobalStore(s => s.lookupsIndex.augmentsById[id])
  const augment = record ?? indexed
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const name = augment?.name || id || '未知强化'
  const rarity = augment ? augmentRarity(augment) : 'Unknown'
  const material = augment ? augmentMaterial(augmentRarity(augment)) : { fill: 'var(--km-surface-raised)', glow: 'transparent' }
  const localIcon = (augment as (AugmentClass & { localIcon?: string }) | undefined)?.localIcon
  // LocalServer 对路径做一次 URLDecoder.decode，字面 + 会变为空格，已有 %2B 原样保留。
  const src = augment ? augmentIconUrl(id, localIcon, document.baseURI) : ''
  const style = { '--augment-tier-fill': material.fill, '--augment-tier-glow': material.glow } as CSSProperties
  const content = <><span className={cn('kimi-augment-icon', getAugmentSizeClasses(size).container, className)} data-rarity={rarity}>
    {!src || failedSrc === src ? <span className="km-asset-fallback augment-fallback" role="img" aria-label={`${name} · 图标缺失`}>{assetFallbackLabel(name)}</span> : <span className="augment-material" style={style}><img className="augment-glyph" src={src} alt={name} loading="lazy" draggable={false} onError={() => setFailedSrc(src)} /></span>}
  </span>{augment && renderExtra?.(augment)}</>
  return <WithTooltip show={showTooltip} content={<span>{name}</span>}>
    {onClick && augment ? <button type="button" className={cn('km-augment-wrapper km-entity-button', wrapperClassName)} aria-label={name} onClick={() => onClick(augment)}>{content}</button> : <span className={cn('km-augment-wrapper', wrapperClassName)}>{content}</span>}
  </WithTooltip>
})
Augment.displayName = 'Augment'
