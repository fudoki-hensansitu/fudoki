export type YearShare = {
  fiscal_year: number
  share: number
  partial: boolean
}

export type Topic = {
  topic_id: string
  name: string
  short: string
  summary: string
  domain: string
  shares: YearShare[]
  growth: number | null
  members: number
  seats: number | null
}

export type Speech = {
  seq: number
  role: string
  name: string | null
  body: string
}

export type FlowMeeting = {
  meeting_id: string
  held_on: string
  body_name: string
  source_url: string
  member: Speech & { span: [number, number] }
  official: Speech | null
}

export type TopicDetail = Topic & { flow: FlowMeeting[] }

export type TrendItem = {
  direction: 'rising' | 'settling'
  title: string
  body: string
  topic: Topic
}

export type Trend = {
  jurisdiction_code: string
  written_on: string
  lead: string
  items: TrendItem[]
}

export type TrendJson = {
  jurisdiction_code: string
  written_on: string
  lead: string
  items: { direction: 'rising' | 'settling'; topic_id: string; title: string; body: string }[]
}

export type Fields = {
  jurisdiction_code: string
  written_on: string
  fields: { domain: string; trend: string }[]
}

export type Council = { jurisdiction_code: string; effective_on: string; seats: number; source_url: string }

export type Window = { done: number[]; current: number; minutesStartedOn?: string | null }

export function fiscalYearOf(heldOn: string): number {
  const y = Number(heldOn.slice(0, 4))
  return Number(heldOn.slice(5, 7)) >= 4 ? y : y - 1
}

const partialYear = (w: Window, y: number) => y === w.current || (!!w.minutesStartedOn && w.minutesStartedOn > `${y}-04-30`)

export function windowOf(today: string): Window {
  const current = fiscalYearOf(today)
  return { done: [current - 3, current - 2, current - 1], current }
}

export const windowStart = (w: Window) => `${w.done[0]}-04-01`

export function seatsOn(councils: readonly Council[], code: string, date: string): number | null {
  const hit = councils.filter((c) => c.jurisdiction_code === code && c.effective_on <= date).sort((a, b) => b.effective_on.localeCompare(a.effective_on))[0]
  return hit?.seats ?? null
}

export type TopicRow = { topic_id: string; name: string; short: string; summary: string; domain: string }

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

export function totalsOf(counts: readonly { fiscal_year: number; n: number }[]): Map<number, number> {
  const t = new Map<number, number>()
  for (const c of counts) t.set(c.fiscal_year, (t.get(c.fiscal_year) ?? 0) + c.n)
  return t
}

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

export function speakerOf(s: {
  speaker_label: string
  speaker_kind: SpeakerKind
  speaker_role: string | null
  speaker_name: string | null
  member_name: string | null
}): { role: string; name: string | null } {
  if (s.speaker_kind === 'member') {
    const paren = s.speaker_label.match(/^(.*?)[（(](.+?)[）)]$/)
    const raw = (paren ? paren[2]! : s.speaker_label).replace(MEMBER_SUFFIX, '').trim()
    return { role: '議員', name: s.member_name ?? (raw || null) }
  }
  if (s.speaker_kind === 'official') return { role: s.speaker_role ?? s.speaker_label, name: s.speaker_name }
  return { role: s.speaker_label, name: null }
}
