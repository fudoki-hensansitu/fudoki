import * as React from 'react'
import { ChatsCircleIcon, MagnifyingGlassIcon, NavigationArrowIcon, SparkleIcon, WalletIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { Mark } from '../nav/brand'
import { Picker as TownPicker } from './town-picker'
import { TownPalette } from '../nav/town-palette'
import { LocateError, locateMunicipality } from './locate'
import { townOf } from './towns'
import { withCheckDigit } from '../jurisdiction/code'
import type { MapEntry } from '../jurisdiction/index-table'
import './onboarding.css'
import { Title } from '@/components/ui/title'

type Locate = { busy?: boolean; error?: string; denied?: boolean; hit?: MapEntry }

export function AskTown({ townListLoaded, onPick }: { townListLoaded: boolean; onPick: (e: MapEntry) => void }) {
  const [loc, setLoc] = React.useState<Locate | null>(null)
  const locate = async () => {
    setLoc({ busy: true })
    try {
      const muni = await locateMunicipality()
      const hit = await townOf(withCheckDigit(muni))
      setLoc(hit ? { hit } : hit === undefined ? { error: '現在地のまちは、まだ収録していません' } : { error: '現在地のまちを調べられませんでした' })
    } catch (e) {
      setLoc(e instanceof LocateError ? { error: e.message, denied: e.denied } : { error: '現在地を取得できませんでした' })
    }
  }
  return (
    <div className={'ob-rise rounded-[24px] bg-brand p-5 text-brand-foreground sm:p-7'}>
      {townListLoaded ? (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <TownPicker onPick={onPick} placeholder="住んでいるまちの名前（例：品川区）" />
            </div>
            <button
              type="button"
              onClick={() => void locate()}
              className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full border border-brand-foreground px-5 text-sm font-medium text-brand-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-brand-fill hover:text-brand-fill-foreground active:scale-[0.97] motion-reduce:transition-none"
            >
              <NavigationArrowIcon className="size-4" />
              現在地から選ぶ
            </button>
          </div>
          {loc ? (
            <div className={cn('ob-swap mt-3', !loc.error && 'text-brand-fill-foreground')}>
              <LocateResult loc={loc} onPick={onPick} onRetry={() => void locate()} onClose={() => setLoc(null)} />
            </div>
          ) : (
            <p className="mt-3 text-xs opacity-75">{LOCATION_NOTE}</p>
          )}
        </>
      ) : (
        <p className="text-sm opacity-80">今は自治体の一覧を読み込めません。少し時間をおいて開き直してください。</p>
      )}
    </div>
  )
}

const LOCATION_NOTE = '位置情報は保存されません'

function LocateResult({ loc, onPick, onRetry, onClose }: { loc: Locate; onPick: (e: MapEntry) => void; onRetry: () => void; onClose: () => void }) {
  if (loc.busy)
    return (
      <div role="status" className="flex items-center gap-3 rounded-2xl bg-brand-fill px-4 py-4 shadow-[var(--shadow-pill)] dark:shadow-none text-sm">
        <span className="ob-ping relative grid size-9 place-items-center rounded-full bg-secondary text-primary">
          <NavigationArrowIcon className="size-[18px]" />
        </span>
        <span className="flex flex-col gap-1">
          現在地のまちを調べています…
          <span className="text-xs text-brand-fill-muted">{LOCATION_NOTE}</span>
        </span>
      </div>
    )
  if (loc.hit)
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-brand-fill px-4 py-4 shadow-[var(--shadow-pill)] dark:shadow-none">
        <span className="min-w-0 flex-1 text-sm">
          現在地は <b className="text-base">{loc.hit.name}</b> です
        </span>
        <button type="button" onClick={() => onPick(loc.hit!)} className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none">
          このまちを選ぶ
        </button>
      </div>
    )
  return (
    <div role="status" className="flex items-start gap-2 text-sm leading-relaxed">
      <WarningCircleIcon className="mt-1 size-4 shrink-0 opacity-80" />
      <p className="min-w-0 flex-1">
        <span className="font-medium">{loc.error}。</span>
        {loc.denied ? 'アドレスバーの鍵のアイコンから位置情報を許可するか、自治体名で探してください。' : '自治体名でも探せます。'}
        <button type="button" onClick={onRetry} className="ml-2 underline underline-offset-2 opacity-90 hover:opacity-100">
          もう一度
        </button>
      </p>
      <button type="button" onClick={onClose} aria-label="閉じる" className="-m-1 shrink-0 p-1 opacity-70 hover:opacity-100">
        <XIcon className="size-4" />
      </button>
    </div>
  )
}

export function OtherTowns({ className }: { className?: string }) {
  const [open, setOpen] = React.useState(false)
  return (
    <div className={cn('ob-rise', className)}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-12 w-full items-center gap-3 rounded-full border border-border bg-background px-4 text-left text-sm text-muted-foreground transition-colors hover:bg-card"
      >
        <MagnifyingGlassIcon className="size-5 shrink-0" aria-hidden="true" />
        他のまちを探す
      </button>
      <TownPalette open={open} onOpenChange={setOpen} />
    </div>
  )
}

const KNOWS = [
  { icon: ChatsCircleIcon, text: '議会で何が話されているか' },
  { icon: SparkleIcon, text: '今年なにを始めるか' },
  { icon: WalletIcon, text: '何にいくら使うか' },
] as const

export function Intro({ mode }: { mode: 'full' | 'hidden' }) {
  const title = '役所の分厚い資料、読んでおきました。'
  const shown = mode !== 'hidden'
  return (
    <header className={shown ? 'ob-rise mb-7 sm:mb-8' : 'sr-only'}>
      <div className="flex items-center gap-3 sm:gap-4">
        {shown ? <Mark className="size-9 shrink-0 text-primary sm:size-11" /> : null}
        <Title size="h1">{title}</Title>
      </div>
      <p className="mt-4 text-base leading-relaxed text-muted-foreground">
        風土記は、まちの営みの記録です。自分のまちで、いま何が決まり、何が動いているのか。予算・事業・議会の論点を、出典まで辿れる形で読めます。
      </p>
      <ul className="mt-4 flex flex-wrap gap-2" aria-label="まちを選ぶと分かること">
        {KNOWS.map(({ icon: Icon, text }) => (
          <li key={text} className="inline-flex items-center gap-2 rounded-full bg-card px-3 py-1 text-sm">
            <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            {text}
          </li>
        ))}
      </ul>
    </header>
  )
}
