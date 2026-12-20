import { memo } from 'react'
import MetricValue from '@/components/common/MetricValue'

interface ChampionStatsProps {
  avgPlace?: number | null
  top4Rate?: number | null
  firstPlaceRate?: number | null
  matches?: number | null
}

export const ChampionStats = memo(({ avgPlace, top4Rate, firstPlaceRate, matches }: ChampionStatsProps) => <dl className="catalog-metrics">
  <div><dt>平均排名</dt><dd><MetricValue value={avgPlace} format="rank" /></dd></div>
  <div><dt>前四率</dt><dd><MetricValue value={top4Rate} format="percent" /></dd></div>
  <div><dt>吃鸡率</dt><dd><MetricValue value={firstPlaceRate} format="percent" /></dd></div>
  <div><dt>登场率</dt><dd><MetricValue value={matches} format="percent" /></dd></div>
</dl>)
ChampionStats.displayName = 'ChampionStats'
