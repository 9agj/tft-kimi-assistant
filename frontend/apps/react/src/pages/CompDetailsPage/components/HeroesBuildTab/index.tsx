import type { Build, Comp } from 'types'
import { memo } from 'react'
import { Champion, Item, MetricValue, StatePanel } from '@/components'
import { LookupCardBadge, LookupField } from '@/components/common/SourceStamp'
import { useGlobalStore } from '@/store/globalStore'
import { sourceLabel, unitAppearance } from '@/utils/presentation'
import { finiteNumber, rosterEntries } from '../../detailModel'

export interface HeroesBuildTabProps {
  builds: Build[]
  units?: string[]
  stars?: string[]
  stars4?: string[]
  unitInstances?: Comp['unitInstances']
  source?: string
  equipmentOnly?: boolean
}

export const HeroesBuildTab = memo(({ builds, units = [], stars = [], stars4 = [], unitInstances, source, equipmentOnly }: HeroesBuildTabProps) => {
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  const snapshot = useGlobalStore(s => s.snapshot)
  const equipmentList = (ids: string[]) => <ul className="km-build-items">{ids.map((item, index) => <li key={`${item}-${index}`}><Item id={item} className="km-detail-item" /><span>{itemsById[item]?.name || item}<LookupCardBadge snapshot={snapshot} table="items" id={item} /></span></li>)}</ul>
  const rows = rosterEntries(units.length ? units : builds.flatMap(build => build.unit ? [build.unit] : []), builds, [], unitInstances)
  if (!rows.length) return <StatePanel kind="partial" title="暂无阵容英雄" description={`${sourceLabel(source)} 当前未提供英雄构成。`} />
  return <section className="km-details-section"><header className="km-section-heading"><h2>{equipmentOnly ? '成型装备' : '英雄与成型装备'}</h2><span>{sourceLabel(source)} · 常见推荐</span></header>
    <p className="km-details-note">按源站阵容顺序展示；同名英雄的不同副本独立保留。装备推荐与战绩统计分别标注。</p>
    <div className="km-hero-builds">{rows.map(({ unit: id, ordinal, occurrence, build }) => {
      const unit = unitsById[id]
      const { stars: star, items: equipment } = unitAppearance({ units, unitInstances, source, stars, stars_4: stars4, builds }, id, ordinal)
      const recommendation = build?.buildName ?? []
      const separate = !!recommendation.length && (equipment.length !== recommendation.length || equipment.some((value, i) => value !== recommendation[i]))
      const duplicate = rows.filter(row => row.unit === id).length > 1
      return <article className="km-hero-build" key={`${id}-${ordinal}`} data-unit-id={id} data-unit-ordinal={ordinal} data-unit-stars={star} data-unit-items={equipment.join(',')}>
        <div className="km-hero-build-heading"><Champion id={id} className="km-detail-portrait" unitOrdinal={ordinal} starTier={star} items={equipment} /><div><h3>{unit?.name || id}{duplicate && <span className="km-unit-copy">副本 {occurrence + 1}</span>}</h3><p className="km-details-note"><LookupField snapshot={snapshot} table="units" id={id} field="cost">{unit?.cost != null ? `${unit.cost} 费` : '费用未知'}</LookupField>{!star && ' · 星级暂缺'}</p><LookupCardBadge snapshot={snapshot} table="units" id={id} /></div></div>
        {!!equipment.length && equipmentList(equipment)}
        {separate && <><p className="km-details-note">{finiteNumber(build?.avg) || finiteNumber(build?.count) ? '出装统计' : '成型推荐'} · 独立配置</p>{equipmentList(recommendation)}</>}
        {!equipment.length && !separate && <p className="km-details-note">该英雄暂缺成型装备推荐。</p>}
        {(finiteNumber(build?.avg) || finiteNumber(build?.count)) && <div className="km-build-metrics"><MetricValue value={build?.avg} format="rank" label="此配置平均排名" /><MetricValue value={build?.count} format="count" label="此配置样本量" /></div>}
      </article>
    })}</div>
  </section>
})
HeroesBuildTab.displayName = 'HeroesBuildTab'
