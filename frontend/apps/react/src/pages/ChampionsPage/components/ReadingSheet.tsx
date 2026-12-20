import type { ReactElement, ReactNode } from 'react'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle, DrawerTrigger } from 'ui'

interface ReadingSheetProps {
  title: string
  description: string
  trigger: ReactElement
  children: ReactNode
}

/** 图鉴专用阅读层；由现有 Drawer 管理模态、Esc、背景滚动与触发器。 */
export function ReadingSheet({ title, description, trigger, children }: ReadingSheetProps) {
  const [open, setOpen] = useState(false)
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 840px)').matches)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const media = window.matchMedia('(min-width: 840px)')
    const update = () => setWide(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [open])
  return <Drawer open={open} onOpenChange={value => {
    if (value) setWide(window.matchMedia('(min-width: 840px)').matches)
    setOpen(value)
  }} direction={wide ? 'right' : 'bottom'} modal autoFocus handleOnly shouldScaleBackground={false}>
    <DrawerTrigger asChild ref={triggerRef}>{trigger}</DrawerTrigger>
    <DrawerContent className="catalog-reading-sheet" overlayClassName="catalog-reading-scrim"
      onOpenAutoFocus={event => { event.preventDefault(); closeRef.current?.focus() }}
      onCloseAutoFocus={event => { event.preventDefault(); triggerRef.current?.focus({ preventScroll: true }) }}>
      <header className="catalog-reading-header">
        <div><DrawerTitle className="catalog-reading-title">{title}</DrawerTitle>
          <DrawerDescription className="catalog-reading-subtitle">{description}</DrawerDescription></div>
        <DrawerClose asChild><button ref={closeRef} className="catalog-icon-button" type="button" aria-label="关闭图鉴"><X aria-hidden="true" size={22} /></button></DrawerClose>
      </header>
      <div className="catalog-reading-body">{open && children}</div>
    </DrawerContent>
  </Drawer>
}
