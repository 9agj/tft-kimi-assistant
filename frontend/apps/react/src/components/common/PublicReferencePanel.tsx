import { useEffect, useState } from 'react'
import { publicGroup } from '../../../../../../shared/feed-policy.mjs'
import { CompStats } from '@/pages/CompsPage/components/CompStats'
import { SearchInput } from './SearchInput'
import AssetImage from './AssetImage'

const labels = { metatft: 'MetaTFT', opgg: 'OP.GG', datatft: 'DataTFT' }
const origins = { metatft: 'https://www.metatft.com', opgg: 'https://op.gg', datatft: 'https://www.datatft.com' }
type Source = keyof typeof labels
interface Entry {
  id: string
  title: string
  url: string
  tier?: string
  units: { name: string, image?: string }[]
  builds?: string[]
  stats?: { avg: number, firstRate: number, top4Rate: number, pickRate?: number, count?: number }
}
interface Group { source: Source, kind?: string, patch: string, scope: string, updated?: string, fetchedAt: string, entries: Entry[] }
const groupId = (group: Group) => `${group.source}:${group.kind ?? 'stats'}`

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function isGroup(value: unknown): value is Group {
  if (!record(value) || typeof value.source !== 'string' || !Object.hasOwn(labels, value.source)
    || typeof value.scope !== 'string' || typeof value.fetchedAt !== 'string' || !Number.isFinite(Date.parse(value.fetchedAt))
    || (value.updated != null && (typeof value.updated !== 'string' || !Number.isFinite(Date.parse(value.updated))))
    || !publicGroup(value)) return false
  const origin = origins[value.source as Source]
  return Array.isArray(value.entries) && value.entries.length > 0 && value.entries.length <= 200 && value.entries.every((entry: unknown) => {
    if (!record(entry) || typeof entry.id !== 'string' || typeof entry.title !== 'string' || typeof entry.url !== 'string'
      || !entry.url.startsWith(`${origin}/`) || (entry.tier != null && typeof entry.tier !== 'string')) return false
    const stats = entry.stats
    return Array.isArray(entry.units) && entry.units.every((unit: unknown) => record(unit) && typeof unit.name === 'string'
      && (unit.image == null || (typeof unit.image === 'string' && (unit.image.startsWith('https://c-tft-api.op.gg/') || unit.image.startsWith('https://static.datatft.com/images/heros/')))))
      && (entry.builds == null || (Array.isArray(entry.builds) && entry.builds.every(v => typeof v === 'string')))
      && (!stats || (record(stats) && [stats.avg, stats.firstRate, stats.top4Rate].every(Number.isFinite)
        && (stats.pickRate == null || Number.isFinite(stats.pickRate))))
  })
}

export function PublicReferencePanel() {
  const [groups, setGroups] = useState<Group[]>()
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    let controller: AbortController | undefined
    let active = true
    async function load() {
      if (controller || document.hidden) return
      controller = new AbortController()
      const timer = setTimeout(() => controller?.abort(), 16000)
      try {
        const base = import.meta.env.VITE_API_BASE_URL || document.baseURI
        const response = await fetch(new URL('./public-lineups.json', new URL(base, document.baseURI)), { cache: 'no-store', signal: controller.signal })
        const data: unknown = response.ok ? await response.json() : null
        if (active) setGroups(Array.isArray(data) ? data.filter(isGroup) : [])
      }
      catch { if (active) setGroups([]) }
      finally { clearTimeout(timer); controller = undefined }
    }
    void load()
    const interval = setInterval(load, 15 * 60000)
    document.addEventListener('visibilitychange', load)
    return () => {
      active = false
      clearInterval(interval)
      document.removeEventListener('visibilitychange', load)
      controller?.abort()
    }
  }, [])
  if (!groups) return <p className="km-inline-note" role="status">正在读取公开阵容…</p>
  const group = groups.find(item => groupId(item) === selected) ?? groups[0]
  if (!group) return <p className="km-inline-note" role="status">公开阵容暂不可用，请稍后重试。</p>
  const entries = group.entries.filter(row => !query || [row.title, ...row.units.map(unit => unit.name)].some(text => text.includes(query)))
  return <section className="km-reference" aria-label="公开阵容参考">
    <div className="km-search-row">
      <select className="km-filter-toggle" aria-label="公开阵容来源" value={groupId(group)} onChange={event => setSelected(event.target.value)}>
        {groups.map(item => <option key={groupId(item)} value={groupId(item)}>{labels[item.source]}{item.source === 'opgg' ? item.kind === 'recommended' ? ' 推荐' : ' 统计' : ''} · {item.patch}</option>)}
      </select>
      <SearchInput placeholder="阵容、英雄" onSearchChange={setQuery} />
    </div>
    <p className="km-inline-note">公开参考 · {group.patch && `${group.patch} · `}{group.scope} · {entries.length} 条</p>
    <p className="km-inline-note">{group.updated ? '来源时间' : '抓取时间'} {new Date(group.updated || group.fetchedAt).toLocaleString('zh-CN')}</p>
    {entries.map(row => <article key={row.id} className="kimi-comp-card">
      <div className="km-comp-heading"><strong className="km-comp-title">{row.title}</strong>{row.tier && <span>{row.tier}</span>}</div>
      {row.stats && <CompStats avgPlace={row.stats.avg} top4Rate={row.stats.top4Rate} firstPlaceRate={row.stats.firstRate} pickRate={row.stats.pickRate} />}
      {!!row.units.length && <div className="km-comp-roster">{row.units.map((unit, i) => <div key={i}>
        <AssetImage src={unit.image} alt={unit.name} className="km-roster-portrait" /><span>{unit.name}</span>
      </div>)}</div>}
      {!!row.builds?.length && <details><summary>装备参考</summary>{row.builds.map(line => <p key={line}>{line}</p>)}</details>}
      <a href={row.url} target="_blank" rel="noopener noreferrer">查看{labels[group.source]}原站</a>
    </article>)}
  </section>
}
