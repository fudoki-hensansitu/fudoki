import * as React from 'react'
import { cn } from '@/lib/utils'
import { AmountTip } from '../amount-tip'
import { NameText, fit, layout, slotsFor, useFlowSeen, wrapName } from '../sankey'
import { formatShare, type Drill, type RevenueDoc } from '../types'
import { incomeFlowOf, type IncomeFlowData, type Node, type Tone } from './income-flow-data'
import { Amt } from './amount'
import { titleVariants } from '@/components/ui/title'
import { Card, CardContent } from '@/components/ui/card'

const BAR = 8
const LEAD = 13
const GAP = 14
const HEAD = 20
const IN_SLOT = 30
const OUT_SLOT = 26

export type { Node, Tone }

const BAR_FILL: Record<Tone, string> = { in: 'fill-(--kincha)', out: 'fill-primary', rest: 'fill-muted-foreground' }
// oxlint-disable-next-line design/color-opacity
const RIBBON_FILL: Record<Tone, string> = { in: 'fill-(--kincha)/20', out: 'fill-primary/20', rest: 'fill-muted-foreground/15' }
const SHARE_FILL: Record<Tone, string> = { in: 'fill-(--kincha-ink)', out: 'fill-primary', rest: 'fill-muted-foreground' }

const ribbon = (xa: number, ya: number, xb: number, yb: number, h: number) => {
  const mid = (xa + xb) / 2
  return `M${xa} ${ya}C${mid} ${ya},${mid} ${yb},${xb} ${yb}L${xb} ${yb + h}C${mid} ${yb + h},${mid} ${ya + h},${xa} ${ya + h}Z`
}

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = React.useState(0)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    return () => observer.disconnect()
  }, [ref])
  return width
}

export function MoneyFlow({ incoming, outgoing, heads, name }: { incoming: Node[]; outgoing: Node[]; heads: [string, string, string]; name?: string }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const { seen, still } = useFlowSeen(ref, `${heads.join()}:${incoming.reduce((t, n) => t + n.yen, 0)}:${outgoing.reduce((t, n) => t + n.yen, 0)}`)
  const width = useWidth(ref)
  const narrow = width < 560
  const inSize = narrow ? 10.5 : 13
  const outSize = narrow ? 10.5 : 12
  const nameWidth = (ns: Node[], size: number) => Math.max(0, ...ns.map((n) => Math.min(Array.from(n.label).length, narrow ? 6 : 99))) * size + GAP + 4
  const x0 = Math.min(nameWidth(incoming, inSize), width * 0.3)
  const x2 = Math.max(width - Math.min(nameWidth(outgoing, outSize), width * 0.32) - BAR, x0 + 2 * BAR + 80)
  const x1 = (x0 + x2) / 2
  const inLines = incoming.map((n) => (width ? wrapName(n.label, Math.floor((x0 - GAP - 4) / inSize)) : [n.label]))
  const outLines = outgoing.map((n) => (width ? wrapName(n.label, Math.floor((width - x2 - BAR - GAP - 4) / outSize)) : [n.label]))
  const inSlots = slotsFor(inLines, IN_SLOT, inSize)
  const outSlots = slotsFor(outLines, OUT_SLOT, outSize)
  const inGap = 6
  const outGap = 4
  const sum = (slots: number[], gap: number) => slots.reduce((s, slot) => s + slot + gap, 0)
  const room = Math.max(380, sum(inSlots, inGap) + 160, sum(outSlots, outGap) + 160)
  const scale = Math.min(fit(incoming.map((n) => n.yen), inSlots, inGap, room), fit(outgoing.map((n) => n.yen), outSlots, outGap, room))
  const ins = layout(incoming.map((n) => n.yen), scale, inSlots, inGap)
  const outs = layout(outgoing.map((n) => n.yen), scale, outSlots, outGap)
  const end = (xs: { top: number; size: number }[]) => (xs.length ? xs[xs.length - 1]!.top + xs[xs.length - 1]!.size : 0)
  const total = Math.max(end(ins), end(outs), 40)
  const midHeight = incoming.reduce((s, n) => s + n.yen, 0) * scale
  const midY = (total - midHeight) / 2 + LEAD / 2
  let inOffset = 0
  let outOffset = 0
  const share = (n: Node) => (n.base ? (formatShare(n.yen, n.base) ?? '') : '')
  const pick = (fn?: () => void) => (fn ? { role: 'button', tabIndex: 0, className: 'cursor-pointer outline-none [&:hover_text[data-name]]:underline [&:focus-visible_rect]:fill-ring', onClick: fn, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn() } } } : {})
  return (
    <div ref={ref} className="relative w-full" style={{ height: total + HEAD }}>
      {width ? (
        <svg width={width} height={total + HEAD} role="img" aria-label={name ?? `${heads[0]}お金から${heads[2]}お金への流れ`} data-seen={seen ? '' : undefined} data-still={still ? '' : undefined} className="flow-svg block font-sans">
          <g aria-hidden="true" className="fill-muted-foreground" fontSize={11}>
            <text x={x0 + BAR} y={11} textAnchor="end">{heads[0]}</text>
            <text x={x1 + BAR / 2} y={11} textAnchor="middle">{heads[1]}</text>
            <text x={x2} y={11}>{heads[2]}</text>
          </g>
          <g transform={`translate(0 ${HEAD})`}>
            <g className="flow-ribbon">
              {incoming.map((n, i) => {
                const h = n.yen * scale
                const d = ribbon(x0 + BAR, ins[i]!.y, x1, midY + inOffset, h)
                inOffset += h
                return h > 0 ? <path key={n.id} d={d} className={RIBBON_FILL[n.tone]} /> : null
              })}
              {outgoing.map((n, i) => {
                const h = n.yen * scale
                const d = ribbon(x1 + BAR, midY + outOffset, x2, outs[i]!.y, h)
                outOffset += h
                return h > 0 ? <path key={n.id} d={d} className={RIBBON_FILL[n.tone]} /> : null
              })}
            </g>
            <rect x={x1} y={midY} width={BAR} height={Math.max(midHeight, 2)} rx={2} className="fill-muted-foreground" />
            {incoming.map((n, i) => {
              const node = ins[i]!
              const h = Math.max(node.height, 2)
              return (
                <AmountTip key={n.id} name={n.label} yen={n.yen} side="right" render={<g {...pick(n.onClick)} aria-label={n.label} />}>
                  <rect x={0} y={node.top} width={x0 + BAR} height={node.size} className="fill-transparent" />
                  <rect x={x0} y={node.y} width={BAR} height={h} rx={2} className={BAR_FILL[n.tone]} />
                  <text x={x0 + BAR / 2} y={node.y - 3} textAnchor="middle" className={cn('font-semibold tabular-nums', SHARE_FILL[n.tone])} fontSize={narrow ? 10 : 11}>{share(n)}</text>
                  <NameText x={x0 - GAP} y={node.y + h / 2} lines={inLines[i]!} size={inSize} anchor="end" />
                </AmountTip>
              )
            })}
            {outgoing.map((n, i) => {
              const node = outs[i]!
              const h = Math.max(node.height, 2)
              return (
                <AmountTip key={n.id} name={n.label} yen={n.yen} side="left" render={<g {...pick(n.onClick)} aria-label={n.label} />}>
                  <g className="flow-node" style={{ animationDelay: `${650 + Math.min(i * 12, 240)}ms` }}>
                    <rect x={x2} y={node.top} width={width - x2} height={node.size} className="fill-transparent" />
                    <rect x={x2} y={node.y} width={BAR} height={h} rx={2} className={BAR_FILL[n.tone]} />
                    <text x={x2 + BAR / 2} y={node.y - 3} textAnchor="middle" className={cn('font-semibold tabular-nums', SHARE_FILL[n.tone])} fontSize={narrow ? 10 : 11}>{share(n)}</text>
                    <NameText x={x2 + BAR + GAP} y={node.y + h / 2} lines={outLines[i]!} size={outSize} />
                  </g>
                </AmountTip>
              )
            })}
          </g>
        </svg>
      ) : null}
    </div>
  )
}

function Stat({ tone, word, sub, yen, per }: { tone: 'in' | 'out'; word: string; sub: string; yen: number; per: { label: string; yen: number } | null }) {
  const big = cn(titleVariants({ size: 'h1' }), 'block leading-tight', tone === 'in' ? 'text-(--kincha-ink)' : 'text-primary')
  return (
    <Card className="min-w-0">
      <CardContent className="sm:px-5">
        <p className="text-sm text-muted-foreground">{word}</p>
        <div className="mt-1 flex flex-wrap items-end gap-x-6 gap-y-1">
          <span className="flex flex-col">
            <span className="text-xs text-muted-foreground">{sub}</span>
            <Amt yen={yen} className={big} />
          </span>
          {per ? (
            <span className="flex flex-col">
              <span className="text-xs text-muted-foreground">{per.label}</span>
              <Amt yen={per.yen} className={big} />
            </span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

export function IncomeFlowBody({ data }: { data: IncomeFlowData }) {
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3">
        <Stat tone="in" word={data.words[0]} sub="歳入" yen={data.revenue} per={data.perIn} />
        <Stat tone="out" word={data.words[1]} sub="歳出" yen={data.expenditure} per={data.perOut} />
      </div>
      <div className="-mx-2 sm:mx-0">
        <MoneyFlow incoming={data.incoming} outgoing={data.outgoing} heads={[data.words[0], '一般会計', data.words[1]]} />
      </div>
    </>
  )
}

export function IncomeFlow({ doc, revenue, phase, expTotal, fields, pop, openField }: {
  doc: RevenueDoc
  revenue?: Drill[]
  phase: 'initial' | 'settlement'
  expTotal: number
  fields: { id: string; name: string; yen: number }[]
  pop: number
  openField: (id: string) => void
}) {
  const data = incomeFlowOf({ doc, revenue, phase, expTotal, fields, pop })
  const outgoing = data.outgoing.map((n) => (n.tone === 'out' ? { ...n, onClick: () => openField(n.id) } : n))
  return (
    <section className="mb-8">
      <IncomeFlowBody data={{ ...data, outgoing }} />
    </section>
  )
}
