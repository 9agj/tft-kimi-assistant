import type { ReactNode } from 'react'
import { memo } from 'react'

interface FilterOption<T = string> { value: T, label: string }
export interface FilterGroup<T = string> {
  title?: string
  value: T
  options: FilterOption<T>[]
  onChange: (value: T) => void
  renderSuffix?: (value: T) => ReactNode
}
interface FilterBarProps {
  groups: Array<FilterGroup<string>> | Array<FilterGroup<number>> | Array<FilterGroup<unknown>>
  className?: string
  showContainer?: boolean
  layout?: 'space-between' | 'start' | 'center' | 'end'
}
export const FilterBar = memo(({ groups, className = '', showContainer = true, layout = 'space-between' }: FilterBarProps) => (
  <div className={`km-filter-bar ${showContainer ? 'km-filter-container' : ''} ${className}`} data-layout={layout}>
    {groups.map((group, index) => <div className="km-filter-group" role="group" aria-label={group.title || '筛选'} key={index}>
      {group.title && <span className="km-filter-label">{group.title}</span>}
      <div className="km-filter-options">{group.options.map(option => <button type="button" key={String(option.value)} aria-pressed={group.value === option.value} onClick={() => {
        // 同组的 option 和 callback 共用运行时类型。
        ;(group.onChange as (value: unknown) => void)(option.value)
      }}>{option.label}{group.renderSuffix && (group.renderSuffix as (value: unknown) => ReactNode)(option.value)}</button>)}</div>
    </div>)}
  </div>
))
FilterBar.displayName = 'FilterBar'
