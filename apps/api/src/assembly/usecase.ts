import { z } from 'zod'
import { ApiError, idsOf, ListParent, listParentIds, MeetingKind } from '../shared/domain'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { nextPageToken, pageSize, pageTokenOf, type Ctx, type Tool } from '../shared/usecase'
import { listMeetings, listMembers } from './query'
import { getMeetingRow, getMemberRow, MeetingName, MemberName, MemberRow, PublicMeeting, PublicSpeech, readSpeechPage, type PublicMeetingRow } from './repository'

export { MeetingName, MemberName }

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD の形です')

export const MAX_MEETING_PAGE_SIZE = 200
export const DEFAULT_MEETING_PAGE_SIZE = 50
export const MAX_SPEECH_PAGE_SIZE = 50
export const DEFAULT_SPEECH_PAGE_SIZE = 20
export const MAX_MEMBER_PAGE_SIZE = 200
export const DEFAULT_MEMBER_PAGE_SIZE = 100

export const meetingFilters = {
  held_on_from: Day.optional().describe('Only meetings held on or after this day (YYYY-MM-DD).'),
  held_on_to: Day.optional().describe('Only meetings held on or before this day (YYYY-MM-DD).'),
  kind: MeetingKind.optional().describe('Only this kind of meeting.'),
  page_token: pageTokenOf('parent, held_on_from, held_on_to and kind'),
}
const JURISDICTION_PARENT = 'Required parent: the municipality (jurisdictions/{jurisdiction_code}).'
export const ListAssemblyMeetingsInput = z.strictObject({ parent: ListParent('assembly_meeting', false, JURISDICTION_PARENT), ...meetingFilters, page_size: pageSize(MAX_MEETING_PAGE_SIZE, DEFAULT_MEETING_PAGE_SIZE, 'meetings') })
export const ListAssemblyMeetingsOutput = z.strictObject({
  meetings: z.array(PublicMeeting).describe('新しい開催日から'),
  next_page_token: nextPageToken,
})
export type ListAssemblyMeetingsOutput = z.infer<typeof ListAssemblyMeetingsOutput>

export const GetAssemblyMeetingInput = z.strictObject({ name: MeetingName })

export const ListAssemblySpeechesInput = z.strictObject({
  parent: ListParent('assembly_speech', false, 'Required parent: the name of the meeting (jurisdictions/{jurisdiction_code}/assemblyMeetings/{meeting_id}).'),
  page_size: pageSize(MAX_SPEECH_PAGE_SIZE, DEFAULT_SPEECH_PAGE_SIZE, 'speeches'),
  page_token: pageTokenOf('parent'),
})
export const ListAssemblySpeechesOutput = z.strictObject({
  speeches: z.array(PublicSpeech).describe('発言を会議の中の順番に'),
  next_page_token: nextPageToken,
})
export type ListAssemblySpeechesOutput = z.infer<typeof ListAssemblySpeechesOutput>

export const GetAssemblyMemberInput = z.strictObject({ name: MemberName })

export const ListAssemblyMembersInput = z.strictObject({
  parent: ListParent('assembly_member', false, JURISDICTION_PARENT),
  page_size: pageSize(MAX_MEMBER_PAGE_SIZE, DEFAULT_MEMBER_PAGE_SIZE, 'members'),
  page_token: pageTokenOf('parent'),
})
export const ListAssemblyMembersOutput = z.strictObject({
  members: z.array(MemberRow).describe('名前の順'),
  next_page_token: nextPageToken,
})

async function getMeeting(ctx: Ctx, input: z.output<typeof GetAssemblyMeetingInput>): Promise<PublicMeetingRow> {
  const meeting = await getMeetingRow(ctx, ...idsOf('assembly_meeting', input.name))
  if (!meeting) throw new ApiError(404, 'NOT_FOUND', `会議が見つかりません: ${input.name}`)
  return meeting
}

async function listSpeeches(ctx: Ctx, input: z.output<typeof ListAssemblySpeechesInput>): Promise<ListAssemblySpeechesOutput> {
  const [code, meetingId] = listParentIds('assembly_speech', false, input.parent)
  const parts = ['list_assembly_speeches', code, meetingId]
  const fromSeq = await decodeToken(input.page_token, parts)
  const [meeting, speeches] = await Promise.all([getMeetingRow(ctx, code, meetingId), readSpeechPage(ctx, code, meetingId, fromSeq, input.page_size + 1)])
  if (!meeting) throw new ApiError(404, 'NOT_FOUND', `会議が見つかりません: ${input.parent}`)
  const next = speeches[input.page_size]
  return { speeches: speeches.slice(0, input.page_size), next_page_token: next ? await nextToken(Number(idsOf('assembly_speech', next.name)[2]), parts) : null }
}

async function getMember(ctx: Ctx, input: z.output<typeof GetAssemblyMemberInput>): Promise<MemberRow> {
  const member = await getMemberRow(ctx, ...idsOf('assembly_member', input.name))
  if (!member) throw new ApiError(404, 'NOT_FOUND', `議員が見つかりません: ${input.name}`)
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
      'List the meetings (plenary sessions and committees) whose minutes Fudoki holds for a municipality (parent = jurisdictions/{jurisdiction_code}; an unknown municipality is NOT_FOUND), newest first. ' + MINUTES +
      'Filter by date range and kind; pass a meeting\'s name as parent to list_assembly_speeches for the speeches.',
    input: ListAssemblyMeetingsInput,
    output: ListAssemblyMeetingsOutput,
    run: (ctx: Ctx, { parent, ...input }: z.output<typeof ListAssemblyMeetingsInput>) => listMeetings(ctx, { jurisdiction_code: listParentIds('assembly_meeting', false, parent)[0], ...input }),
  },
  getMeeting: {
    name: 'get_assembly_meeting',
    title: 'Get council meeting',
    description: 'Return one council meeting by name (jurisdictions/{jurisdiction_code}/assemblyMeetings/{meeting_id}): title, kind, body, date, agenda, source_url. ' + MINUTES + 'Its speeches come from list_assembly_speeches with the name as parent.',
    input: GetAssemblyMeetingInput,
    output: PublicMeeting,
    run: (ctx: Ctx, input: z.output<typeof GetAssemblyMeetingInput>) => getMeeting(ctx, input),
  },
  listSpeeches: {
    name: 'list_assembly_speeches',
    title: 'List council meeting speeches',
    description:
      'List the speeches of one council meeting (parent = the meeting name) in order, a page at a time (pass next_page_token as page_token to read on). ' + MINUTES +
      'speaker.kind tells council members (member), the chair (chair), the executive side (official) and others apart; for a member or the chair, speaker.member is the member\'s name for get_assembly_member, only when the minutes settle who it is. ' +
      'For the executive side, speaker.role and speaker.name split the printed label into the post (区長, 財政課長) and the name as printed (often the surname only); speaker.name is null when the minutes print the post alone.',
    input: ListAssemblySpeechesInput,
    output: ListAssemblySpeechesOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblySpeechesInput>) => listSpeeches(ctx, input),
  },
  listMembers: {
    name: 'list_assembly_members',
    title: 'List council members',
    description:
      'List the council members of a municipality (parent = jurisdictions/{jurisdiction_code}; an unknown municipality is NOT_FOUND) whose names the minutes settle (printed name, roster or attendance), in name order. A member\'s name matches speaker.member on the speeches of list_assembly_speeches. ' +
      'It is not an official roster: members who never appear in the ingested minutes are missing, and past members stay.',
    input: ListAssemblyMembersInput,
    output: ListAssemblyMembersOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblyMembersInput>) => listMembers(ctx, listParentIds('assembly_member', false, input.parent)[0], input.page_size, input.page_token),
  },
  getMember: {
    name: 'get_assembly_member',
    title: 'Get council member',
    description: 'Return one council member by name (jurisdictions/{jurisdiction_code}/assemblyMembers/{member_id}, from list_assembly_members or speaker.member on a speech).',
    input: GetAssemblyMemberInput,
    output: MemberRow,
    run: (ctx: Ctx, input: z.output<typeof GetAssemblyMemberInput>) => getMember(ctx, input),
  },
} satisfies Record<string, Tool>
