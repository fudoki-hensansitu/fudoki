import * as React from 'react'
import { useNavigation, useRouter } from '@void/react'
import { ArrowRightIcon, ArrowsSplitIcon, FileDashedIcon, ReceiptIcon, TableIcon, WalletIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Title } from '@/components/ui/title'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { Link } from '../../nav/link'
import { RequestTown } from '../../nav/request-town'
import { Flow } from '../flow'
import { FlowTable, type FlowQuery } from '../flow-table'
import { useDock } from '../dock'
import { setsuGroups, type SetsuGroup } from '../setsu-groups'
import { appPageYears, hasDocument, reiwa, TAB_LABELS, TAB_SLUGS, type Drill, type Moku, type MokuBreakdowns, type PageData, type PageFlow, type YearTotal } from '../types'
import { Amt } from '../app/amount'
import { projectLinks } from '../app/api'
import { yearView, type AccountTotal, type Snapshot, type YearView } from '../app/data'
import { IncomeFlow } from '../app/income-flow'
import { MoneyDetail, type MoneyDetailKey } from '../app/money-detail'
import { projectHref } from '../app/parts'
import { FAILED, type Resources } from '../app/resource'
import { Reload, TownFrame, useMove, useMedia, useTown } from '../app/town'
import { forgetList } from '../project/trail'

type Phase = 'initial' | 'settlement'
export type MoneyProps = { data: PageData; year: number; phase: Phase; snapshot?: Snapshot; flow?: PageFlow; setsu?: Promise<MokuBreakdowns>; sitekey: string }

const TAB_OF = { initial: 'money', settlement: 'settled' } as const

export function MoneyScreen({ data, year, phase, snapshot, flow, setsu, sitekey }: MoneyProps) {
  const tab = TAB_OF[phase]
  const label = TAB_LABELS[tab]
  useDock({ name: data.name, code: data.code, sitekey, year, section: label, askLabel: `${label}について質問` })
  const res = useTown(data, snapshot)
  const router = useRouter()
  const navigation = useNavigation()
  const move = useMove()
  const years = React.useMemo(() => appPageYears(data), [data])
  const v = React.useMemo(() => (snapshot?.years[year] ? yearView(snapshot) : undefined), [snapshot, year])
  if (!snapshot) return <Reload />
  const yearHref = (y: number) => `${data.path}/${y}/${TAB_SLUGS[tab]}`
  const setYear = (y: number) => {
    if (y !== year) move(yearHref(y))
  }
  const pickAccount = (account: string) => {
    const now = new URLSearchParams(location.search)
    const q = new URLSearchParams([...now].filter(([k]) => ['flow', 'exp_q', 'rev_q'].includes(k)))
    if (account !== GENERAL) q.set('account', account)
    move(yearHref(year) + (q.size ? `?${q}` : ''))
  }
  const openProject = (id: string) => {
    forgetList()
    void router.visit(projectHref(data.path, id))
  }
  const openField = (id: string) => void router.visit(`${data.path}/${year}/${TAB_SLUGS.projects}?field=${id}`)
  const latestOf = (doc: Phase) => years.find((y) => hasDocument(data, y, doc)) ?? year
  const other = phase === 'initial' ? { doc: 'settlement' as const, icon: ReceiptIcon, title: '決算を見る', sub: '実際に何に使ったか' } : { doc: 'initial' as const, icon: WalletIcon, title: '予算を見る', sub: '何に使う予定か' }
  return (
    <TownFrame data={data} title={v ? label : undefined} year={{ years, current: year, hrefOf: yearHref }}>
      {v ? (
        <div className="pt-6">
          <MoneyBody key={year} phase={phase} v={v} d={snapshot} res={res} page={data} flow={flow} flowFailed={!flow && navigation.state === 'idle'} pickAccount={pickAccount} setsu={setsu} openField={openField} openProject={openProject} setYear={setYear} yearHref={yearHref} />
          <div className="pt-10">
            <Card interactive render={<Link href={`${data.path}/${latestOf(other.doc)}/${TAB_SLUGS[TAB_OF[other.doc]]}`} />}>
              <CardContent className="flex items-center gap-4">
                <other.icon className="size-6 shrink-0 text-primary" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <CardTitle as="span">{other.title}</CardTitle>
                  <span className="text-sm text-muted-foreground">{other.sub}</span>
                </span>
                <ArrowRightIcon className="size-5 shrink-0 text-primary" aria-hidden="true" />
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}
    </TownFrame>
  )
}

const GENERAL = '一般会計'

function FieldRow({ f, i, max, total, onClick, grow = true }: { f: { name: string; yen: number }; i: number; max: number; total: number; onClick?: () => void; grow?: boolean }) {
  const pct = (f.yen / total) * 100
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


type BodyProps = { phase: Phase; v: YearView; d: Snapshot; res: Resources; page: PageData; flow?: PageFlow; flowFailed: boolean; pickAccount: (account: string) => void; setsu?: Promise<MokuBreakdowns>; openField: (id: string) => void; openProject: (id: string) => void; setYear: (y: number) => void; yearHref: (y: number) => string }

function MoneyBody({ phase, v, d, res, page, flow, flowFailed, pickAccount, setsu: setsuProp, openField, openProject, setYear, yearHref }: BodyProps) {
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
    if (!urlRead) return
    const q = new URLSearchParams(location.search)
    const set = (k: string, x: string) => (x ? q.set(k, x) : q.delete(k))
    const table = view === 'table'
    set('flow', table ? '' : 'sankey')
    set('exp_q', table ? flowQuery.expenditure.trim() : '')
    set('rev_q', table ? flowQuery.revenue.trim() : '')
    const next = location.pathname + (q.size ? `?${q}` : '') + location.hash
    if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next)
  }, [urlRead, view, flowQuery])
  return (
    <div className="flex flex-col gap-3">
      {total && revenueDoc ? <IncomeFlow doc={revenueDoc} revenue={current?.revenue} phase={phase} expTotal={total.yen} fields={v.fields} pop={d.pop} openField={openFieldDetail} /> : null}
      {total && setsuView ? <SetsuSection phase={phase} account={account} view={setsuView} onOpen={(id) => setDetail({ kind: 'setsu', id })} /> : total && shown && byMoku === undefined ? <SetsuSection phase={phase} account={account} /> : null}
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


function SetsuSection({ phase, account, view, onOpen }: { phase: Phase; account: string; view?: { groups: SetsuGroup[]; total: number }; onOpen?: (id: string) => void }) {
  const max = view ? Math.max(...view.groups.map((g) => g.yen)) : 0
  const n = view?.groups.length ?? SETSU_SKELETON.length
  return (
    <section className="mb-5">
      <Title size="h3" as="h2" className="mb-3">
        {phase === 'initial' ? '何に使う？' : '何に使った？'}
      </Title>
      <p className="mb-3 text-base leading-(--line-height-body) text-muted-foreground">{account}の歳出を、人件費・委託料・工事など、お金の出し方で分けています。予算書・決算書の「節」をまとめたものです。</p>
      <div className="grid gap-x-8 @3xl:grid-flow-col @3xl:grid-cols-2 @3xl:grid-rows-(--rows)" style={{ '--rows': `repeat(${Math.ceil(n / 2)}, auto)` } as React.CSSProperties}>
        {view ? view.groups.map((g, i) => <FieldRow key={g.id} f={g} i={i} max={max} total={view.total} onClick={onOpen && (() => onOpen(g.id))} />) : SETSU_SKELETON.map((w, i) => <FieldRowSkeleton key={i} width={w} />)}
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

