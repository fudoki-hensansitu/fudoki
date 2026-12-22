import { formatYen, type Drill } from '../types'

export type FlowSide = 'revenue' | 'expenditure'
export type FlowNode = { id: string; name: string; yen: number; amount: string; kind: 'kan' | 'others' | 'rest'; jump?: string }
export type Placed = FlowNode & { top: number; slot: number; bar: number; band: number }
export type Column = { nodes: Placed[]; height: number }

const SHOWN_REVENUE = 7
const LINE = 20
const MIN_BAR = 2
const GAP = 4

const node = (id: string, name: string, yen: number, kind: FlowNode['kind'], jump?: string): FlowNode => ({ id, name, yen, amount: formatYen(yen), kind, ...(jump ? { jump } : {}) })
const drawn = (drills: Drill[]) => drills.flatMap((d) => (!d.kan.amountMissing && d.kan.yen > 0 ? [node(d.kan.id, d.kan.name, d.kan.yen, 'kan')] : [])).sort((a, b) => b.yen - a.yen)

export function revenueNodes(drills: Drill[]): FlowNode[] {
  const all = drawn(drills)
  if (all.length <= SHOWN_REVENUE + 1) return all
  const rest = all.slice(SHOWN_REVENUE)
  return [...all.slice(0, SHOWN_REVENUE), node('others', 'ほかの収入', rest.reduce((s, n) => s + n.yen, 0), 'others', rest[0]!.id)]
}

export function expenditureNodes(drills: Drill[], carried = 0): FlowNode[] {
  const all = drawn(drills)
  return carried > 0 ? [...all, node('rest', '翌年度への繰越など', carried, 'rest')] : all
}

const slotsOf = (nodes: FlowNode[], slot: number, chars: number) => nodes.map((n) => slot + (Math.ceil(Array.from(n.name).length / chars) - 1) * LINE)
const used = (nodes: FlowNode[], slots: number[], scale: number) => nodes.reduce((s, n, i) => s + Math.max(n.yen * scale, slots[i]!) + GAP, -GAP)

function scaleFor(nodes: FlowNode[], slots: number[], room: number): number {
  let low = 0
  let high = room / Math.max(1, nodes.reduce((s, n) => s + n.yen, 0))
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2
    if (used(nodes, slots, mid) > room) high = mid
    else low = mid
  }
  return low
}

function column(nodes: FlowNode[], slots: number[], scale: number): Column {
  let y = 0
  const placed = nodes.map((n, i) => {
    const band = n.yen * scale
    const slot = Math.max(band, slots[i]!)
    const top = y
    y += slot + GAP
    return { ...n, top, slot, band, bar: Math.max(band, MIN_BAR) }
  })
  return { nodes: placed, height: Math.max(0, y - GAP) }
}

export type Shape = { slot: number; chars: Record<FlowSide, number>; room: number; spare: number }

export function layoutFlow(revenue: FlowNode[], expenditure: FlowNode[], shape: Shape): { scale: number; revenue: Column; expenditure: Column } {
  const inSlots = slotsOf(revenue, shape.slot, shape.chars.revenue)
  const outSlots = slotsOf(expenditure, shape.slot, shape.chars.expenditure)
  const room = Math.max(shape.room, used(revenue, inSlots, 0) + shape.spare, used(expenditure, outSlots, 0) + shape.spare)
  const scales = [revenue.length ? scaleFor(revenue, inSlots, room) : Infinity, expenditure.length ? scaleFor(expenditure, outSlots, room) : Infinity]
  const scale = Math.min(...scales)
  return { scale, revenue: column(revenue, inSlots, scale), expenditure: column(expenditure, outSlots, scale) }
}

export const bandPath = (xa: number, ya: number, xb: number, yb: number, h: number) => {
  const mid = (xa + xb) / 2
  return `M${xa} ${ya}C${mid} ${ya},${mid} ${yb},${xb} ${yb}L${xb} ${yb + h}C${mid} ${yb + h},${mid} ${ya + h},${xa} ${ya + h}Z`
}
