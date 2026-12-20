import type { ChampionData } from './types'
import { memo } from 'react'
import { Champion } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { ItemColumn } from './ItemColumn'

interface HeroRowProps { data: ChampionData, selectedBase: string | null }

export const HeroRow = memo(({ data, selectedBase }: HeroRowProps) => {
  const unit = useGlobalStore(s => s.lookupsIndex.unitsById[data.championId])
  const groups = [
    { title: '重要装备', entries: data.coreImportant }, { title: '可选装备', entries: data.coreOptional },
    { title: '神器', entries: data.artifact }, { title: '光明', entries: data.radiant },
  ]
  return <article className="km-hero-stat"><div className="km-hero-build-heading"><Champion id={data.championId} className="km-detail-portrait" /><div><h3>{unit?.name || data.championId}</h3><p className="km-details-note">{unit?.cost != null ? `${unit.cost} 费` : '费用未知'}</p></div></div><div className="km-hero-groups">{groups.map(group => <section key={group.title}><h4>{group.title}</h4><ItemColumn items={group.entries} maxShow={4} selectedBase={selectedBase} /></section>)}</div></article>
})
HeroRow.displayName = 'HeroRow'
