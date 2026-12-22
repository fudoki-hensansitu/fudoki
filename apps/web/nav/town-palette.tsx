import * as React from 'react'
import { useRouter } from '@void/react'
import { Command, CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { MoreDots } from '@/components/more-dots'
import type { MapEntry } from '../jurisdiction/index-table'
import { useTownSearch } from '../kakeibo/towns'
import { Emblem } from '../kakeibo/town-picker'

const NARROW = '(max-width: 767px)'

function useNarrow() {
  const [narrow, setNarrow] = React.useState(false)
  React.useEffect(() => {
    const m = window.matchMedia(NARROW)
    const sync = () => setNarrow(m.matches)
    sync()
    m.addEventListener('change', sync)
    return () => m.removeEventListener('change', sync)
  }, [])
  return narrow
}

export function TownPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const narrow = useNarrow()
  const body = <TownSearchBody open={open} onOpenChange={onOpenChange} sheet={narrow} />
  if (narrow) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="gap-0 rounded-t-2xl data-[side=bottom]:h-[92dvh] pb-[env(safe-area-inset-bottom)]">
          <SheetHeader className="pb-2">
            <SheetTitle>まちを探す</SheetTitle>
            <SheetDescription className="sr-only">自治体名で探して開きます</SheetDescription>
          </SheetHeader>
          {body}
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="まちを探す" description="自治体名で探して開きます">
      {body}
    </CommandDialog>
  )
}

function TownSearchBody({ open, onOpenChange, sheet }: { open: boolean; onOpenChange: (open: boolean) => void; sheet: boolean }) {
  const { visit } = useRouter()
  const [q, setQ] = React.useState('')
  const { entries, hasMore, more, moreKey, retry } = useTownSearch(open, q)
  const pick = (e: MapEntry) => {
    onOpenChange(false)
    visit(e.path)
  }
  return (
      <Command shouldFilter={false} className={sheet ? 'min-h-0 flex-1 rounded-none! px-3' : undefined}>
        <CommandInput placeholder="自治体名で探す（例：品川）" value={q} onValueChange={setQ} autoFocus={sheet} className={sheet ? 'text-base' : undefined} />
        <CommandList className={sheet ? 'max-h-none flex-1' : undefined}>
          <CommandEmpty>
            {entries === null ? (
              <button type="button" onClick={retry} className="underline underline-offset-4">
                読み込めませんでした。もう一度読む
              </button>
            ) : entries ? (
              '当たるまちは、まだ収録していません'
            ) : (
              '読み込んでいます…'
            )}
          </CommandEmpty>
          {(entries ?? []).map((e) => (
            <CommandItem key={e.code} value={e.code} onSelect={() => pick(e)}>
              <Emblem code={e.code} name={e.name} className="size-8 rounded-lg p-1" />
              {e.name}
              <span className="text-xs text-muted-foreground">{e.kind === '都道府県' ? '都道府県' : e.prefecture}</span>
            </CommandItem>
          ))}
          {hasMore ? <MoreDots key={moreKey} onVisible={more} /> : null}
        </CommandList>
      </Command>
  )
}
