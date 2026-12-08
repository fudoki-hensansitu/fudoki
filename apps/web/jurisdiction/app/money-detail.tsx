import * as React from 'react'
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { Button } from '@/components/ui/button'
import { Title, titleVariants } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { XIcon } from '@phosphor-icons/react'
import { DOMAIN_FRAMES, OTHER_FRAME, frameOf } from '../domains'
import { setsuGroupOf, setsuLabelOf, unknownOf, UNKNOWN_SETSU, type SetsuGroup } from '../setsu-groups'
import type { Moku } from '../types'
import { Amt } from './amount'

export type MoneyDetailKey = { kind: 'field'; id: string } | { kind: 'setsu'; id: string } | { kind: 'setsuItem'; id: string }

type Row = { key: string; name: string; sub?: string; yen: number }

const LIMIT = 12

const pathOf = (m: Moku) => (m.path ?? []).filter((x): x is string => !!x).join('・')

function fieldRows(moku: Moku[], id: string): Row[] {
  const inField = (m: Moku) => (m.cofog ? frameOf(m.cofog)?.id ?? OTHER_FRAME.id : OTHER_FRAME.id) === id
  return moku.filter((m) => inField(m) && m.yen > 0).sort((a, b) => b.yen - a.yen).map((m) => ({ key: m.id, name: m.name, sub: pathOf(m), yen: m.yen }))
}

function setsuRows(moku: Moku[], id: string): { setsu: Row[]; moku: Row[] } {
  const bySetsu = new Map<string, number>()
  const byMoku: Row[] = []
  for (const m of moku) {
    let yen = 0
    for (const s of m.setsu) {
      if (!s.setsuId || setsuGroupOf(s.setsuId) !== id) continue
      const label = setsuLabelOf(s.setsuId) ?? s.name
      bySetsu.set(label, (bySetsu.get(label) ?? 0) + s.yen)
      yen += s.yen
    }
    if (yen > 0) byMoku.push({ key: m.id, name: m.name, sub: pathOf(m), yen })
  }
  return {
    setsu: [...bySetsu].filter(([, yen]) => yen > 0).sort((a, b) => b[1] - a[1]).map(([name, yen]) => ({ key: name, name, yen })),
    moku: byMoku.sort((a, b) => b.yen - a.yen),
  }
}

function unknownRows(units: Moku[]): Row[] {
  return units.map((m) => ({ key: m.id, name: m.name, sub: pathOf(m), yen: unknownOf(m) })).filter((r) => r.yen > 0).sort((a, b) => b.yen - a.yen)
}

function setsuItemRows(moku: Moku[], setsuId: string): Row[] {
  const label = setsuLabelOf(setsuId)
  const rows: Row[] = []
  for (const m of moku) {
    const yen = m.setsu.filter((s) => s.setsuId && setsuLabelOf(s.setsuId) === label).reduce((a, s) => a + s.yen, 0)
    if (yen > 0) rows.push({ key: m.id, name: m.name, sub: pathOf(m), yen })
  }
  return rows.sort((a, b) => b.yen - a.yen)
}

function Rows({ title, rows, total }: { title: string; rows: Row[]; total: number }) {
  const shown = rows.slice(0, LIMIT)
  const rest = rows.slice(LIMIT)
  return (
    <section className="flex flex-col gap-1">
      <Title size="headline" as="h3" className="text-muted-foreground">{title}</Title>
      <ul className="flex flex-col">
        {shown.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 border-b border-border py-3 last:border-b-0">
            <span className="min-w-0">
              <span className="block text-base">{r.name}</span>
              {r.sub ? <span className="block text-xs text-muted-foreground">{r.sub}</span> : null}
            </span>
            <span className="text-right">
              <span className="block text-base tabular-nums">{((r.yen / total) * 100).toFixed(1)}<small className="text-xs text-muted-foreground">%</small></span>
              <Amt yen={r.yen} plainUnit className="block text-xs text-muted-foreground" />
            </span>
          </li>
        ))}
        {rest.length ? (
          <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-3 text-sm text-muted-foreground">
            <span>ほか{rest.length}件</span>
            <Amt yen={rest.reduce((a, r) => a + r.yen, 0)} plainUnit className="text-right text-xs" />
          </li>
        ) : null}
      </ul>
    </section>
  )
}

export function MoneyDetail({ open, onClose, wide, moku, units, fields, groups, onProjects }: {
  open: MoneyDetailKey | undefined
  onClose: () => void
  wide: boolean
  moku: Moku[]
  units: Moku[]
  fields: { id: string; name: string; yen: number }[]
  groups: SetsuGroup[]
  onProjects: (field: string) => void
}) {
  const [last, setLast] = React.useState(open)
  React.useEffect(() => {
    if (open) setLast(open)
  }, [open])
  const key = open ?? last
  const field = key?.kind === 'field' ? fields.find((f) => f.id === key.id) : undefined
  const group = key?.kind === 'setsu' ? groups.find((g) => g.id === key.id) : undefined
  const frame = field ? [...DOMAIN_FRAMES, OTHER_FRAME].find((f) => f.id === field.id) : undefined
  const body = React.useMemo(() => {
    if (!key) return undefined
    if (key.kind === 'field') return { kind: 'field' as const, rows: fieldRows(moku, key.id) }
    if (key.kind === 'setsuItem') return { kind: 'setsuItem' as const, rows: setsuItemRows(moku, key.id) }
    if (key.id === UNKNOWN_SETSU) return { kind: 'unknown' as const, rows: unknownRows(units) }
    return { kind: 'setsu' as const, ...setsuRows(moku, key.id) }
  }, [key, moku, units])
  const item = key?.kind === 'setsuItem' && body?.kind === 'setsuItem' ? { name: setsuLabelOf(key.id) ?? '節', yen: body.rows.reduce((a, r) => a + r.yen, 0) } : undefined
  const head = field ?? group ?? item
  const desc = key?.kind === 'field'
    ? frame?.examples ? `${frame.examples}など。` : undefined
    : key?.kind === 'setsu' && key.id === UNKNOWN_SETSU ? '予算書・決算書の内訳が節で分かれていない科目の分です。' : undefined

  return (
    <Drawer open={!!open} onOpenChange={(o) => { if (!o) onClose() }} swipeDirection={wide ? 'right' : 'down'}>
      <DrawerContent className="data-[swipe-axis=x]:sm:[--drawer-content-width:28rem]">
        <DrawerHeader className="flex flex-row items-start justify-between gap-3 border-b border-border px-5 pt-5 pb-4 text-left! md:text-left">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <DrawerTitle className={titleVariants({ size: 'h3' })}>{head?.name}</DrawerTitle>
              {head ? <Amt yen={head.yen} className={cn(titleVariants({ size: 'h3' }), 'text-primary')} /> : null}
            </div>
            {desc ? <DrawerDescription className="mt-2 text-sm text-muted-foreground">{desc}</DrawerDescription> : null}
          </div>
          <Button variant="ghost" size="icon" aria-label="閉じる" onClick={onClose} className="-mt-1 -mr-2 shrink-0 rounded-full">
            <XIcon aria-hidden="true" />
          </Button>
        </DrawerHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-4">
          {head && (body?.kind === 'field' || body?.kind === 'setsuItem' || body?.kind === 'unknown') ? <Rows title="科目（目）" rows={body.rows} total={head.yen} /> : null}
          {head && body?.kind === 'setsu' ? (
            <>
              <Rows title="節" rows={body.setsu} total={head.yen} />
              <Rows title="多く出している科目（目）" rows={body.moku} total={head.yen} />
            </>
          ) : null}
        </div>
        {field ? (
          <div className="border-t border-border px-5 py-4">
            <Button className="w-full rounded-full" onClick={() => onProjects(field.id)}>事業を見る</Button>
          </div>
        ) : null}
      </DrawerContent>
    </Drawer>
  )
}
