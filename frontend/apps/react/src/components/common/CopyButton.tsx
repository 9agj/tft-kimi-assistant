import { Check, Copy } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { cn } from 'utils'
interface CopyButtonProps { text: string, className?: string, iconClassName?: string, label?: string, onCopied?: () => void, stopPropagation?: boolean }
export const CopyButton = memo(({ text, className, iconClassName = 'size-4', label, onCopied, stopPropagation = false }: CopyButtonProps) => {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  return <span className="km-copy-control"><button type="button" disabled={!text} className={cn('km-copy-button', className)} aria-label={copied ? '已复制阵容码' : label || '复制阵容码'} onClick={async event => {
    if (stopPropagation) event.stopPropagation()
    if (timer.current) clearTimeout(timer.current)
    setCopyError('')
    setCopied(false)
    try {
      if (window.Kimi) window.Kimi.copyText(text)
      else await navigator.clipboard.writeText(text)
      setCopied(true)
      onCopied?.()
      timer.current = setTimeout(() => setCopied(false), 2000)
    } catch (error) { setCopyError(`复制失败：${error instanceof Error ? error.message : String(error)}`) }
  }}>{copied ? <Check className={iconClassName} aria-hidden="true" /> : <Copy className={iconClassName} aria-hidden="true" />}{label && <span>{copied ? '已复制' : label}</span>}</button>{copied && <span className="sr-only" role="status">阵容码已复制</span>}{copyError && <span className="km-copy-error" role="alert">{copyError}</span>}</span>
})
CopyButton.displayName = 'CopyButton'
