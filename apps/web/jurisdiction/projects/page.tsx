import * as React from 'react'
import { useNavigation, useRouter } from '@void/react'
import { ArrowDownIcon, CaretDownIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import { MoreDots } from '@/components/more-dots'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table'
import { cn } from '@/lib/utils'
import { COFOG_NAMES } from '@fudoki/fiscal/cofog-master'
import { DOMAIN_FRAMES, OTHER_FRAME, frameOf } from '../domains'
import { useDock } from '../dock'
import { NewIcon, StopIcon } from '../fresh-icons'
import { appPageYears, TAB_SLUGS, type PageData } from '../types'
import { fieldSubjects, listKey, listPage, type ListPage, type ListQuery } from '../app/api'
import { yearView, type Proj, type Snapshot, type YearView } from '../app/data'
import { FieldIcon, Infinite, LoadFailed, Mark, ProjectLink, Rows, RowsSkeleton, projectHref, r, yenText } from '../app/parts'
import { ClientSuspense, FAILED, type Resources } from '../app/resource'
import { filterTrigger, Reload, TownFrame, useTown } from '../app/town'
import { leaveList } from '../project/trail'

export type ProjectsProps = { data: PageData; year: number; snapshot?: Snapshot; sitekey: string }

type ListCtx = { v: YearView; res: Resources; base: string; openProject: (id: string) => void }
const List = React.createContext<ListCtx>(null!)
const useList = () => React.useContext(List)

export function ProjectsScreen({ data, year, snapshot, sitekey }: ProjectsProps) {
  useDock({ name: data.name, code: data.code, sitekey, year, section: '事業', askLabel: '事業について質問' })
  const res = useTown(data, snapshot)
  const router = useRouter()
  const idle = useNavigation().state === 'idle'
  const years = React.useMemo(() => appPageYears(data), [data])
  const [fields, setFieldsState] = React.useState<string[]>([])
  const [filter, setFilterState] = React.useState('all')
  const [query, setQueryState] = React.useState('')
  const setFields = (f: string[]) => React.startTransition(() => setFieldsState(f))
  const setFilter = (f: string) => React.startTransition(() => setFilterState(f))
  const setQuery = (x: string) => React.startTransition(() => setQueryState(x))
  React.useEffect(() => {
    if (!idle) return
    const q = new URLSearchParams(location.search)
    const f = q.get('filter')
    if (f && ['all', 'new', 'ended'].includes(f)) setFilter(f)
    const field = q.get('field')
    if (field) setFields(field.split(','))
    if (q.has('q')) setQuery(q.get('q')!.trim())
  }, [idle])
  React.useEffect(() => {
    if (!idle) return
    const q = new URLSearchParams(location.search)
    const set = (k: string, x: string) => (x ? q.set(k, x) : q.delete(k))
    set('q', query)
    set('filter', filter === 'all' ? '' : filter)
    set('field', fields.join(','))
    const next = location.pathname + (q.size ? `?${q}` : '') + location.hash
    if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next)
  }, [idle, query, filter, fields.join()])
  const prev = snapshot?.prev
  const prevKey = snapshot && prev ? `field-subjects:${snapshot.code}:${prev.year}` : ''
  const [prevFields, setPrevFields] = React.useState<{ key: string; x: Record<string, string[]> }>()
  React.useEffect(() => {
    if (filter !== 'ended' || !snapshot || !prev) return
    let live = true
    void res.get(prevKey, () => fieldSubjects(snapshot.code, prev.year, prev.kind)).then((x) => {
      if (live && x !== FAILED) setPrevFields({ key: prevKey, x })
    })
    return () => {
      live = false
    }
  }, [filter, prevKey])
  const prevFieldSubjects = prevFields?.key === prevKey ? prevFields.x : undefined
  const v = React.useMemo(() => (snapshot?.years[year] ? yearView(snapshot, prevFieldSubjects) : undefined), [snapshot, year, prevFieldSubjects])
  if (!snapshot) return <Reload />
  const openProject = (id: string) => {
    const href = projectHref(data.path, id)
    leaveList(href)
    void router.visit(href)
  }
  const yearHref = (y: number) => `${data.path}/${y}/${TAB_SLUGS.projects}`
  return (
    <TownFrame data={data} title={v ? '事業' : undefined} year={{ years, current: year, hrefOf: yearHref }}>
      {v ? (
        <List.Provider value={{ v, res, base: data.path, openProject }}>
          <div className="pt-6">
            <ProjectsTab filter={filter} setFilter={setFilter} fields={fields} setFields={setFields} q={query} setQ={setQuery} />
          </div>
        </List.Provider>
      ) : null}
    </TownFrame>
  )
}

const fieldName = (v: YearView, id: string) => v.fields.find((f) => f.id === id)?.name ?? 'その他'

function Paged<T, P extends { rows: T[]; next: string | null }>({ k, first, next, head, render, list }: { k: string; first: () => Promise<P>; next: (token: string) => Promise<P>; head?: (page: P) => React.ReactNode; render?: (t: T, i: number) => React.ReactNode; list?: (rows: T[]) => React.ReactNode }) {
  const { res } = useList()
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


function ProjectNameCell({ p }: { p: Proj }) {
  const { v, base } = useList()
  const ended = v.isEnded(p)
  return (
    <span className="block [overflow-wrap:anywhere]">
      {p.id.startsWith('moku:') ? <span>{p.name}</span> : <ProjectLink href={projectHref(base, p.id)}>{p.name}</ProjectLink>}
      {ended || v.isNew(p) ? <span className="ml-2 inline-flex align-middle">{ended ? <Mark kind="stop" label="やめた事業" className="size-5" /> : <Mark kind="new" label="新しく始める事業" className="size-5" />}</span> : null}
    </span>
  )
}
function ProjectFieldCell({ p }: { p: Proj }) {
  const { v } = useList()
  return <span className="inline-flex items-center gap-2"><FieldIcon id={v.fieldOf(p)} className="size-4 shrink-0 text-muted-foreground" />{fieldName(v, v.fieldOf(p))}</span>
}

function ProjectTable({ rows, ended }: { rows: Proj[]; ended?: boolean }) {
  const { v, openProject } = useList()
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


const KINDS = [
  { id: 'new', label: '新しく始める', icon: <NewIcon className="size-4 text-primary" /> },
  { id: 'ended', label: 'やめた', icon: <StopIcon className="size-4 text-primary" /> },
] as const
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
  const { v, res } = useList()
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

