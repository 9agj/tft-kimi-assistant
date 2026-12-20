import type { ReactElement } from 'react'
import type { CatalogChampion } from '../ability'
import type { CatalogUnit } from '@/utils/catalog'
import { Coins } from 'lucide-react'
import { memo, useState } from 'react'
import { Champion, Item, Trait } from '@/components'
import MetricValue from '@/components/common/MetricValue'
import { LookupCrossCheckNote, LookupField, LookupStatsSource } from '@/components/common/SourceStamp'
import { useGlobalStore } from '@/store/globalStore'
import { resolveDescription } from '@/utils/description'
import { isFiniteMetric } from '@/utils/presentation'
import { championAbility, championStars } from '../ability'
import { CatalogFilter } from './CatalogControls'
import { ChampionStats } from './ChampionStats'
import { ReadingSheet } from './ReadingSheet'

function ChampionDetail({ unit }: { unit: CatalogUnit }) {
  const champion = useGlobalStore(s => s.lookupsIndex.unitsById[unit.unit]) as CatalogChampion | undefined
  const traits = useGlobalStore(s => s.lookups?.traits)
  const itemNames = useGlobalStore(s => s.lookupsIndex.itemsById)
  const snapshot = useGlobalStore(s => s.snapshot)
  const recommendation = useGlobalStore(s => s.unitItemsIndex.unitsById?.[unit.unit])
  const [star, setStar] = useState('1')
  if (!champion) return <p className="catalog-note">该英雄的详细数据暂缺。</p>
  const ability = championAbility(champion)
  const curves = Object.entries(ability.curveTable ?? {})
  const attributes = Object.entries(ability.attributeValues ?? {})
  const variables = (ability.variables ?? []).filter(variable => variable.name && variable.value?.length)
  const recommendations = recommendation?.items?.filter(item => item.itemName).slice(0, 5) ?? []
  const baseStats = [['生命值', 'stats.hp', champion.stats?.hp], ['攻击力', 'stats.damage', champion.stats?.damage], ['攻击速度', 'stats.attackSpeed', champion.stats?.attackSpeed], ['护甲', 'stats.armor', champion.stats?.armor], ['魔抗', 'stats.magicResist', champion.stats?.magicResist], ['攻击距离', 'stats.range', champion.stats?.range], ['初始法力', 'stats.initialMana', champion.stats?.initialMana], ['法力上限', 'stats.mana', champion.stats?.mana]] as const
  return <>
    <div className="catalog-detail-identity"><Champion id={unit.unit} className="catalog-detail-icon" showTooltip={false} />
      <div className="catalog-detail-identity-content"><span className="catalog-cost"><Coins size={18} aria-hidden="true" /><LookupField snapshot={snapshot} table="units" id={unit.unit} field="cost">{champion.cost ?? '—'}费</LookupField> · {champion.shopUnit ? '可购买弈子' : '特殊单位'}</span>
        <div className="catalog-trait-chips">{champion.traits?.map(name => {
          const trait = traits?.find(trait => trait.name === name)
          return <span className="catalog-trait-chip" key={name}>{trait?.apiName && <Trait id={trait.apiName} showTooltip={false} />}{name}</span>
        })}</div>
      </div>
    </div>
    <LookupCrossCheckNote snapshot={snapshot} table="units" id={unit.unit} context="detail" />
    <section className="catalog-detail-section"><h3>技能 · {ability.name || '名称暂缺'}</h3>
      <div className="catalog-star-filter"><CatalogFilter label="技能星级" value={star} onChange={setStar} options={championStars(champion).map(value => ({ value: String(value), label: `${value}星` }))} /></div>
      <p className="catalog-description"><LookupField snapshot={snapshot} table="units" id={unit.unit} field="ability">{resolveDescription(ability, Number(star)) || '技能描述暂缺。'}</LookupField></p>
      {ability.footer?.filter(footer => footer.show !== false && footer.desc).map((footer, index) => <p className="catalog-note" key={`${footer.row}-${index}`}>{resolveDescription({ ...ability, desc: footer.desc }, Number(star))}</p>)}
      <details className="catalog-growth"><summary>技能成长值与数据来源</summary>
        <p className="catalog-note">以下保留源数据的星级与字段值；基准属性单独展示，战斗增益以技能描述为准。</p>
        {curves.length > 0 && <><h4>星级曲线</h4><dl className="catalog-data-list">{curves.map(([name, pairs]) => <div key={name}><dt>{name}</dt><dd>{pairs.map(([level, value]) => `${level}星 ${isFiniteMetric(value) ? value : '—'}`).join(' / ')}</dd></div>)}</dl></>}
        {attributes.length > 0 && <><h4>技能属性值</h4><dl className="catalog-data-list">{attributes.map(([name, values]) => <div key={name}><dt>{name.replace('TFTCalculationAttributes.', '')}</dt><dd>{values.map((value, index) => `${index + 1}星 ${isFiniteMetric(value) ? value : '—'}`).join(' / ')}</dd></div>)}</dl></>}
        {variables.length > 0 && <><h4>技能变量</h4><dl className="catalog-data-list">{variables.map((variable, index) => <div key={`${variable.name}-${index}`}><dt>{variable.name}</dt><dd>{variable.value?.map(value => isFiniteMetric(value) ? value : '—').join(' / ')}</dd></div>)}</dl></>}
        {!curves.length && !attributes.length && !variables.length && <p className="catalog-note">源数据暂缺独立成长值。</p>}
      </details>
    </section>
    <section className="catalog-detail-section"><h3>对局统计</h3><LookupStatsSource snapshot={snapshot} documentPath="api/units.json" /><ChampionStats avgPlace={unit.avg} top4Rate={unit.top4Rate} firstPlaceRate={unit.firstRate} matches={unit.pickRate} />
      <p className="catalog-note">源站缺失的指标显示 —，真实零值保留。</p></section>
    <section className="catalog-detail-section"><h3>推荐装备</h3>{recommendations.length ? <div className="catalog-recommendations">{recommendations.map((item, index) => <div className="catalog-recommendation" key={`${item.itemName}-${index}`}><Item id={item.itemName!} className="catalog-recommendation-icon" showTooltip={false} /><span>{itemNames[item.itemName!]?.name || item.itemName}</span></div>)}</div> : <p className="catalog-note">当前来源暂缺该英雄的推荐装备。</p>}</section>
    <section className="catalog-detail-section"><h3>基准属性</h3><dl className="catalog-data-list">{baseStats.map(([name, field, value]) => <div key={name}><dt>{name}</dt><dd><LookupField snapshot={snapshot} table="units" id={unit.unit} field={field}><MetricValue value={value} format="number" /></LookupField></dd></div>)}</dl></section>
  </>
}

/** 保留原导出名称供调用方兼容，实际呈现使用模态阅读层。 */
export const UnitDetailPopover = memo(({ unit, children }: { unit: CatalogUnit, children: ReactElement }) => {
  const champion = useGlobalStore(s => s.lookupsIndex.unitsById[unit.unit])
  return <ReadingSheet title={champion?.name || unit.unit} description="英雄图鉴 · 技能、成长、装备与对局数据" trigger={children}><ChampionDetail unit={unit} /></ReadingSheet>
})
UnitDetailPopover.displayName = 'UnitDetailPopover'
