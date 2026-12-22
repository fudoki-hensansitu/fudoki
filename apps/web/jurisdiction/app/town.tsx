import * as React from 'react'
import { useRouter } from '@void/react'
import { CaretDownIcon, CaretLeftIcon, MapPinAreaIcon, MapTrifoldIcon } from '@phosphor-icons/react'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList } from '@/components/ui/breadcrumb'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Title } from '@/components/ui/title'
import { toggleVariants } from '@/components/ui/toggle'
import { cn } from '@/lib/utils'
import { Link } from '../../nav/link'
import { RequestTown } from '../../nav/request-town'
import { rememberJurisdiction } from '../../home/recent'
import { BackTitle } from '../back-title'
import { YearPicker } from '../year-picker'
import { useDock } from '../dock'
import { reiwa, yearName, type PageData } from '../types'
import type { Snapshot } from './data'
import { resourcesOf } from './resource'
import '../jurisdiction.css'
import './app.css'

export const filterTrigger = cn(toggleVariants({ variant: 'chip', size: 'chip' }))

export type YearSwitch = { years: number[]; current: number; hrefOf: (y: number) => string }

export function useMove() {
  const router = useRouter()
  return (href: string, { push = false } = {}) => void router.visit(href, { replace: !push, preserveState: true, preserveScroll: true })
}

export function useTown(data: Pick<PageData, 'code' | 'name' | 'path'>, snapshot?: Snapshot) {
  const [res] = React.useState(() => resourcesOf(data.code))
  for (const [k, page] of Object.entries(snapshot?.lists ?? {})) if (!res.peek(k)) res.set(k, page)
  React.useEffect(() => rememberJurisdiction({ code: data.code, name: data.name, path: data.path }), [data.code, data.name, data.path])
  return res
}

export function TownFrame({ data, title, year, actions, children }: { data: Pick<PageData, 'name' | 'path'>; title?: React.ReactNode; year?: YearSwitch; actions?: React.ReactNode; children: React.ReactNode }) {
  const move = useMove()
  const pick = (y: number) => {
    if (year && y !== year.current) move(year.hrefOf(y))
  }
  return (
    <div id="j-app" className="@container">
      <div className="mx-auto max-w-[1120px] px-4 pb-48">
        <div className="sticky top-(--site-header) z-20 transition-[top] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none mx-[calc(50%-50cqw)] px-[calc(50cqw-50%)] glass">
          <Separator className="absolute inset-x-0 bottom-0 data-horizontal:w-auto" />
          <div className={cn('relative z-10 flex min-w-0 items-center', actions ? 'h-14' : 'h-[52px]')}>
            {title !== undefined ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <BackTitle href={data.path} town={data.name} title={title} />
                {year ? (
                  <div className="ms-auto shrink-0">
                    <div className="md:hidden"><YearMenu years={year.years} current={year.current} onChange={pick} /></div>
                    <div className="max-md:hidden"><YearPicker years={year.years} current={year.current} onChange={pick} hrefOf={year.hrefOf} /></div>
                  </div>
                ) : null}
                {actions ? <div className="ms-auto flex shrink-0 items-center gap-2 md:gap-3">{actions}</div> : null}
              </div>
            ) : (
              <Breadcrumb className="min-w-0">
                <BreadcrumbList className="flex-nowrap text-sm sm:text-base">
                  <BreadcrumbItem className="shrink-0">
                    <BreadcrumbLink render={<Link href={data.path} />} className="inline-flex items-center gap-1"><CaretLeftIcon className="size-4 shrink-0" aria-hidden="true" />{data.name}</BreadcrumbLink>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            )}
          </div>
        </div>
        {title !== undefined ? children : <p className="pt-6 text-sm text-muted-foreground">データを読み込めませんでした。頁を読み込み直してください。</p>}
      </div>
    </div>
  )
}

export function YearMenu({ years, current, onChange, label = yearName(current) }: { years: number[]; current: number; onChange: (y: number) => void; label?: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger data-on className={filterTrigger}>
        {label}
        <CaretDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        <DropdownMenuRadioGroup value={String(current)} onValueChange={(v) => onChange(Number(v))}>
          {years.map((y) => (
            <DropdownMenuRadioItem key={y} value={String(y)}>{yearName(y)}（{reiwa(y).replace(/年度$/, '')}）</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const IconBox = ({ children }: { children: React.ReactNode }) => <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-card text-muted-foreground [&_svg]:size-4">{children}</span>

export function Elsewhere({ data }: { data: Pick<PageData, 'prefecture' | 'prefecturePath' | 'prefectureLogo' | 'neighbors'> }) {
  const places = [
    ...(data.prefecturePath ? [{ href: data.prefecturePath, name: data.prefecture, icon: data.prefectureLogo ? <img src={data.prefectureLogo} alt="" className="size-full object-contain p-1" /> : <MapTrifoldIcon /> }] : []),
    ...data.neighbors.map((n) => ({ href: n.path, name: n.name, icon: n.logo ? <img src={n.logo} alt="" className="size-full object-contain p-1" /> : <MapPinAreaIcon /> })),
  ]
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <Title size="h3" as="h2">ほかの自治体を見る</Title>
      </div>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {places.map((x) => (
          <Link key={x.href} href={x.href} className="flex items-center gap-3 px-3 py-3 text-base text-foreground no-underline transition-colors hover:bg-card">
            <IconBox>{x.icon}</IconBox>
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}

export function EmptyTown({ entry, neighbors }: { entry: { name: string }; neighbors: PageData['neighbors'] }) {
  useDock(null)
  return (
    <main className="j-static">
      <Title size="h1">{entry.name}</Title>
      <p>この自治体の決算は、風土記にまだ収録されていません。</p>
      {neighbors.length ? (
        <>
          <Title size="h2" className="mt-8">同じ都道府県で収録している自治体</Title>
          <p>
            {neighbors.map((n, i) => (
              <span key={n.code}>
                {i ? '・' : ''}
                <Link href={n.path}>{n.name}</Link>
              </span>
            ))}
          </p>
        </>
      ) : null}
      <p>
        <RequestTown />
      </p>
      <p>
        <Link href="/">ホームでほかのまちを探す</Link>
      </p>
    </main>
  )
}

const RELOAD_MAX_MS = 30_000

export function Reload() {
  const router = useRouter()
  const [wait, setWait] = React.useState(1000)
  React.useEffect(() => {
    const timer = setTimeout(() => void router.refresh({ preserveState: true, preserveScroll: true }).catch(() => {}).finally(() => setWait((w) => Math.min(w * 2, RELOAD_MAX_MS))), wait)
    return () => clearTimeout(timer)
  }, [router, wait])
  return (
    <div className="mx-auto flex max-w-[1120px] flex-col gap-3 px-4 py-7" aria-busy="true" aria-label="読み込み中">
      <Skeleton className="h-[108px] rounded-2xl" />
      <Skeleton className="h-12 rounded-lg" />
      <Skeleton className="h-28 rounded-2xl" />
      <Skeleton className="h-48 rounded-2xl" />
    </div>
  )
}

export function useMedia(query: string) {
  const [on, setOn] = React.useState(false)
  React.useEffect(() => {
    const m = matchMedia(query)
    const f = () => setOn(m.matches)
    f()
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [query])
  return on
}
