import * as React from 'react'
import { useRouter } from '@void/react'
import { ArrowSquareOutIcon, CalendarBlankIcon, CaretLeftIcon, ListDashesIcon, type Icon } from '@phosphor-icons/react'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Title } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { rememberJurisdiction } from '../../home/recent'
import { useDock } from '../dock'
import { Chip } from '../chip'
import { OTHER_FRAME, frameOf } from '../domains'
import { projectLatest, type ProjectFull } from '../app/api'
import { Amt } from '../app/amount'
import { FieldIcon, Infinite, LoadFailed, Mark, ProjectLink, RowsSkeleton, projectHref, r, yenText } from '../app/parts'
import { ClientSuspense, FAILED, resourcesOf, type Loaded, type Resources } from '../app/resource'
import { TAB_SLUGS } from '../types'
import { backToList, listHref, stepInto } from './trail'
import '../jurisdiction.css'
import '../app/app.css'

export type Town = { code: string; name: string; path: string; prefecture: string; prefecturePath: string | null }
export type ProjectProps = { town: Town; id: string; project?: ProjectFull; sitekey: string }

export function ProjectScreen({ town, id, project, sitekey }: ProjectProps) {
  const router = useRouter()
  const [res] = React.useState(() => resourcesOf(town.code))
  if (project && [undefined, FAILED].includes(res.peek(projectLatestKey(project.id)))) res.set(projectLatestKey(project.id), project)
  React.useEffect(() => rememberJurisdiction({ code: town.code, name: town.name, path: town.path }), [town.code, town.name, town.path])
  useDock({ name: town.name, code: town.code, sitekey, year: project?.year, section: '事業', askLabel: '事業について質問', detail: () => describeProject(res.peek<Loaded<ProjectFull>>(projectLatestKey(id))) })
  const open = (next: string) => {
    const href = projectHref(town.path, next)
    stepInto(href)
    void router.visit(href)
  }
  const close = () => backToList(() => void router.visit(listHref(town.path)))
  const ready = !!res.peek(projectLatestKey(id))
  return (
    <div id="j-app" className="@container">
      <div className="mx-auto max-w-[1120px] px-4 pb-48">
        <div className="sticky top-(--site-header) z-20 transition-[top] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none mx-[calc(50%-50cqw)] px-[calc(50cqw-50%)] glass">
          <Separator className="absolute inset-x-0 bottom-0 data-horizontal:w-auto" />
          <div className="relative z-10 flex h-[52px] min-w-0 items-center">
            <ClientSuspense key={id} fallback={<ProjectCrumbs base={town.path} close={close} open={open} ancestors={[]} />} ready={ready}>
              <ProjectBack res={res} code={town.code} id={id} base={town.path} close={close} open={open} />
            </ClientSuspense>
          </div>
        </div>
        <div key={id} className="pt-6">
          <ClientSuspense fallback={<RowsSkeleton n={4} />} ready={ready}>
            <ProjectPageBody res={res} code={town.code} id={id} base={town.path} open={open} />
          </ClientSuspense>
        </div>
      </div>
    </div>
  )
}

const DETAIL_SOURCES = 3
export function describeProject(p: Loaded<ProjectFull> | undefined, at?: { year: number; kind: string }): string {
  if (!p || p === FAILED) return ''
  const year = at?.year ?? p.year
  const kind = at?.kind ?? p.kind
  const now = year === undefined ? null : ((kind === 'initial' ? p.y[String(year)]?.b : p.y[String(year)]?.s) ?? null)
  const source = (label: string, x: { resource: string; fy: number; origin: string; page: number }, name: string) => `${label}: ${r(x.fy)}「${name}」（origin_id ${x.origin}、${x.page}頁、name ${x.resource}）`
  return [
    `開いている事業: ${p.name}（${[p.path.filter(Boolean).join(' > '), p.dept].filter(Boolean).join('、')}）${year === undefined ? '' : now != null ? `、${r(year)}の${kind === 'initial' ? '当初予算' : '決算'} ${yenText(now)}` : `、${r(year)}`}（name jurisdictions/${p.code}/projects/${p.id}）`,
    ...p.sheets.map((s) => source(`この事業の評価シート（${r(s.fy)}に行った事業の評価）`, s, s.name)).slice(0, DETAIL_SOURCES),
  ].join('\n')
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

const projectLatestKey = (id: string) => `project-latest:${id}`

function ProjectBack({ res, code, id, base, close, open }: { res: Resources; code: string; id: string; base: string; close: () => void; open: (id: string) => void }) {
  const p = React.use(res.get(projectLatestKey(id), () => projectLatest(code, id)))
  return <ProjectCrumbs base={base} close={close} open={open} ancestors={p === FAILED ? [] : (p.ancestors ?? [])} />
}
function ProjectCrumbs({ base, close, open, ancestors }: { base: string; close: () => void; open: (id: string) => void; ancestors: NonNullable<ProjectFull['ancestors']> }) {
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap text-sm sm:text-base">
        <BreadcrumbItem className="shrink-0">
          <BreadcrumbLink href={`${base}/${TAB_SLUGS.projects}`} onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); close() }} className="inline-flex cursor-pointer items-center gap-1"><CaretLeftIcon className="size-4 shrink-0" aria-hidden="true" />事業</BreadcrumbLink>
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

function ProjectPageBody({ res, code, id, base, open }: { res: Resources; code: string; id: string; base: string; open: (id: string) => void }) {
  const p = React.use(res.get(projectLatestKey(id), () => projectLatest(code, id)))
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
                  <TableRow key={k.id ?? i} onClick={() => k.id && open(k.id)} className="cursor-pointer hover:bg-card">
                    <TableCell className="whitespace-normal py-3 [overflow-wrap:anywhere]">
                      {k.id ? <ProjectLink href={projectHref(base, k.id)}>{k.name}</ProjectLink> : k.name}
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
