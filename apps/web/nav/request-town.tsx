import type * as React from 'react'
import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { FEEDBACK } from './feedback'

export function RequestTown({ className, children = '収録してほしい自治体を送る' }: { className?: string; children?: React.ReactNode }) {
  return (
    <a href={FEEDBACK} target="_blank" rel="noopener" className={cn('inline-flex items-center gap-1 underline underline-offset-4 hover:decoration-2', className)}>
      {children}
      <ArrowSquareOutIcon aria-hidden="true" className="size-3.5" />
    </a>
  )
}
