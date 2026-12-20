import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { matchPinyinSearch } from 'utils'
import { SearchInput, Trait, Champion } from '@/components'
import StatePanel from '@/components/common/StatePanel'
import { LookupCardBadge, LookupCrossCheckNote, LookupField } from '@/components/common/SourceStamp'
import { useGlobalStore } from '@/store/globalStore'
import { resolveDescription } from '@/utils/description'
import { isFiniteMetric } from '@/utils/presentation'
import '@/catalog.css'

export function TraitsPage() {
  const [query, setQuery] = useState('')
  const lookups = useGlobalStore(s => s.lookups)
  const snapshot = useGlobalStore(s => s.snapshot)
  const loading = useGlobalStore(s => s.loading)
  const units = lookups?.units ?? []
  const traits = useMemo(() => (lookups?.traits ?? []).filter(trait => !query.trim() || matchPinyinSearch(trait.name || '', query.trim())), [lookups, query])
  return <section className="catalog-page" aria-labelledby="trait-catalog-title">
    <header className="catalog-page-header"><h1 id="trait-catalog-title">羁绊图鉴</h1><p className="catalog-record-count" aria-live="polite">{traits.length} / {lookups?.traits?.length ?? 0} 条羁绊</p></header>
    <LookupCrossCheckNote snapshot={snapshot} table="traits" />
    <div className="catalog-toolbar"><SearchInput placeholder="搜索羁绊 / 拼音…" ariaLabel="搜索羁绊" value={query} onValueChange={setQuery} /><p className="catalog-note">展开羁绊，查看完整效果、激活档位与相关英雄。</p></div>
    {!lookups?.traits?.length ? <StatePanel kind={loading ? 'loading' : 'empty'} title={loading ? '正在读取羁绊目录' : '羁绊目录暂缺'} />
      : !traits.length ? <StatePanel kind="empty" title="没有匹配的羁绊" description="试试其他名称或拼音。" actionLabel="清除搜索" onAction={() => setQuery('')} />
        : <div className="catalog-traits-grid">{traits.map(trait => {
          const linkedIds = new Set(trait.units?.map(unit => unit.unit).filter(Boolean))
          const related = units.filter(unit => unit.traits?.includes(trait.name || '') || linkedIds.has(unit.apiName))
          return <details className="catalog-trait-card" key={trait.apiName} data-trait-id={trait.apiName}>
            <summary><Trait id={trait.apiName || ''} showTooltip={false} /><span className="catalog-trait-name">{trait.name || trait.apiName}<small>{trait.effects?.map(effect => effect.minUnits ?? '—').join(' / ') || '档位暂缺'} 弈子 · {related.length} 位相关英雄</small><LookupCardBadge snapshot={snapshot} table="traits" id={trait.apiName} /></span><ChevronDown className="catalog-trait-arrow" size={20} aria-hidden="true" /></summary>
            <div className="catalog-trait-content"><LookupCrossCheckNote snapshot={snapshot} table="traits" id={trait.apiName} context="detail" /><p className="catalog-description"><LookupField snapshot={snapshot} table="traits" id={trait.apiName} field="desc">{resolveDescription(trait) || '当前来源暂缺羁绊效果描述。'}</LookupField></p>
              <h3>激活档位</h3>{trait.effects?.length ? <ul className="catalog-breakpoints">{trait.effects.map((effect, index) => <li key={`${effect.minUnits}-${index}`}><strong><LookupField snapshot={snapshot} table="traits" id={trait.apiName} field="effects">{effect.minUnits ?? '—'} 弈子</LookupField></strong>{Object.keys(effect.variables ?? {}).length > 0 && <dl className="catalog-data-list">{Object.entries(effect.variables ?? {}).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{isFiniteMetric(value) ? value : '—'}</dd></div>)}</dl>}</li>)}</ul> : <p className="catalog-note">当前来源暂缺激活档位。</p>}
              <h3>相关英雄</h3>{related.length ? <div className="catalog-trait-heroes">{related.map(unit => <div className="catalog-recommendation" key={unit.apiName}><Champion id={unit.apiName || ''} showTooltip={false} className="catalog-recommendation-icon" /><span>{unit.name || unit.apiName}</span><span className="catalog-cost"><LookupField snapshot={snapshot} table="units" id={unit.apiName} field="cost">{unit.cost ?? '—'}费</LookupField></span></div>)}</div> : <p className="catalog-note">当前目录暂缺关联英雄。</p>}
            </div>
          </details>
        })}</div>}
  </section>
}
