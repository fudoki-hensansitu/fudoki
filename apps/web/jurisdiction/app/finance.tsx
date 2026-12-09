import * as React from 'react'
import { cn } from '@/lib/utils'
import { reiwa, type LocalFinance, type Population } from '../types'
import { Amt, yenParts } from './amount'
import { Title, titleVariants } from '@/components/ui/title'
import { Card, CardContent } from '@/components/ui/card'

const YEARS = 5
const r = (y: number) => `R${y - 2018}`
const okuText = (yen: number) => yenParts(yen).join('').replace(/円$/, '')

export function Tag({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full border bg-background px-3 text-xs text-muted-foreground">{children}</span>
}

function Head({ title, term, tag }: { title: string; term?: string; tag: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <Title size="h3" as="h2">
        {title}
        {term ? <span className="ml-2 text-sm font-normal text-muted-foreground">{term}</span> : null}
      </Title>
      {tag}
    </div>
  )
}

function Spark({ points, format }: { points: { year: number; v: number }[]; format: (n: number) => string }) {
  if (points.length < 2) return null
  const h = 44
  const pad = 6
  const vs = points.map((p) => p.v)
  const lo = Math.min(...vs)
  const hi = Math.max(...vs)
  const x = (i: number) => `${((i * 100) / (points.length - 1)).toFixed(2)}%`
  const y = (n: number) => (hi === lo ? h / 2 : h - pad - ((n - lo) / (hi - lo)) * (h - pad * 2))
  const first = points[0]!
  const last = points.at(-1)!
  return (
    <figure className="m-0 flex w-full flex-col gap-1">
      <svg width="100%" height={h} aria-hidden="true" className="block overflow-visible">
        {points.slice(1).map((p, i) => (
          <line key={p.year} x1={x(i)} y1={y(points[i]!.v)} x2={x(i + 1)} y2={y(p.v)} stroke="var(--primary)" strokeWidth={1.75} strokeLinecap="round" />
        ))}
        {points.map((p, i) => {
          const end = i === points.length - 1
          return <circle key={p.year} cx={x(i)} cy={y(p.v)} r={end ? 3 : 1.75} fill={end ? 'var(--primary)' : 'var(--background)'} stroke="var(--primary)" strokeWidth={1.25} />
        })}
      </svg>
      <figcaption className="flex justify-between gap-2 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
        <span>{r(first.year)} {format(first.v)}</span>
        <span>{r(last.year)} {format(last.v)}</span>
      </figcaption>
    </figure>
  )
}

const series = (rows: LocalFinance[], pick: (f: LocalFinance) => number | null) => rows.flatMap((f) => {
  const v = pick(f)
  return v == null ? [] : [{ year: f.year, v }]
})

const dutyOf = (f: LocalFinance) => (f.socialAssistance == null || f.personnel == null || f.debtService == null ? null : f.socialAssistance + f.personnel + f.debtService)
export const freeOf = (f: LocalFinance) => {
  const duty = dutyOf(f)
  return duty == null || f.expenditureTotal == null ? null : f.expenditureTotal - duty
}

function PerHead({ yen, people }: { yen: number; people: number | null }) {
  if (!people) return null
  return (
    <p className="text-sm text-muted-foreground">
      1人あたり <Amt yen={yen / people} />
    </p>
  )
}

function DebtSide({ label, term, yen, people, spark, children, say }: { label: string; term: string; yen: number; people: number | null; spark: React.ReactNode; children?: React.ReactNode; say: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-base font-medium">
        {label}
        <span className="ml-2 text-xs font-normal text-muted-foreground">{term}</span>
      </p>
      <Amt yen={yen} className={cn(titleVariants({ size: 'h1' }), 'text-primary')} />
      <div className="mb-2"><PerHead yen={yen} people={people} /></div>
      {spark}
      {children}
      <p className="mt-2 text-base leading-[1.7] text-muted-foreground">{say}</p>
    </div>
  )
}

const DEBT_SAY = '地方債は、自治体が学校・道路・ごみ処理施設など長く使うものを建てるときに借りるお金です。何十年かけて返すので、その施設を使う世代みんなで負担します。地方債現在高は、年度末にまだ返していない残りの額です。'

function DebtAndFunds({ at, rows, people, prefecture }: { at: LocalFinance; rows: LocalFinance[]; people: number | null; prefecture: boolean }) {
  if (at.localBondBalance == null) return null
  const say = prefecture ? `${DEBT_SAY}この額には、都道府県が加わる一部事務組合が借りた分も含みます。` : DEBT_SAY
  const debt = (
    <DebtSide label="借金" term="地方債現在高" yen={at.localBondBalance} people={people} spark={<Spark points={series(rows, (f) => f.localBondBalance)} format={okuText} />} say={say} />
  )
  if (at.fundBalance == null)
    return (
      <div className="flex flex-col gap-3 @xl:max-w-[50%] @xl:pr-6">
        {debt}
        <p className="text-base leading-[1.7] text-muted-foreground">貯金（基金）の残高は、この資料に載っていないため出していません。</p>
      </div>
    )
  const kinds = [
    ['財政調整基金', at.fiscalAdjustmentFund],
    ['減債基金', at.debtReductionFund],
    ['その他特定目的基金', at.specifiedPurposeFund],
  ] as const
  return (
    <div className="grid gap-5 @xl:grid-cols-2 @xl:gap-0">
      <div className="@xl:pr-6">{debt}</div>
      <div className="border-t pt-5 @xl:border-t-0 @xl:border-l @xl:pt-0 @xl:pl-6">
        <DebtSide label="貯金" term="基金" yen={at.fundBalance} people={people} spark={<Spark points={series(rows, (f) => f.fundBalance)} format={okuText} />}
          say="基金は、自治体が目的を決めて積み立てているお金です。使い道を決めていない財政調整基金は、災害や税収が減った年に取り崩します。ほかに、借金の返済や施設の建て替えなどに充てる基金があります。">
          <ul className="mt-2 max-w-[360px] border-t">
            {kinds.map(([name, yen]) => (
              <li key={name} className="flex justify-between gap-3 border-b py-2">
                <span>{name}</span>
                <Amt yen={yen} />
              </li>
            ))}
          </ul>
        </DebtSide>
      </div>
    </div>
  )
}

function Tile({ label, yen, sub, on }: { label: string; yen: number; sub?: string; on?: boolean }) {
  return (
    <Card size="sm" data-on={on || undefined} className="data-on:border-primary data-on:bg-accent">
      <CardContent className="flex flex-col gap-1">
        <span className="text-sm text-muted-foreground">{label}</span>
        <Amt yen={yen} className={on ? cn(titleVariants({ size: 'h1' }), 'text-primary') : titleVariants({ size: 'h3' })} />
        {sub ? <span className="text-xs text-muted-foreground">{sub}</span> : null}
      </CardContent>
    </Card>
  )
}

const DUTY_FILLS = ['bg-muted-foreground', 'bg-paper', 'bg-foreground']

function ShareBar({ total, parts }: { total: number; parts: { name: string; yen: number; fill: string }[] }) {
  const pct = (yen: number) => `${((yen / total) * 100).toFixed(1)}%`
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-7 gap-1 overflow-hidden rounded-lg" role="img" aria-label={`歳出の内訳: ${parts.map((p) => `${p.name} ${pct(p.yen)}`).join('、')}`}>
        {parts.map((p) => (p.yen > 0 ? <span key={p.name} className={`min-w-0.5 ${p.fill}`} style={{ flex: p.yen }} /> : null))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-hidden="true">
        {parts.map((p, i) => (
          <li key={p.name} className="flex items-center gap-2">
            <span className={`size-3 shrink-0 rounded-sm ${p.fill}`} />
            <span className={i === 0 ? 'text-foreground' : 'text-muted-foreground'}>{p.name}</span>
            <span className={`tabular-nums ${i === 0 ? 'text-primary' : 'text-muted-foreground'}`}>{pct(p.yen)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function FreeMoney({ at, rows, people }: { at: LocalFinance; rows: LocalFinance[]; people: number | null }) {
  const duty = dutyOf(at)
  const free = freeOf(at)
  if (duty == null || free == null || at.expenditureTotal == null) return null
  const parts = [['扶助費', at.socialAssistance], ['人件費', at.personnel], ['公債費', at.debtService]] as const
  const op = (c: string) => <span className={cn(titleVariants({ size: 'h3' }), 'grid place-items-center font-normal text-muted-foreground')} aria-hidden="true">{c}</span>
  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-stretch gap-2 @3xl:grid-cols-[1.2fr_24px_1fr_24px_1fr]">
        <Tile on label="事業に回るお金" yen={free} {...(people ? { sub: `1人あたり ${yenParts(free / people).join('')}` } : {})} />
        {op('=')}
        <Tile label="使ったお金（歳出）" yen={at.expenditureTotal} />
        {op('−')}
        <Tile label="毎年決まって出ていくお金" yen={duty} sub={parts.map(([n, y]) => `${n} ${okuText(y ?? 0)}`).join('・')} />
      </div>
      <ShareBar total={at.expenditureTotal} parts={[
        { name: '事業に回るお金', yen: free, fill: 'bg-primary' },
        ...parts.map(([name, yen], i) => ({ name, yen: yen ?? 0, fill: DUTY_FILLS[i]! })),
      ]} />
      <p className="text-base leading-[1.7] text-muted-foreground">毎年決まって出ていくのは、法律で決まった給付（扶助費）、職員の給与（人件費）、借金の返済（公債費）の3つ（義務的経費）。残りが、学校や道路をつくる・直す、委託や補助金など、自治体が年ごとに決める事業に回ります。ただし国保などの会計への繰出金のように、この中にも毎年続くものがあります。</p>
    </div>
  )
}

export type FinanceSection = 'debt' | 'free'

export function FinanceSections({ finance, year, population, prefecture, sections }: { finance: LocalFinance[] | undefined; year: number; population: Population | null; prefecture: boolean; sections?: readonly FinanceSection[] }) {
  const show = (s: FinanceSection) => !sections || sections.includes(s)
  const upTo = (finance ?? []).filter((f) => f.year <= year)
  const at = upTo.at(-1)
  if (!at) return null
  const people = population && Number(population.asOf.slice(0, 4)) - at.year <= 2 ? population.people : null
  const rows = upTo.slice(-YEARS)
  const tag = <Tag>{reiwa(at.year)} 決算 · 普通会計 · 総務省</Tag>
  return (
    <>
      {show('debt') && at.localBondBalance != null ? (
        <section>
          <Head title={at.fundBalance != null ? '借金と貯金' : '借金'} tag={tag} />
          <Card className="p-5"><DebtAndFunds at={at} rows={rows} people={people} prefecture={prefecture} /></Card>
        </section>
      ) : null}
      {show('free') && freeOf(at) != null ? (
        <section>
          <Head title="事業に回ったお金" tag={tag} />
          <Card className="p-5"><FreeMoney at={at} rows={rows} people={people} /></Card>
        </section>
      ) : null}
    </>
  )
}
