// 会議録の集約の表と読み取り。表は pipeline/assembly/ingest.py が書く（ADR 0054）。列の契約は dbt の models/d1/_sources.yml（ADR 0058）。
import { z } from 'zod'
import { described } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { MEETING_KINDS, SPEAKER_KINDS } from './domain'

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
      speaker_role: z.string().nullable(),
      speaker_name: z.string().nullable(),
      member_name: z.string().nullable(),
      body: z.string(),
    })
  )
  .meta({ id: 'AssemblySpeech', description: '会議の発言。会議録の「○」で区切った1つ。話し手は印字のまま。' })
export type PublicSpeech = z.infer<typeof PublicSpeech>
const SPEECH_SELECT_LIST = Object.keys(PublicSpeech.shape).map((c) => `"${c}"`).join(', ')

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
    .prepare(`SELECT ${SPEECH_SELECT_LIST} FROM ${SPEECH_TABLE} WHERE "meeting_id" = ? AND "seq" >= ? ORDER BY "seq" LIMIT ?`)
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
