import { CircleAlert, Inbox, LoaderCircle } from 'lucide-react'

export interface StatePanelProps {
  kind: 'loading' | 'empty' | 'error' | 'partial'
  title: string
  description?: string
  actionLabel?: string
  onAction?: () => void
  className?: string
}
export default function StatePanel({ kind, title, description, actionLabel, onAction, className = '' }: StatePanelProps) {
  const Icon = kind === 'loading' ? LoaderCircle : kind === 'empty' ? Inbox : CircleAlert
  return <div className={`km-state-panel ${className}`} data-kind={kind} role={kind === 'error' ? 'alert' : 'status'}>
    <Icon size={24} aria-hidden="true" /><div><strong>{title}</strong>{description && <p>{description}</p>}
      {onAction && actionLabel && <button type="button" className="km-button" onClick={onAction}>{actionLabel}</button>}
    </div>
  </div>
}
