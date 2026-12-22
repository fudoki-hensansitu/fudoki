import * as React from 'react'

const LEAD = 13

const lineOf = (size: number) => Math.round(size * 1.25)
export const wrapName = (name: string, chars: number) => {
  const n = Math.max(1, chars)
  const out: string[] = []
  let rest = Array.from(name)
  while (rest.length > n) {
    const lines = Math.ceil(rest.length / n)
    const dot = rest.slice(0, n).lastIndexOf('・')
    const cut = dot > 0 && rest.length - dot - 1 <= n * (lines - 1) ? dot + 1 : Math.ceil(rest.length / lines)
    out.push(rest.slice(0, cut).join(''))
    rest = rest.slice(cut)
  }
  out.push(rest.join(''))
  return out
}
export const slotsFor = (names: string[][], slot: number, size: number) => names.map((lines) => slot + (lines.length - 1) * lineOf(size))
export function NameText({ x, y, lines, size, anchor }: { x: number; y: number; lines: string[]; size: number; anchor?: 'start' | 'end' }) {
  const lh = lineOf(size)
  return (
    <text x={x} y={y} data-name="" textAnchor={anchor} className="fill-foreground" fontSize={size}>
      {lines.map((line, i) => <tspan key={i} x={x} dy={i ? lh : size * 0.35 - ((lines.length - 1) * lh) / 2}>{line}</tspan>)}
    </text>
  )
}

const at = (slot: number | number[], i: number) => (typeof slot === 'number' ? slot : slot[i]!)

export const fit = (values: number[], slot: number | number[], gap: number, height: number) => {
  let low = 0
  let high = height / Math.max(1, values.reduce((sum, value) => sum + value, 0))
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2
    const used = values.reduce((sum, value, i) => sum + Math.max(value * mid + LEAD, at(slot, i)) + gap, 0)
    if (used > height) high = mid
    else low = mid
  }
  return low
}

export const layout = (values: number[], scale: number, slot: number | number[], gap: number) => {
  let top = 0
  return values.map((value, i) => {
    const height = Math.max(value * scale, 0)
    const size = Math.max(height + LEAD, at(slot, i))
    const node = { top, size, y: top + LEAD + (size - LEAD - height) / 2, height }
    top += size + gap
    return node
  })
}

const drawnAt = new Map<string, number>()
export function useFlowSeen(ref: React.RefObject<HTMLElement | null>, key: string) {
  const [still] = React.useState(() => {
    if (typeof window === 'undefined') return false
    const last = drawnAt.get(key)
    drawnAt.set(key, Date.now())
    return last !== undefined && Date.now() - last < 5000
  })
  const [seen, setSeen] = React.useState(still)
  React.useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    const observer = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { setSeen(true); observer.disconnect() } }, { threshold: 0.2 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return { seen, still }
}
