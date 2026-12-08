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
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Title } from '@/components/ui/title'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { formatShare, formatYen, type Drill } from './types'

const LEVELS = ['款', '項', '目', '節'] as const
const labelOf = (n: Node) => (n.group || n.depth > 3 ? '' : n.project ? '事業' : LEVELS[n.depth])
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
  setsuId?: string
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
          ...m.setsu.map((s, k): Node => ({ id: `${m.id}:setsu:${k}`, name: s.name, yen: s.yen, missing: s.amountMissing, depth: 3, src: s.src, setsuId: s.setsuId, ...(s.detailId ? { project: true as const, detailId: s.detailId } : {}) })),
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

type ProjectLink = { href: (id: string) => string; open: (id: string) => void; load: (detailIds: string[]) => Promise<Record<string, string>> }

function Section({ title, drills, total, query, onQuery, onSetsu, project }: { title: string; drills: Drill[]; total: number; query: string; onQuery: (q: string) => void; onSetsu?: (setsuId: string) => void; project?: ProjectLink }) {
  const data = React.useMemo(() => toNodes(drills), [drills])
  const hasSrc = React.useMemo(() => drills.some((d) => d.kan.src || d.kou.some((k) => k.src || k.moku.some((m) => m.src))), [drills])
  const depth = Math.max(0, ...drills.map((d) => (d.kou.some((k) => k.moku.some((m) => m.setsu.length > 0 || !!m.projects?.length)) ? 3 : d.kou.some((k) => k.moku.length > 0) ? 2 : d.kou.length > 0 ? 1 : 0)))
  const hasProjects = drills.some((d) => d.kou.some((k) => k.moku.some((m) => m.projects?.length)))
  const levels = [...LEVELS.slice(0, depth + 1), ...(hasProjects ? ['事業'] : [])].join('・')
  const [expanded, setExpanded] = React.useState<ExpandedState>({})
  const [found, setFound] = React.useState<ExpandedState>(true)
  const [term, setTerm] = React.useState(() => query.trim())
  const wrap = React.useRef<HTMLDivElement>(null)
  const [minHeight, setMinHeight] = React.useState<number>()
  React.useEffect(() => {
    const next = query.trim()
    if (next === term) return
    const t = setTimeout(() => {
      if (!term && next && wrap.current) setMinHeight(Math.min(wrap.current.offsetHeight, window.innerHeight))
      if (!next) setMinHeight(undefined)
      setTerm(next)
    }, 250)
    return () => clearTimeout(t)
  }, [query, term])
  React.useEffect(() => setFound(true), [term])
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [links, setLinks] = React.useState<Record<string, string>>({})
  const asked = React.useRef(new Set<string>())
  const projectIdOf = React.useCallback((n: Node) => (n.detailId ? links[n.detailId] : undefined), [links])
  const columns = React.useMemo(() => column.columns([
    column.accessor('name', {
      header: () => '項目',
      filterFn: 'includesString',
      cell: (c) => {
        const row = c.row
        const open = row.getIsExpanded()
        const projectId = projectIdOf(row.original)
        return (
          <div className="flex items-center gap-1" style={{ paddingLeft: `${row.original.depth}rem` }}>
            {row.getCanExpand() ? (
              <button type="button" onClick={(e) => { e.stopPropagation(); row.toggleExpanded() }} aria-expanded={open} aria-label={`${row.original.name}の${childLabelOf(row.original)}を${open ? '閉じる' : '開く'}`} className="-my-1 inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                <CaretRightIcon aria-hidden="true" className={cn('size-4 transition-transform duration-200', open && 'rotate-90')} />
              </button>
            ) : depth > 0 ? (
              <span className="w-7 shrink-0" aria-hidden="true" />
            ) : null}
            <span className={cn('min-w-0 leading-snug [overflow-wrap:anywhere]', row.original.group && 'text-muted-foreground')}>
              {labelOf(row.original) ? <span className="mr-2 text-muted-foreground">{labelOf(row.original)}</span> : null}
              {project && projectId ? (
                <a href={project.href(projectId)} onClick={(e) => { e.stopPropagation(); if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); project.open(projectId) }} className="rounded-sm text-foreground underline decoration-dotted underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">{row.original.name}</a>
              ) : onSetsu && row.original.setsuId && !row.getCanExpand() ? (
                <button type="button" onClick={(e) => { e.stopPropagation(); onSetsu(row.original.setsuId!) }} className="rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring">{row.original.name}</button>
              ) : row.original.name}
            </span>
          </div>
        )
      },
      enableSorting: false,
      meta: { className: 'w-full pl-0 whitespace-normal' },
    }),
    column.accessor((n) => (n.missing || n.group ? undefined : n.yen), {
      id: 'yen',
      header: (h) => {
        const sorted = h.column.getIsSorted()
        const Icon = sorted === 'desc' ? ArrowDownIcon : sorted === 'asc' ? ArrowUpIcon : ArrowsDownUpIcon
        return (
          <button type="button" onClick={h.column.getToggleSortingHandler()} className="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-ring">
            金額<Icon aria-hidden="true" className="size-3.5" />
          </button>
        )
      },
      cell: (c) => (c.row.original.group ? '' : c.row.original.missing ? '金額未記載' : formatYen(c.row.original.yen)),
      sortFn: 'basic',
      sortDescFirst: true,
      sortUndefined: 'last',
      meta: { className: 'text-right tabular-nums' },
    }),
    column.display({ id: 'share', header: '割合', cell: (c) => (c.row.original.group ? '' : formatShare(c.row.original.yen, total, c.row.original.missing) ?? ''), meta: { className: cn('text-right tabular-nums', !hasSrc && 'pr-0') } }),
    ...(hasSrc ? [column.display({
      id: 'src',
      header: () => <span className="sr-only">出典</span>,
      cell: (c) => c.row.original.src ? (
        <a href={c.row.original.src} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} aria-label={`${c.row.original.name}の出典を開く`} className="-my-1 inline-flex items-center gap-1 rounded-sm px-1 py-1 text-xs whitespace-nowrap text-muted-foreground no-underline hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <span className="hidden sm:inline">出典</span><ArrowSquareOutIcon aria-hidden="true" className="size-4 sm:size-3.5" />
        </a>
      ) : null,
      meta: { className: 'w-0 pr-0 text-right' },
    })] : []),
  ]), [title, levels, depth, total, hasSrc, hasProjects, onSetsu, project, projectIdOf])
  const table = useTable({
    features,
    columns,
    data,
    getRowId: (n) => n.id,
    getSubRows: (n) => n.subRows,
    filterFromLeafRows: true,
    state: { columnFilters: term ? [{ id: 'name', value: term }] : [], expanded: term ? found : expanded, sorting },
    onExpandedChange: (u) => (term ? setFound : setExpanded)(u),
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
  const headingId = React.useId()
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <Title id={headingId} size="headline" as="h3">{title}</Title>
      <div className="relative">
        <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder={`${title}の${levels}の名前で探す`} className="h-9 rounded-full pl-9" aria-label={`${title}を名前で探す`} />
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
        <TableBody>
          {!rows.length ? (
            <TableRow className="hover:bg-transparent"><TableCell colSpan={columns.length} className="py-6 text-center">「{term}」に当てはまる{title}はありません</TableCell></TableRow>
          ) : null}
          {rows.map((row) => {
            const projectId = projectIdOf(row.original)
            return (
            <TableRow key={row.id} onClick={row.getCanExpand() ? () => row.toggleExpanded() : project && projectId ? () => project.open(projectId) : onSetsu && row.original.setsuId ? () => onSetsu(row.original.setsuId!) : undefined} className={cn('text-foreground', (row.getCanExpand() || (project && projectId) || (onSetsu && row.original.setsuId)) && 'cursor-pointer')}>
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
    </section>
  )
}

export type FlowQuery = { expenditure: string; revenue: string }

export function FlowTable({ flows, revenue, total, query, onQuery, onRetry, onSetsu, project }: {
  flows: Drill[] | undefined
  revenue?: Drill[]
  total: number
  query: FlowQuery
  onQuery: (key: keyof FlowQuery, q: string) => void
  onRetry?: () => void
  onSetsu?: (setsuId: string) => void
  project?: ProjectLink
}) {
  if (!flows && onRetry) return (
    <div role="alert" className="flex flex-wrap items-center gap-2 py-6 text-sm text-destructive">
      <p>お金の流れを読み込めませんでした。</p>
      <Button variant="outline" onClick={onRetry}>もう一度読み込む</Button>
    </div>
  )
  if (!flows) return (
    <div role="status" aria-label="お金の流れを読み込んでいます" className="flex flex-col gap-2">
      <Skeleton className="h-6 w-16 rounded-lg" />
      <Skeleton className="h-9 rounded-full" />
      {Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}
    </div>
  )
  const revenueTotal = (revenue ?? []).reduce((s, d) => s + (d.kan.amountMissing ? 0 : d.kan.yen), 0)
  return (
    <div className="flex flex-col gap-8">
      {revenue?.length ? <Section title="歳入" drills={revenue} total={revenueTotal} query={query.revenue} onQuery={(q) => onQuery('revenue', q)} /> : null}
      <Section title="歳出" drills={flows} total={total} query={query.expenditure} onQuery={(q) => onQuery('expenditure', q)} onSetsu={onSetsu} project={project} />
    </div>
  )
}
