/** getDataStatus / HTTP manifest 的展示投影，不是 QualifiedSnapshot 或来源证明。 */
export interface DataRuntime {
  available?: boolean
  display?: 'verified' | 'degraded' | 'waiting'
  loading?: boolean
  selected?: 'bundled' | 'cache' | null
  reason?: string | null
  candidates?: { origin: string, version?: string, code: string }[]
}
export interface DataManifest {
  version?: string
  set?: string
  queue?: string
  season?: string
  runtime?: DataRuntime
  sourceUpdatedAt?: string | null
  fetchedAt?: string
  sourceTimeRole?: 'generation-imported' | 'source-updated'
  refreshHours?: number
  counts?: Record<string, number>
  detailCoverage?: Record<string, number>
  augmentRankingAvailable?: boolean
}

declare global {
  interface Window {
    Kimi?: {
      openOverlay: (compId: string, title: string) => void
      closeOverlay: () => void
      hasOverlayPermission: () => boolean
      requestOverlayPermission: () => void
      syncData: () => void
      getDataStatus: () => string
      getVersion: () => string
      copyText: (text: string) => void
      minimize: () => void
      exit: () => void
      openExternal: (url: string) => void
      checkUpdate: () => void
    }
  }
}

export function openCompOverlay(compId: string, title: string) {
  if (window.Kimi) window.Kimi.openOverlay(compId, title)
  else window.open(`./overlay.html?comp=${encodeURIComponent(compId)}`, '_blank')
}

/** 保留原有桥/无桥两路读取；调用者不得据此设置 ready 或接受业务文档。 */
export async function getDataManifest(): Promise<DataManifest> {
  let manifest: unknown
  if (window.Kimi) manifest = JSON.parse(window.Kimi.getDataStatus())
  else {
    const response = await fetch('./api/manifest.json', { cache: 'no-store' })
    if (!response.ok) throw new Error(`数据包信息读取失败：HTTP ${response.status}`)
    manifest = await response.json()
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('数据包信息格式异常。')
  return manifest as DataManifest
}
