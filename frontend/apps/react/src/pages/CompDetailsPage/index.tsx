import type { EnhancedCompData } from '@/utils/compRating'
import { ArrowLeft, PanelsTopLeft, Star } from 'lucide-react'
import { useMemo, useRef } from 'react'
import { withErrorBoundary } from 'react-helper'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from 'ui'
import { CopyButton, StatePanel } from '@/components'
import { useUnitsUtils } from '@/hooks'
import { openCompOverlay } from '@/native'
import { useConfigStore } from '@/store/configStore'
import { useFavoritesStore } from '@/store/favoritesStore'
import { useGlobalStore } from '@/store/globalStore'
import { compDisplayName, levellingLabel } from '@/utils/presentation'
import { TierBadge } from '../CompsPage/components/TierBadge'
import { CompDetailContent } from './content'
import './details.css'

interface CompDetailPageProps { comp: EnhancedCompData | null, onClose: () => void }

const ContentWithBoundary = withErrorBoundary(CompDetailContent, {
  errorBoundaryName: 'comp_details_content',
  FallbackComponent: ({ error, resetErrorBoundary }) => <StatePanel kind="error" title="详情显示遇到问题" description={(error as Error)?.message || '已保留当前阵容，可以重新读取详情。'} actionLabel="重新读取" onAction={resetErrorBoundary} />,
})

export default function CompDetailPage({ comp, onClose }: CompDetailPageProps) {
  const windowMode = useConfigStore(s => s.windowMode)
  const units = useGlobalStore(s => s.lookupsIndex.unitsById)
  const traits = useGlobalStore(s => s.lookupsIndex.traitsById)
  const toggle = useFavoritesStore(s => s.toggle)
  const favorite = useFavoritesStore(s => !!comp?.compId && s.favorites.has(comp.compId))
  const { generateCompCode } = useUnitsUtils()
  const returnFocus = useRef<HTMLElement | null>(null)
  const title = comp ? compDisplayName(comp, units, traits) : '阵容详情'
  const code = useMemo(() => comp?.units?.length ? generateCompCode(comp.units) : '', [comp?.units, generateCompCode])
  const floating = windowMode === 'floating'

  return <Drawer open={!!comp} direction="right" handleOnly onOpenChange={(open) => { if (!open && !floating) onClose() }}>
    <DrawerContent className={`km-details ${floating ? 'km-details-floating' : ''}`} overlayClassName={`km-details-scrim ${floating ? 'km-details-floating' : ''}`}
      onOpenAutoFocus={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null }}
      onCloseAutoFocus={(event) => { if (returnFocus.current?.isConnected) { event.preventDefault(); returnFocus.current.focus() } }}>
      <header className="km-details-header">
        <div className="km-details-title-row"><button type="button" className="km-details-back km-button" onClick={onClose} aria-label="返回阵容"><ArrowLeft size={20} aria-hidden="true" /></button>
          <DrawerTitle className="km-details-title" data-testid="details-title">{title}</DrawerTitle>
          <button type="button" className="kimi-icon-button" disabled={!comp?.compId} aria-label={favorite ? '取消收藏' : '收藏阵容'} aria-pressed={favorite} onClick={() => comp?.compId && toggle(comp.compId)}><Star size={20} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" /></button>
        </div>
        <DrawerDescription className="sr-only">阵容站位、攻略、英雄、出装、过渡与变阵</DrawerDescription>
        {comp && <div className="km-details-identity"><TierBadge tier={comp.calculatedTier} source={comp.ratingSource} />{comp.levelling && <span>{levellingLabel(comp.levelling)}</span>}{comp.sourceKind && <span>{comp.sourceKind === 'recommended' ? '站点推荐' : '实战统计'}</span>}</div>}
        <div className="km-details-actions"><button type="button" className="km-button km-details-overlay" data-testid="details-overlay" disabled={!comp?.compId} onClick={() => comp?.compId && openCompOverlay(comp.compId, title)}><PanelsTopLeft size={18} aria-hidden="true" />悬浮查看</button><CopyButton text={code} label="复制阵容" className="km-button km-details-copy" /></div>
      </header>
      {comp && <ContentWithBoundary key={comp.compId} comp={comp} />}
    </DrawerContent>
  </Drawer>
}
