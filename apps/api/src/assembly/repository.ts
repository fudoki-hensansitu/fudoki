// 会議録の集約の表と読み取り。表は pipeline/assembly/ingest.py が書く（ADR 0054）。列の契約は dbt の models/d1/_sources.yml（ADR 0058）。
import { z } from 'zod'
import { described } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { MEETING_KINDS, SPEAKER_KINDS, type SpeakerKind } from './domain'

export const MEETING_TABLE = 'assembly_meeting'
export const SPEECH_TABLE = 'assembly_speech'
export const MEMBER_TABLE = 'assembly_member'

// --- 公開の行（会議録をそのまま配る）。content_hash は取り直しの印なので返さない ---

export const PublicMeeting = z
  .strictObject(
    described(MEETING_TABLE, {
      meeting_id: z.string(),
      jurisdiction_code: z.string(),
      title: z.string(),
      kind: z.enum(MEETING_KINDS),
      body_name: z.string(),
      held_on: z.string(),
      source_url: z.string(),
      agenda: z.string(),
    })
  )
  .meta({ id: 'AssemblyMeeting', description: '議会の会議（本会議・委員会の1回）。' })
export type PublicMeetingRow = z.infer<typeof PublicMeeting>
const MEETING_SELECT_LIST = Object.keys(PublicMeeting.shape).map((c) => `"${c}"`).join(', ')

export const PublicSpeech = z
  .strictObject(
    described(SPEECH_TABLE, {
      seq: z.int(),
      speaker_label: z.string(),
      speaker_kind: z.enum(SPEAKER_KINDS),
      member_name: z.string().nullable(),
      body: z.string(),
    })
  )
  .meta({ id: 'AssemblySpeech', description: '会議の発言。会議録の「○」で区切った1つ。話し手は印字のまま。' })
export type PublicSpeech = z.infer<typeof PublicSpeech>

export const MemberRow = z
  .strictObject(described(MEMBER_TABLE, { name: z.string(), surname: z.string(), given: z.string() }))
  .meta({ id: 'AssemblyMember', description: '議員の名前。会議録の印字・名簿・出席者の欄から、姓と名に分けられた人。' })
export type MemberRow = z.infer<typeof MemberRow>

export interface MeetingFilter {
  jurisdiction_code: string
  held_on_from?: string
  held_on_to?: string
  kind?: string
  page_size: number
  page_token?: string
}

/** 会議の一覧。新しい開催日から */
export async function listMeetingRows(ctx: Ctx, f: MeetingFilter): Promise<{ meetings: PublicMeetingRow[]; next_page_token: string | null }> {
  const parts = [f.jurisdiction_code, f.held_on_from ?? null, f.held_on_to ?? null, f.kind ?? null]
  const offset = await decodeToken(f.page_token, parts)
  const conds = ['"jurisdiction_code" = ?']
  const params: (string | number)[] = [f.jurisdiction_code]
  if (f.held_on_from) conds.push('"held_on" >= ?'), params.push(f.held_on_from)
  if (f.held_on_to) conds.push('"held_on" <= ?'), params.push(f.held_on_to)
  if (f.kind) conds.push('"kind" = ?'), params.push(f.kind)
  // 1件多く読み、次のページがあるかを見る
  const r = await ctx.db
    .prepare(`SELECT ${MEETING_SELECT_LIST} FROM ${MEETING_TABLE} WHERE ${conds.join(' AND ')} ORDER BY "held_on" DESC, "meeting_id" LIMIT ? OFFSET ?`)
    .bind(...params, f.page_size + 1, offset)
    .all<PublicMeetingRow>()
  const meetings = r.results.slice(0, f.page_size)
  return { meetings, next_page_token: r.results.length > f.page_size ? await nextToken(offset + f.page_size, parts) : null }
}

export async function getMeetingRow(ctx: Ctx, meetingId: string): Promise<PublicMeetingRow | null> {
  return ctx.db.prepare(`SELECT ${MEETING_SELECT_LIST} FROM ${MEETING_TABLE} WHERE "meeting_id" = ?`).bind(meetingId).first<PublicMeetingRow>()
}

/** 会議の発言を seq の順に、from_seq から limit 件 */
export async function readSpeechPage(ctx: Ctx, meetingId: string, fromSeq: number, limit: number): Promise<PublicSpeech[]> {
  const r = await ctx.db
    .prepare(`SELECT "seq", "speaker_label", "speaker_kind", "member_name", "body" FROM ${SPEECH_TABLE} WHERE "meeting_id" = ? AND "seq" >= ? ORDER BY "seq" LIMIT ?`)
    .bind(meetingId, fromSeq, limit)
    .all<PublicSpeech>()
  return r.results
}

/** 自治体の議員。名前の順 */
export async function listMemberRows(ctx: Ctx, jurisdictionCode: string, pageSize: number, pageToken?: string): Promise<{ members: MemberRow[]; next_page_token: string | null }> {
  const parts = [jurisdictionCode]
  const offset = await decodeToken(pageToken, parts)
  const r = await ctx.db
    .prepare(`SELECT "name", "surname", "given" FROM ${MEMBER_TABLE} WHERE "jurisdiction_code" = ? ORDER BY "name" LIMIT ? OFFSET ?`)
    .bind(jurisdictionCode, pageSize + 1, offset)
    .all<MemberRow>()
  return { members: r.results.slice(0, pageSize), next_page_token: r.results.length > pageSize ? await nextToken(offset + pageSize, parts) : null }
}

// --- 論点の集約（topic）が読む ---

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
