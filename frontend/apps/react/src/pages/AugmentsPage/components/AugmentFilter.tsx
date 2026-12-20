import { memo } from 'react'
import { CatalogFilter } from '@/pages/ChampionsPage/components/CatalogControls'
import { AUGMENT_LABELS, AUGMENT_RARITIES } from '@/utils/augmentAppearance'

export type AugmentLevelFilter = 'all' | 'Silver' | 'Gold' | 'Prismatic'
interface AugmentFilterProps {
  levelFilter: AugmentLevelFilter
  onLevelFilterChange: (level: AugmentLevelFilter) => void
  counts?: Record<string, number>
}
export const AugmentFilter = memo(({ levelFilter, onLevelFilterChange, counts }: AugmentFilterProps) => <CatalogFilter label="强化稀有度" value={levelFilter} onChange={onLevelFilterChange} options={[
  { value: 'all', label: '全部稀有度', count: counts?.all },
  ...AUGMENT_RARITIES.map(value => ({ value, label: AUGMENT_LABELS[value], count: counts?.[value] })),
]} />)
AugmentFilter.displayName = 'AugmentFilter'
