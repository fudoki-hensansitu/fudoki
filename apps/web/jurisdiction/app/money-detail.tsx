import * as React from 'react'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { Button } from '@/components/ui/button'
import { Title, titleVariants } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { XIcon } from '@phosphor-icons/react'
import { setsuLabelOf } from '../setsu-groups'
import type { Moku } from '../types'
import { Amt } from './amount'

type Row = { key: string; name: string; sub?: string; yen: number }

const LIMIT = 12

const pathOf = (m: Moku) => (m.path ?? []).filter((x): x is string => !!x).join('・')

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

export function MoneyDetail({ setsuId, onClose, wide, moku }: { setsuId: string | undefined; onClose: () => void; wide: boolean; moku: Moku[] }) {
  const [last, setLast] = React.useState(setsuId)
  React.useEffect(() => {
    if (setsuId) setLast(setsuId)
  }, [setsuId])
  const id = setsuId ?? last
  const rows = React.useMemo(() => (id ? setsuItemRows(moku, id) : []), [id, moku])
  const total = rows.reduce((a, r) => a + r.yen, 0)

  return (
    <Drawer open={!!setsuId} onOpenChange={(o) => { if (!o) onClose() }} swipeDirection={wide ? 'right' : 'down'}>
      <DrawerContent className="data-[swipe-axis=x]:sm:[--drawer-content-width:28rem]">
        <DrawerHeader className="flex flex-row items-start justify-between gap-3 border-b border-border px-5 pt-5 pb-4 text-left! md:text-left">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <DrawerTitle className={titleVariants({ size: 'h3' })}>{id ? (setsuLabelOf(id) ?? '節') : null}</DrawerTitle>
            {id ? <Amt yen={total} className={cn(titleVariants({ size: 'h3' }), 'text-primary')} /> : null}
          </div>
          <Button variant="ghost" size="icon" aria-label="閉じる" onClick={onClose} className="-mt-1 -mr-2 shrink-0 rounded-full">
            <XIcon aria-hidden="true" />
          </Button>
        </DrawerHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-4">
          {id ? <Rows title="科目（目）" rows={rows} total={total} /> : null}
        </div>
      </DrawerContent>
    </Drawer>
  )
}
