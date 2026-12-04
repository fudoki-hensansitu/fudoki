// 議会の論点: 1つの自治体の議会の論点（ベクトルの近い議員の区間の束）と、それを読んだ傾向。
// 論点は scripts/assembly-topics/topics.py と手元の AI が書き、傾向は同梱の JSON（trends/）。設計は docs/prd/assembly-topics/dd.md、置き場は ADR 0059。

export type YearShare = {
  fiscal_year: number
  /** その年度にどれかの論点に振った議員の区間のうち、この論点の区間の割合 */
  share: number
  /** 年度の途中までの数字（今年度か、会議録の取り込みが年度の途中から始まる年度）。growth には使わない */
  partial: boolean
}

/** 論点。一覧・詳細・傾向で同じ形 */
export type Topic = {
  /** 131024:t001 のように自治体コードを頭に付ける */
  topic_id: string
  name: string
  /** 札などに出す短い名前 */
  short: string
  /** 何が話されているかの2〜3文。AI が会議録から書いた */
  summary: string
  /** 分野（風土記の分野の id。bosai・fukushi・kyoiku など） */
  domain: string
  /** 終わった直近3年度と今年度の発言の割合 */
  shares: YearShare[]
  /** 途中でない年度の最初と最後の割合の差。そうした年度が2つ未満なら空 */
  growth: number | null
  /** 窓（終わった直近3年度と今年度）の中でこの論点を取り上げた議員の数 */
  members: number
  /** 議会の定数。members が定数を超えたら空 */
  seats: number | null
}

/** 発言。話し手は印字を役職と名前に分けたもの */
export type Speech = {
  seq: number
  /** 議員は「議員」、区側は印字の役職。分けられないときは印字のまま */
  role: string
  /** 議員はフルネーム、区側は姓。分けられないときは空 */
  name: string | null
  /** 発言の全文（会議録の印字のまま） */
  body: string
}

export type FlowMeeting = {
  meeting_id: string
  /** 開催日（YYYY-MM-DD） */
  held_on: string
  /** 会議の場（本会議・予算特別委員会など） */
  body_name: string
  /** 会議録の出典 */
  source_url: string
  /** 議員の発言。span は論点に一番近い区間の位置（body の UTF-16 の位置） */
  member: Speech & { span: [number, number] }
  /** 直後の区側の発言。先に議員が話したら空。答弁と対応づけたものではない */
  official: Speech | null
}

export type TopicDetail = Topic & { /** 議会での流れ。新しい5会議まで */ flow: FlowMeeting[] }

export type TrendItem = {
  /** rising は関心が集まっている、settling は落ち着いてきた */
  direction: 'rising' | 'settling'
  title: string
  /** 風土記の見立て（推測） */
  body: string
  /** 指している論点 */
  topic: Topic
}

export type Trend = {
  jurisdiction_code: string
  /** 書いた日（YYYY-MM-DD） */
  written_on: string
  /** 全体の見立て。傾向は全体が風土記の推測 */
  lead: string
  /** 向きごとに4つまで */
  items: TrendItem[]
}

/** 同梱の傾向の JSON の形（topics.py が検査してから commit する） */
export type TrendJson = {
  jurisdiction_code: string
  written_on: string
  lead: string
  items: { direction: 'rising' | 'settling'; topic_id: string; title: string; body: string }[]
}

/**
 * 分野ごとの傾向。議会の論点を分野ごとに束ねて読むときの、その分野で関心が集まっていること・落ち着いてきたことの見立て。
 * 傾向（Trend）と同じく風土記の推測で、見立てを書ける分野だけを持つ（12-04 yuito「事実が知りたいんじゃなくてトレンド」）
 */
export type Fields = {
  jurisdiction_code: string
  /** 書いた日（YYYY-MM-DD） */
  written_on: string
  /** 分野ごとの傾向。頁の分野の並びで、見立てを書けた分野だけ */
  fields: { domain: string; trend: string }[]
}

export type Council = { jurisdiction_code: string; effective_on: string; seats: number; source_url: string }

/** started は取り込んだ最初の会議の日。それより前に始まる年度は途中から（partial） */
export type Window = { done: number[]; current: number; started?: string | null }

/** 4月〜翌3月の年度（2025 は R7） */
export function fiscalYearOf(heldOn: string): number {
  const y = Number(heldOn.slice(0, 4))
  return Number(heldOn.slice(5, 7)) >= 4 ? y : y - 1
}

/** 年度が途中までの数字か: 今年度か、取り込みが年度の最初の月より後から始まる年度 */
const partialYear = (w: Window, y: number) => y === w.current || (!!w.started && w.started > `${y}-04-30`)

/** 窓: 終わった直近3年度と今年度 */
export function windowOf(today: string): Window {
  const current = fiscalYearOf(today)
  return { done: [current - 3, current - 2, current - 1], current }
}

/** 窓の始めの日（終わった年度の最初の4月1日） */
export const windowStart = (w: Window) => `${w.done[0]}-04-01`

/** その日に効いている定数 */
export function seatsOn(councils: readonly Council[], code: string, date: string): number | null {
  const hit = councils.filter((c) => c.jurisdiction_code === code && c.effective_on <= date).sort((a, b) => b.effective_on.localeCompare(a.effective_on))[0]
  return hit?.seats ?? null
}

export type TopicRow = { topic_id: string; name: string; short: string; summary: string; domain: string }

/**
 * 論点の数字。counts は (論点, 年度, 区間の数)、members は論点ごとの議員の数。
 * 割合の分母は、その年度にどれかの論点に振った区間の合計（totals。省くと counts の合計）。
 */
export function statsOf(
  row: TopicRow,
  counts: readonly { topic_id: string; fiscal_year: number; n: number }[],
  totals: ReadonlyMap<number, number>,
  members: number,
  window: Window,
  seats: number | null
): Topic {
  const years = [...window.done, window.current]
  const mine = new Map(counts.filter((c) => c.topic_id === row.topic_id).map((c) => [c.fiscal_year, c.n]))
  const shares = years.map((y) => ({ fiscal_year: y, share: totals.get(y) ? (mine.get(y) ?? 0) / totals.get(y)! : 0, partial: partialYear(window, y) }))
  const done = shares.filter((s) => !s.partial && totals.get(s.fiscal_year))
  return {
    ...row,
    shares,
    growth: done.length >= 2 ? done.at(-1)!.share - done[0]!.share : null,
    members,
    seats: seats !== null && members <= seats ? seats : null,
  }
}

/** 年度ごとの割合の分母（その年度にどれかの論点に振った区間の数） */
export function totalsOf(counts: readonly { fiscal_year: number; n: number }[]): Map<number, number> {
  const t = new Map<number, number>()
  for (const c of counts) t.set(c.fiscal_year, (t.get(c.fiscal_year) ?? 0) + c.n)
  return t
}

/** 傾向の JSON の項目に論点を入れる。指している論点が無い項目は落とす（傾向は Git の JSON で、論点と同じ書き込みにできないため） */
export function trendOf(json: TrendJson, topics: ReadonlyMap<string, Topic>): Trend {
  return {
    jurisdiction_code: json.jurisdiction_code,
    written_on: json.written_on,
    lead: json.lead,
    items: json.items.flatMap((i) => {
      const topic = topics.get(i.topic_id)
      return topic ? [{ direction: i.direction, title: i.title, body: i.body, topic }] : []
    }),
  }
}

const MEMBER_SUFFIX = /(?:副委員長|委員長|副議長|議長|委員|議員|君)$/

export type SpeakerKind = 'member' | 'chair' | 'official' | 'other'

/**
 * 印字の話し手を役職と名前に分ける。
 * - 議員は本会議の「六番（白須夏議員）」も委員会の「小栗委員」も役職を「議員」にそろえ、名前はフルネーム（無ければ印字から呼び方を外したもの）。
 * - 区側は本会議の「区長（山本泰人君）」なら括弧の外が役職・中が名前。委員会の「平川地域振興課長」は、本会議に出た役職（roles）で末尾が一致するものを役職、残りを姓にする。
 * - 分けられないときは印字のまま役職に入れる。
 */
export function speakerOf(label: string, kind: SpeakerKind, memberName: string | null, roles: readonly string[] = []): { role: string; name: string | null } {
  const paren = label.match(/^(.*?)[（(](.+?)[）)]$/)
  if (kind === 'member') {
    const raw = (paren ? paren[2]! : label).replace(MEMBER_SUFFIX, '').trim()
    return { role: '議員', name: memberName ?? (raw || null) }
  }
  if (kind !== 'official') return { role: label, name: null }
  if (paren) return { role: paren[1]!.trim(), name: paren[2]!.replace(/君$/, '').trim() || null }
  const role = [...roles].sort((a, b) => b.length - a.length).find((r) => label.endsWith(r) && label.length > r.length)
  return role ? { role, name: label.slice(0, label.length - role.length) } : { role: label, name: null }
}
