import type { QualifiedSnapshot } from 'api-client'
import type { CompSource } from 'types'
import { SourceStamp } from '@/components'
import { formatSourceRaw, sourcePatchRows, sourceTimeLabel } from '@/utils/presentation'
import { sourceHref } from '../detailModel'

export function SourceLink({ url, children = '查看原始来源' }: { url?: string | null, children?: string }) {
  const href = sourceHref(url)
  if (!href) return null
  return <a href={href} target="_blank" rel="noopener noreferrer" className="km-details-source-link" onClick={(event) => {
    if (window.Kimi) { event.preventDefault(); window.Kimi.openExternal(href) }
  }}>{children} ↗</a>
}

export function SourceDetails({ data, scope, snapshot, documentPath, recordId }: { data: CompSource, scope?: string, snapshot?: QualifiedSnapshot | null, documentPath?: string, recordId?: string }) {
  const meta = data.sourceMeta
  const patches = sourcePatchRows(snapshot, documentPath, recordId, meta?.patchRef)
  const rows: Array<[string, string | number | undefined | null]> = [
    ['数据类型', data.sourceKind ? `${data.sourceKind === 'recommended' ? '站点推荐' : '实战统计'} · ${data.sourceKind}` : undefined],
    ['源站 ID', data.sourceId], ['原始评级', typeof data.sourceTier === 'string' ? data.sourceTier : data.sourceTier == null ? undefined : formatSourceRaw(data.sourceTier)], ['评级来源', data.tierSource],
    ['赛季', meta?.set == null ? undefined : `S${meta.set}`], ['记录原补丁字段', meta?.patch],
    ['revision（非补丁/时间）', meta?.revision], ['artifactVersion（非补丁/时间）', meta?.artifactVersion], ['runId（非补丁/时间）', meta?.runId],
    ['地区', meta?.region], ['段位', meta?.tier], ['统计窗口', meta?.windowHours == null ? undefined : `${meta.windowHours} 小时`],
    ['样本范围', meta?.population ? [meta.population.scope, meta.population.tiers?.join(' / '), meta.population.phase].filter(Boolean).join(' · ') : undefined], ['源站样本量', meta?.gameCount],
    ['采集通道', meta?.transport], ['统计范围', meta?.statScope], ['样本分母', meta?.sampleDenominator], ['比例分母已核实', meta?.rateDenominatorVerified == null ? undefined : meta.rateDenominatorVerified ? '是' : '待核实'],
    ['登场率分母', meta?.pickRateBasis], ['源时间角色', meta?.sourceTimeRole || '未披露'], [sourceTimeLabel(meta?.sourceTimeRole), data.sourceUpdatedAt || '未知'], ['抓取时间', data.fetchedAt || '未知'],
    ['原始源时间（未作时区推断）', meta && 'sourceUpdatedAtRaw' in meta ? formatSourceRaw(meta.sourceUpdatedAtRaw) : undefined],
  ]
  return <details className="km-details-source">
    <summary data-testid="details-source-toggle"><SourceStamp source={data.source} snapshot={snapshot} documentPath={documentPath} recordId={recordId} patchRef={meta?.patchRef} sourceUpdatedAt={data.sourceUpdatedAt} fetchedAt={data.fetchedAt} sourceTimeRole={meta?.sourceTimeRole} set={meta?.set} patch={meta?.patch} scope={scope} /><span className="km-details-source-hint">来源详情</span></summary>
    <div data-testid="details-source-meta" className="km-details-source-meta"><dl>{rows.filter(([, value]) => value != null && value !== '').map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {patches.map(row => <dl key={row.sourceId} data-source-ref={row.sourceId || undefined}>
        <div><dt>本内容来源 key</dt><dd>{row.sourceId || '未披露'}</dd></div>
        <div><dt>本来源补丁</dt><dd>{row.label}</dd></div>
        {row.source && <>
          <div><dt>来源族</dt><dd>{row.source.family}</dd></div>
          <div><dt>补丁精度</dt><dd>{row.patchInfo.status}</dd></div>
          {row.patchInfo.inheritedFrom && <div><dt>已记录继承出处</dt><dd>{row.patchInfo.inheritedFrom}</dd></div>}
          {row.patchInfo.basis.map((basis, index) => {
            const evidence = row.source?.evidence.find(entry => entry.id === basis.evidenceId)
            return <div key={`${basis.evidenceId}-${basis.pointer}-${index}`}><dt>补丁原值与出处</dt><dd>{basis.evidenceId} · {basis.pointer}：{formatSourceRaw(evidence?.observed[basis.pointer])}{evidence && <><br />证据捕获时间：{evidence.capturedAt}</>}</dd></div>
          })}
        </>}
      </dl>)}
      <SourceLink url={data.sourceUrl} /></div>
  </details>
}
