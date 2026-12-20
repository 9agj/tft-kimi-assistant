import { memo } from 'react'
import { CatalogFilter } from './CatalogControls'

export type ChampionCostFilter = 'all' | '1' | '2' | '3' | '4' | '5'
export type ChampionSortField = 'composite' | 'matches' | 'avgPlace' | 'top4Rate' | 'firstPlaceRate'

interface ChampionFilterProps {
  costFilter: ChampionCostFilter
  onCostFilterChange: (cost: ChampionCostFilter) => void
  sortField: ChampionSortField
  onSortFieldChange: (field: ChampionSortField) => void
}

export const ChampionFilter = memo(({ costFilter, onCostFilterChange, sortField, onSortFieldChange }: ChampionFilterProps) => <>
  <CatalogFilter label="英雄费用" value={costFilter} onChange={onCostFilterChange} options={[
    { value: 'all', label: '全部' }, { value: '1', label: '1费' }, { value: '2', label: '2费' },
    { value: '3', label: '3费' }, { value: '4', label: '4费' }, { value: '5', label: '5费+' },
  ]} />
  <CatalogFilter label="英雄排序" value={sortField} onChange={onSortFieldChange} options={[
    { value: 'composite', label: '综合' }, { value: 'matches', label: '登场' }, { value: 'avgPlace', label: '影响' },
  ]} />
</>)
ChampionFilter.displayName = 'ChampionFilter'
