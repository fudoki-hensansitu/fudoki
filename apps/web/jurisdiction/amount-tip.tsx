import * as React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatYen } from './types'

export function TipCard({ name, yen, missing }: { name: string; yen: number; missing?: boolean }) {
  return (
    <span className="grid gap-1 text-left">
      <span className="text-xs text-muted-foreground">{name}</span>
      {missing ? (
        <b className="text-sm font-semibold">金額未記載</b>
      ) : (
        <>
          <b className="text-sm font-semibold tabular-nums">{formatYen(yen)}</b>
          <span className="text-xs tabular-nums text-muted-foreground">{yen.toLocaleString('ja-JP')}円</span>
        </>
      )}
    </span>
  )
}

export const TIP_CARD = 'rounded-xl px-3 py-2 shadow-lg'

export function AmountTip({ name, yen, missing, className, children, side = 'top', render }: {
  name: string
  yen: number
  missing?: boolean
  className?: string
  children: React.ReactNode
  side?: 'top' | 'right' | 'left' | 'bottom'
  render?: React.ReactElement
}) {
  return (
    <Tooltip>
      <TooltipTrigger delay={100} render={render ?? <span tabIndex={0} className={className} />}>{children}</TooltipTrigger>
      <TooltipContent side={side} className={`block ${TIP_CARD}`}>
        <TipCard name={name} yen={yen} missing={missing} />
      </TooltipContent>
    </Tooltip>
  )
}
