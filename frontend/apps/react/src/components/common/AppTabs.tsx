import type { ReactNode } from 'react'
import { Overlay, Window } from 'bridge'
import { memo, useEffect, useRef } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from 'ui'
import { useDraggable } from '@/hooks'
import { useConfigStore } from '@/store/configStore'

interface AppTab { value: string, label: string, content: ReactNode }
interface AppTabsProps { value: string, onValueChange: (value: string) => void, tabs: AppTab[], tabListClassName?: string, enableAnimation?: boolean, className?: string, beforeTabList?: ReactNode, afterTabList?: ReactNode, tabListLayout?: 'center' | 'space-between' }
export const AppTabs = memo(({ value, onValueChange, tabs, tabListClassName = '', className = '', beforeTabList, afterTabList, tabListLayout = 'center' }: AppTabsProps) => {
  const { windowMode, setWindowMode } = useConfigStore()
  const bar = useRef<HTMLDivElement>(null)
  const { onMouseDown } = useDraggable({
    onDrag: (dx, dy) => Window.drag(dx, dy),
    onDragStart: async () => { await Window.startDrag(); await Overlay.show() },
    onDragEnd: async (x, y) => { const result = await Window.endDrag(x, y); if (result.success && result.data) setWindowMode(result.data); await Overlay.hide() },
    enabled: typeof window.electron !== 'undefined' && windowMode !== 'floating',
  })
  useEffect(() => { bar.current?.querySelector<HTMLElement>('[data-state="active"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [value])
  return <Tabs value={value} onValueChange={onValueChange} className={`km-app-tabs ${className}`}>
    <div className="km-tab-toolbar" data-layout={tabListLayout} onMouseDown={onMouseDown}>{beforeTabList}
      <div className="km-tab-scroller no-drag" ref={bar}><TabsList className={`km-tab-list ${tabListClassName}`}>{tabs.map(tab => <TabsTrigger className="km-tab-trigger" key={tab.value} value={tab.value} data-tab-value={tab.value} data-testid={className.includes('km-details-tabs') ? `details-tab-${tab.value}` : undefined}>{tab.label}</TabsTrigger>)}</TabsList></div>
      {afterTabList}
    </div>
    <div className="km-tab-panels" onMouseDown={event => event.stopPropagation()}>{tabs.map(tab => <TabsContent key={tab.value} value={tab.value} className="km-tab-panel no-drag" forceMount inert={value !== tab.value} style={{ display: value === tab.value ? 'flex' : 'none' }}>{tab.content}</TabsContent>)}</div>
  </Tabs>
})
AppTabs.displayName = 'AppTabs'
