import * as React from 'react'
import { ArrowSquareOutIcon, ChatIcon, GithubLogoIcon, ListIcon, MagnifyingGlassIcon, XLogoIcon } from '@phosphor-icons/react'
import { useRouter } from '@void/react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { Link } from './link'
import { Logo } from './brand'
import { FEEDBACK } from './feedback'
import { FISCAL, GITHUB, PLATFORM, X } from './links'
import { ThemeChoices, ThemeMenu } from './theme-menu'
import { TownPalette } from './town-palette'
import { onPageScroll, pageScroller, pageScrollY } from './page-scroll'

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
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring md:h-9 md:w-full md:max-w-56 md:min-w-0 md:shrink md:justify-start md:border md:border-input md:bg-background md:px-4"
      >
        <MagnifyingGlassIcon className="size-5 shrink-0 md:size-4" aria-hidden="true" />
        <span className="hidden min-w-0 flex-1 truncate text-left md:inline">まちを検索</span>
        <kbd className="hidden shrink-0 font-sans text-xs md:inline">⌘K</kbd>
      </button>
      <TownPalette open={open} onOpenChange={setOpen} />
    </>
  )
}

const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' } as const

const ACTIONS = [
  { href: FEEDBACK, label: 'フィードバック', Icon: ChatIcon },
  { href: X, label: 'X', Icon: XLogoIcon },
  { href: GITHUB, label: 'GitHub', Icon: GithubLogoIcon },
] as const

type Place = 'entrance' | 'fiscal' | 'none'
const placeOf = (path: string): Place => (path === '/' ? 'entrance' : path === '/404' || path === '/reset' ? 'none' : 'fiscal')

function WideNav({ path, place }: { path: string; place: Place }) {
  const inFiscal = place === 'fiscal'
  return (
    <nav aria-label="風土記" className="hidden shrink-0 items-center md:flex">
      <Separator orientation="vertical" className="me-1 data-vertical:h-5 data-vertical:self-center" />
      <Button
        variant="ghost"
        size="lg"
        nativeButton={false}
        render={<Link href={FISCAL.path} aria-current={path === FISCAL.path ? 'page' : inFiscal ? 'true' : undefined} />}
        className={inFiscal ? undefined : 'text-muted-foreground'}
      >
        {FISCAL.name}
      </Button>
      <Button variant="ghost" size="lg" nativeButton={false} render={<a href={PLATFORM} />} className="text-muted-foreground">
        プラットフォーム
      </Button>
    </nav>
  )
}

export function SiteActions() {
  return (
    <>
      {ACTIONS.map(({ href, label, Icon }) => (
        <Button key={label} variant="ghost" size="icon-lg" nativeButton={false} render={<a href={href} aria-label={label} title={label} {...EXTERNAL} />} className="text-muted-foreground">
          <Icon className="size-5" aria-hidden="true" />
        </Button>
      ))}
      <ThemeMenu />
    </>
  )
}

function NarrowMenu({ path }: { path: string }) {
  const item = 'min-h-11 gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-lg" aria-label="メニュー" className="size-11 shrink-0 text-muted-foreground md:hidden" />}>
        <ListIcon className="size-5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link href={FISCAL.path} aria-current={path === FISCAL.path ? 'page' : undefined} />} className={item}>
            {FISCAL.name}
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={PLATFORM} />} className={item}>
            プラットフォーム
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {ACTIONS.map(({ href, label, Icon }) => (
            <DropdownMenuItem key={label} render={<a href={href} {...EXTERNAL} />} className={item}>
              <Icon />
              {label}
              <ArrowSquareOutIcon className="ms-auto" aria-hidden="true" />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <ThemeChoices />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function SiteHeader() {
  const { hidden, setHidden } = useHideOnScroll()
  const { path } = useRouter()
  const place = placeOf(path)
  const entrance = place === 'entrance'
  return (
    <header
      data-hidden={(!entrance && hidden) || undefined}
      onFocus={() => setHidden(false)}
      className="site-header glass sticky top-0 z-30 pt-[env(safe-area-inset-top)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none data-hidden:-translate-y-full"
    >
      <div className="mx-auto flex h-14 max-w-[1120px] items-center gap-3 px-4">
        <Link href="/" aria-label="風土記 ホーム" className="flex h-11 shrink-0 items-center">
          <Logo className="block h-7 w-auto text-primary" />
        </Link>
        <WideNav path={path} place={place} />
        {place === 'fiscal' ? (
          <Link href={FISCAL.path} className="flex h-11 min-w-0 items-center gap-3 text-sm font-medium text-foreground no-underline md:hidden">
            <Separator orientation="vertical" className="data-vertical:h-5 data-vertical:self-center" />
            <span className="truncate">{FISCAL.name}</span>
          </Link>
        ) : null}
        <div className="-me-2 flex min-w-0 flex-1 items-center justify-end gap-1">
          {entrance ? (
            <Button size="lg" nativeButton={false} render={<a href={PLATFORM} />} className="h-11 rounded-full px-4 md:me-2 md:h-9">
              はじめる
            </Button>
          ) : (
            <>
              <TownSearch />
              <div className="hidden shrink-0 items-center gap-1 md:flex">
                <SiteActions />
              </div>
            </>
          )}
          <NarrowMenu path={path} />
        </div>
      </div>
      <Separator />
    </header>
  )
}
