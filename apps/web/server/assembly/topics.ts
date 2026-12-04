// 議会の論点を web の D1（assembly_topic・assembly_topic_chunk・assembly_topic_minutes）から読み、割合・議員の数・議会での流れを求める（ADR 0059）。
// 区間には開催日・議員の名前・直後の区側の発言の番号を写してあるので、数字は web の D1 だけで出る。流れの発言の本文は api の会議録の口（get_assembly_meeting）から読む。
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
/** 傾向の JSON。自治体を足すときは import を足す（topics.py がここに載っているかを検査する） */
const TRENDS: Record<string, TrendJson> = Object.fromEntries(
  ([t131024, t131105, t131121, t131156, t131164, t131229, t133621, t133647, t134015] as TrendJson[]).map((t) => [t.jurisdiction_code, t])
)

/** 分野ごとの傾向の JSON。自治体を足すときは import を足す（topics.py がここに載っているかを検査する） */
const FIELDS: Record<string, Fields> = Object.fromEntries(
  ([f131024, f131105, f131121, f131156, f131164, f131229, f133621, f133647, f134015] as Fields[]).map((f) => [f.jurisdiction_code, f])
)

export const TOPIC_ID = /^\d{6}:t\d{3,}$/
const FLOW_MEETINGS = 5
/** 流れは区間の類似度の上位7割の会議から選ぶ（percent_rank がこれ以上） */
const FLOW_DROP = 0.3
/** 会議録の口の1回の発言の上限（api の get_assembly_meeting の page_size の上限） */
const SPEECH_PAGE = 50

const FISCAL_YEAR = `CASE WHEN substr(held_on, 6, 2) >= '04' THEN CAST(substr(held_on, 1, 4) AS INTEGER) ELSE CAST(substr(held_on, 1, 4) AS INTEGER) - 1 END`

export const today = () => new Date().toISOString().slice(0, 10)

/** 論点の読み手。db は web の D1、call は api の操作 */
export type TopicSource = { db: WebDatabase; call: ApiCall }

async function all<T>(db: WebDatabase, sql: string, ...values: unknown[]): Promise<T[]> {
  const statement = db.prepare(sql).bind(...values)
  if (!statement.all) throw new Error('D1 の statement に all がありません')
  return (await statement.all<T>()).results
}

/** 自治体の論点の topic_id の範囲（131024: から 131024; の手前まで）。区間の表の topic_id の索引で引ける */
const topicRange = (code: string) => [`${code}:`, `${code};`] as const

const TOPIC_COLUMNS = 'topic_id, name, short, summary, domain'

type Count = { topic_id: string; fiscal_year: number; n: number }
type Minutes = { started_on: string; official_roles: string }

async function minutesOf(db: WebDatabase, code: string): Promise<Minutes | null> {
  return (await all<Minutes>(db, 'SELECT started_on, official_roles FROM assembly_topic_minutes WHERE jurisdiction_code = ?', code))[0] ?? null
}

/** 自治体の全部の論点の、窓の中の年度ごとの区間の数と議員の数 */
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

/** 論点に数字を付ける。窓に区間の無い論点は外す */
async function withStats(db: WebDatabase, code: string, rows: TopicRow[], on: string): Promise<Topic[]> {
  const [{ counts, members }, minutes] = await Promise.all([countsOf(db, code, windowOf(on)), minutesOf(db, code)])
  const w = { ...windowOf(on), started: minutes?.started_on ?? null }
  const totals = totalsOf(counts)
  const seats = seatsOn(COUNCILS, code, on)
  const present = new Set(counts.map((c) => c.topic_id))
  return rows.filter((r) => present.has(r.topic_id)).map((r) => statsOf(r, counts, totals, members.get(r.topic_id) ?? 0, w, seats))
}

const byMembers = (a: Topic, b: Topic) => b.members - a.members || a.topic_id.localeCompare(b.topic_id)

/** 論点の一覧（議員の数の多い順）。会議録の無いまちは空 */
export async function listTopics(db: WebDatabase, code: string, domain?: string, on = today()): Promise<Topic[]> {
  const rows = await all<TopicRow>(db, `SELECT ${TOPIC_COLUMNS} FROM assembly_topic WHERE jurisdiction_code = ? ORDER BY topic_id`, code)
  return (await withStats(db, code, rows, on)).filter((t) => !domain || t.domain === domain).sort(byMembers)
}

/** 傾向。傾向の無いまちは null */
export async function getTrend(db: WebDatabase, code: string, on = today()): Promise<Trend | null> {
  const json = TRENDS[code]
  if (!json) return null
  const topics = await listTopics(db, code, undefined, on)
  return trendOf(json, new Map(topics.map((t) => [t.topic_id, t])))
}

/** 分野ごとの傾向。書いていないまちは null */
export function getFields(code: string): Fields | null {
  return FIELDS[code] ?? null
}

/** 論点と議会での流れ。論点が無いか、窓の中で話されていなければ null */
export async function getTopic(source: TopicSource, topicId: string, on = today()): Promise<TopicDetail | null> {
  const code = topicId.slice(0, 6)
  const topic = (await listTopics(source.db, code, undefined, on)).find((t) => t.topic_id === topicId)
  if (!topic) return null
  return { ...topic, flow: await flowOf(source, topicId) }
}

type ChunkKey = { meeting_id: string; seq: number; char_start: number; char_end: number; answer_seq: number | null }

/** 議会での流れ: 会議ごとに一番高い類似度でまとめ、上位7割の会議から開催日の新しい順に5会議。会議ごとに一番近い区間の発言と、直後の区側の発言 */
async function flowOf({ db, call }: TopicSource, topicId: string): Promise<FlowMeeting[]> {
  const picked = await all<{ meeting_id: string }>(
    db,
    `WITH per AS (SELECT meeting_id, MAX(score) AS best, MAX(held_on) AS held_on FROM assembly_topic_chunk WHERE topic_id = ? GROUP BY meeting_id),
     ranked AS (SELECT meeting_id, held_on, best, PERCENT_RANK() OVER (ORDER BY best) AS pr, MAX(best) OVER () AS top FROM per)
     SELECT meeting_id FROM ranked WHERE pr >= ? OR best = top ORDER BY held_on DESC, meeting_id DESC LIMIT ?`,
    topicId,
    FLOW_DROP,
    FLOW_MEETINGS
  )
  const ids = picked.map((r) => r.meeting_id)
  if (!ids.length) return []
  const [chunks, minutes] = await Promise.all([
    all<ChunkKey>(
      db,
      `SELECT meeting_id, seq, char_start, char_end, answer_seq FROM assembly_topic_chunk WHERE topic_id = ? AND meeting_id IN (${ids.map(() => '?').join(', ')}) ORDER BY meeting_id, score DESC, seq, char_start`,
      topicId,
      ...ids
    ),
    minutesOf(db, topicId.slice(0, 6)),
  ])
  const best = new Map<string, ChunkKey>()
  for (const c of chunks) if (!best.has(c.meeting_id)) best.set(c.meeting_id, c)
  const roles = minutes ? (JSON.parse(minutes.official_roles) as string[]) : []
  // 二つの読み取りの間に論点が書き直されて区間の無くなった会議と、会議録から消えた会議は外す
  const flows = await Promise.all(ids.map((id) => (best.has(id) ? flowMeeting(call, best.get(id)!, roles) : null)))
  return flows.filter((f): f is FlowMeeting => f !== null)
}

type MinutesSpeech = { seq: number; speaker_label: string; speaker_kind: SpeakerKind; member_name: string | null; body: string }

/** 会議の議員の発言と直後の区側の発言を会議録の口から読む。直後の区側の発言が近ければ1回、遠ければ2回 */
async function flowMeeting(call: ApiCall, k: ChunkKey, roles: readonly string[]): Promise<FlowMeeting | null> {
  const near = k.answer_seq !== null && k.answer_seq - k.seq < SPEECH_PAGE
  try {
    const [first, answer] = await Promise.all([
      call('get_assembly_meeting', { meeting_id: k.meeting_id, from_seq: k.seq, page_size: near ? k.answer_seq! - k.seq + 1 : 1 }),
      k.answer_seq !== null && !near ? call('get_assembly_meeting', { meeting_id: k.meeting_id, from_seq: k.answer_seq, page_size: 1 }) : null,
    ])
    const speeches = [...first.speeches, ...(answer?.speeches ?? [])] as MinutesSpeech[]
    const member = speeches.find((s) => s.seq === k.seq)
    const official = speeches.find((s) => s.seq === k.answer_seq && s.speaker_kind === 'official')
    if (!member) return null
    const speech = (s: MinutesSpeech) => ({ seq: s.seq, ...speakerOf(s.speaker_label, s.speaker_kind, s.member_name, roles), body: s.body })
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
