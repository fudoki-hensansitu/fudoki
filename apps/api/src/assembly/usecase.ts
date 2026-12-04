// 会議録の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
// 会議録は議会が公開した記録で、印字のまま配る（ADR 0058）。問いと答弁の対応のように推定でしか決まらないものは返さない（ADR 0054）。
import { z } from 'zod'
import { ApiError, JurisdictionCode } from '../shared/domain'
import { nextPageToken, pageSize, pageTokenOf, type Ctx, type Tool } from '../shared/usecase'
import { MEETING_KINDS } from './domain'
import { getMeetingRow, listMeetingRows, listMemberRows, MemberRow, PublicMeeting, PublicSpeech, readSpeechPage } from './repository'

export const MeetingId = z
  .string()
  .max(200)
  .regex(/^\d{6}:[A-Za-z0-9_.\-]+$/, 'meeting_id は「自治体コード:会議録の ID」の形です')
  .describe('Meeting ID from list_assembly_meetings: the six-digit jurisdiction code and the minutes system\'s own ID (e.g. "131024:r08_yosan20260305").')

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD の形です')

export const MAX_MEETING_PAGE_SIZE = 200
export const DEFAULT_MEETING_PAGE_SIZE = 50
export const MAX_SPEECH_PAGE_SIZE = 50
export const DEFAULT_SPEECH_PAGE_SIZE = 20
export const MAX_MEMBER_PAGE_SIZE = 200
export const DEFAULT_MEMBER_PAGE_SIZE = 100

export const meetingFilters = {
  jurisdiction_code: JurisdictionCode,
  held_on_from: Day.optional().describe('Only meetings held on or after this day (YYYY-MM-DD).'),
  held_on_to: Day.optional().describe('Only meetings held on or before this day (YYYY-MM-DD).'),
  kind: z.enum(MEETING_KINDS).optional().describe('Only this kind of meeting: plenary, budget (budget special committee), settlement (settlement special committee), committee (standing committee), special (other special committee), steering (steering committee).'),
  page_token: pageTokenOf('jurisdiction_code, held_on_from, held_on_to and kind'),
}
export const ListAssemblyMeetingsInput = z.strictObject({ ...meetingFilters, page_size: pageSize(MAX_MEETING_PAGE_SIZE, DEFAULT_MEETING_PAGE_SIZE, 'meetings') })
export const ListAssemblyMeetingsOutput = z.strictObject({
  meetings: z.array(PublicMeeting).describe('新しい開催日から'),
  next_page_token: nextPageToken,
})
export type ListAssemblyMeetingsOutput = z.infer<typeof ListAssemblyMeetingsOutput>

export const speechPage = {
  from_seq: z.int().min(1).default(1).describe('Return speeches from this seq (1-based order in the meeting). Pass next_from_seq from the previous response to read on.'),
}
export const GetAssemblyMeetingInput = z.strictObject({ meeting_id: MeetingId, ...speechPage, page_size: pageSize(MAX_SPEECH_PAGE_SIZE, DEFAULT_SPEECH_PAGE_SIZE, 'speeches') })
export const GetAssemblyMeetingOutput = z.strictObject({
  meeting: PublicMeeting,
  speeches: z.array(PublicSpeech).describe('発言を seq の順に、from_seq から'),
  next_from_seq: z.int().nullable().describe('続きの発言の seq。無ければ null'),
})
export type GetAssemblyMeetingOutput = z.infer<typeof GetAssemblyMeetingOutput>

export const ListAssemblyMembersInput = z.strictObject({
  jurisdiction_code: JurisdictionCode,
  page_size: pageSize(MAX_MEMBER_PAGE_SIZE, DEFAULT_MEMBER_PAGE_SIZE, 'members'),
  page_token: pageTokenOf('jurisdiction_code'),
})
export const ListAssemblyMembersOutput = z.strictObject({
  members: z.array(MemberRow).describe('名前の順'),
  next_page_token: nextPageToken,
})

async function getMeeting(ctx: Ctx, input: z.output<typeof GetAssemblyMeetingInput>): Promise<GetAssemblyMeetingOutput> {
  const [meeting, speeches] = await Promise.all([getMeetingRow(ctx, input.meeting_id), readSpeechPage(ctx, input.meeting_id, input.from_seq, input.page_size + 1)])
  if (!meeting) throw new ApiError(404, 'NOT_FOUND', `会議が見つかりません: ${input.meeting_id}`)
  return { meeting, speeches: speeches.slice(0, input.page_size), next_from_seq: speeches[input.page_size]?.seq ?? null }
}

const MINUTES =
  'Council minutes are published by each municipal council and returned as printed: speaker labels are kept as printed, and nothing that could only be inferred (which answer replies to which question) is added. ' +
  'Only some municipalities are covered; an empty list means none were ingested for that municipality. Cite source_url when quoting. '

export const assemblyTools = {
  listMeetings: {
    name: 'list_assembly_meetings',
    title: 'Council meetings',
    description:
      'List the meetings (plenary sessions and committees) whose minutes Fudoki holds for a municipality, newest first. ' + MINUTES +
      'Filter by date range and kind; pass meeting_id to get_assembly_meeting for the speeches.',
    input: ListAssemblyMeetingsInput,
    output: ListAssemblyMeetingsOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblyMeetingsInput>) => listMeetingRows(ctx, input),
  },
  getMeeting: {
    name: 'get_assembly_meeting',
    title: 'Council meeting',
    description:
      'Return one council meeting with its speeches in order, a page at a time (follow next_from_seq). ' + MINUTES +
      'speaker_kind tells council members (member), the chair (chair), the executive side (official) and others apart; member_name is the member\'s full name only when the minutes settle it. ' +
      'For the executive side, speaker_role and speaker_name split the printed label into the post (区長, 財政課長) and the name as printed (often the surname only); speaker_name is null when the minutes print the post alone.',
    input: GetAssemblyMeetingInput,
    output: GetAssemblyMeetingOutput,
    run: (ctx: Ctx, input: z.output<typeof GetAssemblyMeetingInput>) => getMeeting(ctx, input),
  },
  listMembers: {
    name: 'list_assembly_members',
    title: 'Council members',
    description:
      'List the council members of a municipality whose names the minutes settle (printed name, roster or attendance), in name order. name matches member_name in get_assembly_meeting. ' +
      'It is not an official roster: members who never appear in the ingested minutes are missing, and past members stay.',
    input: ListAssemblyMembersInput,
    output: ListAssemblyMembersOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblyMembersInput>) => listMemberRows(ctx, input.jurisdiction_code, input.page_size, input.page_token),
  },
} satisfies Record<string, Tool>
