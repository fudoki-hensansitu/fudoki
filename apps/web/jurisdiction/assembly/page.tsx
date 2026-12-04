// 議会の頁（/tokyo/chuo/assembly）。会議録の議員の発言を AI が束ねた論点を、直近の傾向・分野のチップ・論点の札で並べ、札を押すと詳細を開く
// （PC は右のパネル、スマホは下のドロワー）。設計は docs/prd/assembly-topics/dd.md の 6.
import * as React from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import { ArrowRightIcon, BuildingOfficeIcon, CaretLeftIcon, CaretRightIcon, ChatCircleDotsIcon, TrendDownIcon, TrendUpIcon, UserIcon, XIcon } from '@phosphor-icons/react'
import { MoreDots } from '@/components/more-dots'
import { Skeleton } from '@/components/ui/skeleton'
import { Title } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { FieldIcon } from '../../home/parts'
import { Link } from '../../nav/link'
import { setSidePanel } from '../../nav/page-scroll'
import { RequestTown } from '../../nav/request-town'
import { AskDock, type AskHandle } from '../ask-dock'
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
/** 分野の枠に無い domain は「その他」に寄せる */
const fieldOf = (t: AssemblyTopic) => (FIELD_NAME.has(t.domain) ? t.domain : OTHER_FRAME.id)
const WIDE_QUERY = '(min-width: 768px)'
const PANEL_WIDTH = 520
/** 論点の札は手元に全部あるが、下まで来たら続きを描く（web の一覧は無限スクロール） */
const STEP = 20

const percent = (v: number) => `${(v * 100).toFixed(1)}%`
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${(Math.abs(v) * 100).toFixed(1)}%`
const fiscalLabel = (y: number) => (y >= 2019 ? `R${y - 2018}` : String(y))
/** 2026-03-17 → R8年3月17日 */
const dateLabel = (d: string) => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number]
  return `${y >= 2019 ? `R${y - 2018}` : y}年${m}月${day}日`
}

/** 分野の絞り込みの「すべて」の値 */
const ALL = 'all'

export function AssemblyPage({ code, name, path, sitekey, topics, trend, fields: summaries }: AssemblyProps) {
  const ask = React.useRef<AskHandle | null>(null)
  const [field, setField] = React.useState<string | null>(null)
  const [open, setOpen] = React.useState<AssemblyTopic | null>(null)
  // AI に聞くときはパネルを閉じるので、聞いている論点はパネルと別に持つ
  const [asking, setAsking] = React.useState<AssemblyTopic | null>(null)
  const byId = React.useMemo(() => new Map(topics.map((t) => [t.topic_id, t])), [topics])
  // 傾向の項目の見立ての文は頁の頭に並べず、その論点を開いたパネルに出す
  const trendOf = React.useMemo(() => new Map([...(trend?.items ?? [])].reverse().map((i) => [i.topic.topic_id, i])), [trend])
  const fields = FRAMES.filter((f) => topics.some((t) => fieldOf(t) === f.id))
  const shown = field ? topics.filter((t) => fieldOf(t) === field) : topics
  const summaryOf = React.useMemo(() => new Map((summaries?.fields ?? []).map((f) => [f.domain, f.summary])), [summaries])
  // 発言の割合の棒は全部の論点で同じ物差しにする
  const scale = Math.max(0.01, ...topics.flatMap((t) => t.shares.map((s) => s.share)))

  return (
    <div className="@container">
      <div className="sticky top-(--site-header) z-20 transition-[top] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none glass border-b">
        <div className="mx-auto flex h-[52px] max-w-[1120px] items-center gap-2 px-4">
          <Link href={path} aria-label={`${name}へ戻る`} className="-ml-2 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground"><CaretLeftIcon className="size-5" aria-hidden="true" /></Link>
          <Title size="headline" as="h1" className="min-w-0 flex-1 truncate">議会</Title>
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
            {trend ? <TrendSection trend={trend} onOpen={(id) => setOpen(byId.get(id) ?? null)} /> : null}
            <section aria-labelledby="topics-title" className="flex flex-col gap-4">
              <div className="flex max-w-[720px] flex-col gap-2">
                <Title size="h2" id="topics-title">議会の論点</Title>
                {summaries ? <p className="text-base leading-relaxed">{summaries.overview}</p> : null}
              </div>
              <ToggleGroup aria-label="分野" variant="chip" size="chip" value={[field ?? ALL]} onValueChange={(v) => { if (v[0]) setField(v[0] === ALL ? null : v[0]) }} className="w-auto rounded-none sticky top-[calc(var(--site-header)+52px)] z-10 -mx-4 flex gap-2 overflow-x-auto glass px-4 py-2 [scrollbar-width:none]">
                <ToggleGroupItem value={ALL}>すべて</ToggleGroupItem>
                {fields.map((f) => (
                  <ToggleGroupItem key={f.id} value={f.id}>
                    <FieldIcon id={f.id} className="size-4" />
                    {f.name}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <TopicGroups key={field ?? ''} topics={shown} fields={fields} summaryOf={summaryOf} scale={scale} open={open} onOpen={setOpen} />
            </section>
          </>
        )}
      </div>
      {open ? <TopicPanel key={open.topic_id} topic={open} trend={trendOf.get(open.topic_id)} scale={scale} onClose={() => setOpen(null)} onAsk={() => { setAsking(open); setOpen(null); ask.current?.openAsk() }} /> : null}
      <AskDock name={name} code={code} sitekey={sitekey} year={new Date().getFullYear()} section="議会" page={`${name}の議会の頁`} ask={`${name}の議会について質問`} detail={() => {
        const t = open ?? asking
        return t ? `開いている論点: ${t.name}（topic_id ${t.topic_id}）。${t.summary}` : ''
      }} handle={ask} startOpen={false} />
    </div>
  )
}

/**
 * 直近の傾向。全体の見立て（lead）の下に、向きごとの項目を角丸の囲みの行で並べる（iOS のグループの一覧の組み方）。
 * 行は項目の名前と増減だけにし、項目の見立ての文は押して開く論点のパネルで読む。
 */
function TrendSection({ trend, onOpen }: { trend: AssemblyTrend; onOpen: (topicId: string) => void }) {
  const groups = [
    { direction: 'rising' as const, label: '関心が集まっている', Icon: TrendUpIcon },
    { direction: 'settling' as const, label: '落ち着いてきた', Icon: TrendDownIcon },
  ]
  return (
    <section aria-labelledby="trend-title" className="flex max-w-[720px] flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Title size="h2" id="trend-title">直近の傾向</Title>
        <p className="text-base leading-relaxed">{trend.lead}</p>
        <p className="text-sm text-muted-foreground">風土記の見立て。発言の割合の移り変わりと議会での流れから AI が書きました。</p>
      </div>
      {groups.map(({ direction, label, Icon }) => {
        const items = trend.items.filter((i) => i.direction === direction)
        if (!items.length) return null
        return (
          <div key={direction} className="flex flex-col gap-2">
            <Title size="headline" as="h3" className="inline-flex items-center gap-2 px-1 text-muted-foreground"><Icon className="size-4" aria-hidden="true" />{label}</Title>
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {items.map((i) => (
                <li key={i.topic.topic_id + i.title}>
                  <button type="button" onClick={() => onOpen(i.topic.topic_id)} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                    <span className="min-w-0 flex-1 text-base leading-snug">{i.title}</span>
                    {i.topic.growth !== null ? <span className={cn('shrink-0 text-sm tabular-nums', i.topic.growth > 0 ? 'text-primary' : 'text-(--ai)')}>{signed(i.topic.growth)}</span> : null}
                    <CaretRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </section>
  )
}

/**
 * 論点の札の一覧。分野の並び（チップと同じ）で束ね、分野ごとに見出し・分野の要約・札を縦一列に置く。
 * 札は分野の順に並べた先頭から STEP ずつ描く。分野を変えたら key で数え直す
 */
function TopicGroups({ topics, fields, summaryOf, scale, open, onOpen }: { topics: AssemblyTopic[]; fields: typeof FRAMES; summaryOf: ReadonlyMap<string, string>; scale: number; open: AssemblyTopic | null; onOpen: (t: AssemblyTopic) => void }) {
  const [n, setN] = React.useState(STEP)
  const ordered = fields.flatMap((f) => topics.filter((t) => fieldOf(t) === f.id))
  const drawn = ordered.slice(0, n)
  return (
    <>
      <div className="flex max-w-[720px] flex-col gap-12 pt-2">
        {fields.map((f) => {
          const all = ordered.filter((t) => fieldOf(t) === f.id)
          const items = drawn.filter((t) => fieldOf(t) === f.id)
          if (!items.length) return null
          const summary = summaryOf.get(f.id)
          return (
            <section key={f.id} aria-labelledby={`field-${f.id}`} className="flex flex-col">
              <div className="flex flex-col gap-2 border-b pb-4">
                <Title size="h3" id={`field-${f.id}`} className="inline-flex items-center gap-2">
                  <FieldIcon id={f.id} className="size-5 text-primary" />
                  {f.name}
                  <span className="text-base font-normal tabular-nums text-muted-foreground">{all.length}</span>
                </Title>
                {summary ? <p className="text-base leading-relaxed text-muted-foreground">{summary}</p> : null}
              </div>
              {items.map((t) => <TopicCard key={t.topic_id} topic={t} scale={scale} active={open?.topic_id === t.topic_id} onOpen={() => onOpen(t)} />)}
            </section>
          )
        })}
      </div>
      {ordered.length > n ? <MoreDots key={n} onVisible={() => setN((x) => x + STEP)} /> : null}
    </>
  )
}

function TopicCard({ topic, scale, active, onOpen }: { topic: AssemblyTopic; scale: number; active: boolean; onOpen: () => void }) {
  return (
    <article className={cn('relative flex flex-col gap-2 border-b py-5 transition-transform active:scale-[0.99]', active && 'border-l-2 border-l-primary pl-4')}>
      <button type="button" onClick={onOpen} className="absolute inset-0 z-10 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="sr-only">{topic.name}を開く</span>
      </button>
      <Title size="headline" as="h4">{topic.name}</Title>
      <p className="line-clamp-2 text-base leading-relaxed">{topic.summary}</p>
      <Figures topic={topic} scale={scale} />
    </article>
  )
}

/** 札の下の2つの図: 発言の割合（年度ごとの棒）と取り上げた議員（定数の席の点） */
function Figures({ topic, scale }: { topic: AssemblyTopic; scale: number }) {
  return (
    <div className="grid grid-cols-2 items-end gap-6 pt-1">
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">発言の割合</span>
        <div className="flex h-16 items-end gap-2">
          {topic.shares.map((s) => (
            <div key={s.fiscal_year} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-xs tabular-nums text-muted-foreground">{percent(s.share)}</span>
              <div className={cn('w-full rounded-t-sm', s.partial ? 'bg-(--shade-3)' : 'bg-primary')} style={{ height: `${Math.max(2, (s.share / scale) * 40)}px` }} />
              <span className="text-xs text-muted-foreground">{fiscalLabel(s.fiscal_year)}{s.partial ? '途中' : ''}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">取り上げた議員 <span className="tabular-nums text-foreground">{topic.seats ? `${topic.members} / ${topic.seats}人` : `${topic.members}人`}</span></span>
        {topic.seats ? (
          <div className="grid grid-cols-10 gap-1" aria-hidden="true">
            {Array.from({ length: topic.seats }, (_, i) => <span key={i} className={cn('aspect-square rounded-full', i < topic.members ? 'bg-primary' : 'bg-muted')} />)}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function TopicPanel({ topic, trend, scale, onClose, onAsk }: { topic: AssemblyTopic; trend?: AssemblyTrend['items'][number]; scale: number; onClose: () => void; onAsk: () => void }) {
  const [detail, setDetail] = React.useState<AssemblyTopicDetail | null>(null)
  const [failed, setFailed] = React.useState(false)
  // パネルは押してから描くので、初回から画面幅で決める（PC で一度モーダルを開かない）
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
  // PC は右に並べ、一覧と別々にスクロールする（モードレス）。スマホは下のドロワーで、下の頁は動かさない
  React.useEffect(() => {
    const media = matchMedia(WIDE_QUERY)
    const body = document.body.style
    const saved = body.overflow
    const apply = () => {
      setWide(media.matches)
      setSidePanel(media.matches ? PANEL_WIDTH : 0)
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
      setSidePanel(0)
    }
  }, [onClose])
  // スマホのドロワーはモーダル。<dialog> の showModal で、背景を inert にし、フォーカスを中に閉じ込め、閉じたら開いたカードへ戻す
  // 閉じるときは dialog が DOM から外れる前に close し、開いたカードへフォーカスを明示的に戻す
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
      <Figures topic={topic} scale={scale} />
      {trend ? (
        <section aria-labelledby="topic-trend-title" className="flex flex-col gap-1">
          <Title size="h3" id="topic-trend-title">{trend.direction === 'rising' ? '関心が集まっている' : '落ち着いてきた'}</Title>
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
    // 幕（::backdrop）を押したときは target が dialog 自身になる。Esc は cancel で受けて state から閉じる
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

/** 発言。頭に話し手（アイコン・役職・名前）、本文は畳んで、開くと全文。議員の発言は論点に近い区間を太字にし、畳んでいる間はその区間だけを見せる */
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
