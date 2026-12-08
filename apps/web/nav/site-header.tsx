// 全頁の上に置くヘッダー。ロゴ・まちを探す・API・フィードバック・X・GitHub・テーマだけを1本に並べる（2026-11-25 yuito「sidenav を header に」）。
// pages/layout.tsx が置き、頁の間を移っても描き直さない。下へ読み進めている間は上へ隠し、上へ戻したら出す。
// ロゴはホームへ。住んでいるまちを選んだ人のホームはそのまちの頁なので（2026-11-19 yuito「ホームイコール登録した町」）、ロゴはそのまちの頁を直接指し、「私のまち」への戻り口になる
import * as React from 'react'
import { CircleHalfIcon, ListIcon, DesktopIcon, GithubLogoIcon, MagnifyingGlassIcon, MoonIcon, PlugIcon, SunIcon, XLogoIcon, ChatIcon } from '@phosphor-icons/react'
import { useRouter } from '@void/react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { Link } from './link'
import { Logo } from './brand'
import { FEEDBACK } from './feedback'
import { applyTheme, currentTheme, DEFAULT_THEME, type Theme } from './theme'
import { TownPalette } from './town-palette'
import { onPageScroll, pageScroller, pageScrollY } from './page-scroll'
import { useMyTown } from '../home/towns'

/** fudoki API プラットフォームの home（pages/api.tsx）。MCP・REST の入口はここに寄せる */
const API = '/api'
const GITHUB = 'https://github.com/fudoki-hensansitu/fudoki'
/** 風土記の X アカウント。空にすると出さない */
const X = 'https://x.com/fudokijp'

const THEME_OPTIONS: { value: Theme; label: string; icon: React.ReactNode }[] = [
  { value: 'system', label: '端末に合わせる', icon: <DesktopIcon /> },
  { value: 'light', label: 'ライト', icon: <SunIcon /> },
  { value: 'dark', label: 'ダーク', icon: <MoonIcon /> },
]

const ThemeChoices = ({ theme, onPick }: { theme: Theme; onPick: (t: Theme) => void }) => (
  <DropdownMenuRadioGroup value={theme} onValueChange={(v) => onPick(v as Theme)}>
    {THEME_OPTIONS.map((o) => (
      <DropdownMenuRadioItem key={o.value} value={o.value} className="gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground">
        {o.icon}
        {o.label}
      </DropdownMenuRadioItem>
    ))}
  </DropdownMenuRadioGroup>
)

/** サーバーはテーマを知らない（HTML を誰にでも同じにする）。選択肢の印は hydrate の後に <head> の script が付けた印から読む */
function useTheme() {
  const [theme, setTheme] = React.useState<Theme>(DEFAULT_THEME)
  React.useEffect(() => setTheme(currentTheme()), [])
  const pick = (t: Theme) => {
    setTheme(t)
    applyTheme(t)
  }
  return [theme, pick] as const
}

/** 下へ読み進めている間は隠し、上へ戻したら出す。隠れている間は html に data-header-hidden を付け、頁の中で上に貼り付く帯が --site-header で上へ詰める。
 * 会話を横に開いて本文が自分でスクロールしている間（data-side-panel）は、ヘッダーは本文の外にあるので隠さない。
 * 区切りの線は頁の頭でも常に出す（2026-11-30 yuito） */
function useHideOnScroll() {
  const [hidden, setHidden] = React.useState(false)
  const { path } = useRouter()
  React.useEffect(() => setHidden(false), [path])
  React.useEffect(() => {
    let last = pageScrollY()
    const onScroll = () => {
      const y = pageScrollY()
      const d = y - last
      if (Math.abs(d) < 6) return
      setHidden(!pageScroller() && d > 0 && y > 56)
      last = y
    }
    return onPageScroll(onScroll)
  }, [])
  React.useEffect(() => {
    document.documentElement.toggleAttribute('data-header-hidden', hidden)
  }, [hidden])
  return { hidden, setHidden }
}

/** まちを探す。ヘッダーの中でいちばんよく使う所なので、ほかの項目と違って検索欄の形（薄い灰色の地の角丸）にし、右に縦の線を引いて分ける（2026-12-04 yuito「searchだけもうちょい目立たせてほしい」）。
 * 欄の形をしたボタンで、押すか ⌘K で候補のパレット（TownPalette）を開く。狭い画面はロゴとメニューの間の幅いっぱいに伸ばす */
function TownSearch() {
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="まちを探す"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        className="flex h-11 w-full max-w-56 min-w-0 cursor-pointer items-center gap-2 rounded-full bg-muted px-4 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring md:h-9"
      >
        <MagnifyingGlassIcon className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">まちを検索</span>
        <kbd className="hidden shrink-0 font-sans text-xs md:inline">⌘K</kbd>
      </button>
      <TownPalette open={open} onOpenChange={setOpen} />
    </>
  )
}

const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' } as const

/** 広い画面の右側。API とフィードバックは文字で、X・GitHub・テーマは icon で並べる */
function WideActions({ theme, onPick }: { theme: Theme; onPick: (t: Theme) => void }) {
  return (
    <div className="hidden items-center gap-1 md:flex">
      <Separator orientation="vertical" className="mx-2 data-vertical:h-5 data-vertical:self-center" />
      <Button variant="ghost" size="lg" nativeButton={false} render={<Link href={API} />} className="text-muted-foreground">
        <PlugIcon aria-hidden="true" />
        API
      </Button>
      <Button variant="ghost" size="lg" nativeButton={false} render={<a href={FEEDBACK} {...EXTERNAL} />} className="text-muted-foreground">
        <ChatIcon aria-hidden="true" />
        フィードバック
      </Button>
      {X ? (
        <Button variant="ghost" size="icon-lg" nativeButton={false} render={<a href={X} aria-label="X" {...EXTERNAL} />} className="text-muted-foreground">
          <XLogoIcon className="size-5" aria-hidden="true" />
        </Button>
      ) : null}
      <Button variant="ghost" size="icon-lg" nativeButton={false} render={<a href={GITHUB} aria-label="GitHub" {...EXTERNAL} />} className="text-muted-foreground">
        <GithubLogoIcon className="size-5" aria-hidden="true" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-lg" aria-label="テーマ" className="text-muted-foreground" />}>
          <CircleHalfIcon className="size-5" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuGroup>
            <DropdownMenuLabel>テーマ</DropdownMenuLabel>
          </DropdownMenuGroup>
          <ThemeChoices theme={theme} onPick={onPick} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** 狭い画面は、検索欄の幅を残すため、テーマ・API・フィードバック・X・GitHub を1つのメニューにまとめる */
function NarrowMenu({ theme, onPick }: { theme: Theme; onPick: (t: Theme) => void }) {
  const links = [
    { href: API, label: 'API', icon: <PlugIcon />, internal: true },
    { href: FEEDBACK, label: 'フィードバック', icon: <ChatIcon /> },
    ...(X ? [{ href: X, label: 'X', icon: <XLogoIcon /> }] : []),
    { href: GITHUB, label: 'GitHub', icon: <GithubLogoIcon /> },
  ]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-lg" aria-label="メニュー" className="size-11 shrink-0 text-muted-foreground md:hidden" />}>
        <ListIcon className="size-5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>テーマ</DropdownMenuLabel>
        </DropdownMenuGroup>
        <ThemeChoices theme={theme} onPick={onPick} />
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {links.map((l) => (
            <DropdownMenuItem key={l.label} render={'internal' in l ? <Link href={l.href} /> : <a href={l.href} {...EXTERNAL} />} className="gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground">
              {l.icon}
              {l.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function SiteHeader() {
  const { hidden, setHidden } = useHideOnScroll()
  const [theme, pickTheme] = useTheme()
  // 初めの描画はサーバーもブラウザも town=null なので、hydrate はずれない
  const { town } = useMyTown()
  return (
    <header
      data-hidden={hidden || undefined}
      // 隠れている間も link は tab 順に残るので、focus が入ったら出す
      onFocus={() => setHidden(false)}
      className="site-header glass sticky top-0 z-30 pt-[env(safe-area-inset-top)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none data-hidden:-translate-y-full"
    >
      {/* 狭い画面で指で押す所（検索・メニュー）は 44px にする（Apple HIG の最小の押せる大きさ）。
          左右の端は自治体の頁の本文と帯（max-w-[1120px] px-4）と同じ縦の線にそろえる（2026-12-04 yuito「headerと予算のところの縦のlineがズレている」）。
          右の icon は帯の戻る矢印（-ml-2）と同じく、押せる枠でなく絵の端を線に合わせる（-me-2） */}
      <div className="mx-auto flex h-14 max-w-[1120px] items-center gap-3 px-4">
        <Link href={town ? town.path : '/'} aria-label="風土記 ホーム" className="flex h-11 shrink-0 items-center">
          {/* 色は svg に付ける（a { color: inherit } に負けて黒くならないように） */}
          <Logo className="block h-7 w-auto text-primary" />
        </Link>
        <div className="-me-2 flex min-w-0 flex-1 items-center justify-end gap-1">
          <TownSearch />
          <WideActions theme={theme} onPick={pickTheme} />
          <NarrowMenu theme={theme} onPick={pickTheme} />
        </div>
      </div>
      {/* 区切りの線は本文がヘッダーの下に潜ったときだけ出す */}
      <Separator />
    </header>
  )
}
