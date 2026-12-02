// 議会の論点の集約: 1つの自治体の議会の論点（ベクトルの近い議員の区間の束）と、それを読んだ傾向。
// 論点は pipeline/assembly/topics.py と手元の AI が書き、傾向は同梱の JSON（trends/）。api は読むだけ（docs/prd/assembly-topics/dd.md の 5.）。
import { z } from 'zod'
import { fiscalYearOf, Speech } from '../assembly/domain'
import { FiscalYear, JurisdictionCode } from '../shared/domain'

export const TopicId = z.string().regex(/^\d{6}:t\d{3,}$/).describe('論点の ID（131024:t001 のように自治体コードを頭に付ける）')

export const YearShare = z.strictObject({
  fiscal_year: FiscalYear,
  share: z.number().min(0).max(1).describe('その年度にどれかの論点に振った議員の区間のうち、この論点の区間の割合'),
  partial: z.boolean().describe('年度の途中までの数字（今年度か、会議録の取り込みが年度の途中から始まる年度）。growth には使わない'),
})

/** 論点。一覧・詳細・傾向で同じ形 */
export const Topic = z.strictObject({
  topic_id: TopicId,
  name: z.string(),
  short: z.string().describe('札などに出す短い名前'),
  summary: z.string().describe('何が話されているかの2〜3文。AI が会議録から書いた'),
  domain: z.string().describe('分野（風土記の分野の id。bosai・fukushi・kyoiku など）'),
  shares: z.array(YearShare).describe('終わった直近3年度と今年度の発言の割合'),
  growth: z.number().nullable().describe('途中でない（partial でない）年度の最初と最後の割合の差。そうした年度が2つ未満なら空'),
  members: z.int().min(0).describe('窓（終わった直近3年度と今年度）の中でこの論点を取り上げた議員の数'),
  seats: z.int().nullable().describe('議会の定数。members が定数を超えたら空'),
})
export type Topic = z.infer<typeof Topic>

export const FlowMeeting = z.strictObject({
  meeting_id: z.string(),
  held_on: z.string().describe('開催日（YYYY-MM-DD）'),
  body_name: z.string().describe('会議の場（本会議・予算特別委員会など）'),
  source_url: z.string().describe('会議録の出典'),
  member: Speech.extend({ span: z.tuple([z.int(), z.int()]).describe('論点に一番近い区間の位置（body の UTF-16 の位置）') }).describe('議員の発言'),
  official: Speech.nullable().describe('直後の区側の発言。先に議員が話したら空。答弁と対応づけたものではない'),
})
export type FlowMeeting = z.infer<typeof FlowMeeting>

export const TrendItem = z.strictObject({
  direction: z.enum(['rising', 'settling']).describe('rising は関心が集まっている、settling は落ち着いてきた'),
  title: z.string(),
  body: z.string().describe('風土記の見立て（推測）'),
  topic: Topic.describe('指している論点'),
})

export const Trend = z.strictObject({
  jurisdiction_code: JurisdictionCode,
  written_on: z.string().describe('書いた日（YYYY-MM-DD）'),
  lead: z.string().describe('全体の見立て。傾向は全体が風土記の推測'),
  items: z.array(TrendItem).describe('向きごとに4つまで'),
})
export type Trend = z.infer<typeof Trend>

/** 同梱の傾向の JSON の形（topics.py が検査してから commit する） */
export const TrendJson = z.object({
  jurisdiction_code: JurisdictionCode,
  written_on: z.string(),
  lead: z.string(),
  items: z.array(z.object({ direction: z.enum(['rising', 'settling']), topic_id: z.string(), title: z.string(), body: z.string() })),
})
export type TrendJson = z.infer<typeof TrendJson>

export type Council = { jurisdiction_code: string; effective_on: string; seats: number; source_url: string }

/** started は取り込んだ最初の会議の日。それより前に始まる年度は途中から（partial） */
export type Window = { done: number[]; current: number; started?: string | null }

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
