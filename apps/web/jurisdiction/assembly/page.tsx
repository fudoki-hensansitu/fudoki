// 議会の頁（/tokyo/chuo/assembly）。会議録の議員の発言を AI が束ねた論点を、全体の傾向と、束（関心が集まっている・落ち着いてきた・分野）のチップで1つずつ見せる論点の札で並べ、札を押すと詳細を開く
// （PC は右のパネル、スマホは下のドロワー）。設計は docs/prd/assembly-topics/dd.md の 6.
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
import { AskDock, type AskHandle } from '../ask-dock'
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
/** 分野の枠に無い domain は「その他」に寄せる */
const fieldOf = (t: AssemblyTopic) => (FIELD_NAME.has(t.domain) ? t.domain : OTHER_FRAME.id)
const WIDE_QUERY = '(min-width: 768px)'
const PANEL_WIDTH = 520
/** 論点の札は手元に全部あるが、下まで来たら続きを描く（web の一覧は無限スクロール） */
const STEP = 20
/** 論点の欄の1列。広い画面では頁の中央に寄せる */
const COLUMN = 'mx-auto w-full max-w-[720px]'

const percent = (v: number) => `${(v * 100).toFixed(1)}%`
const fiscalLabel = (y: number) => (y >= 2019 ? `R${y - 2018}` : String(y))
/** 2026-03-17 → R8年3月17日 */
const dateLabel = (d: string) => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number]
  return `${y >= 2019 ? `R${y - 2018}` : y}年${m}月${day}日`
}

/** 論点の束。傾向の2つ（関心が集まっている・落ち着いてきた）を先に、その後に分野を並べる。傾向の束の論点は分野の束にも出る */
type Group = { id: string; name: string; icon: React.ReactNode; topics: AssemblyTopic[]; trend?: string; direction?: keyof typeof DIRECTION }

export function AssemblyPage({ code, name, path, sitekey, topics, trend, fields: fieldTrends }: AssemblyProps) {
  const ask = React.useRef<AskHandle | null>(null)
  const [picked, setPicked] = React.useState<string | null>(null)
  const [open, setOpen] = React.useState<AssemblyTopic | null>(null)
  // AI に聞くときはパネルを閉じるので、聞いている論点はパネルと別に持つ
  const [asking, setAsking] = React.useState<AssemblyTopic | null>(null)
  // 傾向は節を立てず、論点の札に向きの印を付け、項目の見立ての文はその論点を開いたパネルに出す
  const trendOf = React.useMemo(() => new Map([...(trend?.items ?? [])].reverse().map((i) => [i.topic.topic_id, i])), [trend])
  // 「すべて」は持たず、いつも1つの束を見せる（12-04 yuito「全てはなくしてカテゴリごとに集約」）。最初は先頭の束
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
  // 発言の割合の棒は全部の論点で同じ物差しにする
  const scale = Math.max(0.01, ...topics.flatMap((t) => t.shares.map((s) => s.share)))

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
              {/* 論点の欄は頁の中央の1列（COLUMN）に寄せる。チップの帯は画面の幅いっぱい（@container の幅）に敷いて画面の端で切れるようにし、チップの頭だけ列にそろえる */}
              <div className={cn(COLUMN, 'flex flex-col gap-4')}>
                <Title size="h2" id="topics-title">議会の論点</Title>
                {trend ? <p className="text-base leading-relaxed">{trend.lead}</p> : null}
              </div>
              {/* チップは傾向の束と分野の束を切り替える。分野だけの切り替えではないので、届く名前を束にする */}
              <ToggleGroup aria-label="論点のまとまり" variant="chip" size="chip" value={group ? [group.id] : []} onValueChange={(v) => { if (v[0]) setPicked(v[0]) }} className="w-[100cqw] rounded-none sticky top-[calc(var(--site-header)+52px)] z-10 mx-[calc(50%-50cqw)] flex gap-2 overflow-x-auto glass px-[max(16px,calc((100cqw-720px)/2))] py-2 [scrollbar-width:none]">
                {groups.map((g) => (
                  <ToggleGroupItem key={g.id} value={g.id}>
                    {g.icon}
                    {g.name}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              {group ? <TopicGroup key={group.id} group={group} trendOf={trendOf} scale={scale} open={open} onOpen={setOpen} /> : null}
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
 * 傾向の向き。札の頭には短い label の印を付け、パネルと束の見出しには group を出す（文はどちらも関心が集まっている・落ち着いてきたを前提に書かれている）。
 * 色はデータの面の token だけで塗る（DESIGN.md。絵の色 --ai はデータの面に使わない）。集まっている方を青丹で強め、落ち着いた方は地の文の色に寄せる。
 * 色は印の文字（markClass）と見出しのアイコン（headingClass）で分ける。見出しの文字は分野の束と同じ地の文の色のままにする
 */
const DIRECTION = {
  rising: { label: '急上昇', group: '関心が集まっている', Icon: TrendUpIcon, markClass: 'text-primary', headingClass: '[&_svg]:text-primary' },
  settling: { label: '落ち着いている', group: '落ち着いてきた', Icon: TrendDownIcon, markClass: 'text-muted-foreground', headingClass: '[&_svg]:text-muted-foreground' },
} as const

/**
 * 1つの束の論点の札。見出し・分野の傾向・札を縦一列に置く（論点の数は出さない、12-04 yuito）。札は先頭から STEP ずつ描き、束を変えたら key で数え直す
 */
function TopicGroup({ group, trendOf, scale, open, onOpen }: { group: Group; trendOf: ReadonlyMap<string, AssemblyTrend['items'][number]>; scale: number; open: AssemblyTopic | null; onOpen: (t: AssemblyTopic) => void }) {
  const [n, setN] = React.useState(STEP)
  return (
    <>
      <section aria-labelledby={`group-${group.id}`} className={cn(COLUMN, 'flex flex-col pt-2')}>
        <div className="flex flex-col gap-2 border-b pb-4">
          {/* 束の見出しのアイコンは、傾向の束なら札の印と同じ色にする（同じ意味を同じ色に）。色はアイコンだけにし、見出しの文字は分野の束と同じにする */}
          <Title size="h3" id={`group-${group.id}`} className={cn('inline-flex items-center gap-2 [&_svg]:size-5', group.direction ? DIRECTION[group.direction].headingClass : '[&_svg]:text-primary')}>
            {group.icon}
            {group.name}
          </Title>
          {group.trend ? <p className="text-base leading-relaxed text-muted-foreground">{group.trend}</p> : null}
        </div>
        {group.topics.slice(0, n).map((t) => <TopicCard key={t.topic_id} topic={t} direction={trendOf.get(t.topic_id)?.direction} scale={scale} active={open?.topic_id === t.topic_id} onOpen={() => onOpen(t)} />)}
      </section>
      {group.topics.length > n ? <MoreDots key={n} onVisible={() => setN((x) => x + STEP)} /> : null}
    </>
  )
}

function TopicCard({ topic, direction, scale, active, onOpen }: { topic: AssemblyTopic; direction?: keyof typeof DIRECTION; scale: number; active: boolean; onOpen: () => void }) {
  const mark = direction ? DIRECTION[direction] : null
  return (
    <article className={cn('relative flex flex-col gap-2 border-b py-5 transition-transform active:scale-[0.99]', active && 'border-l-2 border-l-primary pl-4')}>
      <button type="button" onClick={onOpen} className="absolute inset-0 z-10 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="sr-only">{topic.name}を開く</span>
      </button>
      {mark ? <span className={cn('inline-flex items-center gap-1 text-sm font-medium', mark.markClass)}><mark.Icon className="size-4" aria-hidden="true" />{mark.label}</span> : null}
      <Title size="headline" as="h4">{topic.name}</Title>
      <p className="line-clamp-2 text-base leading-relaxed">{topic.summary}</p>
      <Figures topic={topic} scale={scale} />
    </article>
  )
}

/**
 * 札の下の2つの図: 発言の割合（年度ごとの棒）と取り上げた議員（定数の席の点）。
 * 2つのラベルは上端でそろえ、席の点は小さく固定して左の棒より重く見せない。幅の狭い画面では2列に収まらない（12px の点を10列並べると156px 要る）ので縦に積む
 */
function Figures({ topic, scale }: { topic: AssemblyTopic; scale: number }) {
  return (
    <div className="grid grid-cols-2 items-start gap-6 pt-1 @max-sm:grid-cols-1">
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
          <div className="grid w-fit grid-cols-10 gap-1" aria-hidden="true">
            {Array.from({ length: topic.seats }, (_, i) => <span key={i} className={cn('size-3 rounded-full', i < topic.members ? 'bg-primary' : 'bg-muted')} />)}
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
