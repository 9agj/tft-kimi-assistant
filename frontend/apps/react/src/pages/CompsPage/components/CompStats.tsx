import { memo } from 'react'
import MetricValue from '@/components/common/MetricValue'
interface CompStatsProps { avgPlace?: number, top4Rate?: number, firstPlaceRate?: number, pickRate?: number }
export const CompStats = memo(({ avgPlace, top4Rate, firstPlaceRate, pickRate }: CompStatsProps) => <div className="km-comp-stats" aria-label="阵容统计">
  <MetricValue label="平均排名" value={avgPlace} format="rank" /><MetricValue label="前四率" value={top4Rate} format="percent" /><MetricValue label="登顶率" value={firstPlaceRate} format="percent" /><MetricValue label="选取率" value={pickRate} format="percent" />
</div>)
CompStats.displayName = 'CompStats'
