import * as React from 'react'
import { Link as PlainLink, useNavigation, useRouter } from '@void/react'
import { Button } from '@/components/ui/button'
import { Empty } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Title } from '@/components/ui/title'
import { toggleVariants } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { RequestTown } from '../../nav/request-town'
import { FlowTable, openedAt, type Expanded, type Jump } from '../flow-table'
import { useDock } from '../dock'
import { reiwaFull } from '../html'
import { appPageYears, hasDocument, reiwa, TAB_LABELS, TAB_SLUGS, yearName, type Drill, type Moku, type MokuBreakdowns, type PageData, type PageFlow } from '../types'
import { projectLinks } from '../app/api'
import type { AccountTotal, Snapshot } from '../app/data'
import { taxPerResident } from '../app/income-flow-data'
import { MoneyDetail } from '../app/money-detail'
import { projectHref } from '../app/parts'
import { FAILED, type Resources } from '../app/resource'
import { Reload, TownFrame, useMove, useMedia, useTown, YearMenu } from '../app/town'
import { forgetList } from '../project/trail'
import { NarrowFlow, WideFlow } from './flow-chart'
import { expenditureNodes, revenueNodes, type FlowNode, type FlowSide } from './flow-layout'
import { TotalSwitch, WideTotals, type Total } from './totals'

type Phase = 'initial' | 'settlement'
export type MoneyProps = { data: PageData; year: number; phase: Phase; snapshot?: Snapshot; flow?: PageFlow; setsu?: Promise<MokuBreakdowns>; sitekey: string }

const TAB_OF = { initial: 'money', settlement: 'settled' } as const
const PHASES: Phase[] = ['initial', 'settlement']
const GENERAL = '一般会計'
const SEGMENT = 'h-10 rounded-full bg-secondary p-1'
const SEGMENT_ITEM = 'h-8 rounded-full! text-secondary-foreground'

export function MoneyScreen({ data, year, phase, snapshot, flow, setsu, sitekey }: MoneyProps) {
  const label = TAB_LABELS[TAB_OF[phase]]
  useDock({ name: data.name, code: data.code, sitekey, year, section: label, askLabel: `${label}について質問` })
  const res = useTown(data, snapshot)
  const navigation = useNavigation()
  const move = useMove()
  const years = React.useMemo(() => appPageYears(data), [data])
  if (!snapshot) return <Reload />
  const hrefOf = (y: number, p = phase) => `${data.path}/${y}/${TAB_SLUGS[TAB_OF[p]]}`
  const recorded = hasDocument(data, year, phase)
  const nearby = recorded ? undefined : (phase === 'initial' ? data.initialYears : data.settlementYears).filter((y) => years.includes(y)).toSorted((a, b) => Math.abs(a - year) - Math.abs(b - year) || b - a)[0]
  const pickAccount = (account: string) => {
    const q = new URLSearchParams([...new URLSearchParams(location.search)].filter(([k]) => k === 'exp_q' || k === 'rev_q'))
    if (account !== GENERAL) q.set('account', account)
    move(hrefOf(year) + (q.size ? `?${q}` : ''))
  }
  const short = reiwa(year).replace(/年度$/, '')
  const named = yearName(year)
  return (
    <TownFrame
      data={data}
      title={<>{data.name}<span className="sr-only">の{label}</span></>}
      actions={
        <>
          <nav aria-label="予算と決算" className={cn('flex items-center', SEGMENT)}>
            {PHASES.map((p) => (
              <PlainLink key={p} href={hrefOf(year, p)} aria-current={p === phase ? 'page' : undefined} className={cn(toggleVariants({ variant: 'pill', size: 'pill' }), p !== phase && 'text-secondary-foreground', 'no-underline md:px-4')}>{TAB_LABELS[TAB_OF[p]]}</PlainLink>
            ))}
          </nav>
          <YearMenu years={years} current={year} onChange={(y) => { if (y !== year) move(hrefOf(y)) }} label={<><span className="md:hidden">{short}</span><span className="max-md:hidden">{named === reiwa(year) ? named : `${named}（${short}）`}</span></>} />
        </>
      }
    >
      <div className="pt-6">
        {recorded ? (
          <MoneyBody key={`${year}-${phase}`} phase={phase} year={year} snapshot={snapshot} res={res} page={data} flow={flow} flowFailed={!flow && navigation.state === 'idle'} pickAccount={pickAccount} setsu={setsu} />
        ) : (
          <Empty className="flex-none rounded-2xl border border-solid border-border px-4 py-12">
            <p className="text-base font-semibold">{reiwaFull(year)}の{label}はまだ収録していません</p>
            {phase === 'settlement' ? <p className="text-sm text-muted-foreground">決算は年度が終わったあとに公開されます</p> : null}
            {nearby !== undefined ? (
              <Button nativeButton={false} render={<PlainLink href={hrefOf(nearby)} />} className="h-11 rounded-full px-5 no-underline">{reiwaFull(nearby)}の{label}を見る</Button>
            ) : null}
            <RequestTown className="text-sm text-muted-foreground">{label}の収録をリクエストする</RequestTown>
          </Empty>
        )}
      </div>
    </TownFrame>
  )
}

function AccountChips({ accounts, account, setAccount }: { accounts: AccountTotal[]; account: string; setAccount: (a: string) => void }) {
  if (accounts.length <= 1) return null
  return (
    <div className="-m-1 overflow-x-auto p-1 [scrollbar-width:none]">
      <ToggleGroup aria-label="会計" variant="chip" size="chip" value={[account]} onValueChange={(v) => { if (v[0]) setAccount(v[0] as string) }} className="@4xl:w-full @4xl:flex-wrap">
        {accounts.map((x) => (
          <ToggleGroupItem key={x.name} value={x.name} className={cn('max-w-none', x.name !== account && 'border-secondary bg-secondary text-secondary-foreground hover:bg-accent')}>{x.name}</ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}

const withSetsu = (flow: PageFlow, byMoku: MokuBreakdowns): PageFlow => {
  const moku = (m: Moku): Moku => ({ ...m, setsu: byMoku.setsu[m.id] ?? m.setsu, ...(byMoku.projects[m.id] ? { projects: byMoku.projects[m.id] } : {}) })
  const drill = <D extends Drill>(k: D): D => ({ ...k, kou: k.kou.map((o) => ({ ...o, moku: o.moku.map(moku) })) })
  return { ...flow, drills: flow.drills.map(drill), loose: flow.loose.map(moku), revenue: flow.revenue && { ...flow.revenue, drills: flow.revenue.drills.map(drill) } }
}

type BodyProps = { phase: Phase; year: number; snapshot: Snapshot; res: Resources; page: PageData; flow?: PageFlow; flowFailed: boolean; pickAccount: (account: string) => void; setsu?: Promise<MokuBreakdowns> }

function MoneyBody({ phase, year, snapshot, res, page, flow, flowFailed, pickAccount, setsu: setsuProp }: BodyProps) {
  const router = useRouter()
  const [account, setAccountState] = React.useState(flow?.account ?? GENERAL)
  React.useEffect(() => setAccountState(flow?.account ?? GENERAL), [flow?.account])
  const setAccount = (a: string) => {
    setAccountState(a)
    pickAccount(a)
  }
  const shown = flow && flow.year === year && flow.phase === phase && flow.account === account ? flow : undefined
  const setsuKey = shown ? `setsu:${snapshot.code}:${shown.year}:${shown.phase}:${shown.account}` : ''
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
  const accounts = snapshot.accounts ?? []
  const generalTotal = snapshot.years[String(year)]?.total ?? 0
  const total = account === GENERAL ? generalTotal : (accounts.find((x) => x.name === account)?.yen ?? 0)
  return (
    <div className="flex flex-col gap-6">
      <AccountChips accounts={accounts} account={account} setAccount={setAccount} />
      {current ? (
        <Breakdown key={account} flow={current} total={total} pop={account === GENERAL ? snapshot.pop : 0} page={page} />
      ) : flowFailed ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 py-6 text-sm text-destructive">
          <p>歳入と歳出を読み込めませんでした。</p>
          <Button variant="outline" onClick={() => void router.refresh({ preserveState: true, preserveScroll: true })}>もう一度読み込む</Button>
        </div>
      ) : (
        <FlowSkeleton />
      )}
      {byMoku === FAILED ? <p className="text-xs text-muted-foreground">目の内訳（節）を読み込めませんでした。少し待ってから開き直してください。</p> : null}
    </div>
  )
}

const QUERY_KEY: Record<FlowSide, string> = { revenue: 'rev_q', expenditure: 'exp_q' }
const TITLE: Record<FlowSide, string> = { revenue: '歳入', expenditure: '歳出' }

function Breakdown({ flow, total, pop, page }: { flow: PageFlow; total: number; pop: number; page: PageData }) {
  const router = useRouter()
  const { revenue } = flow
  const drills: Record<FlowSide, Drill[]> = { revenue: revenue?.drills ?? [], expenditure: flow.drills }
  const [side, setSide] = React.useState<FlowSide>('expenditure')
  const [selected, setSelected] = React.useState<Record<FlowSide, string | undefined>>({ revenue: drills.revenue[0]?.kan.id, expenditure: drills.expenditure[0]?.kan.id })
  const [expanded, setExpanded] = React.useState<Record<FlowSide, Expanded>>({ revenue: openedAt(drills.revenue[0]), expenditure: openedAt(drills.expenditure[0]) })
  const [jump, setJump] = React.useState<Jump>()
  const [legalSetsu, setLegalSetsu] = React.useState<string>()
  const wide = useMedia('(min-width: 768px)')

  const [query, setQuery] = React.useState<Record<FlowSide, string>>({ revenue: '', expenditure: '' })
  const [urlRead, setUrlRead] = React.useState(false)
  React.useEffect(() => {
    const q = new URLSearchParams(location.search)
    const found = { revenue: q.get('rev_q') ?? '', expenditure: q.get('exp_q') ?? '' }
    setQuery(found)
    if (revenue && found.revenue && !found.expenditure) setSide('revenue')
    setUrlRead(true)
  }, [])
  React.useEffect(() => {
    if (!urlRead) return
    const q = new URLSearchParams(location.search)
    for (const s of ['revenue', 'expenditure'] as const) {
      const term = query[s].trim()
      if (term) q.set(QUERY_KEY[s], term)
      else q.delete(QUERY_KEY[s])
    }
    const next = location.pathname + (q.size ? `?${q}` : '') + location.hash
    if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next)
  }, [urlRead, query])

  const revenueSide = React.useMemo(() => revenueNodes(revenue?.drills ?? []), [revenue])
  const expenditureSide = React.useMemo(() => expenditureNodes(flow.drills, revenue ? revenue.total - total : 0), [flow.drills, revenue, total])
  const pick = (to: FlowSide, node: FlowNode) => {
    const id = node.jump ?? node.id
    setSide(to)
    setSelected((s) => ({ ...s, [to]: node.id }))
    setExpanded((e) => ({ ...e, [to]: node.jump ? {} : openedAt(drills[to].find((d) => d.kan.id === id)) }))
    setQuery((q) => ({ ...q, [to]: '' }))
    setJump({ id })
  }
  const localTax = (revenue?.drills ?? []).reduce((s, d) => s + (d.kan.category === 'local_tax' ? d.kan.yen : 0), 0)
  const totals: { revenue: Total | null; expenditure: Total } = {
    revenue: revenue && { yen: revenue.total, per: taxPerResident(revenue.drills, localTax, pop) },
    expenditure: { yen: total, per: pop ? { label: '1人あたり', yen: total / pop } : null },
  }
  const allMoku = React.useMemo(() => [...flow.drills.flatMap((k) => k.kou.flatMap((o) => o.moku)), ...flow.loose], [flow])
  const openProject = (id: string) => {
    forgetList()
    void router.visit(projectHref(page.path, id))
  }
  const project = React.useMemo(() => ({ href: (id: string) => projectHref(page.path, id), open: openProject, load: (detailIds: string[]) => projectLinks(page.code, flow.year, flow.phase, detailIds) }), [page.path, page.code, flow.year, flow.phase])
  const active = selected[side]
  const chart = { revenue: revenueSide, expenditure: expenditureSide, selected: active ? { side, id: active } : undefined, onPick: pick }
  return (
    <>
      <div className="flex flex-col gap-6 @4xl:hidden">
        <TotalSwitch {...totals} side={side} onSide={setSide} />
        <NarrowFlow {...chart} side={side} />
      </div>
      <div className="hidden flex-col gap-6 @4xl:flex">
        <WideTotals {...totals} />
        <WideFlow {...chart} />
      </div>
      <div className={cn('flex items-center justify-between gap-2', revenue && '@4xl:h-10')}>
        <Title size="h3" as="h2"><span className={revenue ? '@4xl:sr-only' : undefined}>{TITLE[side]}の</span>内訳</Title>
        {revenue ? (
          <ToggleGroup aria-label="内訳の向き" value={[side]} onValueChange={(v) => { if (v[0]) setSide(v[0] as FlowSide) }} spacing={0} className={cn('hidden @4xl:flex', SEGMENT)}>
            {(['revenue', 'expenditure'] as const).map((s) => <ToggleGroupItem key={s} value={s} className={cn(SEGMENT_ITEM, 'px-4!')}>{TITLE[s]}</ToggleGroupItem>)}
          </ToggleGroup>
        ) : null}
      </div>
      <FlowTable
        key={side}
        title={TITLE[side]}
        drills={drills[side]}
        total={side === 'revenue' ? (revenue?.total ?? 0) : total}
        query={query[side]}
        onQuery={(x) => setQuery((q) => ({ ...q, [side]: x }))}
        selected={active}
        expanded={expanded[side]}
        onExpanded={(x) => setExpanded((e) => ({ ...e, [side]: x }))}
        jump={jump}
        onSetsu={side === 'expenditure' ? setLegalSetsu : undefined}
        project={side === 'expenditure' ? project : undefined}
      />
      <MoneyDetail legalSetsu={legalSetsu} onClose={() => setLegalSetsu(undefined)} wide={wide} moku={allMoku} />
    </>
  )
}

function FlowSkeleton() {
  return (
    <div role="status" aria-label="歳入と歳出を読み込んでいます" className="flex flex-col gap-6">
      <div className="flex justify-between gap-2">
        <Skeleton className="h-24 w-40 rounded-lg" />
        <Skeleton className="h-24 w-40 rounded-lg" />
      </div>
      <Skeleton className="h-[540px] rounded-2xl" />
      <Skeleton className="h-10 rounded-lg" />
    </div>
  )
}
