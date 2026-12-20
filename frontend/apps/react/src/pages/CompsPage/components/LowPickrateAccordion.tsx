import type { EnhancedCompData } from '@/utils/compRating'
import { ChevronDown } from 'lucide-react'
import { memo, useId, useState } from 'react'
import { CompCard } from './CompCard'
interface LowPickrateAccordionProps { comps: EnhancedCompData[], onCompClick?: (comp: EnhancedCompData) => void }
export const LowPickrateAccordion = memo(({ comps, onCompClick }: LowPickrateAccordionProps) => {
  const [open, setOpen] = useState(false)
  const id = useId()
  if (!comps.length) return null
  return <section className="km-low-pickrate"><button type="button" aria-label="低出场率阵容" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><span>低出场率阵容 <strong>{comps.length}</strong></span><span>{open ? '收起' : '展开'} <ChevronDown size={18} aria-hidden="true" /></span></button>
    {open && <div id={id} className="km-low-pickrate-list">{comps.map(comp => <CompCard key={comp.compId} comp={comp} onClick={onCompClick} />)}</div>}
  </section>
})
LowPickrateAccordion.displayName = 'LowPickrateAccordion'
