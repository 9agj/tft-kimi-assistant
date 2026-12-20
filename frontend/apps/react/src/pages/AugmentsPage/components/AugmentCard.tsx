import type { AugmentClass } from 'types'
import { memo } from 'react'
import { Augment } from '@/components'
import { LookupCardBadge, LookupCrossCheckNote, LookupField } from '@/components/common/SourceStamp'
import { ReadingSheet } from '@/pages/ChampionsPage/components/ReadingSheet'
import { useGlobalStore } from '@/store/globalStore'
import { AUGMENT_LABELS, augmentRarity } from '@/utils/augmentAppearance'
import { resolveDescription } from '@/utils/description'

interface AugmentCardProps {
  id?: string
  rating?: string
  record?: AugmentClass
  variant?: boolean
  variantKey: string
  rankingNote: string
}
export const AugmentCard = memo(({ id, rating, record, variant, variantKey, rankingNote }: AugmentCardProps) => {
  const indexed = useGlobalStore(s => id ? s.lookupsIndex.augmentsById[id] : undefined)
  const snapshot = useGlobalStore(s => s.snapshot)
  const augment = record ?? indexed
  if (!id || !augment) return null
  const name = augment.name || id
  const rarity = augmentRarity(augment)
  const rounds = (augment as AugmentClass & { rounds?: string[] }).rounds ?? []
  return <ReadingSheet title={name} description="强化符文图鉴 · 稀有度与参考评级分别展示" trigger={
    <button type="button" className="catalog-card catalog-augment-card" data-rarity={rarity} data-grade={rating || 'Unrated'} data-augment-id={id} data-variant-key={variantKey} aria-label={`查看${name}图鉴`}>
      <span className="catalog-grade" data-grade={rating || 'Unrated'}>{rating ? `${rating}级` : '未评级'}</span>
      <Augment id={id} record={augment} size="large" showTooltip={false} className="catalog-card-icon" />
      <span className="catalog-card-name">{name}</span>
      <LookupCardBadge snapshot={snapshot} table="augments" id={id} />
      {variant && <span className="catalog-variant">变体 · {rounds.length ? rounds.join(' / ') : '阶段暂缺'}</span>}
      <span className="catalog-rarity" data-rarity={rarity}>{AUGMENT_LABELS[rarity]}</span>
    </button>
  }>
    <div className="catalog-detail-identity"><Augment id={id} record={augment} size="large" showTooltip={false} className="catalog-detail-icon" /><div className="catalog-detail-identity-content">
      <span className="catalog-rarity" data-rarity={rarity}>{AUGMENT_LABELS[rarity]}强化</span>
      <span className="catalog-grade" data-grade={rating || 'Unrated'}>{rating ? `参考评级 ${rating}` : '未评级'}</span>
    </div></div>
    <LookupCrossCheckNote snapshot={snapshot} table="augments" id={id} context="detail" />
    <p className="catalog-reference-note">{rankingNote}</p>
    <section className="catalog-detail-section"><h3>出现阶段</h3><p className="catalog-description"><LookupField snapshot={snapshot} table="augments" id={id} field="rounds">{rounds.length ? rounds.join(' / ') : '当前来源暂缺阶段信息。'}</LookupField></p></section>
    <section className="catalog-detail-section"><h3>强化效果</h3><p className="catalog-description"><LookupField snapshot={snapshot} table="augments" id={id} field="desc">{resolveDescription(augment) || '当前来源暂缺效果描述。'}</LookupField></p></section>
    {variant && <p className="catalog-note">同一符文标识存在多个阶段或效果变体，此处保留当前卡片的独立记录。</p>}
  </ReadingSheet>
})
AugmentCard.displayName = 'AugmentCard'
