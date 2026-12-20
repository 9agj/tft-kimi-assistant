import { memo } from 'react'
import { sourceLabel } from '@/utils/presentation'
interface TierBadgeProps { tier: string, source?: string }
export const TierBadge = memo(({ tier, source }: TierBadgeProps) => {
  const label = tier === 'Unrated' ? '未评级' : tier
  return <span className="comp-tier" data-tier={source === 'opgg' ? 'source' : tier} data-source={source} aria-label={`${source ? sourceLabel(source) + ' ' : ''}阵容等级 ${label}`} title={source === 'opgg' ? `OP.GG 原始评级：${label}` : source === 'metatft' ? 'MetaTFT 样本内百分位评级' : source === 'datatft' ? 'dataTFT 原始评级' : undefined}>{label}</span>
})
TierBadge.displayName = 'TierBadge'
