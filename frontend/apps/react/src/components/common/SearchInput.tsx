import { Search, X } from 'lucide-react'
import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react'

interface SearchInputProps {
  placeholder?: string
  onSearchChange?: (value: string) => void
  defaultValue?: string
  value?: string
  onValueChange?: (value: string) => void
  ariaLabel?: string
  clearLabel?: string
  className?: string
}

export function SearchInput({ placeholder = '搜索…', onSearchChange, defaultValue = '', value, onValueChange, ariaLabel, clearLabel = '清除搜索', className = '' }: SearchInputProps) {
  const [internalValue, setInternalValue] = useState(defaultValue)
  const current = value ?? internalValue
  const deferredValue = useDeferredValue(current)
  const callback = useRef(onSearchChange)
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { callback.current = onSearchChange })
  useEffect(() => { callback.current?.(deferredValue.trim()) }, [deferredValue])
  const change = (next: string) => { setInternalValue(next); onValueChange?.(next) }
  return <div className={`km-search ${className}`}>
    <Search size={18} aria-hidden="true" />
    <input ref={input} type="search" aria-label={ariaLabel || placeholder} placeholder={placeholder} value={current} onChange={event => change(event.target.value)} />
    {current && <button type="button" className="km-search-clear" aria-label={clearLabel} onClick={() => { change(''); input.current?.focus() }}><X size={18} aria-hidden="true" /></button>}
  </div>
}
