import * as React from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { Combobox, ComboboxCollection, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox'
import { MoreDots } from '@/components/more-dots'
import { InputGroupAddon } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'
import { RequestTown } from '../nav/request-town'
import type { MapEntry } from '../jurisdiction/index-table'
import { useTownSearch } from './towns'

const emblem = (code: string) => `/jurisdictions/${code}/emblem.svg`

export function Emblem({ code, name, className = 'size-10' }: { code: string; name: string; className?: string }) {
  const [failed, setFailed] = React.useState(false)
  return (
    <span className={cn('grid shrink-0 place-items-center rounded-xl border bg-emblem p-2', className)}>
      {failed ? <span className="text-sm text-foreground">{name[0]}</span> : <img src={emblem(code)} alt="" loading="lazy" className="size-full min-h-0 min-w-0 object-contain" onError={() => setFailed(true)} />}
    </span>
  )
}

export function Picker({ onPick, placeholder, plain }: { onPick: (e: MapEntry) => void; placeholder: string; plain?: boolean }) {
  const [open, setOpen] = React.useState(false)
  const [inputText, setInputText] = React.useState('')
  const [typedText, setTypedText] = React.useState('')
  const { entries, entriesQuery, hasMore, more, moreKey } = useTownSearch(open, inputText)
  const [unmatchedTypedText, setUnmatchedTypedText] = React.useState<string | null>(null)
  if (entriesQuery === typedText && typedText.trim() !== '' && entries?.length === 0 && unmatchedTypedText !== typedText) setUnmatchedTypedText(typedText)
  const noMatch = typedText.trim() !== '' && unmatchedTypedText === typedText
  const anchor = React.useRef<HTMLDivElement>(null)
  return (
    <>
    <Combobox autoHighlight open={open} onOpenChange={setOpen} items={entries ?? []} filter={null} onInputValueChange={(v, d) => (setInputText(v), d.reason === 'input-change' && setTypedText(v))} itemToStringLabel={(e: MapEntry) => e.name} value={null} onValueChange={(e) => e && onPick(e as MapEntry)}>
      <div ref={anchor}>
      {/* oxlint-disable-next-line design/color-opacity */}
      <ComboboxInput showTrigger={false} aria-label="自治体名で探す" placeholder={placeholder} className={cn('h-12 rounded-full px-2 text-sm has-[[data-slot=input-group-control]:focus-visible]:ring-ring/15', plain ? 'border-border bg-background [&_input]:placeholder:text-muted-foreground [&_svg]:text-muted-foreground' : 'border-0 bg-brand-fill text-brand-fill-foreground shadow-[var(--shadow-pill)] dark:bg-brand-fill dark:shadow-none [&_input]:placeholder:text-brand-fill-muted [&_svg]:text-brand-fill-muted')}>
        <InputGroupAddon>
          <MagnifyingGlassIcon className="size-5" />
        </InputGroupAddon>
      </ComboboxInput>
      </div>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>{entries === null ? '読み込めませんでした' : entries ? '当たる自治体は、まだ収録していません' : '読み込んでいます…'}</ComboboxEmpty>
        <ComboboxList>
          <ComboboxCollection>
            {(e: MapEntry) => (
              <ComboboxItem key={e.code} value={e}>
                <Emblem code={e.code} name={e.name} className="size-8 rounded-lg p-1" />
                {e.name}
                <small className="text-xs text-muted-foreground">{e.kind === '都道府県' ? '都道府県' : e.prefecture}</small>
              </ComboboxItem>
            )}
          </ComboboxCollection>
          {hasMore ? <MoreDots key={moreKey} onVisible={more} /> : null}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
    {noMatch ? <RequestTown className="mt-2 text-sm" /> : null}
    </>
  )
}
