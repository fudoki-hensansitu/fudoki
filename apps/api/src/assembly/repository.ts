import { z } from 'zod'
import { described } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { MeetingKind } from '../shared/domain'

export const MEETING_TABLE = 'assembly_meeting'
export const SPEECH_TABLE = 'assembly_speech'
export const MEMBER_TABLE = 'assembly_member'

export const PublicMeeting = z
  .strictObject(
    described(MEETING_TABLE, {
      meeting_id: z.string(),
      jurisdiction_code: z.string(),
      title: z.string(),
      kind: MeetingKind,
      body_name: z.string(),
      held_on: z.string(),
      source_url: z.string(),
      agenda: z.string(),
    })
  )
  .meta({ id: 'AssemblyMeeting', description: '議会の会議（本会議・委員会の1回）。' })
export type PublicMeetingRow = z.infer<typeof PublicMeeting>
const MEETING_SELECT_LIST = Object.keys(PublicMeeting.shape).map((c) => `"${c}"`).join(', ')

export const MemberId = z
  .string()
  .max(200)
  .regex(/^\d{6}:.+$/, 'member_id は「自治体コード:フルネーム」の形です')
  .describe('議員の ID。自治体コードと議員のフルネームから作る（例: "131024:山田太郎"）。')

export const SpeechRow = z.strictObject(
  described(SPEECH_TABLE, {
    seq: z.int(),
    speaker_label: z.string(),
    speaker_kind: z.enum(['member', 'chair', 'official', 'other']),
    speaker_role: z.string().nullable(),
    speaker_name: z.string().nullable(),
    member_name: z.string().nullable(),
    body: z.string(),
  })
)
type SpeechRow = z.infer<typeof SpeechRow>

const label = z.string().describe('会議録の「○」の後ろの印字のまま。')
const member_id = MemberId.nullable().describe('話し手の議員（list_assembly_members の member_id）。印字・名簿・出席者の欄で1人に決まったときだけ入れ、決まらなければ NULL。')

export const Speaker = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('member').describe('議員'), label, member_id }),
    z.strictObject({ kind: z.literal('chair').describe('議長や委員長などの進行（議員がする）'), label, member_id }),
    z.strictObject({
      kind: z.literal('official').describe('執行機関の側'),
      label,
      role: z.string().describe('役職（「区長」「財政課長」）。印字から分ける。'),
      name: z.string().nullable().describe('名前（印字のまま。姓だけのことがある）。印字に名前が無ければ NULL。'),
    }),
    z.strictObject({ kind: z.literal('other').describe('それ以外'), label }),
  ])
  .meta({ id: 'AssemblySpeaker', description: '発言の話し手。kind で持つ項目が変わる。' })
export type Speaker = z.infer<typeof Speaker>

export const PublicSpeech = z
  .strictObject({
    meeting_id: z.string().describe('発言のあった会議（get_assembly_meeting の meeting_id）。'),
    seq: z.int().describe('会議の中での発言の順番（1から）。'),
    speaker: Speaker,
    body: z.string().describe('発言の全文（会議録の印字のまま）。'),
  })
  .meta({ id: 'AssemblySpeech', description: '会議の発言。会議録の「○」で区切った1つ。' })
export type PublicSpeech = z.infer<typeof PublicSpeech>

const SPEECH_SELECT_LIST = ['meeting_id', ...Object.keys(SpeechRow.shape)]
  .map((c) => (c === 'member_name' ? `substr("meeting_id", 1, 6) || ':' || "member_name" AS "member_id"` : `"${c}"`))
  .join(', ')

type SpeechRead = Omit<SpeechRow, 'member_name'> & { meeting_id: string; member_id: string | null }

function speakerOf(r: SpeechRead): Speaker {
  const label = r.speaker_label
  if (r.speaker_kind === 'member' || r.speaker_kind === 'chair') return { kind: r.speaker_kind, label, member_id: r.member_id }
  if (r.speaker_kind === 'official') {
    if (r.speaker_role === null) throw new Error(`執行機関の側の発言に役職が無い: ${label}`)
    return { kind: 'official', label, role: r.speaker_role, name: r.speaker_name }
  }
  return { kind: r.speaker_kind, label }
}

const speechOf = (r: SpeechRead): PublicSpeech => ({ meeting_id: r.meeting_id, seq: r.seq, speaker: speakerOf(r), body: r.body })

export const MemberRow = z
  .strictObject({ member_id: MemberId, ...described(MEMBER_TABLE, { jurisdiction_code: z.string(), name: z.string(), surname: z.string(), given: z.string() }) })
  .meta({ id: 'AssemblyMember', description: '議員。会議録の印字・名簿・出席者の欄から、姓と名に分けられた人。' })
export type MemberRow = z.infer<typeof MemberRow>

const MEMBER_SELECT_LIST = `"jurisdiction_code" || ':' || "name" AS "member_id", "jurisdiction_code", "name", "surname", "given"`

export async function getMemberRow(ctx: Ctx, memberId: string): Promise<MemberRow | null> {
  const at = memberId.indexOf(':')
  if (at < 0) return null
  return ctx.assembly
    .prepare(`SELECT ${MEMBER_SELECT_LIST} FROM ${MEMBER_TABLE} WHERE "jurisdiction_code" = ? AND "name" = ?`)
    .bind(memberId.slice(0, at), memberId.slice(at + 1))
    .first<MemberRow>()
}

export interface MeetingFilter {
  jurisdiction_code: string
  held_on_from?: string
  held_on_to?: string
  kind?: string
  page_size: number
  page_token?: string
}

export async function listMeetingRows(ctx: Ctx, f: MeetingFilter): Promise<{ meetings: PublicMeetingRow[]; next_page_token: string | null }> {
  const parts = [f.jurisdiction_code, f.held_on_from ?? null, f.held_on_to ?? null, f.kind ?? null]
  const offset = await decodeToken(f.page_token, parts)
  const conds = ['"jurisdiction_code" = ?']
  const params: (string | number)[] = [f.jurisdiction_code]
  if (f.held_on_from) conds.push('"held_on" >= ?'), params.push(f.held_on_from)
  if (f.held_on_to) conds.push('"held_on" <= ?'), params.push(f.held_on_to)
  if (f.kind) conds.push('"kind" = ?'), params.push(f.kind)
  const r = await ctx.assembly
    .prepare(`SELECT ${MEETING_SELECT_LIST} FROM ${MEETING_TABLE} WHERE ${conds.join(' AND ')} ORDER BY "held_on" DESC, "meeting_id" LIMIT ? OFFSET ?`)
    .bind(...params, f.page_size + 1, offset)
    .all<PublicMeetingRow>()
  const meetings = r.results.slice(0, f.page_size)
  return { meetings, next_page_token: r.results.length > f.page_size ? await nextToken(offset + f.page_size, parts) : null }
}

export async function getMeetingRow(ctx: Ctx, meetingId: string): Promise<PublicMeetingRow | null> {
  return ctx.assembly.prepare(`SELECT ${MEETING_SELECT_LIST} FROM ${MEETING_TABLE} WHERE "meeting_id" = ?`).bind(meetingId).first<PublicMeetingRow>()
}

export async function readSpeechPage(ctx: Ctx, meetingId: string, fromSeq: number, limit: number): Promise<PublicSpeech[]> {
  const r = await ctx.assembly
    .prepare(`SELECT ${SPEECH_SELECT_LIST} FROM ${SPEECH_TABLE} WHERE "meeting_id" = ? AND "seq" >= ? ORDER BY "seq" LIMIT ?`)
    .bind(meetingId, fromSeq, limit)
    .all<SpeechRead>()
  return r.results.map(speechOf)
}

export async function listMemberRows(ctx: Ctx, jurisdictionCode: string, pageSize: number, pageToken?: string): Promise<{ members: MemberRow[]; next_page_token: string | null }> {
  const parts = [jurisdictionCode]
  const offset = await decodeToken(pageToken, parts)
  const r = await ctx.assembly
    .prepare(`SELECT ${MEMBER_SELECT_LIST} FROM ${MEMBER_TABLE} WHERE "jurisdiction_code" = ? ORDER BY "name" LIMIT ? OFFSET ?`)
    .bind(jurisdictionCode, pageSize + 1, offset)
    .all<MemberRow>()
  return { members: r.results.slice(0, pageSize), next_page_token: r.results.length > pageSize ? await nextToken(offset + pageSize, parts) : null }
}
