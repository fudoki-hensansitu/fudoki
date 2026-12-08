import * as React from 'react'
import { useNavigation, useRouter } from '@void/react'
import {
  CaretLeftIcon,
  ChatsCircleIcon,
  ArrowRightIcon,
  ArrowSquareOutIcon,
  BankIcon,
  BasketballIcon,
  CalendarBlankIcon,
  CaretDownIcon,
  CaretRightIcon,
  DotsThreeCircleIcon,
  FileDashedIcon,
  ArrowsSplitIcon,
  TableIcon,
  FirstAidKitIcon,
  GlobeIcon,
  HandHeartIcon,
  HouseLineIcon,
  LeafIcon,
  ListBulletsIcon,
  ListDashesIcon,
  MagnifyingGlassIcon,
  ReceiptIcon,
  MapPinIcon,
  ShieldCheckIcon,
  ArrowDownIcon,
  PiggyBankIcon,
  MapTrifoldIcon,
  MapPinAreaIcon,
  StorefrontIcon,
  StudentIcon,
  UsersIcon,
  WalletIcon,
  type Icon,
} from '@phosphor-icons/react'
import { MoreDots } from '@/components/more-dots'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table'
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { RequestTown } from '../../nav/request-town'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { toggleVariants } from '@/components/ui/toggle'
import { cn } from '@/lib/utils'
import { Link } from '../../nav/link'
import { CutIcon, DoneIcon, FixIcon, JoinIcon, KeepIcon, LawIcon, MaybeStopIcon, NewIcon, PlanIcon, SizeIcon, StopIcon, UpIcon } from '../fresh-icons'
import { YearPicker } from '../year-picker'
import { BackTitle } from '../back-title'
import { Flow } from '../flow'
import { FlowTable, type FlowQuery } from '../flow-table'
import { COFOG_NAMES } from '@fudoki/fiscal/cofog-master'
import { DOMAIN_FRAMES, OTHER_FRAME, frameOf } from '../domains'
import { rememberJurisdiction } from '../../home/recent'
import { Hint } from '@/components/hint'
import { AskDock, type AskHandle, type PresetAnswer } from '../ask-dock'
import { scrollPageTo } from '../../nav/page-scroll'
import { appPageYears, formatAsOf, formatPeople, reiwa, yearName, type Drill, type Moku, type MokuBreakdowns, type PageData, type PageFlow, type YearTotal, TAB_SLUGS, FINANCE_SLUG, hasDocument, type PageTab } from '../types'
import { AssistantPanel } from '../assistant-panel'
import { Chip } from '../chip'
import { MyTownBadge } from '../my-town-badge'
import type { Question, QuestionFeed } from '../questions/types'
import { Title, titleVariants } from '@/components/ui/title'
import { yearView, type AccountTotal, type Proj, type Snapshot, type YearView } from './data'
import { fieldSubjects, listKey, listPage, projectLatest, projectLinks, type ListPage, type ListQuery, type ProjectFull } from './api'
import { ClientSuspense, FAILED, Resources, type Loaded } from './resource'
import { Amt, yenParts } from './amount'
import { FinanceSections } from './finance'
import { IncomeFlow } from './income-flow'
import { setsuGroups, type SetsuGroup } from '../setsu-groups'
import { MoneyDetail, type MoneyDetailKey } from './money-detail'
import './app.css'

const FIELD_ICON: Record<string, Icon> = {
  bosai: ShieldCheckIcon, fukushi: HandHeartIcon, kyoiku: StudentIcon, iryo: FirstAidKitIcon, kurashi: HouseLineIcon,
  sangyo: StorefrontIcon, kankyo: LeafIcon, bunka: BasketballIcon, gyosei: BankIcon, other: DotsThreeCircleIcon,
}
const MARK_ICON: Record<string, (p: { className?: string }) => React.ReactNode> = {
  new: NewIcon, up: UpIcon, keep: KeepIcon, law: LawIcon, plan: PlanIcon, fix: FixIcon, size: SizeIcon, cut: CutIcon, done: DoneIcon, join: JoinIcon, stop: StopIcon, maybe: MaybeStopIcon,
}

const yenText = (y: number) => yenParts(y).join('')
const perHead = (y: number, pop: number) => {
  if (!pop) return ''
  const v = y / pop
  return v >= 1e4 ? `1人 ${(v / 1e4).toFixed(1)}万円` : `1人 ${Math.round(v).toLocaleString('ja-JP')}円`
}
const r = (y: number) => `R${y - 2018}`

type Ctx = { d: Snapshot; page: PageData; years: number[]; v: YearView; res: Resources; openProject: (id: string) => void; go: Go; openField: (id: string) => void; flow?: PageFlow; flowFailed: boolean; pickAccount: (account: string) => void; setsu?: Promise<MokuBreakdowns>; prevFieldSubjects?: Record<string, string[]>; setYear: (y: number) => void; yearHref: (y: number) => string }
const DETAIL_SOURCES = 3
function describeProject(p: Loaded<ProjectFull> | undefined, at?: { year: number; kind: string }): string {
  if (!p || p === FAILED) return ''
  const year = at?.year ?? p.year
  const kind = at?.kind ?? p.kind
  const now = year === undefined ? null : ((kind === 'initial' ? p.y[String(year)]?.b : p.y[String(year)]?.s) ?? null)
  const source = (label: string, x: { id: string; fy: number; origin: string; page: number }, name: string) => `${label}: ${r(x.fy)}「${name}」（origin_id ${x.origin}、${x.page}頁、sheet_id ${x.id}）`
  return [
    `開いている事業: ${p.name}（${[p.path.filter(Boolean).join(' > '), p.dept].filter(Boolean).join('、')}）${now != null && year !== undefined ? `、${r(year)}の${kind === 'initial' ? '当初予算' : '決算'} ${yenText(now)}` : ''}（project_id ${p.id}）`,
    ...p.sheets.map((s) => source(`この事業の評価シート（${r(s.fy)}に行った事業の評価）`, s, s.name)).slice(0, DETAIL_SOURCES),
  ].join('\n')
}

const AppContext = React.createContext<Ctx>(null!)
const useApp = () => React.useContext(AppContext)

function FieldIcon({ id, className }: { id: string; className?: string }) {
  const I = FIELD_ICON[id] ?? DotsThreeCircleIcon
  return <I className={className} aria-hidden="true" />
}
function Mark({ kind, label, className = 'size-6' }: { kind: string; label?: string; className?: string }) {
  const I = MARK_ICON[kind]
  if (!I) return null
  return (
    <span className="flex shrink-0 text-primary" title={label} aria-label={label} role={label ? 'img' : undefined}>
      <I className={className} />
    </span>
  )
}
function SectionHead({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <Title size="h3" as="h2">
        {title}
        {sub ? <span className="ml-2 text-xs font-normal text-muted-foreground">{sub}</span> : null}
      </Title>
      {children ? <div className="flex items-center gap-2">{children}</div> : null}
    </div>
  )
}
const IconBox = ({ children }: { children: React.ReactNode }) => <span className="grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-card text-muted-foreground [&_svg]:size-4">{children}</span>

function Elsewhere() {
  const { page } = useApp()
  const places = [
    ...(page.prefecturePath ? [{ href: page.prefecturePath, name: page.prefecture, icon: page.prefectureLogo ? <img src={page.prefectureLogo} alt="" className="size-full object-contain p-1" /> : <MapTrifoldIcon /> }] : []),
    ...page.neighbors.map((n) => ({ href: n.path, name: n.name, icon: n.logo ? <img src={n.logo} alt="" className="size-full object-contain p-1" /> : <MapPinAreaIcon /> })),
  ]
  return (
    <section>
      <SectionHead title="ほかの自治体を見る" />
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

function Rows({ children }: { children: React.ReactNode[] }) {
  return <div className="flex flex-col">{children.map((c, i) => <React.Fragment key={i}>{i ? <Separator /> : null}{c}</React.Fragment>)}</div>
}
const fieldName = (v: YearView, id: string) => v.fields.find((f) => f.id === id)?.name ?? 'その他'

function Infinite<T>({ items, render, list, step = 30 }: { items: T[]; render?: (t: T, i: number) => React.ReactNode; list?: (rows: T[]) => React.ReactNode; step?: number }) {
  const [n, setN] = React.useState(step)
  return (
    <>
      {list ? list(items.slice(0, n)) : <Rows>{items.slice(0, n).map(render!)}</Rows>}
      {items.length > n ? <MoreDots key={n} onVisible={() => setN((x) => x + step)} /> : null}
    </>
  )
}

function useListPage(q: ListQuery): Loaded<ListPage> {
  const { res } = useApp()
  return React.use(res.get(listKey(q), () => listPage(q)))
}

const RowsSkeleton = ({ n = 5 }: { n?: number }) => (
  <div className="flex flex-col gap-2 py-1" aria-busy="true" aria-label="読み込み中">
    {Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}
  </div>
)
const LoadFailed = () => <p className="px-3 py-4 text-sm text-muted-foreground">読み込めませんでした。少し待ってから開き直してください。</p>

function Paged<T, P extends { rows: T[]; next: string | null }>({ k, first, next, head, render, list }: { k: string; first: () => Promise<P>; next: (token: string) => Promise<P>; head?: (page: P) => React.ReactNode; render?: (t: T, i: number) => React.ReactNode; list?: (rows: T[]) => React.ReactNode }) {
  const { res } = useApp()
  const page = React.use(res.get(k, first))
  const [tries, bump] = React.useReducer((x: number) => x + 1, 0)
  const loading = React.useRef(false)
  if (page === FAILED) return <LoadFailed />
  const more = () => {
    if (loading.current || !page.next) return
    loading.current = true
    next(page.next).then(
      (p) => {
        res.set(k, { ...page, rows: [...page.rows, ...p.rows], next: p.next })
        loading.current = false
        bump()
      },
      () => setTimeout(() => {
        loading.current = false
        bump()
      }, 3000),
    )
  }
  return (
    <>
      {head?.(page)}
      {list ? list(page.rows) : <Rows>{page.rows.map(render!)}</Rows>}
      {page.next ? <MoreDots key={`${page.rows.length}:${tries}`} onVisible={more} /> : null}
    </>
  )
}

function ProjectList({ q, head, render }: { q: ListQuery; head?: (page: ListPage) => React.ReactNode; render?: (p: Proj, i: number) => React.ReactNode }) {
  return <Paged k={listKey(q)} first={() => listPage(q)} next={(t) => listPage(q, t)} head={head} render={render} list={render ? undefined : (rows: Proj[]) => <ProjectTable rows={rows} ended={q.filter === 'ended'} />} />
}

const projectFeatures = tableFeatures({})
const projectColumn = createColumnHelper<typeof projectFeatures, Proj & { rank: number }>()

const projectHref = (base: string, id: string) => `${base}/${TAB_SLUGS.projects}/${encodeURIComponent(id)}`

function ProjectLink({ id, children }: { id: string; children: React.ReactNode }) {
  const { page } = useApp()
  return (
    <a
      href={projectHref(page.path, id)}
      onClick={(e) => (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey ? e.stopPropagation() : e.preventDefault())}
      className="rounded-sm text-left text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      {children}
    </a>
  )
}

function ProjectNameCell({ p }: { p: Proj }) {
  const { v } = useApp()
  const ended = v.isEnded(p)
  return (
    <span className="block [overflow-wrap:anywhere]">
      {p.id.startsWith('moku:') ? <span>{p.name}</span> : <ProjectLink id={p.id}>{p.name}</ProjectLink>}
      {ended || v.isNew(p) ? <span className="ml-2 inline-flex align-middle">{ended ? <Mark kind="stop" label="やめた事業" className="size-5" /> : <Mark kind="new" label="新しく始める事業" className="size-5" />}</span> : null}
    </span>
  )
}
function ProjectFieldCell({ p }: { p: Proj }) {
  const { v } = useApp()
  return <span className="inline-flex items-center gap-2"><FieldIcon id={v.fieldOf(p)} className="size-4 shrink-0 text-muted-foreground" />{fieldName(v, v.fieldOf(p))}</span>
}

function ProjectTable({ rows, ended }: { rows: Proj[]; ended?: boolean }) {
  const { v, openProject } = useApp()
  const by = ended ? v.year - 1 : v.year
  const amount = `${r(by)} ${v.label(by)}`
  const graded = rows.some((p) => 'grade' in p && p.grade)
  const columns = React.useMemo(() => projectColumn.columns([
    projectColumn.accessor('rank', { header: () => <span className="sr-only">順位</span>, cell: (c) => c.getValue(), meta: { className: 'w-8 pr-0 text-right tabular-nums' } }),
    projectColumn.display({ id: 'name', header: '事業名', cell: (c) => <ProjectNameCell p={c.row.original} />, meta: { className: 'whitespace-normal' } }),
    projectColumn.display({ id: 'field', header: '分野', cell: (c) => <ProjectFieldCell p={c.row.original} />, meta: { className: '@max-3xl:hidden w-44' } }),
    projectColumn.accessor('yen', { header: () => <span className="inline-flex items-center gap-1">{amount}<ArrowDownIcon className="size-3.5" aria-label="多い順" /></span>, cell: (c) => (c.getValue() == null ? '—' : yenText(c.getValue()!)), meta: { className: 'w-40 text-right tabular-nums' } }),
    ...(graded ? [projectColumn.accessor('grade', { header: '評価', cell: (c) => c.getValue() ?? '', meta: { className: '@max-3xl:hidden w-16 text-center' } })] : []),
  ]), [amount, graded])
  const data = React.useMemo(() => rows.map((p, i) => ({ ...p, rank: i + 1 })), [rows])
  const table = useTable({ features: projectFeatures, columns, data, getRowId: (p) => p.id })
  const cls = (meta: unknown) => (meta as { className?: string } | undefined)?.className
  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((g) => (
          <TableRow key={g.id} className="hover:bg-transparent">
            {g.headers.map((h) => (
              <TableHead key={h.id} aria-sort={h.column.id === 'yen' ? 'descending' : undefined} className={cn('h-9 font-normal', cls(h.column.columnDef.meta))}>
                {h.isPlaceholder ? null : <table.FlexRender header={h} />}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {!rows.length ? (
          <TableRow className="hover:bg-transparent"><TableCell colSpan={columns.length} className="py-6 text-center">当てはまる事業はありません</TableCell></TableRow>
        ) : null}
        {table.getRowModel().rows.map((row) => {
          const moku = row.original.id.startsWith('moku:')
          return (
            <TableRow key={row.id} onClick={moku ? undefined : () => openProject(row.original.id)} className={moku ? 'hover:bg-transparent' : 'cursor-pointer hover:bg-card'}>
              {row.getAllCells().map((cell) => (
                <TableCell key={cell.id} className={cn('py-3', cls(cell.column.columnDef.meta))}>
                  <table.FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

const COFOG_CODES = Object.values(COFOG_NAMES).flatMap((names) => Object.keys(names))
const cofogOf = (fields: string[]): { cofog?: string[] } => {
  const frames = DOMAIN_FRAMES.filter((f) => fields.includes(f.id))
  const cofog = COFOG_CODES.filter((c) => frames.some((f) => frameOf(c) === f))
  return cofog.length ? { cofog } : {}
}

type TabKey = PageTab
type Go = (t: TabKey, opt?: { filter?: string; field?: string }) => void

function FieldRow({ f, i, max, total, onClick, grow = true }: { f: { name: string; yen: number }; i: number; max: number; total?: number; onClick?: () => void; grow?: boolean }) {
  const { v } = useApp()
  const pct = (f.yen / (total ?? v.total)) * 100
  const Row = onClick ? 'button' : 'div'
  return (
    <Row {...(onClick ? { type: 'button' as const, onClick } : {})} className={cn('grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-lg px-3 py-3 text-left sm:grid-cols-[10rem_minmax(0,1fr)_5.5rem]', onClick && 'transition-colors hover:bg-card')}>
      <span className="col-start-1 row-start-1 min-w-0 text-base font-medium sm:col-start-auto sm:row-start-auto">{f.name}</span>
      <span className="col-span-2 col-start-1 row-start-2 block h-1.5 overflow-hidden rounded-full bg-secondary sm:col-span-1 sm:col-start-auto sm:row-start-auto">
        <span className={cn(grow && 'app-grow', 'block h-full rounded-full bg-primary')} style={{ width: `${Math.max(1, (f.yen / max) * 100)}%`, animationDelay: `${i * 30}ms` }} />
      </span>
      <span className="col-start-2 row-start-1 text-right sm:col-start-auto sm:row-start-auto">
        <span className="block text-base tabular-nums">
          {pct.toFixed(1)}
          <small className="text-xs text-muted-foreground">%</small>
        </span>
        <Amt yen={f.yen} plainUnit className="block text-xs text-muted-foreground" />
      </span>
    </Row>
  )
}

const GENERAL = '一般会計'

function AccountCards({ accounts, account, setAccount }: { accounts: AccountTotal[]; account: string; setAccount: (a: string) => void }) {
  if (accounts.length <= 1) return null
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2" role="radiogroup" aria-label="会計">
      {accounts.map((x) => (
        <Card key={x.name} size="sm" interactive render={<button type="button" role="radio" aria-checked={x.name === account} onClick={() => setAccount(x.name)} data-selected={x.name === account || undefined} />} className="min-w-0">
          <CardContent className="flex flex-col items-start">
            <span className="max-w-full text-xs text-muted-foreground [overflow-wrap:anywhere]">{x.name}</span>
            <Amt yen={x.yen} className="text-base text-primary" />
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

const withSetsu = (flow: PageFlow, byMoku: MokuBreakdowns): PageFlow => {
  const moku = (m: Moku): Moku => ({ ...m, setsu: byMoku.setsu[m.id] ?? m.setsu, ...(byMoku.projects[m.id] ? { projects: byMoku.projects[m.id] } : {}) })
  const drills = (ds: Drill[]) => ds.map((k) => ({ ...k, kou: k.kou.map((o) => ({ ...o, moku: o.moku.map(moku) })) }))
  return { ...flow, drills: drills(flow.drills), loose: flow.loose.map(moku), ...(flow.revenue ? { revenue: drills(flow.revenue) } : {}) }
}

function MoneyTab({ phase, active }: { phase: 'initial' | 'settlement'; active: boolean }) {
  const { v, d, res, page, flow, flowFailed, pickAccount, setsu: setsuProp, openField, openProject, setYear, yearHref } = useApp()
  const y = d.years[String(v.year)]
  const total: YearTotal | undefined = y?.kind === phase ? { year: v.year, yen: y.total, kan: [] } : undefined
  const recorded = hasDocument(page, v.year, phase)
  const label = phase === 'initial' ? '当初予算' : '決算'
  const nearby = recorded ? undefined : (phase === 'initial' ? page.initialYears : page.settlementYears).toSorted((a, b) => Math.abs(a - v.year) - Math.abs(b - v.year) || b - a)[0]
  const revenueDoc = page.revenue?.find((r) => r.year === v.year && r.kind === phase && r.total > 0)
  const [account, setAccountState] = React.useState(flow?.account ?? GENERAL)
  React.useEffect(() => setAccountState(flow?.account ?? GENERAL), [flow?.account])
  const setAccount = (a: string) => {
    setAccountState(a)
    pickAccount(a)
  }
  const shown = flow && flow.year === v.year && flow.phase === phase && flow.account === account ? flow : undefined
  const setsuKey = shown ? `setsu:${d.code}:${shown.year}:${shown.phase}:${shown.account}` : ''
  const [setsu, setSetsu] = React.useState<{ key: string; byMoku: MokuBreakdowns | typeof FAILED }>()
  React.useEffect(() => {
    if (!shown) return
    let live = true
    void res.get(setsuKey, () => setsuProp ?? Promise.reject(new Error('節が渡されていない'))).then((x) => {
      if (live) setSetsu({ key: setsuKey, byMoku: x })
    })
    return () => {
      live = false
    }
  }, [setsuKey, setsuProp])
  const byMoku = setsu?.key === setsuKey ? setsu.byMoku : undefined
  const current = React.useMemo(() => (shown && byMoku && byMoku !== FAILED ? withSetsu(shown, byMoku) : shown), [shown, byMoku])
  const drills = current?.drills
  const flows = current?.drills
  const allMoku = React.useMemo(() => (current ? [...current.drills.flatMap((k) => k.kou.flatMap((o) => o.moku)), ...current.loose] : []), [current])
  const units = React.useMemo(() => (current ? [
    ...current.drills.flatMap((k): Moku[] => (k.kou.length ? k.kou.flatMap((o): Moku[] => (o.moku.length ? o.moku : o.amountMissing ? [] : [{ id: o.id, name: o.name, yen: o.yen, setsu: [], path: [k.kan.name, null] }])) : k.kan.amountMissing ? [] : [{ id: k.kan.id, name: k.kan.name, yen: k.kan.yen, setsu: [] }])),
    ...current.loose,
  ] : []), [current])
  const setsuView = React.useMemo(() => {
    if (!byMoku || byMoku === FAILED) return undefined
    const { groups, known, total } = setsuGroups(units)
    return total > 0 && known >= total * 0.5 ? { groups, total } : undefined
  }, [units, byMoku])
  const [detail, setDetail] = React.useState<MoneyDetailKey>()
  const wide = useMedia('(min-width: 768px)')
  const projectLink = React.useMemo(() => ({ href: (id: string) => projectHref(page.path, id), open: openProject, load: (detailIds: string[]) => projectLinks(d.code, v.year, phase, detailIds) }), [page.path, openProject, d.code, v.year, phase])
  const openFieldDetail = (id: string) => (current?.account === GENERAL ? setDetail({ kind: 'field', id }) : openField(id))
  const router = useRouter()
  const accounts = d.accounts ?? []
  const special = account === GENERAL || !total ? undefined : accounts.find((x) => x.name === account)
  const picked: YearTotal | undefined = special ? { year: v.year, yen: special.yen, kan: [] } : total
  const [view, setView] = React.useState<'sankey' | 'table'>('table')
  const [flowQuery, setFlowQuery] = React.useState<FlowQuery>({ expenditure: '', revenue: '' })
  const [urlRead, setUrlRead] = React.useState(false)
  React.useEffect(() => {
    const q = new URLSearchParams(location.search)
    const found = { expenditure: q.get('exp_q') ?? '', revenue: q.get('rev_q') ?? '' }
    setFlowQuery(found)
    if (q.get('flow') === 'sankey' && !found.expenditure && !found.revenue) setView('sankey')
    setUrlRead(true)
  }, [])
  React.useEffect(() => {
    if (!active || !urlRead) return
    const q = new URLSearchParams(location.search)
    const set = (k: string, x: string) => (x ? q.set(k, x) : q.delete(k))
    const table = view === 'table'
    set('flow', table ? '' : 'sankey')
    set('exp_q', table ? flowQuery.expenditure.trim() : '')
    set('rev_q', table ? flowQuery.revenue.trim() : '')
    const next = location.pathname + (q.size ? `?${q}` : '') + location.hash
    if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next)
  }, [active, urlRead, view, flowQuery])
  return (
    <div className="flex flex-col gap-3">
      {total && revenueDoc ? <IncomeFlow doc={revenueDoc} revenue={current?.revenue} phase={phase} expTotal={total.yen} fields={v.fields} pop={d.pop} openField={openFieldDetail} /> : null}
      {total && setsuView ? <SetsuSection phase={phase} account={account} groups={setsuView.groups} total={setsuView.total} onOpen={(id) => setDetail({ kind: 'setsu', id })} /> : total && shown && byMoku === undefined ? <SetsuSection phase={phase} account={account} /> : null}
      {total ? (
        <div className="flex items-center justify-between gap-3">
          <Title size="h3" as="h2">お金の流れ</Title>
          <ToggleGroup aria-label="お金の流れの見せ方" value={[view]} onValueChange={(v) => { if (v[0]) setView(v[0] as typeof view) }} spacing={0} className="grid shrink-0 grid-cols-2 rounded-full bg-secondary p-1">
            <ToggleGroupItem value="table" className="w-full rounded-full! px-3">
              <TableIcon aria-hidden="true" />テーブル
            </ToggleGroupItem>
            <ToggleGroupItem value="sankey" className="w-full rounded-full! px-3">
              <ArrowsSplitIcon aria-hidden="true" className="-rotate-90" />サンキー
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      ) : null}
      {total ? <AccountCards accounts={accounts} account={account} setAccount={setAccount} /> : null}
      {picked && view === 'table' ? (
        <FlowTable key={`${v.year}-${phase}-${account}`} flows={flows} revenue={current?.revenue} total={picked.yen} query={flowQuery} onQuery={(k, x) => setFlowQuery((f) => ({ ...f, [k]: x }))} onSetsu={(id) => setDetail({ kind: 'setsuItem', id })} project={projectLink} onRetry={flowFailed && !drills ? () => void router.refresh({ preserveState: true, preserveScroll: true }) : undefined} />
      ) : picked ? (
        <Flow key={`${v.year}-${phase}-${account}`} flows={flows} revenue={current?.revenue} total={picked} onSetsu={(id) => setDetail({ kind: 'setsuItem', id })} onRetry={flowFailed && !drills ? () => void router.refresh({ preserveState: true, preserveScroll: true }) : undefined} bare natural className="scroll-mt-16 @4xl:scroll-mt-16" />
      ) : recorded ? (
        <FlowSkeleton />
      ) : (
        <Empty className="min-h-[320px] border border-border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon" className="size-11 rounded-full text-muted-foreground [&_svg:not([class*='size-'])]:size-6">
              <FileDashedIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle className="text-base">{reiwa(v.year)}の{label}はまだ収録していません</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            {nearby !== undefined ? (
              <Button nativeButton={false} render={<a href={yearHref(nearby)} />} onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); setYear(nearby) }} className="rounded-full px-4 no-underline">
                {reiwa(nearby)}の{label}を見る
              </Button>
            ) : null}
            <RequestTown className="text-sm text-muted-foreground">{label}の収録をリクエストする</RequestTown>
          </EmptyContent>
        </Empty>
      )}
      {byMoku === FAILED ? <p className="text-xs text-muted-foreground">目の内訳（節）を読み込めませんでした。少し待ってから開き直してください。</p> : null}
      <MoneyDetail open={detail} onClose={() => setDetail(undefined)} wide={wide} moku={allMoku} units={units} fields={v.fields} groups={setsuView?.groups ?? []} onProjects={(f) => { setDetail(undefined); openField(f) }} />
    </div>
  )
}

function SetsuSection({ phase, account, groups, total, onOpen }: { phase: 'initial' | 'settlement'; account: string; groups?: SetsuGroup[]; total?: number; onOpen?: (id: string) => void }) {
  const max = groups ? Math.max(...groups.map((g) => g.yen)) : 0
  const n = groups?.length ?? SETSU_SKELETON.length
  return (
    <section className="mb-5">
      <Title size="h3" as="h2" className="mb-3">
        {phase === 'initial' ? '何に使う？' : '何に使った？'}
      </Title>
      <p className="mb-3 text-base leading-(--line-height-body) text-muted-foreground">{account}の歳出を、人件費・委託料・工事など、お金の出し方で分けています。予算書・決算書の「節」をまとめたものです。</p>
      <div className="grid gap-x-8 @3xl:grid-flow-col @3xl:grid-cols-2 @3xl:grid-rows-(--rows)" style={{ '--rows': `repeat(${Math.ceil(n / 2)}, auto)` } as React.CSSProperties}>
        {groups ? groups.map((g, i) => <FieldRow key={g.id} f={g} i={i} max={max} total={total} onClick={onOpen && (() => onOpen(g.id))} />) : SETSU_SKELETON.map((w, i) => <FieldRowSkeleton key={i} width={w} />)}
      </div>
    </section>
  )
}

function FlowSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-10 items-center"><Title size="h3" as="h2">お金の流れ</Title></div>
      <div aria-hidden="true">
      {[10, 7, 9, 6, 8, 5, 7, 6].map((w, i) => (
        <div key={i} className="flex items-center gap-4 border-b border-border py-4">
          <Skeleton className="h-5" style={{ width: `${w}em` }} />
          <Skeleton className="ml-auto h-5 w-24" />
          <Skeleton className="hidden h-5 w-12 sm:block" />
        </div>
      ))}
      </div>
    </div>
  )
}

const SETSU_SKELETON = [100, 72, 55, 40, 30, 22, 15, 10, 6]
function FieldRowSkeleton({ width }: { width: number }) {
  return (
    <div aria-hidden="true" className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-3 py-3 sm:grid-cols-[10rem_minmax(0,1fr)_5.5rem]">
      <Skeleton className="col-start-1 row-start-1 h-5 w-20 sm:col-start-auto sm:row-start-auto" />
      <span className="col-span-2 col-start-1 row-start-2 block h-1.5 sm:col-span-1 sm:col-start-auto sm:row-start-auto">
        <Skeleton className="h-full rounded-full" style={{ width: `${width}%` }} />
      </span>
      <span className="col-start-2 row-start-1 flex flex-col items-end gap-1 sm:col-start-auto sm:row-start-auto">
        <Skeleton className="h-5 w-12" />
        <Skeleton className="h-3 w-16" />
      </span>
    </div>
  )
}

function Overview() {
  const { v, page } = useApp()
  return (
    <div className="flex flex-col gap-8">
      <FinanceSections finance={page.finance} year={v.year} population={page.population} prefecture={page.code.slice(2, 5) === '000'} />
      <Elsewhere />
    </div>
  )
}

const KINDS = [
  { id: 'new', label: '新しく始める', icon: <NewIcon className="size-4 text-primary" /> },
  { id: 'ended', label: 'やめた', icon: <StopIcon className="size-4 text-primary" /> },
] as const
const filterTrigger = cn(toggleVariants({ variant: 'chip', size: 'chip' }))
function KindMenu({ v, filter, setFilter }: { v: YearView; filter: string; setFilter: (f: string) => void }) {
  const shown = v.comparable ? KINDS : []
  const [value, setValue] = React.useState(filter)
  React.useEffect(() => setValue(filter), [filter])
  const picked = KINDS.find((k) => k.id === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="事業の区分で絞る" data-on={!!picked || undefined} className={filterTrigger}>
        <span className="min-w-0 truncate">{picked?.label ?? 'すべての事業'}</span>
        <CaretDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-56">
        <DropdownMenuRadioGroup value={value} onValueChange={(x) => { setValue(x as string); setFilter(x as string) }}>
          <DropdownMenuRadioItem value="all" closeOnClick>すべての事業</DropdownMenuRadioItem>
          {shown.length ? <DropdownMenuSeparator /> : null}
          {shown.map((k) => <DropdownMenuRadioItem key={k.id} value={k.id} closeOnClick>{k.icon}{k.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
function FieldMenu({ v, fields, setFields }: { v: YearView; fields: string[]; setFields: (f: string[]) => void }) {
  const choices = v.fields.filter((f) => f.id !== OTHER_FRAME.id)
  const [value, setValue] = React.useState(fields)
  React.useEffect(() => setValue(fields), [fields.join()])
  const set = (next: string[]) => {
    const ordered = choices.map((f) => f.id).filter((id) => next.includes(id))
    setValue(ordered)
    setFields(ordered)
  }
  const label = !value.length ? 'すべての分野' : value.length === 1 ? fieldName(v, value[0]!) : `${fieldName(v, value[0]!)} ほか${value.length - 1}`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="分野で絞る" data-on={value.length > 0 || undefined} className={filterTrigger}>
        {value.length === 1 ? <FieldIcon id={value[0]!} className="size-4 shrink-0" /> : null}
        <span className="min-w-0 truncate">{label}</span>
        <CaretDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-56">
        <DropdownMenuCheckboxItem checked={!value.length} onCheckedChange={() => set([])}>すべての分野</DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {choices.map((f) => (
          <DropdownMenuCheckboxItem key={f.id} checked={value.includes(f.id)} onCheckedChange={(on) => set(on ? [...value, f.id] : value.filter((x) => x !== f.id))}>
            <FieldIcon id={f.id} />{f.name}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ProjectsTab({ filter, setFilter, fields, setFields, q, setQ }: { filter: string; setFilter: (f: string) => void; fields: string[]; setFields: (f: string[]) => void; q: string; setQ: (q: string) => void }) {
  const { v, res } = useApp()
  const [text, setText] = React.useState(q)
  React.useEffect(() => setText((t) => (t.trim() === q ? t : q)), [q])
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const onText = (t: string) => {
    setText(t)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setQ(t.trim()), 300)
  }
  const head = () => (filter === 'new' ? <p className="px-3 text-xs text-muted-foreground">予算書で新しく現れた事業</p> : null)
  const body = (v: YearView) => {
    const list = v.query(filter as ListQuery['filter'], { ...cofogOf(fields), ...(q ? { q } : {}) })
    const moku = v.hasProjects !== false ? [] : v.mokuRows.filter((p) => (!fields.length || fields.includes(v.fieldOf(p))) && (!q || p.name.includes(q)))
    return !v.hasProjects ? (
      filter === 'all' ? (
        <>
          {head()}
          <Infinite items={moku} list={(rows) => <ProjectTable rows={rows} />} />
        </>
      ) : null
    ) : list ? (
      <ClientSuspense fallback={<RowsSkeleton />} ready={!!res.peek(listKey(list))}>
        <ProjectList q={list} head={() => head()} />
      </ClientSuspense>
    ) : null
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input value={text} onChange={(e) => onText(e.target.value)} placeholder="事業名・担当の課で探す" className="h-9 rounded-full pl-9" aria-label="事業を探す" />
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <KindMenu v={v} filter={filter} setFilter={setFilter} />
        <FieldMenu v={v} fields={fields} setFields={setFields} />
      </div>
      {v.hasProjects === undefined ? <RowsSkeleton /> : body(v)}
    </div>
  )
}

function DetailSection({ icon: I, title, children }: { icon: Icon; title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <Title size="h3" className="mb-2 flex items-center gap-2"><I className="size-5 text-muted-foreground" aria-hidden="true" />{title}</Title>
      {children}
    </section>
  )
}
function ProjectTitle({ p, mark }: { p: Pick<ProjectFull, 'name'>; mark: 'new' | 'stop' | null }) {
  const m = mark === 'stop' ? <Mark kind="stop" label="やめた事業" className="size-7" /> : mark === 'new' ? <Mark kind="new" label="新しく始める事業" className="size-7" /> : null
  return (
    <Title size="h2" className="mb-2 flex items-start gap-2">
      {m ? <span className="flex h-[1lh] shrink-0 items-center">{m}</span> : null}
      <span className="min-w-0">{p.name}</span>
    </Title>
  )
}

type ProjectHistory = { project: string; depth?: number; fromList?: boolean }

const projectLatestKey = (id: string) => `project-latest:${id}`

function ProjectBack({ res, id, base, label, close, open }: { res: Resources; id: string; base: string; label: string; close: () => void; open: (id: string) => void }) {
  const p = React.use(res.get(projectLatestKey(id), () => projectLatest(id)))
  return <ProjectCrumbs base={base} label={label} close={close} open={open} ancestors={p === FAILED ? [] : (p.ancestors ?? [])} />
}
function ProjectCrumbs({ base, label, close, open, ancestors }: { base: string; label: string; close: () => void; open: (id: string) => void; ancestors: NonNullable<ProjectFull['ancestors']> }) {
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap text-sm sm:text-base">
        <BreadcrumbItem className="shrink-0">
          <BreadcrumbLink render={<button type="button" onClick={close} />} className="inline-flex cursor-pointer items-center gap-1"><CaretLeftIcon className="size-4 shrink-0" aria-hidden="true" />{label}</BreadcrumbLink>
        </BreadcrumbItem>
        {ancestors.map((a) => (
          <React.Fragment key={a.id}>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-[3em]">
              <BreadcrumbLink href={projectHref(base, a.id)} onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); open(a.id) }} className="min-w-0 cursor-pointer truncate">{a.name}</BreadcrumbLink>
            </BreadcrumbItem>
          </React.Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

function GradeLink({ grade, href, label }: { grade?: string; href?: string; label: string }) {
  if (!grade) return null
  if (!href) return <>{grade}</>
  return (
    <a href={href} target="_blank" rel="noopener" aria-label={`${label}（評価 ${grade}）`} className="inline-flex items-center gap-1 text-foreground no-underline hover:text-primary hover:underline">
      {grade}
      <ArrowSquareOutIcon className="size-3 text-muted-foreground" aria-hidden="true" />
    </a>
  )
}

function SourceAmt({ yen, href, label }: { yen: number | null | undefined; href?: string; label: string }) {
  if (yen == null || !href) return <Amt yen={yen} />
  return (
    <a href={href} target="_blank" rel="noopener" aria-label={`${label}（${yenText(yen)}）`} className="inline-flex items-center gap-1 text-foreground no-underline hover:text-primary hover:underline">
      <Amt yen={yen} />
      <ArrowSquareOutIcon className="size-3 text-muted-foreground" aria-hidden="true" />
    </a>
  )
}

function ProjectPage({ id }: { id: string }) {
  const { res } = useApp()
  return (
    <ClientSuspense fallback={<RowsSkeleton n={4} />} ready={!!res.peek(projectLatestKey(id))}>
      <ProjectPageBody id={id} />
    </ClientSuspense>
  )
}

function ProjectPageBody({ id }: { id: string }) {
  const { res, openProject } = useApp()
  const p = React.use(res.get(projectLatestKey(id), () => projectLatest(id)))
  if (p === FAILED || p.year === undefined || !p.kind) return <LoadFailed />
  const year = p.year
  const frame = (p.cofog ? frameOf(p.cofog) : undefined) ?? OTHER_FRAME
  const rows = Object.keys(p.y).map(Number).sort((a, b) => b - a)
  const graded = Object.keys(p.grades ?? {}).length > 0
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Chip><FieldIcon id={frame.id} />{frame.name}</Chip>
      </div>
      <ProjectTitle p={p} mark={p.ended != null ? 'stop' : p.started === year ? 'new' : null} />
      <DetailSection icon={CalendarBlankIcon} title="年度ごと">
        <div className={cn('grid max-w-xl text-base', graded ? 'grid-cols-[auto_1fr_1fr_auto]' : 'grid-cols-[auto_1fr_1fr]')}>
          <span className="py-2" /><span className="py-2 text-right text-muted-foreground">当初予算</span><span className="px-1 py-2 text-right text-muted-foreground">決算</span>
          {graded ? <span className="px-2 py-2 text-center text-muted-foreground">評価</span> : null}
          {rows.map((y) => (
            <div key={y} className={cn('col-span-full grid grid-cols-subgrid', y === year && 'bg-card')}>
              <Separator className="col-span-full" />
              <span className="px-1 py-2">{r(y)}</span>
              <span className="py-2 text-right"><SourceAmt yen={p.y[String(y)]?.b} href={p.src?.[String(y)]?.b} label={`${r(y)}年度の当初予算の出典`} /></span>
              <span className="px-1 py-2 text-right"><SourceAmt yen={p.y[String(y)]?.s} href={p.src?.[String(y)]?.s} label={`${r(y)}年度の決算の出典`} /></span>
              {graded ? <span className="px-2 py-2 text-center"><GradeLink grade={p.grades?.[String(y)]} href={p.gradeSrc?.[String(y)]} label={`${r(y)}年度の事業評価の評価シート`} /></span> : null}
            </div>
          ))}
        </div>
      </DetailSection>
      {p.kids.length ? (
        <DetailSection icon={ListDashesIcon} title="内訳">
          <Infinite items={p.kids} step={10} list={(kids) => (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-9 font-normal">事業名</TableHead>
                  <TableHead className="h-9 font-normal">年度</TableHead>
                  <TableHead className="h-9 text-right font-normal">金額</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {kids.map((k, i) => (
                  <TableRow key={k.id ?? i} onClick={() => k.id && openProject(k.id)} className="cursor-pointer hover:bg-card">
                    <TableCell className="whitespace-normal py-3 [overflow-wrap:anywhere]">
                      {k.id ? <ProjectLink id={k.id}>{k.name}</ProjectLink> : k.name}
                    </TableCell>
                    <TableCell className="py-3 text-muted-foreground">{k.fy != null ? `${r(k.fy)} ${k.kind === 'initial' ? '当初予算' : '決算'}` : ''}</TableCell>
                    <TableCell className="py-3 text-right tabular-nums">{k.yen == null ? '—' : yenText(k.yen)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )} />
        </DetailSection>
      ) : null}
    </>
  )
}

function useMedia(query: string) {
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

function YearMenu({ years, current, onChange }: { years: number[]; current: number; onChange: (y: number) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger data-on className={filterTrigger}>
        {yearName(current)}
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

const askLabel = (tab: TabKey) => (tab === 'questions' ? undefined : `${{ money: '予算', settled: '決算', projects: '事業', overview: '財政' }[tab]}について質問`)
const TABS: { key: TabKey; label: string; icon: Icon }[] = [
  { key: 'money', label: '予算', icon: WalletIcon },
  { key: 'settled', label: '決算', icon: ReceiptIcon },
  { key: 'projects', label: '事業', icon: ListBulletsIcon },
  { key: 'overview', label: '財政', icon: PiggyBankIcon },
]

const TAB_SEGMENT = new RegExp(`/(${[...Object.values(TAB_SLUGS), FINANCE_SLUG].join('|')})/?$`)
const basePath = () => location.pathname.replace(PROJECT_PATH, '').replace(TAB_SEGMENT, '').replace(/\/\d{4}\/?$/, '')
const PROJECT_PATH = /\/projects\/([^/]+)\/?$/
const projectOfPath = () => {
  const m = location.pathname.match(PROJECT_PATH)?.[1]
  return m ? decodeURIComponent(m) : null
}
const projectSegment = (id: string) => `projects/${encodeURIComponent(id)}`

export function AppPage({ res, data, snapshot: base, flow, setsu, sitekey, initialProject, initialProjectFull, initialTab, questions: questionsProp }: { res: Resources; data: PageData; snapshot: Snapshot; flow?: PageFlow; setsu?: Promise<MokuBreakdowns>; sitekey: string; initialProject?: string; initialProjectFull?: ProjectFull; initialTab?: TabKey; questions?: QuestionFeed }) {
  const d = base
  const vision = data.vision?.text
  const emblem = data.emblem?.src ?? null
  const years = React.useMemo(() => appPageYears(data), [data])
  const router = useRouter()
  const navigation = useNavigation()
  for (const [k, page] of Object.entries(d.lists)) if (!res.peek(k)) res.set(k, page)
  if (initialProjectFull && !res.peek(projectLatestKey(initialProjectFull.id))) res.set(projectLatestKey(initialProjectFull.id), initialProjectFull)
  React.useEffect(() => rememberJurisdiction({ code: data.code, name: data.name, path: basePath() }), [data.code, data.name])
  const year = d.year
  const [tab, setTabState] = React.useState<TabKey>(initialTab ?? 'money')
  React.useEffect(() => setTabState(initialTab ?? 'money'), [initialTab, year])
  const at = React.useRef({ year, tab })
  at.current = { year, tab }
  const pageHref = (y: number, t: TabKey) => (t === 'overview' ? `${data.path}/${FINANCE_SLUG}` : t === 'questions' ? data.path : `${data.path}/${y}/${TAB_SLUGS[t]}`)
  const [questions, setQuestions] = React.useState(questionsProp)
  React.useEffect(() => void (questionsProp && setQuestions(questionsProp)), [questionsProp])
  const ask = React.useRef<AskHandle>(null)
  const preset = React.useMemo(() => {
    if (!questions) return undefined
    const byId = new Map(questions.questions.map((q) => [q.id, q]))
    const byText = new Map(questions.questions.map((q) => [q.q, q]))
    const follow = (q: Question) => q.follow.map((f) => byId.get(f)?.q ?? f)
    return (text: string): PresetAnswer | undefined => {
      const q = byText.get(text)
      return q ? { answer: q.answer, follow: follow(q), source: q.source } : undefined
    }
  }, [questions])
  const move = (href: string, { push = false } = {}) => void router.visit(href, { replace: !push, preserveState: true, preserveScroll: true })
  const yearHref = (y: number) => pageHref(y, tab)
  const setYear = (y: number) => {
    if (y === year) return
    move(yearHref(y))
  }
  const setTab = (t: TabKey, { push = true, query = '' } = {}) => {
    setTabState(t)
    if (t !== at.current.tab || projectOfPath()) move(pageHref(at.current.year, t) + query, { push })
  }
  const pickAccount = (account: string) => {
    const now = new URLSearchParams(location.search)
    const q = new URLSearchParams([...now].filter(([k]) => ['flow', 'exp_q', 'rev_q'].includes(k)))
    if (account !== GENERAL) q.set('account', account)
    move(pageHref(year, at.current.tab) + (q.size ? `?${q}` : ''))
  }
  const flowFailed = (initialTab === 'money' || initialTab === 'settled') && !flow && navigation.state === 'idle'
  const [fields, setFieldsState] = React.useState<string[]>([])
  const [filter, setFilterState] = React.useState('all')
  const setFields = (f: string[]) => React.startTransition(() => setFieldsState(f))
  const setFilter = (f: string) => React.startTransition(() => setFilterState(f))
  const [query, setQueryState] = React.useState('')
  const setQuery = (x: string) => React.startTransition(() => setQueryState(x))
  const idle = navigation.state === 'idle'
  React.useEffect(() => {
    if (!idle) return
    const q = new URLSearchParams(location.search)
    const f = q.get('filter')
    if (f && ['all', 'new', 'ended'].includes(f)) setFilter(f)
    const field = q.get('field')
    if (field) setFields(field.split(','))
    if (q.has('q')) setQuery(q.get('q')!.trim())
  }, [initialTab, idle])
  const [projectPage, setProjectPage] = React.useState<string | null>(initialProject ?? null)
  const openProject = (id: string) => {
    const state = history.state as ProjectHistory | null
    const next: ProjectHistory = state?.project
      ? { project: id, depth: (state.depth ?? 1) + 1, fromList: !!state.fromList }
      : { project: id, depth: 1, fromList: tab === 'projects' && !projectPage }
    history.pushState({ ...state, ...next }, '', `${basePath()}/${projectSegment(id)}`)
    React.startTransition(() => setProjectPage(id))
    scrollPageTo({ top: 0 })
  }
  const closeProject = () => {
    const state = history.state as ProjectHistory | null
    if (state?.project && state.fromList) return history.go(-(state.depth ?? 1))
    setProjectPage(null)
    setTabState('projects')
    void router.visit(pageHref(year, 'projects'), { preserveState: true })
    scrollPageTo({ top: 0 })
  }
  React.useEffect(() => {
    const onPop = () => setProjectPage(projectOfPath())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  React.useEffect(() => {
    if (!idle || tab !== 'projects' || projectPage || projectOfPath()) return
    const q = new URLSearchParams(location.search)
    const set = (k: string, x: string) => (x ? q.set(k, x) : q.delete(k))
    set('q', query)
    set('filter', filter === 'all' ? '' : filter)
    set('field', fields.join(','))
    const next = location.pathname + (q.size ? `?${q}` : '') + location.hash
    if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next)
  }, [idle, tab, projectPage, query, filter, fields.join()])
  const prevKey = d.prev ? `field-subjects:${d.code}:${d.prev.year}` : ''
  const [prevFields, setPrevFields] = React.useState<{ key: string; x: Record<string, string[]> }>()
  React.useEffect(() => {
    const prev = d.prev
    if (filter !== 'ended' || !prev) return
    let live = true
    void res.get(prevKey, () => fieldSubjects(d.code, prev.year, prev.kind)).then((x) => {
      if (live && x !== FAILED) setPrevFields({ key: prevKey, x })
    })
    return () => {
      live = false
    }
  }, [filter, prevKey])
  const prevFieldSubjects = prevFields?.key === prevKey ? prevFields.x : undefined
  const v = React.useMemo(() => (d.years[year] ? yearView(d, prevFieldSubjects) : undefined), [d, year, prevFieldSubjects])

  const tabsTop = React.useRef<HTMLDivElement>(null)
  const changeTab = (t: TabKey, query?: string) => {
    setTab(t, { query })
    const el = tabsTop.current
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
  }
  const go: Go = (t, opt = {}) => {
    if (opt.filter) setFilterState(opt.filter)
    if (t === 'projects') setFieldsState(opt.field ? [opt.field] : [])
    const q = new URLSearchParams(Object.entries(opt).filter((e): e is [string, string] => !!e[1]))
    changeTab(t, t === 'projects' && (opt.filter || opt.field) ? `?${q}` : undefined)
  }
  const openField = (id: string) => go('projects', { field: id })

  const hub = tab === 'questions' && !projectPage

  const people = data.population?.people
  const latestOf = (doc: 'initial' | 'settlement') => years.find((y) => hasDocument(data, y, doc)) ?? year
  const doors: { key: TabKey; sub: string; year: number }[] = [
    { key: 'money', sub: '何に使う予定か', year: latestOf('initial') },
    { key: 'settled', sub: '何に使ったか', year: latestOf('settlement') },
    { key: 'projects', sub: '一つ一つの使い道', year },
    { key: 'overview', sub: '借金と貯金', year },
  ]
  const [opening, setOpening] = React.useState<TabKey | null>(null)
  React.useEffect(() => void (idle && setOpening(null)), [idle])
  const hero = (
    <section className="flex min-h-[50svh] flex-col items-center justify-center gap-6 py-10 text-center">
      <div className="relative">
        <div className="grid size-28 place-items-center rounded-2xl border bg-emblem p-4 sm:size-36 sm:rounded-3xl sm:p-5">
          {emblem ? <img src={emblem} alt="" className="size-full min-h-0 min-w-0 object-contain" /> : <span className={cn(titleVariants({ size: 'display' }), 'font-normal text-foreground')}>{data.name[0]}</span>}
        </div>
        <div className="absolute bottom-0 left-1/2 w-max -translate-x-1/2 translate-y-1/2"><MyTownBadge code={data.code} /></div>
      </div>
      <div className="flex flex-col items-center gap-2">
        <Title size="h1" as="h1">{data.name}</Title>
        {vision ? <p className="max-w-[36em] text-base leading-snug text-muted-foreground">{vision}</p> : null}
        <div className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-2 whitespace-nowrap text-xs text-muted-foreground sm:gap-x-6 sm:text-sm">
          <span className="inline-flex items-center gap-1 sm:gap-2"><MapPinIcon className="size-3.5 sm:size-4" aria-hidden="true" />{data.prefecturePath ? <Button variant="link" size="inline" nativeButton={false} render={<Link href={data.prefecturePath} />}>{data.prefecture}</Button> : data.prefecture}</span>
          {people ? <span className="inline-flex items-center gap-1 sm:gap-2"><UsersIcon className="size-3.5 sm:size-4" aria-hidden="true" /><span className="sr-only">人口 </span>{formatPeople(people)}</span> : null}
          {data.officialUrl ? <span className="inline-flex items-center gap-1 sm:gap-2"><GlobeIcon className="size-3.5 sm:size-4" aria-hidden="true" /><Button variant="link" size="inline" nativeButton={false} render={<a href={data.officialUrl} target="_blank" rel="noopener" />}>公式サイト</Button></span> : null}
        </div>
      </div>
      <nav aria-label="まちのことを見る" className="grid w-full max-w-[880px] grid-cols-2 gap-3 sm:grid-cols-5">
        <Card interactive render={<Link href={`${data.path}/assembly`} />} className="max-sm:col-span-2">
          <CardContent className="flex flex-col items-start gap-1">
            <ChatsCircleIcon className="size-5 text-muted-foreground" aria-hidden="true" />
            <CardTitle size="headline" as="span">議会</CardTitle>
            <span className="text-xs text-muted-foreground">議会で話されていること</span>
          </CardContent>
        </Card>
        {doors.map(({ key, sub, year: y }) => {
          const t = TABS.find((x) => x.key === key)!
          return (
            <Card key={key} interactive render={<Link href={pageHref(y, key)} onClick={() => setOpening(key)} aria-busy={opening === key || undefined} />}>
              <CardContent className="flex flex-col items-start gap-1">
                {opening === key ? <Spinner className="size-5 text-primary" /> : <t.icon className="size-5 text-muted-foreground" aria-hidden="true" />}
                <CardTitle size="headline" as="span">{t.label}</CardTitle>
                <span className="text-xs text-muted-foreground">{sub}</span>
              </CardContent>
            </Card>
          )
        })}
      </nav>
    </section>
  )

  const panel = (key: TabKey) =>
    !v ? null : key === 'overview' ? <Overview /> : key === 'money' ? <MoneyTab key={v.year} phase="initial" active={tab === key} /> : key === 'settled' ? <MoneyTab key={v.year} phase="settlement" active={tab === key} /> : <ProjectsTab filter={filter} setFilter={setFilter} fields={fields} setFields={setFields} q={query} setQ={setQuery} />

  return (
    <div className="@container">
      <div className="mx-auto max-w-[1120px] px-4 pb-48">
        {hub ? (
          <>
            {hero}
            <Separator />
            <AssistantPanel
              sitekey={sitekey}
              context={() => ask.current?.describe()}
            />
          </>
        ) : (
        <>
        <div ref={tabsTop} aria-hidden="true" />
        <div className="sticky top-(--site-header) z-20 transition-[top] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none mx-[calc(50%-50cqw)] px-[calc(50cqw-50%)] glass">
          <Separator className="absolute inset-x-0 bottom-0 data-horizontal:w-auto" />
          <div className="relative z-10 flex h-[52px] min-w-0 items-center">
            {projectPage ? (
              <ClientSuspense fallback={<ProjectCrumbs base={data.path} label="事業" close={closeProject} open={openProject} ancestors={[]} />} ready={!!res.peek(projectLatestKey(projectPage))}>
                <ProjectBack res={res} id={projectPage} base={data.path} label="事業" close={closeProject} open={openProject} />
              </ClientSuspense>
            ) : v ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <BackTitle href={data.path} town={data.name} title={TABS.find((t) => t.key === tab)?.label ?? ''} />
                {tab !== 'overview' ? (
                  <div className="ms-auto shrink-0">
                    <div className="md:hidden"><YearMenu years={years} current={v.year} onChange={setYear} /></div>
                    <div className="max-md:hidden"><YearPicker years={years} current={v.year} onChange={setYear} hrefOf={yearHref} /></div>
                  </div>
                ) : null}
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
          {v ? (
            <AppContext.Provider value={{ d, page: data, years, v, res, openProject, go, openField, flow, flowFailed, pickAccount, setsu, prevFieldSubjects, setYear, yearHref }}>
              {projectPage ? (
                <div key={projectPage} className="pt-6"><ProjectPage id={projectPage} /></div>
              ) : (
                <div className="pt-6">
                  {panel(tab)}
                  {tab === 'money' || tab === 'settled' ? (
                    <div className="pt-10">
                      {(() => {
                        const other = TABS.find((t) => t.key === (tab === 'money' ? 'settled' : 'money'))!
                        return (
                          <Card interactive render={<Link href={tab === 'money' ? pageHref(latestOf('settlement'), 'settled') : pageHref(latestOf('initial'), 'money')} />}>
                            <CardContent className="flex items-center gap-4">
                              <other.icon className="size-6 shrink-0 text-primary" aria-hidden="true" />
                              <span className="flex min-w-0 flex-1 flex-col gap-1">
                                <CardTitle as="span">{tab === 'money' ? '決算を見る' : '予算を見る'}</CardTitle>
                                <span className="text-sm text-muted-foreground">{tab === 'money' ? '実際に何に使ったか' : '何に使う予定か'}</span>
                              </span>
                              <ArrowRightIcon className="size-5 shrink-0 text-primary" aria-hidden="true" />
                            </CardContent>
                          </Card>
                        )
                      })()}
                    </div>
                  ) : null}
                </div>
              )}

            </AppContext.Provider>
          ) : (
            <p className="pt-6 text-sm text-muted-foreground">データを読み込めませんでした。頁を読み込み直してください。</p>
          )}
        </>
        )}
      </div>
      <AskDock name={data.name} code={data.code} sitekey={sitekey} year={year} detail={() => (v ? (projectPage ? describeProject(res.peek<Loaded<ProjectFull>>(projectLatestKey(projectPage))) : '') : '')} section={TABS.find((t) => t.key === tab)?.label} askLabel={askLabel(tab)} preset={preset} handle={ask} startOpen={!hub} launcher={!hub} />
    </div>
  )
}
