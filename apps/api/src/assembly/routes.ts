// 会議録の集約の REST。会議録の集約の上に置く（論点と同じく、自治体の下に生やさない）。
import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, ok, queryPageSize, routes } from '../shared/http'
import { JurisdictionCode } from '../shared/domain'
import { pageTokenOf } from '../shared/usecase'
import {
  assemblyTools as t,
  DEFAULT_MEETING_PAGE_SIZE,
  DEFAULT_MEMBER_PAGE_SIZE,
  DEFAULT_SPEECH_PAGE_SIZE,
  GetAssemblyMeetingOutput,
  ListAssemblyMeetingsOutput,
  ListAssemblyMembersOutput,
  MAX_MEETING_PAGE_SIZE,
  MAX_MEMBER_PAGE_SIZE,
  MAX_SPEECH_PAGE_SIZE,
  MeetingId,
  meetingFilters,
} from './usecase'

const listRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-meetings',
  operationId: t.listMeetings.name,
  summary: '議会の会議の一覧',
  description: t.listMeetings.description,
  request: { query: z.strictObject({ ...meetingFilters, page_size: queryPageSize(MAX_MEETING_PAGE_SIZE, DEFAULT_MEETING_PAGE_SIZE, 'meetings') }) },
  responses: { ...ok(ListAssemblyMeetingsOutput), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-meetings/{meeting_id}',
  operationId: t.getMeeting.name,
  summary: '議会の会議を発言まで取得する',
  description: t.getMeeting.description,
  request: {
    params: z.strictObject({ meeting_id: MeetingId }),
    query: z.strictObject({
      from_seq: z.coerce.number().int().min(1).default(1).describe(t.getMeeting.input.shape.from_seq.description ?? ''),
      page_size: queryPageSize(MAX_SPEECH_PAGE_SIZE, DEFAULT_SPEECH_PAGE_SIZE, 'speeches'),
    }),
  },
  responses: { ...ok(GetAssemblyMeetingOutput), ...getErrors },
})

const membersRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-members',
  operationId: t.listMembers.name,
  summary: '議員の一覧',
  description: t.listMembers.description,
  request: {
    query: z.strictObject({
      jurisdiction_code: JurisdictionCode,
      page_size: queryPageSize(MAX_MEMBER_PAGE_SIZE, DEFAULT_MEMBER_PAGE_SIZE, 'members'),
      page_token: pageTokenOf('jurisdiction_code'),
    }),
  },
  responses: { ...ok(ListAssemblyMembersOutput), ...getErrors },
})

export const assemblyRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.listMeetings.run(c.get('ctx'), c.req.valid('query')), 200))
  .openapi(getRoute, async (c) => c.json(await t.getMeeting.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(membersRoute, async (c) => c.json(await t.listMembers.run(c.get('ctx'), c.req.valid('query')), 200))
