import { useEffect, useState } from 'react'
import { currentPatch, feedConflict } from '../../../../../../shared/snapshot-eligibility.mjs'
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
interface Group { source: Source, patch?: string, scope: string, updated?: string, fetchedAt: string, entries: Entry[] }

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function isGroup(value: unknown): value is Group {
  if (!record(value) || typeof value.source !== 'string' || !Object.hasOwn(labels, value.source)
    || typeof value.scope !== 'string' || typeof value.fetchedAt !== 'string' || !Number.isFinite(Date.parse(value.fetchedAt))
    || (value.updated != null && (typeof value.updated !== 'string' || !Number.isFinite(Date.parse(value.updated))))
    || !currentPatch(value.patch) || feedConflict(value)) return false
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
  const [selected, setSelected] = useState(0)
  const [query, setQuery] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 16000)
    let active = true
    async function load() {
      try {
        const base = import.meta.env.VITE_API_BASE_URL || document.baseURI
        const response = await fetch(new URL('./public-lineups.json', new URL(base, document.baseURI)), { cache: 'no-store', signal: controller.signal })
        const data: unknown = response.ok ? await response.json() : null
        if (active) setGroups(Array.isArray(data) ? data.filter(isGroup) : [])
      }
      catch { if (active) setGroups([]) }
      finally { clearTimeout(timer) }
    }
    void load()
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [])
  if (!groups) return <p className="km-inline-note" role="status">正在读取公开阵容…</p>
  const group = groups[selected]
  if (!group) return <p className="km-inline-note" role="status">公开阵容暂不可用，请稍后重试。</p>
  const entries = group.entries.filter(row => !query || [row.title, ...row.units.map(unit => unit.name)].some(text => text.includes(query)))
  return <section className="km-reference" aria-label="公开阵容参考">
    <div className="km-search-row">
      <select className="km-filter-toggle" aria-label="公开阵容来源" value={selected} onChange={event => setSelected(Number(event.target.value))}>
        {groups.map((item, index) => <option key={item.scope} value={index}>{labels[item.source]}{item.source === 'metatft' ? '' : item.entries[0]?.stats ? ' 统计' : item.source === 'opgg' ? ' 推荐' : ' 攻略'}</option>)}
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
