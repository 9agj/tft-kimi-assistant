import type { MetricFormat } from '@/utils/presentation'
import { formatMetric, isFiniteMetric } from '@/utils/presentation'

export interface MetricValueProps { value?: number | null, format?: MetricFormat, label?: string, className?: string }
export default function MetricValue({ value, format = 'number', label, className = '' }: MetricValueProps) {
  return <span className={`km-metric ${className}`} title={isFiniteMetric(value) ? String(value) : '暂无统计'}>
    {label && <span className="km-metric-label">{label}</span>}
    <strong className="km-metric-value">{formatMetric(value, format)}</strong>
  </span>
}
