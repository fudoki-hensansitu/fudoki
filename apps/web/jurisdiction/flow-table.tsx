import * as React from 'react'
import { ArrowDownIcon, ArrowSquareOutIcon, ArrowUpIcon, ArrowsDownUpIcon, CaretRightIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import {
  columnFilteringFeature,
  createColumnHelper,
  createExpandedRowModel,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_includesString,
  rowExpandingFeature,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
  type ExpandedState,
  type SortingState,
} from '@tanstack/react-table'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { pageScrollY, scrollPageTo } from '../nav/page-scroll'
import { formatShare, formatYen, type Drill } from './types'

const LEVELS = ['款', '項', '目', '節'] as const
const childLabelOf = (n: Node) => (n.group ? '事業' : LEVELS[n.depth + 1])

interface Node {
  id: string
  name: string
  yen: number
  missing?: true
  depth: number
  project?: true
  group?: true
  src?: string
  legalSetsu?: string
  detailId?: string
  subRows?: Node[]
}

const toNodes = (drills: Drill[]): Node[] =>
  drills.map((d) => ({
    id: d.kan.id, name: d.kan.name, yen: d.kan.yen, missing: d.kan.amountMissing, depth: 0, src: d.kan.src,
    subRows: d.kou.length ? d.kou.map((k) => ({
      id: k.id, name: k.name, yen: k.yen, missing: k.amountMissing, depth: 1, src: k.src,
      subRows: k.moku.length ? k.moku.map((m) => ({
        id: m.id, name: m.name, yen: m.yen, missing: m.amountMissing, depth: 2, src: m.src,
        subRows: m.setsu.length || m.projects?.length ? [
          ...m.setsu.map((s, k): Node => ({ id: `${m.id}:setsu:${k}`, name: s.name, yen: s.yen, missing: s.amountMissing, depth: 3, src: s.src, legalSetsu: s.legalSetsu, ...(s.detailId ? { project: true as const, detailId: s.detailId } : {}) })),
          ...(m.projects?.length ? [{
            id: `${m.id}:projects`, name: '事業', yen: 0, depth: 3, group: true as const,
            subRows: m.projects.map((s, j): Node => ({ id: `${m.id}:project:${j}`, name: s.name, yen: s.yen, missing: s.amountMissing, depth: 4, project: true as const, src: s.src, detailId: s.detailId })),
          }] : []),
        ] : undefined,
      })) : undefined,
    })) : undefined,
  }))

const features = tableFeatures({
  columnFilteringFeature,
  rowExpandingFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  filterFns: { includesString: filterFn_includesString },
  sortFns: { basic: sortFn_basic },
})
const column = createColumnHelper<typeof features, Node>()
const cls = (meta: unknown) => (meta as { className?: string } | undefined)?.className

export type ProjectLink = { href: (id: string) => string; open: (id: string) => void; load: (detailIds: string[]) => Promise<Record<string, string>> }
const BY_YEN: SortingState = [{ id: 'yen', desc: true }]

export type Expanded = Record<string, boolean>
export type Jump = { id: string }

const STICKY = 120

export const openedAt = (drill: Drill | undefined): Expanded => (drill ? { [drill.kan.id]: true, ...(drill.kou[0] ? { [drill.kou[0].id]: true } : {}) } : {})

export function FlowTable({ title, drills, total, query, onQuery, selected, expanded, onExpanded, jump, onSetsu, project }: {
  title: string
  drills: Drill[]
  total: number
  query: string
  onQuery: (q: string) => void
  selected?: string
  expanded: Expanded
  onExpanded: (e: Expanded) => void
  jump?: Jump
  onSetsu?: (legalSetsu: string) => void
  project?: ProjectLink
}) {
  const data = React.useMemo(() => toNodes(drills), [drills])
  const hasSrc = React.useMemo(() => drills.some((d) => d.kan.src || d.kou.some((k) => k.src || k.moku.some((m) => m.src))), [drills])
  const depth = Math.max(0, ...drills.map((d) => (d.kou.some((k) => k.moku.some((m) => m.setsu.length > 0 || !!m.projects?.length)) ? 3 : d.kou.some((k) => k.moku.length > 0) ? 2 : d.kou.length > 0 ? 1 : 0)))
  const hasProjects = drills.some((d) => d.kou.some((k) => k.moku.some((m) => m.projects?.length)))
  const levels = [...LEVELS.slice(0, depth + 1), ...(hasProjects ? ['事業'] : [])].join('・')
  const [found, setFound] = React.useState<ExpandedState>(true)
  const [term, setTerm] = React.useState(() => query.trim())
  const wrap = React.useRef<HTMLDivElement>(null)
  const [minHeight, setMinHeight] = React.useState<number>()
  React.useEffect(() => {
    const next = query.trim()
    if (next === term) return
    if (!next) {
      setMinHeight(undefined)
      setTerm('')
      return
    }
    const t = setTimeout(() => {
      if (!term && wrap.current) setMinHeight(Math.min(wrap.current.offsetHeight, window.innerHeight))
      setTerm(next)
    }, 250)
    return () => clearTimeout(t)
  }, [query, term])
  React.useEffect(() => setFound(true), [term])
  const [sorting, setSorting] = React.useState<SortingState>(BY_YEN)
  const [links, setLinks] = React.useState<Record<string, string>>({})
  const asked = React.useRef(new Set<string>())
  const projectIdOf = React.useCallback((n: Node) => (n.detailId ? links[n.detailId] : undefined), [links])
  const columns = React.useMemo(() => column.columns([
    column.accessor('name', {
      header: () => <span className="text-sm">項目</span>,
      filterFn: 'includesString',
      cell: (c) => {
        const row = c.row
        const open = row.getIsExpanded()
        const projectId = projectIdOf(row.original)
        return (
          <div className="flex items-center gap-2 pl-[calc(var(--depth)*--spacing(4))] @4xl:pl-[calc(var(--depth)*--spacing(6))]" style={{ '--depth': row.original.depth } as React.CSSProperties}>
            {row.getCanExpand() ? (
              <button type="button" onClick={(e) => { e.stopPropagation(); row.toggleExpanded() }} aria-expanded={open} aria-label={`${row.original.name}の${childLabelOf(row.original)}を${open ? '閉じる' : '開く'}`} className="-m-1 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                <CaretRightIcon aria-hidden="true" className={cn('size-4 transition-transform duration-200', open && 'rotate-90')} />
              </button>
            ) : depth > 0 ? (
              <span className="w-4 shrink-0" aria-hidden="true" />
            ) : null}
            <span className={cn('min-w-0 leading-snug [overflow-wrap:anywhere]', row.original.group && 'text-muted-foreground', row.original.id === selected && 'font-semibold')}>
              {project && projectId ? (
                <a href={project.href(projectId)} onClick={(e) => { e.stopPropagation(); if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); project.open(projectId) }} className="rounded-sm text-foreground underline decoration-dotted underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">{row.original.name}</a>
              ) : onSetsu && row.original.legalSetsu && !row.getCanExpand() ? (
                <button type="button" onClick={(e) => { e.stopPropagation(); onSetsu(row.original.legalSetsu!) }} className="rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring">{row.original.name}</button>
              ) : row.original.name}
            </span>
          </div>
        )
      },
      enableSorting: false,
      meta: { className: 'w-full pr-1 whitespace-normal' },
    }),
    column.accessor((n) => (n.missing || n.group ? undefined : n.yen), {
      id: 'yen',
      header: (h) => {
        const sorted = h.column.getIsSorted()
        const Icon = sorted === 'desc' ? ArrowDownIcon : sorted === 'asc' ? ArrowUpIcon : ArrowsDownUpIcon
        return (
          <button type="button" onClick={h.column.getToggleSortingHandler()} className="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-ring">
            金額<Icon aria-hidden="true" className="size-3.5" />
          </button>
        )
      },
      cell: (c) => (c.row.original.group ? '' : c.row.original.missing ? '金額未記載' : formatYen(c.row.original.yen)),
      sortFn: 'basic',
      sortDescFirst: true,
      sortUndefined: 'last',
      meta: { className: 'min-w-23 px-1 text-right tabular-nums @4xl:min-w-26' },
    }),
    column.display({ id: 'share', header: () => <span className="text-sm">割合</span>, cell: (c) => (c.row.original.group ? '' : formatShare(c.row.original.yen, total, c.row.original.missing) ?? ''), meta: { className: cn('hidden min-w-16 text-right tabular-nums text-muted-foreground @4xl:table-cell', hasSrc ? 'px-1' : 'pl-1') } }),
    ...(hasSrc ? [column.display({
      id: 'src',
      header: () => <span className="sr-only">出典</span>,
      cell: (c) => c.row.original.src ? (
        <a href={c.row.original.src} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} aria-label={`${c.row.original.name}の出典を開く`} className="-m-2 inline-flex rounded-sm p-2 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowSquareOutIcon aria-hidden="true" className="size-4" />
        </a>
      ) : null,
      meta: { className: 'w-0 pr-2 pl-1' },
    })] : []),
  ]), [depth, total, hasSrc, selected, onSetsu, project, projectIdOf])
  const table = useTable({
    features,
    columns,
    data,
    getRowId: (n) => n.id,
    getSubRows: (n) => n.subRows,
    filterFromLeafRows: true,
    autoResetExpanded: false,
    state: { columnFilters: term ? [{ id: 'name', value: term }] : [], expanded: term ? found : expanded, sorting },
    onExpandedChange: (u) => {
      if (term) return setFound(u)
      const next = typeof u === 'function' ? u(expanded) : u
      if (next !== true) onExpanded(next)
    },
    onSortingChange: setSorting,
  })
  const rows = table.getRowModel().rows
  const missing = project ? rows.flatMap((r) => (r.original.detailId && !asked.current.has(r.original.detailId) ? [r.original.detailId] : [])) : []
  const missingKey = missing.join(',')
  React.useEffect(() => {
    if (!project || !missing.length) return
    for (const id of missing) asked.current.add(id)
    for (let i = 0; i < missing.length; i += 100) {
      const ids = missing.slice(i, i + 100)
      void project.load(ids).then((x) => setLinks((l) => ({ ...l, ...x })), () => { for (const id of ids) asked.current.delete(id) })
    }
  }, [missingKey])
  const jumped = React.useRef<Jump>(undefined)
  React.useEffect(() => {
    if (!jump || jumped.current === jump || term) return
    const el = wrap.current?.querySelector(`[data-row="${CSS.escape(jump.id)}"]`)
    if (!el) return
    jumped.current = jump
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    scrollPageTo({ top: el.getBoundingClientRect().top + pageScrollY() - STICKY, behavior: still ? 'instant' : 'smooth' })
  }, [jump, term, rows.length])
  return (
    <div className="flex flex-col gap-6">
      <div className="relative">
        <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder="名前で探す" className="h-10 pl-9 md:text-base" aria-label={`${title}を名前で探す`} />
      </div>
      <div ref={wrap} style={term ? { minHeight } : undefined}>
        <Table aria-label={`${title}（${levels}）`}>
          <TableHeader>
            {table.getHeaderGroups().map((g) => (
              <TableRow key={g.id} className="hover:bg-transparent">
                {g.headers.map((h) => (
                  <TableHead key={h.id} aria-sort={!h.column.getCanSort() ? undefined : h.column.getIsSorted() === 'desc' ? 'descending' : h.column.getIsSorted() === 'asc' ? 'ascending' : 'none'} className={cn('h-9 font-normal text-muted-foreground', cls(h.column.columnDef.meta))}>
                    {h.isPlaceholder ? null : <table.FlexRender header={h} />}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody className="[&_tr:last-child]:border-b">
            {!rows.length ? (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={columns.length} className="py-6 text-center">「{term}」に当てはまる{title}はありません</TableCell></TableRow>
            ) : null}
            {rows.map((row) => {
              const projectId = projectIdOf(row.original)
              return (
                <TableRow key={row.id} data-row={row.id} onClick={row.getCanExpand() ? () => row.toggleExpanded() : project && projectId ? () => project.open(projectId) : onSetsu && row.original.legalSetsu ? () => onSetsu(row.original.legalSetsu!) : undefined} className={cn('h-12 text-foreground', row.id === selected ? 'bg-accent hover:bg-accent has-aria-expanded:bg-accent' : 'has-aria-expanded:bg-transparent', (row.getCanExpand() || (project && projectId) || (onSetsu && row.original.legalSetsu)) && 'cursor-pointer')}>
                  {row.getAllCells().map((cell) => (
                    <TableCell key={cell.id} className={cn('py-2', cls(cell.column.columnDef.meta))}>
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
