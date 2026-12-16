import { z } from 'zod'
import { ApiError, JurisdictionCode, MeetingKind } from '../shared/domain'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { nextPageToken, pageSize, pageTokenOf, type Ctx, type Tool } from '../shared/usecase'
import { listMeetings, listMembers } from './query'
import { getMeetingRow, getMemberRow, MemberId, MemberRow, PublicMeeting, PublicSpeech, readSpeechPage, type PublicMeetingRow } from './repository'

export { MemberId }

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
  kind: MeetingKind.optional().describe('Only this kind of meeting.'),
  page_token: pageTokenOf('jurisdiction_code, held_on_from, held_on_to and kind'),
}
export const ListAssemblyMeetingsInput = z.strictObject({ ...meetingFilters, page_size: pageSize(MAX_MEETING_PAGE_SIZE, DEFAULT_MEETING_PAGE_SIZE, 'meetings') })
export const ListAssemblyMeetingsOutput = z.strictObject({
  meetings: z.array(PublicMeeting).describe('新しい開催日から'),
  next_page_token: nextPageToken,
})
export type ListAssemblyMeetingsOutput = z.infer<typeof ListAssemblyMeetingsOutput>

export const GetAssemblyMeetingInput = z.strictObject({ meeting_id: MeetingId })

export const ListAssemblySpeechesInput = z.strictObject({
  meeting_id: MeetingId,
  page_size: pageSize(MAX_SPEECH_PAGE_SIZE, DEFAULT_SPEECH_PAGE_SIZE, 'speeches'),
  page_token: pageTokenOf('meeting_id'),
})
export const ListAssemblySpeechesOutput = z.strictObject({
  speeches: z.array(PublicSpeech).describe('発言を seq の順に'),
  next_page_token: nextPageToken,
})
export type ListAssemblySpeechesOutput = z.infer<typeof ListAssemblySpeechesOutput>

export const GetAssemblyMemberInput = z.strictObject({ member_id: MemberId })

export const ListAssemblyMembersInput = z.strictObject({
  jurisdiction_code: JurisdictionCode,
  page_size: pageSize(MAX_MEMBER_PAGE_SIZE, DEFAULT_MEMBER_PAGE_SIZE, 'members'),
  page_token: pageTokenOf('jurisdiction_code'),
})
export const ListAssemblyMembersOutput = z.strictObject({
  members: z.array(MemberRow).describe('名前の順'),
  next_page_token: nextPageToken,
})

async function getMeeting(ctx: Ctx, input: z.output<typeof GetAssemblyMeetingInput>): Promise<PublicMeetingRow> {
  const meeting = await getMeetingRow(ctx, input.meeting_id)
  if (!meeting) throw new ApiError(404, 'NOT_FOUND', `会議が見つかりません: ${input.meeting_id}`)
  return meeting
}

async function listSpeeches(ctx: Ctx, input: z.output<typeof ListAssemblySpeechesInput>): Promise<ListAssemblySpeechesOutput> {
  const parts = ['list_assembly_speeches', input.meeting_id]
  const fromSeq = await decodeToken(input.page_token, parts)
  const [meeting, speeches] = await Promise.all([getMeetingRow(ctx, input.meeting_id), readSpeechPage(ctx, input.meeting_id, fromSeq, input.page_size + 1)])
  if (!meeting) throw new ApiError(404, 'NOT_FOUND', `会議が見つかりません: ${input.meeting_id}`)
  const next = speeches[input.page_size]
  return { speeches: speeches.slice(0, input.page_size), next_page_token: next ? await nextToken(next.seq, parts) : null }
}

async function getMember(ctx: Ctx, input: z.output<typeof GetAssemblyMemberInput>): Promise<MemberRow> {
  const member = await getMemberRow(ctx, input.member_id)
  if (!member) throw new ApiError(404, 'NOT_FOUND', `議員が見つかりません: ${input.member_id}`)
  return member
}

const MINUTES =
  'Council minutes are published by each municipal council and returned as printed: speaker labels are kept as printed, and nothing that could only be inferred (which answer replies to which question) is added. ' +
  'Only some municipalities are covered; an empty list means none were ingested for that municipality. Cite source_url when quoting. '

export const assemblyTools = {
  listMeetings: {
    name: 'list_assembly_meetings',
    title: 'List council meetings',
    description:
      'List the meetings (plenary sessions and committees) whose minutes Fudoki holds for a municipality (jurisdiction_code; an unknown municipality is NOT_FOUND), newest first. ' + MINUTES +
      'Filter by date range and kind; pass meeting_id to list_assembly_speeches for the speeches.',
    input: ListAssemblyMeetingsInput,
    output: ListAssemblyMeetingsOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblyMeetingsInput>) => listMeetings(ctx, input),
  },
  getMeeting: {
    name: 'get_assembly_meeting',
    title: 'Get council meeting',
    description: 'Return one council meeting (title, kind, body, date, agenda, source_url). ' + MINUTES + 'Its speeches come from list_assembly_speeches.',
    input: GetAssemblyMeetingInput,
    output: PublicMeeting,
    run: (ctx: Ctx, input: z.output<typeof GetAssemblyMeetingInput>) => getMeeting(ctx, input),
  },
  listSpeeches: {
    name: 'list_assembly_speeches',
    title: 'List council meeting speeches',
    description:
      'List the speeches of one council meeting in order, a page at a time (pass next_page_token as page_token to read on). ' + MINUTES +
      'speaker.kind tells council members (member), the chair (chair), the executive side (official) and others apart; for a member or the chair, speaker.member_id points to get_assembly_member, only when the minutes settle who it is. ' +
      'For the executive side, speaker.role and speaker.name split the printed label into the post (区長, 財政課長) and the name as printed (often the surname only); speaker.name is null when the minutes print the post alone.',
    input: ListAssemblySpeechesInput,
    output: ListAssemblySpeechesOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblySpeechesInput>) => listSpeeches(ctx, input),
  },
  listMembers: {
    name: 'list_assembly_members',
    title: 'List council members',
    description:
      'List the council members of a municipality (jurisdiction_code; an unknown municipality is NOT_FOUND) whose names the minutes settle (printed name, roster or attendance), in name order. member_id matches speaker.member_id on the speeches of list_assembly_speeches. ' +
      'It is not an official roster: members who never appear in the ingested minutes are missing, and past members stay.',
    input: ListAssemblyMembersInput,
    output: ListAssemblyMembersOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblyMembersInput>) => listMembers(ctx, input.jurisdiction_code, input.page_size, input.page_token),
  },
  getMember: {
    name: 'get_assembly_member',
    title: 'Get council member',
    description: 'Return one council member by member_id (from list_assembly_members or speaker.member_id on a speech).',
    input: GetAssemblyMemberInput,
    output: MemberRow,
    run: (ctx: Ctx, input: z.output<typeof GetAssemblyMemberInput>) => getMember(ctx, input),
  },
} satisfies Record<string, Tool>
