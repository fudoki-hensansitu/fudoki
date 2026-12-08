import type { ApiCall } from '../fudoki-api'
import { FudokiApiError } from '../fudoki-api'
import type { WebDatabase } from '../env'
import councilsJson from './councils.json'
import {
  seatsOn,
  speakerOf,
  statsOf,
  totalsOf,
  trendOf,
  windowOf,
  windowStart,
  type Council,
  type Fields,
  type FlowMeeting,
  type SpeakerKind,
  type Topic,
  type TopicDetail,
  type TopicRow,
  type Trend,
  type TrendJson,
  type Window,
} from './domain'
import t131024 from './trends/131024.json'
import t131105 from './trends/131105.json'
import t131121 from './trends/131121.json'
import t131156 from './trends/131156.json'
import t131164 from './trends/131164.json'
import t131229 from './trends/131229.json'
import t133621 from './trends/133621.json'
import t133647 from './trends/133647.json'
import t134015 from './trends/134015.json'
import f131024 from './fields/131024.json'
import f131105 from './fields/131105.json'
import f131121 from './fields/131121.json'
import f131156 from './fields/131156.json'
import f131164 from './fields/131164.json'
import f131229 from './fields/131229.json'
import f133621 from './fields/133621.json'
import f133647 from './fields/133647.json'
import f134015 from './fields/134015.json'

const COUNCILS = councilsJson.councils as Council[]
const TRENDS: Record<string, TrendJson> = Object.fromEntries(
  ([t131024, t131105, t131121, t131156, t131164, t131229, t133621, t133647, t134015] as TrendJson[]).map((t) => [t.jurisdiction_code, t])
)

const FIELDS: Record<string, Fields> = Object.fromEntries(
  ([f131024, f131105, f131121, f131156, f131164, f131229, f133621, f133647, f134015] as Fields[]).map((f) => [f.jurisdiction_code, f])
)

export const TOPIC_ID = /^\d{6}:t\d{3,}$/
const FLOW_MEETINGS = 5
const FLOW_MIN_PERCENT_RANK = 0.3
const MAX_SPEECH_PAGE_SIZE = 50

const FISCAL_YEAR = `CASE WHEN substr(held_on, 6, 2) >= '04' THEN CAST(substr(held_on, 1, 4) AS INTEGER) ELSE CAST(substr(held_on, 1, 4) AS INTEGER) - 1 END`

export const today = () => new Date().toISOString().slice(0, 10)

export type TopicSource = { db: WebDatabase; call: ApiCall }

async function all<T>(db: WebDatabase, sql: string, ...values: unknown[]): Promise<T[]> {
  const statement = db.prepare(sql).bind(...values)
  if (!statement.all) throw new Error('D1 の statement に all がありません')
  return (await statement.all<T>()).results
}

const topicRange = (code: string) => [`${code}:`, `${code};`] as const

const TOPIC_COLUMNS = 'topic_id, name, short, summary, domain'

type Count = { topic_id: string; fiscal_year: number; n: number }
type Minutes = { started_on: string }

async function minutesOf(db: WebDatabase, code: string): Promise<Minutes | null> {
  return (await all<Minutes>(db, 'SELECT started_on FROM assembly_topic_minutes WHERE jurisdiction_code = ?', code))[0] ?? null
}

async function countsOf(db: WebDatabase, code: string, w: Window): Promise<{ counts: Count[]; members: Map<string, number> }> {
  const [lo, hi] = topicRange(code)
  const [counts, members] = await Promise.all([
    all<Count>(db, `SELECT topic_id, ${FISCAL_YEAR} AS fiscal_year, COUNT(*) AS n FROM assembly_topic_chunk WHERE topic_id >= ? AND topic_id < ? AND held_on >= ? GROUP BY topic_id, fiscal_year`, lo, hi, windowStart(w)),
    all<{ topic_id: string; n: number }>(db, 'SELECT topic_id, COUNT(DISTINCT member_name) AS n FROM assembly_topic_chunk WHERE topic_id >= ? AND topic_id < ? AND held_on >= ? GROUP BY topic_id', lo, hi, windowStart(w)),
  ])
  return {
    counts: counts.map((c) => ({ ...c, fiscal_year: Number(c.fiscal_year), n: Number(c.n) })),
    members: new Map(members.map((r) => [r.topic_id, Number(r.n)])),
  }
}

async function withStats(db: WebDatabase, code: string, rows: TopicRow[], on: string): Promise<Topic[]> {
  const [{ counts, members }, minutes] = await Promise.all([countsOf(db, code, windowOf(on)), minutesOf(db, code)])
  const w = { ...windowOf(on), minutesStartedOn: minutes?.started_on ?? null }
  const totals = totalsOf(counts)
  const seats = seatsOn(COUNCILS, code, on)
  const present = new Set(counts.map((c) => c.topic_id))
  return rows.filter((r) => present.has(r.topic_id)).map((r) => statsOf(r, counts, totals, members.get(r.topic_id) ?? 0, w, seats))
}

const byMembers = (a: Topic, b: Topic) => b.members - a.members || a.topic_id.localeCompare(b.topic_id)

export async function listTopics(db: WebDatabase, code: string, domain?: string, on = today()): Promise<Topic[]> {
  const rows = await all<TopicRow>(db, `SELECT ${TOPIC_COLUMNS} FROM assembly_topic WHERE jurisdiction_code = ? ORDER BY topic_id`, code)
  return (await withStats(db, code, rows, on)).filter((t) => !domain || t.domain === domain).sort(byMembers)
}

export async function getTrend(db: WebDatabase, code: string, on = today()): Promise<Trend | null> {
  const json = TRENDS[code]
  if (!json) return null
  const topics = await listTopics(db, code, undefined, on)
  return trendOf(json, new Map(topics.map((t) => [t.topic_id, t])))
}

export function getFields(code: string): Fields | null {
  return FIELDS[code] ?? null
}

export async function getTopic(source: TopicSource, topicId: string, on = today()): Promise<TopicDetail | null> {
  const code = topicId.slice(0, 6)
  const topic = (await listTopics(source.db, code, undefined, on)).find((t) => t.topic_id === topicId)
  if (!topic) return null
  return { ...topic, flow: await flowOf(source, topicId) }
}

type ChunkKey = { meeting_id: string; seq: number; char_start: number; char_end: number; answer_seq: number | null }

async function flowOf({ db, call }: TopicSource, topicId: string): Promise<FlowMeeting[]> {
  const picked = await all<{ meeting_id: string }>(
    db,
    `WITH per AS (SELECT meeting_id, MAX(score) AS best, MAX(held_on) AS held_on FROM assembly_topic_chunk WHERE topic_id = ? GROUP BY meeting_id),
     ranked AS (SELECT meeting_id, held_on, best, PERCENT_RANK() OVER (ORDER BY best) AS pr, MAX(best) OVER () AS top FROM per)
     SELECT meeting_id FROM ranked WHERE pr >= ? OR best = top ORDER BY held_on DESC, meeting_id DESC LIMIT ?`,
    topicId,
    FLOW_MIN_PERCENT_RANK,
    FLOW_MEETINGS
  )
  const ids = picked.map((r) => r.meeting_id)
  if (!ids.length) return []
  const chunks = await all<ChunkKey>(
    db,
    `SELECT meeting_id, seq, char_start, char_end, answer_seq FROM assembly_topic_chunk WHERE topic_id = ? AND meeting_id IN (${ids.map(() => '?').join(', ')}) ORDER BY meeting_id, score DESC, seq, char_start`,
    topicId,
    ...ids
  )
  const best = new Map<string, ChunkKey>()
  for (const c of chunks) if (!best.has(c.meeting_id)) best.set(c.meeting_id, c)
  const flows = await Promise.all(ids.map((id) => (best.has(id) ? flowMeeting(call, best.get(id)!) : null)))
  return flows.filter((f): f is FlowMeeting => f !== null)
}

type MinutesSpeech = {
  seq: number
  speaker_label: string
  speaker_kind: SpeakerKind
  speaker_role: string | null
  speaker_name: string | null
  member_name: string | null
  body: string
}

async function flowMeeting(call: ApiCall, k: ChunkKey): Promise<FlowMeeting | null> {
  const near = k.answer_seq !== null && k.answer_seq - k.seq < MAX_SPEECH_PAGE_SIZE
  try {
    const [first, answer] = await Promise.all([
      call('get_assembly_meeting', { meeting_id: k.meeting_id, from_seq: k.seq, page_size: near ? k.answer_seq! - k.seq + 1 : 1 }),
      k.answer_seq !== null && !near ? call('get_assembly_meeting', { meeting_id: k.meeting_id, from_seq: k.answer_seq, page_size: 1 }) : null,
    ])
    const speeches = [...first.speeches, ...(answer?.speeches ?? [])] as MinutesSpeech[]
    const member = speeches.find((s) => s.seq === k.seq)
    const official = speeches.find((s) => s.seq === k.answer_seq && s.speaker_kind === 'official')
    if (!member) return null
    const speech = (s: MinutesSpeech) => ({ seq: s.seq, ...speakerOf(s), body: s.body })
    const m = first.meeting
    return {
      meeting_id: m.meeting_id,
      held_on: m.held_on,
      body_name: m.body_name,
      source_url: m.source_url,
      member: { ...speech(member), span: [k.char_start, k.char_end] },
      official: official ? speech(official) : null,
    }
  } catch (e) {
    if (e instanceof FudokiApiError && e.status === 404) return null
    throw e
  }
}
