import type { QualifiedSnapshot } from 'api-client'
import type { PatchReference } from 'types'
import type { ReactNode } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import { LOOKUP_DETAIL_TITLE, LOOKUP_EXPLANATION, LOOKUP_HIDDEN, LOOKUP_PARTIAL, LOOKUP_TABLES, formatSourceTime, lookupCoverage, lookupFieldName, lookupProviderRows, lookupTableNames, lookupView, sourceLabel, sourcePatchRows, sourceTimeLabel } from '@/utils/presentation'
import type { LookupEntry, LookupTable, LookupView } from '@/utils/presentation'

type SnapshotProps = { snapshot?: QualifiedSnapshot | null }
type RowProps = SnapshotProps & { table: LookupTable, id?: string }

export function LookupBadge({ entry, compact = false }: { entry?: LookupEntry, compact?: boolean }) {
  if (!entry?.badge) return null
  return <span className="km-lookup-badge" title={entry.badge} aria-label={entry.badge} data-provider-count={entry.row.matchedSources.length}>
    <Check size={14} aria-hidden="true" />{compact ? entry.label : entry.badge}
  </span>
}
export function LookupCardBadge({ snapshot, table, id }: RowProps) {
  return id ? <LookupBadge compact entry={lookupView(snapshot)?.entry(table, id)} /> : null
}

/** 缺项和冲突在原值位置说明。没有字段报告时保留原有显示，不推断核对结果。 */
export function LookupValue({ entry, field, children }: { entry?: LookupEntry, field: string, children: ReactNode }) {
  const state = entry?.row.fields[field]?.state
  if (!state) return <>{children}</>
  if (state === 'hidden-conflict' || state === 'missing') return <span className="km-lookup-conflict" data-field-state={state}>{state === 'missing' ? '— · 源资料缺失' : LOOKUP_HIDDEN}</span>
  return <>{children}<span className="km-lookup-field" data-field-state={state}> · {state === 'checked' ? '已核对' : '未交叉核对'}</span></>
}
export function LookupField({ snapshot, table, id, ...props }: RowProps & { field: string, children: ReactNode }) {
  return <LookupValue {...props} entry={id ? lookupView(snapshot)?.entry(table, id) : undefined} />
}
export function LookupDisclosure({ entry, partial = false }: { entry?: LookupEntry, partial?: boolean }) {
  return <>
    {entry && <LookupBadge entry={entry} />}
    {(partial || !!entry?.row.notCoveredSources.length) && <p className="km-lookup-conflict"><TriangleAlert size={14} aria-hidden="true" /> {LOOKUP_PARTIAL}{entry?.row.notCoveredSources.length ? ` · 未覆盖：${entry.row.notCoveredSources.map(sourceLabel).join('、')}` : ''}</p>}
    {entry?.warnings.map(message => <p className="km-lookup-conflict" key={message}>{message}</p>)}
  </>
}
export function LookupCrossCheckNote({ snapshot, table, id, context = 'catalog' }: RowProps & { context?: 'catalog' | 'detail' | 'panel' }) {
  const view = lookupView(snapshot)
  if (!view) return null
  const entry = id ? view.entry(table, id) : undefined
  const patches = sourcePatchRows(snapshot, 'api/lookups.json')
  const count = view.report.counts[table]
  return <aside className={`km-lookup km-lookup-note${context !== 'catalog' ? ' is-detail' : ''}`} data-lookup-table={context === 'panel' ? undefined : table} data-lookup-id={id} aria-label="基础资料交叉核对">
    <strong>{context === 'catalog' ? '基础资料：dataTFT · 交叉核对' : LOOKUP_DETAIL_TITLE} · {patches.map(row => row.label).join(' / ')}</strong>
    <LookupDisclosure entry={entry} partial={!id && view.partial} />
    {id && !entry && <p>该条目未纳入此表交叉核对。</p>}
    {context === 'catalog' && <p>{count.accepted} 条已接受 · {count.excluded} 条已排除 · {count.hiddenFields} 个冲突字段已隐藏</p>}
    <small>{LOOKUP_EXPLANATION}</small>
  </aside>
}

const issueNames: Record<string, string> = {
  LOOKUP_NOT_COVERED: '来源未覆盖', LOOKUP_INSUFFICIENT_MATCH: '缺少主记录或独立对照', LOOKUP_ID_CONFLICT: '身份冲突',
  LOOKUP_FIELD_CONFLICT: '同口径数值冲突', LOOKUP_REFERENCE_UNRESOLVED: '引用未解析',
}
function issueText(issues: readonly { code: string, sourceId?: string }[]) {
  return issues.map(issue => [issue.sourceId && sourceLabel(issue.sourceId), issueNames[issue.code] ?? issue.code].filter(Boolean).join(' · ')).join('、')
}

type Report = LookupView['report']
type Providers = ReturnType<typeof lookupProviderRows>
export function LookupSummary({ report, providers }: { report: Report, providers: Providers }) {
  const excluded = report.rows.filter(row => row.disposition === 'excluded')
  const hidden = report.rows.flatMap(row => Object.entries(row.fields).flatMap(([field, result]) => result.state === 'hidden-conflict' ? [{ row, field, result }] : []))
  return <section className="km-lookup-summary" aria-label="基础资料交叉核对汇总">
    <strong>基础资料交叉核对{new Set(providers.map(entry => entry.patch)).size > 1 && ' · 多来源补丁'}</strong>
    {providers.map(({ provider, status, patch, times }) => <div className="km-lookup-provider" key={provider}>
      <p>{sourceLabel(provider)} · {status} · {patch}</p>
      {times.length > 1 ? <details><summary>抓取时间（{times.length} 份原件）</summary>{times.map(time => <p key={time}>{time}</p>)}</details> : <p>抓取时间：{times[0] ?? '未披露'}</p>}
    </div>)}
    <div className="km-lookup-counts"><strong>图鉴</strong><span>已接受</span><span>已排除</span><span>冲突隐藏</span>{LOOKUP_TABLES.map(table => {
      const count = report.counts[table]
      return <div key={table} data-lookup-table={table}><strong>{lookupTableNames[table]}</strong><span>{count.accepted}</span><span>{count.excluded}</span><span>{count.hiddenFields}</span></div>
    })}</div>
    <details className="km-lookup-breakdown"><summary>未显示条目与原因（{excluded.length}）</summary>
      <ul>{excluded.map(row => <li key={row.key}><strong>{lookupTableNames[row.table]} · {row.canonicalId}</strong><p>{issueText(row.issues) || '未披露原因'}</p><p>身份核对 · {lookupCoverage(row)}</p></li>)}</ul>
    </details>
    <details className="km-lookup-breakdown"><summary>隐藏字段（{hidden.length}）</summary>
      <ul>{hidden.map(({ row, field, result }) => <li key={`${row.key}/${field}`}><strong>{lookupTableNames[row.table]} · {row.canonicalId} · {lookupFieldName(field)}</strong>
        <p>{issueText(result.issues) || '数值冲突，已隐藏'}</p><p>条目{lookupCoverage(row)}</p>
        <p>比较范围：{field} · 同补丁、单位、等级与状态。字段引用：{[...new Set(result.refs.map(ref => ref.artifactId))].join('、') || '未披露'}</p>
      </li>)}</ul>
    </details>
    <small>{LOOKUP_EXPLANATION}</small>
  </section>
}
export function LookupCrossCheckSummary({ snapshot }: SnapshotProps) {
  const report = lookupView(snapshot)?.report
  if (!report) return null
  return <LookupSummary report={report} providers={lookupProviderRows(report, snapshot?.qualification?.sources?.lookup?.evidence ?? [])} />
}

export function LookupStatsSource({ snapshot, documentPath }: SnapshotProps & { documentPath: string }) {
  const sources = sourcePatchRows(snapshot, documentPath)
  return <p className="catalog-note">统计来源 · {sources.map(row => `${sourceLabel(row.sourceId)} · ${row.label}`).join(' / ')}</p>
}

export interface SourceStampProps {
  source?: string
  sourceUpdatedAt?: string | null
  fetchedAt?: string | null
  sourceTimeRole?: 'generation-imported' | 'source-updated'
  set?: number
  /** 兼容旧调用的描述原值；不能作为真实补丁依据。 */
  patch?: string
  patchRef?: PatchReference
  snapshot?: QualifiedSnapshot | null
  documentPath?: string
  recordId?: string
  scope?: string
  className?: string
}
export default function SourceStamp({ source, sourceUpdatedAt, fetchedAt, sourceTimeRole, set, patch, patchRef, snapshot, documentPath, recordId, scope, className = '' }: SourceStampProps) {
  const patches = sourcePatchRows(snapshot, documentPath, recordId, patchRef)
  const multiplePatches = new Set(patches.map(row => row.label)).size > 1
  return <span className={`km-source-stamp ${className}`} title={[patch && `原始补丁字段：${patch}`, sourceUpdatedAt && `${sourceTimeLabel(sourceTimeRole)}：${sourceUpdatedAt}`, fetchedAt && `抓取时间：${fetchedAt}`].filter(Boolean).join('\n')}>
    <span className="km-source-label">{sourceLabel(source)}</span>
    {set && <span>S{set}</span>}{scope && <span>{scope}</span>}
    {multiplePatches && <span className="km-patch-label">多来源补丁</span>}
    {patches.map(row => <span key={row.sourceId} className="km-patch-label" data-source-ref={row.sourceId || undefined} data-patch-status={row.patchInfo.status}>{row.sourceId && `${row.sourceId} · `}{row.label}</span>)}
    <span className="km-source-time">{formatSourceTime(sourceUpdatedAt, fetchedAt, sourceTimeRole)}</span>
  </span>
}
