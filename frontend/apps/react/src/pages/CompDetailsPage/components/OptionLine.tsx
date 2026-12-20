import type { Option } from 'types'
import { Champion, MetricValue } from '@/components'
import { optionUnits } from '../detailModel'

export function OptionLine({ option, index }: { option: Option, index: number }) {
  return <article className="km-option"><header><h4>配置 {index + 1}</h4><div className="km-build-metrics"><MetricValue value={option.avg} format="rank" label="平均排名" /><MetricValue value={option.count} format="count" label="样本量" /></div></header><div className="km-option-roster">{optionUnits(option).map((unit, ordinal) => <Champion key={`${unit}-${ordinal}`} id={unit} showName className="km-detail-portrait" />)}</div></article>
}
