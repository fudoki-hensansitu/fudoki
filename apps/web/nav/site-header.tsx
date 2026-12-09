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

import { DOCS, START } from './links'
const MCP = `${DOCS}/mcp`
const GITHUB = 'https://github.com/fudoki-hensansitu/fudoki'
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

function useTheme() {
  const [theme, setTheme] = React.useState<Theme>(DEFAULT_THEME)
  React.useEffect(() => setTheme(currentTheme()), [])
  const pick = (t: Theme) => {
    setTheme(t)
    applyTheme(t)
  }
  return [theme, pick] as const
}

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
        className="flex h-11 w-full max-w-56 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-input bg-background px-4 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring md:h-9"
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

function WideActions({ theme, onPick, home }: { theme: Theme; onPick: (t: Theme) => void; home: boolean }) {
  return (
    <div className="hidden items-center gap-1 md:flex">
      {home ? null : (
        <>
          <Separator orientation="vertical" className="mx-2 data-vertical:h-5 data-vertical:self-center" />
          <Button variant="ghost" size="lg" nativeButton={false} render={<a href={MCP} {...EXTERNAL} />} className="text-muted-foreground">
            <PlugIcon aria-hidden="true" />
            MCP
          </Button>
        </>
      )}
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

function NarrowMenu({ theme, onPick, home }: { theme: Theme; onPick: (t: Theme) => void; home: boolean }) {
  const links = [
    ...(home ? [] : [{ href: MCP, label: 'MCP', icon: <PlugIcon /> }]),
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
            <DropdownMenuItem key={l.label} render={<a href={l.href} {...EXTERNAL} />} className="gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground">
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
  const { town } = useMyTown()
  const { path } = useRouter()
  const home = path === '/api'
  return (
    <header
      data-hidden={(!home && hidden) || undefined}
      onFocus={() => setHidden(false)}
      className="site-header glass sticky top-0 z-30 pt-[env(safe-area-inset-top)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none data-hidden:-translate-y-full"
    >
      <div className="mx-auto flex h-14 max-w-[1120px] items-center gap-3 px-4">
        <Link href={town ? town.path : '/'} aria-label="風土記 ホーム" className="flex h-11 shrink-0 items-center">
          <Logo className="block h-7 w-auto text-primary" />
        </Link>
        <div className="-me-2 flex min-w-0 flex-1 items-center justify-end gap-1">
          {home ? null : <TownSearch />}
          <WideActions theme={theme} onPick={pickTheme} home={home} />
          {home ? (
            <Button size="lg" nativeButton={false} render={<a href={START} />} className="ms-2 rounded-full px-4">
              はじめる
            </Button>
          ) : null}
          <NarrowMenu theme={theme} onPick={pickTheme} home={home} />
        </div>
      </div>
      <Separator />
    </header>
  )
}
