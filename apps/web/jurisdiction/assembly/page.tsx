import * as React from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import { ArrowRightIcon, BuildingOfficeIcon, ChatCircleDotsIcon, TrendDownIcon, TrendUpIcon, UserIcon, XIcon } from '@phosphor-icons/react'
import { MoreDots } from '@/components/more-dots'
import { Skeleton } from '@/components/ui/skeleton'
import { Title } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { FieldIcon } from '../../home/parts'
import { setSidePanel } from '../../nav/page-scroll'
import { RequestTown } from '../../nav/request-town'
import type { AskHandle } from '../ask-dock'
import { useDock } from '../dock'
import { BackTitle } from '../back-title'
import { DOMAIN_FRAMES, OTHER_FRAME } from '../domains'
import type { AssemblyFields, AssemblyTopic, AssemblyTopicDetail, AssemblyTrend } from '../../server/assembly-routes'

export type AssemblyProps = {
  code: string
  name: string
  path: string
  sitekey: string
  topics: AssemblyTopic[]
  trend: AssemblyTrend | null
  fields: AssemblyFields | null
}

const FRAMES = [...DOMAIN_FRAMES, OTHER_FRAME]
const FIELD_NAME = new Map(FRAMES.map((f) => [f.id, f.name]))
const fieldOf = (t: AssemblyTopic) => (FIELD_NAME.has(t.domain) ? t.domain : OTHER_FRAME.id)
const WIDE_QUERY = '(min-width: 768px)'
const PANEL_WIDTH = 520
const CARD_BATCH_SIZE = 20
const COLUMN = 'mx-auto w-full max-w-[720px]'

const percent = (v: number) => `${(v * 100).toFixed(1)}%`
const fiscalLabel = (y: number) => (y >= 2019 ? `R${y - 2018}` : String(y))
const dateLabel = (d: string) => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number]
  return `${y >= 2019 ? `R${y - 2018}` : y}年${m}月${day}日`
}

type Group = { id: string; name: string; icon: React.ReactNode; topics: AssemblyTopic[]; trend?: string; direction?: keyof typeof DIRECTION }

export function AssemblyPage({ code, name, path, sitekey, topics, trend, fields: fieldTrends }: AssemblyProps) {
  const ask = React.useRef<AskHandle | null>(null)
  const [picked, setPicked] = React.useState<string | null>(null)
  const [open, setOpen] = React.useState<AssemblyTopic | null>(null)
  const [asking, setAsking] = React.useState<AssemblyTopic | null>(null)
  const trendOf = React.useMemo(() => new Map([...(trend?.items ?? [])].reverse().map((i) => [i.topic.topic_id, i])), [trend])
  const groups = React.useMemo<Group[]>(() => {
    const byId = new Map(topics.map((t) => [t.topic_id, t]))
    const fieldTrendOf = new Map((fieldTrends?.fields ?? []).map((f) => [f.domain, f.trend]))
    const directions = (['rising', 'settling'] as const).map((d) => {
      const { group: name, Icon } = DIRECTION[d]
      const ids = new Set((trend?.items ?? []).filter((i) => i.direction === d).map((i) => i.topic.topic_id))
      return { id: d, name, icon: <Icon className="size-4" aria-hidden="true" />, topics: [...ids].flatMap((id) => byId.get(id) ?? []), direction: d }
    })
    const fields = FRAMES.map((f) => ({ id: f.id, name: f.name, icon: <FieldIcon id={f.id} className="size-4" />, topics: topics.filter((t) => fieldOf(t) === f.id), trend: fieldTrendOf.get(f.id) }))
    return [...directions, ...fields].filter((g) => g.topics.length)
  }, [topics, trend, fieldTrends])
  const group = groups.find((g) => g.id === picked) ?? groups[0]
  const maxShare = Math.max(0.01, ...topics.flatMap((t) => t.shares.map((s) => s.share)))
  useDock({ name, code, sitekey, year: new Date().getFullYear(), section: '議会', page: `${name}の議会の頁`, askLabel: `${name}の議会について質問`, detail: () => {
    const t = open ?? asking
    return t ? `開いている論点: ${t.name}（topic_id ${t.topic_id}）。${t.summary}` : ''
  }, handle: ask, startOpen: false })

  return (
    <div className="@container">
      <div className="sticky top-(--site-header) z-20 transition-[top] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none glass border-b">
        <div className="mx-auto flex h-[52px] max-w-[1120px] items-center gap-2 px-4">
          <BackTitle href={path} town={name} title="議会" />
        </div>
      </div>
      <div className="mx-auto flex max-w-[1120px] flex-col gap-10 px-4 pt-6 pb-48">
        {!topics.length ? (
          <section className="flex flex-col items-start gap-3 py-10">
            <Title size="h2">{name}の会議録はまだ入っていません</Title>
            <p className="text-base leading-relaxed text-muted-foreground">会議録が入ると、議会で何が話されているかを論点ごとに見られます。</p>
            <RequestTown>{name}の会議録を入れてほしいと送る</RequestTown>
          </section>
        ) : (
          <>
            <section aria-labelledby="topics-title" className="flex flex-col gap-4">
              <div className={cn(COLUMN, 'flex flex-col gap-4')}>
                <Title size="h2" id="topics-title">議会の論点</Title>
                {trend ? <p className="text-base leading-relaxed">{trend.lead}</p> : null}
              </div>
              <ToggleGroup aria-label="論点のまとまり" variant="chip" size="chip" value={group ? [group.id] : []} onValueChange={(v) => { if (v[0]) setPicked(v[0]) }} className="w-[100cqw] rounded-none sticky top-[calc(var(--site-header)+52px)] z-10 mx-[calc(50%-50cqw)] flex gap-2 overflow-x-auto glass px-[max(16px,calc((100cqw-720px)/2))] py-2 [scrollbar-width:none]">
                {groups.map((g) => (
                  <ToggleGroupItem key={g.id} value={g.id}>
                    {g.icon}
                    {g.name}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              {group ? <TopicGroup key={group.id} group={group} trendOf={trendOf} maxShare={maxShare} open={open} onOpen={setOpen} /> : null}
            </section>
          </>
        )}
      </div>
      {open ? <TopicPanel key={open.topic_id} topic={open} trend={trendOf.get(open.topic_id)} maxShare={maxShare} onClose={() => setOpen(null)} onAsk={() => { setAsking(open); setOpen(null); ask.current?.openAsk() }} /> : null}
    </div>
  )
}

const DIRECTION = {
  rising: { label: '急上昇', group: '関心が集まっている', Icon: TrendUpIcon, markClass: 'text-primary', headingClass: '[&_svg]:text-primary' },
  settling: { label: '落ち着いている', group: '落ち着いてきた', Icon: TrendDownIcon, markClass: 'text-muted-foreground', headingClass: '[&_svg]:text-muted-foreground' },
} as const

function TopicGroup({ group, trendOf, maxShare, open, onOpen }: { group: Group; trendOf: ReadonlyMap<string, AssemblyTrend['items'][number]>; maxShare: number; open: AssemblyTopic | null; onOpen: (t: AssemblyTopic) => void }) {
  const [n, setN] = React.useState(CARD_BATCH_SIZE)
  return (
    <>
      <section aria-labelledby={`group-${group.id}`} className={cn(COLUMN, 'flex flex-col pt-2')}>
        <div className="flex flex-col gap-2 border-b pb-4">
          <Title size="h3" id={`group-${group.id}`} className={cn('inline-flex items-center gap-2 [&_svg]:size-5', group.direction ? DIRECTION[group.direction].headingClass : '[&_svg]:text-primary')}>
            {group.icon}
            {group.name}
          </Title>
          {group.trend ? <p className="text-base leading-relaxed text-muted-foreground">{group.trend}</p> : null}
        </div>
        {group.topics.slice(0, n).map((t) => <TopicCard key={t.topic_id} topic={t} direction={trendOf.get(t.topic_id)?.direction} maxShare={maxShare} active={open?.topic_id === t.topic_id} onOpen={() => onOpen(t)} />)}
      </section>
      {group.topics.length > n ? <MoreDots key={n} onVisible={() => setN((x) => x + CARD_BATCH_SIZE)} /> : null}
    </>
  )
}

function TopicCard({ topic, direction, maxShare, active, onOpen }: { topic: AssemblyTopic; direction?: keyof typeof DIRECTION; maxShare: number; active: boolean; onOpen: () => void }) {
  const mark = direction ? DIRECTION[direction] : null
  return (
    <article className={cn('relative flex flex-col gap-2 border-b py-5 transition-transform active:scale-[0.99]', active && 'border-l-2 border-l-primary pl-4')}>
      <button type="button" onClick={onOpen} className="absolute inset-0 z-10 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="sr-only">{topic.name}を開く</span>
      </button>
      {mark ? <span className={cn('inline-flex items-center gap-1 text-sm font-medium', mark.markClass)}><mark.Icon className="size-4" aria-hidden="true" />{mark.label}</span> : null}
      <Title size="headline" as="h4">{topic.name}</Title>
      <p className="line-clamp-2 text-base leading-relaxed">{topic.summary}</p>
      <Figures topic={topic} maxShare={maxShare} />
    </article>
  )
}

function Figures({ topic, maxShare }: { topic: AssemblyTopic; maxShare: number }) {
  return (
    <div className="grid grid-cols-2 items-start gap-6 pt-1 @max-sm:grid-cols-1">
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">発言の割合</span>
        <div className="flex h-16 items-end gap-2">
          {topic.shares.map((s) => (
            <div key={s.fiscal_year} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-xs tabular-nums text-muted-foreground">{percent(s.share)}</span>
              <div className={cn('w-full rounded-t-sm', s.partial ? 'bg-(--shade-3)' : 'bg-primary')} style={{ height: `${Math.max(2, (s.share / maxShare) * 40)}px` }} />
              <span className="text-xs text-muted-foreground">{fiscalLabel(s.fiscal_year)}{s.partial ? '途中' : ''}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">取り上げた議員 <span className="tabular-nums text-foreground">{topic.seats ? `${topic.members} / ${topic.seats}人` : `${topic.members}人`}</span></span>
        {topic.seats ? (
          <div className="grid w-fit grid-cols-10 gap-1" aria-hidden="true">
            {Array.from({ length: topic.seats }, (_, i) => <span key={i} className={cn('size-3 rounded-full', i < topic.members ? 'bg-primary' : 'bg-muted')} />)}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function TopicPanel({ topic, trend, maxShare, onClose, onAsk }: { topic: AssemblyTopic; trend?: AssemblyTrend['items'][number]; maxShare: number; onClose: () => void; onAsk: () => void }) {
  const [detail, setDetail] = React.useState<AssemblyTopicDetail | null>(null)
  const [failed, setFailed] = React.useState(false)
  const [wide, setWide] = React.useState(() => matchMedia(WIDE_QUERY).matches)
  const dialog = React.useRef<HTMLDialogElement>(null)
  React.useEffect(() => {
    let live = true
    fetch(`/api/assembly-topics/${encodeURIComponent(topic.topic_id)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => live && setDetail(d as AssemblyTopicDetail))
      .catch(() => live && setFailed(true))
    return () => void (live = false)
  }, [topic.topic_id])
  React.useEffect(() => {
    const media = matchMedia(WIDE_QUERY)
    const body = document.body.style
    const saved = body.overflow
    const apply = () => {
      setWide(media.matches)
      setSidePanel('topic', media.matches ? PANEL_WIDTH : 0)
      body.overflow = media.matches ? saved : 'hidden'
    }
    apply()
    media.addEventListener('change', apply)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => {
      media.removeEventListener('change', apply)
      window.removeEventListener('keydown', esc)
      body.overflow = saved
      setSidePanel('topic', 0)
    }
  }, [onClose])
  React.useLayoutEffect(() => {
    const el = dialog.current
    if (wide || !el) return
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    el.showModal()
    return () => {
      el.close()
      back?.focus()
    }
  }, [wide])
  const content = (
    <div className="flex flex-col gap-6 p-5 pb-16">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><FieldIcon id={topic.domain} className="size-4 text-primary" />{FIELD_NAME.get(topic.domain) ?? 'その他'}</span>
          <Title size="h2" id="topic-panel-title">{topic.name}</Title>
        </div>
        <button type="button" onClick={onClose} aria-label="閉じる" className="-mr-2 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground"><XIcon className="size-5" aria-hidden="true" /></button>
      </div>
      <p className="text-base leading-relaxed">{topic.summary}</p>
      <Figures topic={topic} maxShare={maxShare} />
      {trend ? (
        <section aria-labelledby="topic-trend-title" className="flex flex-col gap-1">
          <Title size="h3" id="topic-trend-title">{DIRECTION[trend.direction].group}</Title>
          <p className="text-base leading-relaxed">{trend.body}</p>
          <p className="text-sm text-muted-foreground">風土記の見立て（AI が書いた推測）</p>
        </section>
      ) : null}
      <section aria-labelledby="flow-title" className="flex flex-col gap-4">
        <Title size="h3" id="flow-title">議会での流れ</Title>
        {failed ? <p className="text-sm text-muted-foreground">読み込めませんでした。少し待ってから開き直してください。</p> : !detail ? (
          <div className="flex flex-col gap-3" aria-busy="true" aria-label="読み込み中"><Skeleton className="h-32 rounded-lg" /><Skeleton className="h-32 rounded-lg" /></div>
        ) : (
          detail.flow.map((m) => (
            <article key={m.meeting_id} className="flex flex-col gap-3 border-b pb-5 last:border-b-0">
              <a href={m.source_url} target="_blank" rel="noopener" className="text-sm font-semibold underline underline-offset-4 hover:decoration-2">{dateLabel(m.held_on)}・{m.body_name}</a>
              <Speech icon={<UserIcon className="size-4" aria-hidden="true" />} role={m.member.role} name={m.member.name} body={m.member.body} span={m.member.span} />
              {m.official ? <Speech icon={<BuildingOfficeIcon className="size-4" aria-hidden="true" />} role={m.official.role} name={m.official.name} body={m.official.body} /> : null}
            </article>
          ))
        )}
      </section>
      <Card interactive render={<button type="button" onClick={onAsk} />}>
        <CardContent className="flex items-center gap-4">
          <ChatCircleDotsIcon className="size-6 shrink-0 text-primary" aria-hidden="true" />
          <CardTitle size="headline" as="span" className="min-w-0 flex-1">この論点について AI に聞く</CardTitle>
          <ArrowRightIcon className="size-5 shrink-0 text-primary" aria-hidden="true" />
        </CardContent>
      </Card>
    </div>
  )
  return wide ? (
    <aside aria-labelledby="topic-panel-title" className="fixed top-0 right-0 bottom-0 z-30 overflow-y-auto border-l glass" style={{ width: PANEL_WIDTH }}>{content}</aside>
  ) : (
    <dialog
      ref={dialog}
      aria-labelledby="topic-panel-title"
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="inset-x-0 top-auto bottom-0 m-0 max-h-[88dvh] w-full max-w-none overflow-y-auto rounded-t-2xl p-0 text-foreground glass outline-none backdrop:bg-(--night)/30"
    >
      <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-muted" aria-hidden="true" />
      {content}
    </dialog>
  )
}

function Speech({ icon, role, name, body, span }: { icon: React.ReactNode; role: string; name: string | null; body: string; span?: [number, number] }) {
  const [full, setFull] = React.useState(false)
  const head = span ? body.slice(span[0], span[1]) : body.slice(0, 300)
  const more = span ? body.length > span[1] - span[0] : body.length > 300
  return (
    <div className="flex flex-col gap-1">
      <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">{icon}{role}{name ? ` ${name}` : ''}</span>
      {full ? (
        <p className="whitespace-pre-wrap text-base leading-relaxed">
          {span ? <>{body.slice(0, span[0])}<strong>{body.slice(span[0], span[1])}</strong>{body.slice(span[1])}</> : body}
        </p>
      ) : (
        <p className="whitespace-pre-wrap text-base leading-relaxed">{head}{more ? '…' : ''}</p>
      )}
      {more ? <button type="button" onClick={() => setFull(!full)} className="self-start text-sm underline underline-offset-4 hover:decoration-2">{full ? '畳む' : '発言の全文を読む'}</button> : null}
    </div>
  )
}
