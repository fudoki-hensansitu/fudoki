import { z } from 'zod'
import { described } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { MeetingKind, nameOf, nameOrNull, ResourceName } from '../shared/domain'

export const MEETING_TABLE = 'assembly_meeting'
export const SPEECH_TABLE = 'assembly_speech'
export const MEMBER_TABLE = 'assembly_member'

export const MeetingName = ResourceName('assembly_meeting', '議会の会議の name。会議の段は会議録のシステムが会議に付けた ID（例: jurisdictions/131024/assemblyMeetings/r08_yosan20260305）')
export const MemberName = ResourceName('assembly_member', '議員の name。議員の段は自治体コードとフルネームから決まる UUID（例: jurisdictions/131024/assemblyMembers/7f105b4b-95a3-53f4-a208-13d9b1094e65）')
export const SpeechName = ResourceName('assembly_speech', '発言の name。会議は親の name、最後の段が会議の中の順番（1から）')

export const PublicMeeting = z
  .strictObject({
    name: MeetingName,
    ...described(MEETING_TABLE, {
      title: z.string(),
      kind: MeetingKind,
      body_name: z.string(),
      held_on: z.string(),
      source_url: z.string(),
      agenda: z.string(),
    }),
  })
  .meta({ id: 'AssemblyMeeting', description: '議会の会議（本会議・委員会の1回）。' })
export type PublicMeetingRow = z.infer<typeof PublicMeeting>
const MEETING_COLUMNS = ['meeting_id', 'jurisdiction_code', ...Object.keys(PublicMeeting.shape).filter((c) => c !== 'name')]
const MEETING_SELECT_LIST = MEETING_COLUMNS.map((c) => `"${c}"`).join(', ')
const storedMeetingId = (code: string, meetingId: string) => `${code}:${meetingId}`
const meetingIdOf = (stored: string) => stored.slice(stored.indexOf(':') + 1)
const toMeeting = ({ meeting_id, jurisdiction_code, ...r }: Record<string, unknown>): PublicMeetingRow =>
  ({ name: nameOf('assembly_meeting', String(jurisdiction_code), meetingIdOf(String(meeting_id))), ...r }) as unknown as PublicMeetingRow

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
const member = MemberName.nullable().describe('話し手の議員の name（get_assembly_member に渡す）。印字・名簿・出席者の欄で1人に決まったときだけ入れ、決まらなければ NULL。')

export const Speaker = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('member').describe('議員'), label, member }),
    z.strictObject({ kind: z.literal('chair').describe('議長や委員長などの進行（議員がする）'), label, member }),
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
    name: SpeechName,
    speaker: Speaker,
    body: z.string().describe('発言の全文（会議録の印字のまま）。'),
  })
  .meta({ id: 'AssemblySpeech', description: '会議の発言。会議録の「○」で区切った1つ。name の親が会議で、最後の段が会議の中の順番。' })
export type PublicSpeech = z.infer<typeof PublicSpeech>

const SPEECH_SELECT_LIST = Object.keys(SpeechRow.shape)
  .map((c) => (c === 'member_name' ? 'm."member_id"' : `s."${c}"`))
  .join(', ')

type SpeechRead = Omit<SpeechRow, 'member_name'> & { member_id: string | null }

function speakerOf(code: string, r: SpeechRead): Speaker {
  const label = r.speaker_label
  if (r.speaker_kind === 'member' || r.speaker_kind === 'chair')
    return { kind: r.speaker_kind, label, member: nameOrNull('assembly_member', code, r.member_id) }
  if (r.speaker_kind === 'official') {
    if (r.speaker_role === null) throw new Error(`執行機関の側の発言に役職が無い: ${label}`)
    return { kind: 'official', label, role: r.speaker_role, name: r.speaker_name }
  }
  return { kind: r.speaker_kind, label }
}

const speechOf = (code: string, meetingId: string, r: SpeechRead): PublicSpeech => ({
  name: nameOf('assembly_speech', code, meetingId, String(r.seq)),
  speaker: speakerOf(code, r),
  body: r.body,
})

export const MemberRow = z
  .strictObject({
    name: MemberName,
    display_name: described(MEMBER_TABLE, { name: z.string() }).name,
    ...described(MEMBER_TABLE, { surname: z.string(), given: z.string() }),
  })
  .meta({ id: 'AssemblyMember', description: '議員。会議録の印字・名簿・出席者の欄から、姓と名に分けられた人。' })
export type MemberRow = z.infer<typeof MemberRow>

const MEMBER_SELECT_LIST = `"jurisdiction_code", "member_id", "name", "surname", "given"`
const toMember = ({ jurisdiction_code, member_id, name, ...r }: Record<string, unknown>): MemberRow =>
  ({ name: nameOf('assembly_member', String(jurisdiction_code), String(member_id)), display_name: name, ...r }) as unknown as MemberRow

export async function getMemberRow(ctx: Ctx, code: string, memberId: string): Promise<MemberRow | null> {
  const r = await ctx.assembly
    .prepare(`SELECT ${MEMBER_SELECT_LIST} FROM ${MEMBER_TABLE} WHERE "member_id" = ? AND "jurisdiction_code" = ?`)
    .bind(memberId, code)
    .first<Record<string, unknown>>()
  return r ? toMember(r) : null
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
    .all<Record<string, unknown>>()
  const meetings = r.results.slice(0, f.page_size).map(toMeeting)
  return { meetings, next_page_token: r.results.length > f.page_size ? await nextToken(offset + f.page_size, parts) : null }
}

export async function getMeetingRow(ctx: Ctx, code: string, meetingId: string): Promise<PublicMeetingRow | null> {
  const r = await ctx.assembly
    .prepare(`SELECT ${MEETING_SELECT_LIST} FROM ${MEETING_TABLE} WHERE "meeting_id" = ?`)
    .bind(storedMeetingId(code, meetingId))
    .first<Record<string, unknown>>()
  return r ? toMeeting(r) : null
}

export async function readSpeechPage(ctx: Ctx, code: string, meetingId: string, fromSeq: number, limit: number): Promise<PublicSpeech[]> {
  const r = await ctx.assembly
    .prepare(
      `SELECT ${SPEECH_SELECT_LIST} FROM ${SPEECH_TABLE} s LEFT JOIN ${MEMBER_TABLE} m ON m."jurisdiction_code" = ? AND m."name" = s."member_name"` +
        ` WHERE s."meeting_id" = ? AND s."seq" >= ? ORDER BY s."seq" LIMIT ?`
    )
    .bind(code, storedMeetingId(code, meetingId), fromSeq, limit)
    .all<SpeechRead>()
  return r.results.map((row) => speechOf(code, meetingId, row))
}

export async function listMemberRows(ctx: Ctx, jurisdictionCode: string, pageSize: number, pageToken?: string): Promise<{ members: MemberRow[]; next_page_token: string | null }> {
  const parts = [jurisdictionCode]
  const offset = await decodeToken(pageToken, parts)
  const r = await ctx.assembly
    .prepare(`SELECT ${MEMBER_SELECT_LIST} FROM ${MEMBER_TABLE} WHERE "jurisdiction_code" = ? AND "member_id" IS NOT NULL ORDER BY "name" LIMIT ? OFFSET ?`)
    .bind(jurisdictionCode, pageSize + 1, offset)
    .all<Record<string, unknown>>()
  return { members: r.results.slice(0, pageSize).map(toMember), next_page_token: r.results.length > pageSize ? await nextToken(offset + pageSize, parts) : null }
}
