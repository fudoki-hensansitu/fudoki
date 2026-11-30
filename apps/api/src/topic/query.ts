// 議会の論点の集約の read model。論点の区間を会議録の集約の表（会議・発言）と JOIN して、割合・議員の数・議会での流れを求める。
// 集約をまたいで読むのはこのファイルだけ（docs/adr/0055-api-layers-per-aggregate.md）。
import { roleOf, speakerOf } from '../assembly/domain'
import { MEETING_TABLE, readMeetings, readPlenaryOfficialLabels, readSpeechesWithNext, SPEECH_TABLE, type SpeechRow } from '../assembly/repository'
import type { Ctx } from '../shared/repository/db'
import { seatsOn, statsOf, totalsOf, windowOf, windowStart, type Council, type FlowMeeting, type Topic, type TopicRow, type Window } from './domain'
import councilsJson from './councils.json'
import { CHUNK_TABLE, topicRange } from './repository'

const COUNCILS = councilsJson.councils as Council[]
const FLOW_MEETINGS = 5
/** 流れは区間の類似度の上位7割の会議から選ぶ（percent_rank がこれ以上） */
const FLOW_DROP = 0.3

const FISCAL_YEAR = `CASE WHEN substr(m."held_on", 6, 2) >= '04' THEN CAST(substr(m."held_on", 1, 4) AS INTEGER) ELSE CAST(substr(m."held_on", 1, 4) AS INTEGER) - 1 END`

export const today = () => new Date().toISOString().slice(0, 10)

type Count = { topic_id: string; fiscal_year: number; n: number }

/** 自治体の全部の論点の、窓の中の年度ごとの区間の数と議員の数、取り込んだ最初の会議の日 */
async function countsOf(ctx: Ctx, code: string, w: Window): Promise<{ counts: Count[]; members: Map<string, number>; started: string | null }> {
  const [lo, hi] = topicRange(code)
  const [counts, members, first] = await ctx.db.batch([
    ctx.db
      .prepare(
        `SELECT c."topic_id" AS topic_id, ${FISCAL_YEAR} AS fiscal_year, COUNT(*) AS n FROM ${CHUNK_TABLE} c JOIN ${MEETING_TABLE} m ON m."meeting_id" = c."meeting_id" WHERE c."topic_id" >= ? AND c."topic_id" < ? AND m."held_on" >= ? GROUP BY c."topic_id", fiscal_year`
      )
      .bind(lo, hi, windowStart(w)),
    ctx.db
      .prepare(
        `SELECT c."topic_id" AS topic_id, COUNT(DISTINCT s."member_name") AS n FROM ${CHUNK_TABLE} c JOIN ${MEETING_TABLE} m ON m."meeting_id" = c."meeting_id" JOIN ${SPEECH_TABLE} s ON s."meeting_id" = c."meeting_id" AND s."seq" = c."seq" WHERE c."topic_id" >= ? AND c."topic_id" < ? AND m."held_on" >= ? GROUP BY c."topic_id"`
      )
      .bind(lo, hi, windowStart(w)),
    ctx.db.prepare(`SELECT MIN("held_on") AS started FROM ${MEETING_TABLE} WHERE "jurisdiction_code" = ?`).bind(code),
  ])
  return {
    started: (first!.results[0] as { started: string | null } | undefined)?.started ?? null,
    counts: (counts!.results as Count[]).map((c) => ({ ...c, fiscal_year: Number(c.fiscal_year), n: Number(c.n) })),
    members: new Map((members!.results as { topic_id: string; n: number }[]).map((r) => [r.topic_id, Number(r.n)])),
  }
}

/** 論点に数字を付ける。窓に区間の無い論点は外す */
export async function withStats(ctx: Ctx, code: string, rows: TopicRow[], on = today()): Promise<Topic[]> {
  const { counts, members, started } = await countsOf(ctx, code, windowOf(on))
  const w = { ...windowOf(on), started }
  const totals = totalsOf(counts)
  const seats = seatsOn(COUNCILS, code, on)
  const present = new Set(counts.map((c) => c.topic_id))
  return rows.filter((r) => present.has(r.topic_id)).map((r) => statsOf(r, counts, totals, members.get(r.topic_id) ?? 0, w, seats))
}

/** 議会での流れ: 会議ごとに一番高い類似度でまとめ、上位7割の会議から開催日の新しい順に5会議。会議ごとに一番近い区間の発言と、直後の区側の発言 */
export async function flowOf(ctx: Ctx, topicId: string): Promise<FlowMeeting[]> {
  const picked = await ctx.db
    .prepare(
      `WITH per AS (SELECT "meeting_id", MAX("score") AS best FROM ${CHUNK_TABLE} WHERE "topic_id" = ? GROUP BY "meeting_id"),
       ranked AS (SELECT per."meeting_id" AS meeting_id, m."held_on" AS held_on, per.best AS best, PERCENT_RANK() OVER (ORDER BY per.best) AS pr, MAX(per.best) OVER () AS top FROM per JOIN ${MEETING_TABLE} m ON m."meeting_id" = per."meeting_id")
       SELECT meeting_id FROM ranked WHERE pr >= ? OR best = top ORDER BY held_on DESC, meeting_id DESC LIMIT ?`
    )
    .bind(topicId, FLOW_DROP, FLOW_MEETINGS)
    .all<{ meeting_id: string }>()
  const ids = picked.results.map((r) => r.meeting_id)
  if (!ids.length) return []
  const chunks = await ctx.db
    .prepare(
      `SELECT "meeting_id", "seq", "char_start", "char_end" FROM ${CHUNK_TABLE} WHERE "topic_id" = ? AND "meeting_id" IN (${ids.map(() => '?').join(', ')}) ORDER BY "meeting_id", "score" DESC, "seq", "char_start"`
    )
    .bind(topicId, ...ids)
    .all<{ meeting_id: string; seq: number; char_start: number; char_end: number }>()
  const best = new Map<string, (typeof chunks.results)[number]>()
  for (const c of chunks.results) if (!best.has(c.meeting_id)) best.set(c.meeting_id, c)
  // 二つの読み取りの間に論点が書き直されて区間の無くなった会議は、会議や発言の無い会議と同じく外す
  const keys = ids.flatMap((id) => {
    const k = best.get(id)
    return k ? [k] : []
  })
  const [meetings, speeches, labels] = await Promise.all([
    readMeetings(ctx, keys.map((k) => k.meeting_id)),
    readSpeechesWithNext(ctx, keys),
    readPlenaryOfficialLabels(ctx, topicId.slice(0, 6), `${Number(today().slice(0, 4)) - 2}${today().slice(4)}`),
  ])
  const roles = [...new Set(labels.map(roleOf).filter((r): r is string => !!r))]
  const speech = (s: SpeechRow) => ({ seq: s.seq, ...speakerOf(s.speaker_label, s.speaker_kind, s.member_name, roles), body: s.body })
  return keys.flatMap((k, i) => {
    const m = meetings.get(k.meeting_id)
    const { speech: member, next } = speeches[i]!
    if (!m || !member) return []
    return [
      {
        meeting_id: m.meeting_id,
        held_on: m.held_on,
        body_name: m.body_name,
        source_url: m.source_url,
        member: { ...speech(member), span: [k.char_start, k.char_end] as [number, number] },
        official: next && next.speaker_kind === 'official' ? speech(next) : null,
      },
    ]
  })
}
