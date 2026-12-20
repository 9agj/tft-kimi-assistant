import { useState } from 'react'
import { assetFallbackLabel } from '@/utils/presentation'

export interface AssetImageProps { src?: string | null, alt: string, className?: string }
export default function AssetImage({ src, alt, className = '' }: AssetImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (!src || failedSrc === src) return <span role="img" aria-label={`${alt} · 图标缺失`} title={`${alt} · 图标缺失`} className={`km-asset-fallback ${className}`}>{assetFallbackLabel(alt)}</span>
  return <img src={src} alt={alt} loading="lazy" className={className} onError={() => setFailedSrc(src)} />
}
