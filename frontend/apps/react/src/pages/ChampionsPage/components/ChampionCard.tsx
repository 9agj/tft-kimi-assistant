import type { CatalogUnit } from '@/utils/catalog'
import { Coins } from 'lucide-react'
import { memo } from 'react'
import { Champion } from '@/components'
import { LookupCardBadge, LookupField } from '@/components/common/SourceStamp'
import { useGlobalStore } from '@/store/globalStore'
import { CatalogImpact } from './CatalogControls'
import { UnitDetailPopover } from './ChampionDetailPopover'

export const UnitCard = memo(({ unit }: { unit: CatalogUnit }) => {
  const champion = useGlobalStore(s => s.lookupsIndex.unitsById[unit.unit])
  const name = champion?.name || unit.unit
  const snapshot = useGlobalStore(s => s.snapshot)
  return <UnitDetailPopover unit={unit}>
    <button type="button" className="catalog-card" data-unit-id={unit.unit} data-champion-id={unit.unit} aria-label={`查看${name}图鉴`}>
      <Champion className="catalog-card-icon" id={unit.unit} showTooltip={false} />
      <span className="catalog-card-name">{name}</span>
      <span className="catalog-cost"><Coins size={14} aria-hidden="true" /><LookupField snapshot={snapshot} table="units" id={unit.unit} field="cost">{champion?.cost ?? '—'}费</LookupField></span>
      <LookupCardBadge snapshot={snapshot} table="units" id={unit.unit} />
      <CatalogImpact average={unit.avg} />
    </button>
  </UnitDetailPopover>
})
UnitCard.displayName = 'UnitCard'
