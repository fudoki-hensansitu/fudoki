import type * as React from 'react'
import { titleVariants } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { yenParts } from '../app/amount'
import type { FlowSide } from './flow-layout'

export type Total = { yen: number; per?: { label: string; yen: number } | null }
type Props = { revenue: Total | null; expenditure: Total }

const WORD: Record<FlowSide, string> = { revenue: '歳入', expenditure: '歳出' }
const INK: Record<FlowSide, string> = { revenue: 'text-(--kincha-ink)', expenditure: 'text-primary' }
const text = (yen: number) => yenParts(yen).join('')
const perText = ({ label, yen }: NonNullable<Total['per']>) => (label === '1人あたり' ? `${label}${text(yen)}` : `${label} ${text(yen)}`)

function WideTotal({ side, total, className }: { side: FlowSide; total: Total | null; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <span className="text-sm font-medium text-muted-foreground">{WORD[side]}</span>
      <span className={cn(titleVariants({ size: 'h1' }), 'tabular-nums', total ? INK[side] : 'font-normal text-muted-foreground')}>{total ? text(total.yen) : '未収録'}</span>
      {total?.per ? <span className="text-sm text-muted-foreground">{perText(total.per)}</span> : null}
    </div>
  )
}

export function WideTotals({ revenue, expenditure }: Props) {
  return (
    <div className="flex justify-between gap-2">
      <WideTotal side="revenue" total={revenue} />
      <WideTotal side="expenditure" total={expenditure} className="items-end" />
    </div>
  )
}

export function TotalSwitch({ revenue, expenditure, side, onSide }: Props & { side: FlowSide; onSide: (side: FlowSide) => void }) {
  const item = (s: FlowSide, total: Total | null): React.ReactElement => {
    const on = s === side
    return (
      <button key={s} type="button" aria-pressed={on} disabled={!total} onClick={() => onSide(s)} className={cn('flex min-w-0 flex-col items-start gap-1 pb-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-ring', on ? 'border-b-2 border-primary' : 'border-b border-border')}>
        <span className={cn('text-sm', on ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{WORD[s]}</span>
        <span className={cn(titleVariants({ size: 'h3' }), 'tabular-nums', !total && 'font-normal', on ? INK[s] : 'text-muted-foreground')}>{total ? text(total.yen) : '未収録'}</span>
        {total?.per ? <span className="text-xs text-muted-foreground">{perText(total.per)}</span> : null}
      </button>
    )
  }
  return (
    <div role="group" aria-label="歳入と歳出" className="grid grid-cols-[184fr_159fr]">
      {item('revenue', revenue)}
      {item('expenditure', expenditure)}
    </div>
  )
}
