import * as React from 'react'
import { cn } from '@/lib/utils'
import { bandPath, layoutFlow, type Column, type FlowNode, type FlowSide, type Placed } from './flow-layout'

type Selected = { side: FlowSide; id: string }
type Props = { revenue: FlowNode[]; expenditure: FlowNode[]; selected?: Selected; onPick: (side: FlowSide, node: FlowNode) => void }

const BAR = 8
const NARROW = { width: 343, node: 183, slot: 44, chars: { revenue: 9, expenditure: 9 }, spare: 40 }
const WIDE = { width: 1088, revenue: 240, middle: 510, expenditure: 780, slot: 26, chars: { revenue: 8, expenditure: 11 }, spare: 120 }

// oxlint-disable-next-line design/color-opacity -- 帯の濃さは design/screens/money.elyx の値
const BAND: Record<FlowSide, [string, string]> = { revenue: ['fill-(--kincha)/22', 'fill-(--kincha)/56'], expenditure: ['fill-primary/16', 'fill-primary/46'] }
// oxlint-disable-next-line design/radius -- 帯の端の棒は幅 8px なので、角は design/screens/money.elyx の 2px にする
const BAR_SHAPE = 'absolute w-2 rounded-[2px]'
const FILL: Record<FlowSide, string> = { revenue: 'bg-(--kincha)', expenditure: 'bg-primary' }

const percent = (x: number, width: number) => `${(x / width) * 100}%`
const isOn = (selected: Selected | undefined, side: FlowSide, n: FlowNode) => selected?.side === side && selected.id === n.id

function Bands({ side, column, offset, from, to, start, selected, onPick }: { side: FlowSide; column: Column; offset: number; from: number; to: number; start: number; selected?: Selected; onPick: Props['onPick'] }) {
  let y = start
  return column.nodes.map((n) => {
    const own = offset + n.top + (n.slot - n.band) / 2
    const d = from < to ? bandPath(from, y, to, own, n.band) : bandPath(to, own, from, y, n.band)
    y += n.band
    const pickable = n.kind !== 'rest'
    return <path key={n.id} d={d} onClick={pickable ? () => onPick(side, n) : undefined} className={cn('transition-colors', BAND[side][isOn(selected, side, n) ? 1 : 0], pickable && 'cursor-pointer')} />
  })
}

function Label({ side, node: n, top, edge, stacked, on, onPick }: { side: FlowSide; node: Placed; top: number; edge: React.CSSProperties; stacked?: boolean; on: boolean; onPick: Props['onPick'] }) {
  const left = side === 'revenue' && !stacked
  const place = { ...edge, top, height: n.slot }
  const shape = cn('absolute flex items-center text-sm', left ? 'justify-end pr-5 text-right' : 'pl-5 text-left')
  const body = (
    <>
      <i aria-hidden="true" className={cn(BAR_SHAPE, left ? 'right-0' : 'left-0', n.kind === 'rest' ? 'bg-muted-foreground' : FILL[side])} style={{ top: (n.slot - n.bar) / 2, height: n.bar }} />
      <span className={cn('flex min-w-0', stacked ? 'flex-col' : left ? 'flex-row-reverse items-center gap-3' : 'items-center gap-3')}>
        <span className={cn('min-w-0 leading-snug [overflow-wrap:anywhere]', n.kind === 'rest' ? 'text-muted-foreground' : 'text-foreground', on && 'font-semibold', 'group-hover/node:underline')}>{n.name}</span>
        <span className="shrink-0 text-xs whitespace-nowrap tabular-nums text-muted-foreground">{n.amount}</span>
      </span>
    </>
  )
  if (n.kind === 'rest') return <div className={shape} style={place}>{body}</div>
  return (
    <button type="button" aria-pressed={on} onClick={() => onPick(side, n)} className={cn(shape, 'group/node cursor-pointer rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-ring')} style={place}>
      {body}
    </button>
  )
}

const Middle = ({ x, top, height }: { x: string; top: number; height: number }) => <i aria-hidden="true" className={cn(BAR_SHAPE, 'bg-muted-foreground')} style={{ left: x, top, height }} />

const sum = (c: Column) => c.nodes.reduce((s, n) => s + n.band, 0)

export function WideFlow({ revenue, expenditure, selected, onPick }: Props) {
  const both = revenue.length > 0
  const { revenue: ins, expenditure: outs } = React.useMemo(() => layoutFlow(revenue, expenditure, { ...WIDE, room: both ? 540 : 460 }), [revenue, expenditure, both])
  const height = Math.max(ins.height, outs.height)
  const middle = both ? WIDE.middle : 0
  const middleHeight = Math.max(sum(ins), sum(outs), 2)
  const middleTop = (height - middleHeight) / 2
  const inTop = (height - ins.height) / 2
  const outTop = (height - outs.height) / 2
  const rightEdge = { right: `calc(${percent(WIDE.width - WIDE.revenue, WIDE.width)} - ${BAR}px)`, maxWidth: `calc(${percent(WIDE.revenue, WIDE.width)} + ${BAR}px)` }
  const leftEdge = { left: percent(WIDE.expenditure, WIDE.width), maxWidth: percent(WIDE.width - WIDE.expenditure, WIDE.width) }
  return (
    <div role="group" aria-label={both ? '歳入から歳出への流れ' : '歳出の流れ'} className="relative w-full" style={{ height }}>
      <svg aria-hidden="true" viewBox={`0 0 ${WIDE.width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
        <Bands side="revenue" column={ins} offset={inTop} from={middle} to={WIDE.revenue + BAR} start={middleTop} selected={selected} onPick={onPick} />
        <Bands side="expenditure" column={outs} offset={outTop} from={middle + BAR} to={WIDE.expenditure} start={middleTop} selected={selected} onPick={onPick} />
      </svg>
      <Middle x={percent(middle, WIDE.width)} top={middleTop} height={middleHeight} />
      {ins.nodes.map((n) => <Label key={n.id} side="revenue" node={n} top={inTop + n.top} edge={rightEdge} on={isOn(selected, 'revenue', n)} onPick={onPick} />)}
      {outs.nodes.map((n) => <Label key={n.id} side="expenditure" node={n} top={outTop + n.top} edge={leftEdge} on={isOn(selected, 'expenditure', n)} onPick={onPick} />)}
    </div>
  )
}

export function NarrowFlow({ side, revenue, expenditure, selected, onPick }: Props & { side: FlowSide }) {
  const layout = React.useMemo(() => layoutFlow(revenue, expenditure.filter((n) => n.kind !== 'rest'), { ...NARROW, room: revenue.length ? 612 : 660 }), [revenue, expenditure])
  const shown = layout[side]
  const middleHeight = Math.max(sum(shown), 2)
  const middleTop = (shown.height - middleHeight) / 2
  const edge = { left: percent(NARROW.node, NARROW.width), right: 0 }
  return (
    <div role="group" aria-label={side === 'revenue' ? '歳入の流れ' : '歳出の流れ'} className="relative w-full" style={{ height: shown.height }}>
      <svg aria-hidden="true" viewBox={`0 0 ${NARROW.width} ${shown.height}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
        <Bands side={side} column={shown} offset={0} from={BAR / 4} to={NARROW.node} start={middleTop} selected={selected} onPick={onPick} />
      </svg>
      <Middle x="0" top={middleTop} height={middleHeight} />
      {shown.nodes.map((n) => <Label key={n.id} side={side} node={n} top={n.top} edge={edge} stacked on={isOn(selected, side, n)} onPick={onPick} />)}
    </div>
  )
}
