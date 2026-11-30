// 会議録の集約の表と読み取り。表は pipeline/assembly/ingest.py が書く（ADR 0054）。
import type { Ctx } from '../shared/repository/db'
import type { SpeakerKind } from './domain'

export const MEETING_TABLE = 'assembly_meeting'
export const SPEECH_TABLE = 'assembly_speech'

export type MeetingRow = { meeting_id: string; held_on: string; body_name: string; source_url: string }
export type SpeechRow = { meeting_id: string; seq: number; speaker_label: string; speaker_kind: SpeakerKind; member_name: string | null; body: string }

/** 会議（会議の場・開催日・出典） */
export async function readMeetings(ctx: Ctx, ids: string[]): Promise<Map<string, MeetingRow>> {
  if (!ids.length) return new Map()
  const r = await ctx.db
    .prepare(`SELECT "meeting_id", "held_on", "body_name", "source_url" FROM ${MEETING_TABLE} WHERE "meeting_id" IN (${ids.map(() => '?').join(', ')})`)
    .bind(...ids)
    .all<MeetingRow>()
  return new Map(r.results.map((m) => [m.meeting_id, m]))
}

const SPEECH_COLUMNS = '"meeting_id", "seq", "speaker_label", "speaker_kind", "member_name", "body"'

/** 発言と、その直後の議員か区側の発言（進行・その他は飛ばす）。会議・発言の順の組ごとに2つの文を1回の batch で読む */
export async function readSpeechesWithNext(ctx: Ctx, keys: { meeting_id: string; seq: number }[]): Promise<{ speech: SpeechRow | null; next: SpeechRow | null }[]> {
  if (!keys.length) return []
  const statements = keys.flatMap((k) => [
    ctx.db.prepare(`SELECT ${SPEECH_COLUMNS} FROM ${SPEECH_TABLE} WHERE "meeting_id" = ? AND "seq" = ?`).bind(k.meeting_id, k.seq),
    ctx.db
      .prepare(
        `SELECT ${SPEECH_COLUMNS} FROM ${SPEECH_TABLE} WHERE "meeting_id" = ? AND "seq" = (SELECT MIN("seq") FROM ${SPEECH_TABLE} WHERE "meeting_id" = ? AND "seq" > ? AND "speaker_kind" IN ('member', 'official'))`
      )
      .bind(k.meeting_id, k.meeting_id, k.seq),
  ])
  const r = await ctx.db.batch<SpeechRow>(statements)
  return keys.map((_, i) => ({ speech: r[2 * i]!.results[0] ?? null, next: r[2 * i + 1]!.results[0] ?? null }))
}

/** 本会議の区側の印字（「区長（山本泰人君）」）。委員会の印字を役職と姓に分けるのに使う。直近2年の本会議だけを見る */
export async function readPlenaryOfficialLabels(ctx: Ctx, jurisdictionCode: string, since: string): Promise<string[]> {
  const r = await ctx.db
    .prepare(
      `SELECT DISTINCT s."speaker_label" AS label FROM ${MEETING_TABLE} m JOIN ${SPEECH_TABLE} s ON s."meeting_id" = m."meeting_id" WHERE m."jurisdiction_code" = ? AND m."held_on" >= ? AND m."kind" = 'plenary' AND s."speaker_kind" = 'official'`
    )
    .bind(jurisdictionCode, since)
    .all<{ label: string }>()
  return r.results.map((x) => x.label)
}
