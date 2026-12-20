import MetricValue from '@/components/common/MetricValue'
import { isFiniteMetric } from '@/utils/presentation'

export function CatalogImpact({ average }: { average?: number | null }) {
  const value = isFiniteMetric(average) ? average - 4.5 : undefined
  return <span className="catalog-card-metric"><span>影响</span><span>{value !== undefined && value > 0 ? '+' : ''}<MetricValue value={value} /></span>{value === undefined && <span className="catalog-card-missing">暂无统计</span>}</span>
}

interface CatalogFilterProps<T extends string> {
  label: string
  value: T
  options: { value: T, label: string, count?: number }[]
  onChange: (value: T) => void
}

export function CatalogFilter<T extends string>({ label, value, options, onChange }: CatalogFilterProps<T>) {
  return <div className="catalog-filter-row">
    <span className="catalog-filter-label">{label}</span>
    <div className="catalog-filter-options" role="group" aria-label={label}>
      {options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
        {option.label}{option.count !== undefined && <span className="catalog-filter-count" aria-hidden="true">{option.count}</span>}
      </button>)}
    </div>
  </div>
}
