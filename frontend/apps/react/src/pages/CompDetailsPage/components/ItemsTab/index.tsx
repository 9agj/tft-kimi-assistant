import type { CompItem } from 'types'
import type { ItemCategory } from '@/utils/items'
import { memo, useMemo, useState } from 'react'
import { StatePanel } from '@/components'
import { useGlobalStore } from '@/store/globalStore'
import { compositeSortCompItems } from '@/utils/compositeSort'
import { getItemCategory } from '@/utils/items'
import { finiteNumber } from '../../detailModel'
import { ItemCard } from './ItemCard'

export interface ItemsTabProps { items: CompItem[] }
type SortField = 'composite' | 'game' | 'avgRank'
const CATEGORIES: Array<{ value: ItemCategory, label: string }> = [{ value: 'core', label: '核心' }, { value: 'radiant', label: '光明' }, { value: 'artifact', label: '神器' }, { value: 'emblem', label: '转职' }, { value: 'other', label: '其他' }]

export const ItemsTab = memo(({ items }: ItemsTabProps) => {
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  const [category, setCategory] = useState<ItemCategory>('core')
  const [sortField, setSortField] = useState<SortField>('composite')
  const sortedItems = useMemo(() => {
    const filtered = items.filter(item => (getItemCategory(item.itemNames, itemsById) ?? 'other') === category)
    if (sortField === 'game') return filtered.sort((a, b) => (finiteNumber(b.count) ? b.count : -Infinity) - (finiteNumber(a.count) ? a.count : -Infinity))
    if (sortField === 'avgRank') return filtered.sort((a, b) => (finiteNumber(a.avg) ? a.avg : Infinity) - (finiteNumber(b.avg) ? b.avg : Infinity))
    const complete = filtered.filter(item => finiteNumber(item.avg) && finiteNumber(item.pcnt))
    const incomplete = filtered.filter(item => !finiteNumber(item.avg) || !finiteNumber(item.pcnt))
    return [...compositeSortCompItems(complete), ...incomplete]
  }, [items, itemsById, category, sortField])
  return <section className="km-details-section"><header className="km-section-heading"><h2>阵容装备统计</h2><span>原来源独立样本</span></header><div className="km-details-filters"><div className="km-details-filter-options" aria-label="装备类别">{CATEGORIES.map(entry => <button type="button" key={entry.value} aria-pressed={category === entry.value} onClick={() => setCategory(entry.value)}>{entry.label}</button>)}</div><label className="km-details-sort">排序<select value={sortField} onChange={event => setSortField(event.target.value as SortField)}><option value="composite">综合</option><option value="game">登场</option><option value="avgRank">排名影响</option></select></label></div>{sortedItems.length ? <div className="km-detail-item-list">{sortedItems.map((item, index) => <ItemCard key={`${item.itemNames}-${index}`} item={item} />)}</div> : <StatePanel kind="empty" title="此类别暂无装备记录" description="其余类别保持可选，来源缺项独立保留。" />}</section>
})
ItemsTab.displayName = 'ItemsTab'
