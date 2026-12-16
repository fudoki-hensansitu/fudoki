import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, ok, queryPageSize, routes } from '../shared/http'
import { pageTokenOf } from '../shared/usecase'
import {
  assemblyTools as t,
  DEFAULT_MEETING_PAGE_SIZE,
  DEFAULT_MEMBER_PAGE_SIZE,
  DEFAULT_SPEECH_PAGE_SIZE,
  ListAssemblyMeetingsOutput,
  ListAssemblyMembersOutput,
  ListAssemblySpeechesOutput,
  MemberId,
  MAX_MEETING_PAGE_SIZE,
  MAX_MEMBER_PAGE_SIZE,
  MAX_SPEECH_PAGE_SIZE,
  MeetingId,
  meetingFilters,
} from './usecase'

const { jurisdiction_code, ...meetingQuery } = meetingFilters

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction_code}/assembly-meetings',
  operationId: t.listMeetings.name,
  summary: '議会の会議の一覧',
  description: t.listMeetings.description,
  request: {
    params: z.strictObject({ jurisdiction_code }),
    query: z.strictObject({ ...meetingQuery, page_size: queryPageSize(MAX_MEETING_PAGE_SIZE, DEFAULT_MEETING_PAGE_SIZE, 'meetings') }),
  },
  responses: { ...ok(ListAssemblyMeetingsOutput), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-meetings/{meeting_id}',
  operationId: t.getMeeting.name,
  summary: '議会の会議',
  description: t.getMeeting.description,
  request: { params: z.strictObject({ meeting_id: MeetingId }), query: z.strictObject({}) },
  responses: { ...ok(t.getMeeting.output), ...getErrors },
})

const speechesRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-meetings/{meeting_id}/speeches',
  operationId: t.listSpeeches.name,
  summary: '会議の発言の一覧',
  description: t.listSpeeches.description,
  request: {
    params: z.strictObject({ meeting_id: MeetingId }),
    query: z.strictObject({
      page_size: queryPageSize(MAX_SPEECH_PAGE_SIZE, DEFAULT_SPEECH_PAGE_SIZE, 'speeches'),
      page_token: pageTokenOf('meeting_id'),
    }),
  },
  responses: { ...ok(ListAssemblySpeechesOutput), ...getErrors },
})

const memberRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-members/{member_id}',
  operationId: t.getMember.name,
  summary: '議員',
  description: t.getMember.description,
  request: { params: z.strictObject({ member_id: MemberId }), query: z.strictObject({}) },
  responses: { ...ok(t.getMember.output), ...getErrors },
})

const membersRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction_code}/assembly-members',
  operationId: t.listMembers.name,
  summary: '議員の一覧',
  description: t.listMembers.description,
  request: {
    params: z.strictObject({ jurisdiction_code }),
    query: z.strictObject({
      page_size: queryPageSize(MAX_MEMBER_PAGE_SIZE, DEFAULT_MEMBER_PAGE_SIZE, 'members'),
      page_token: pageTokenOf('jurisdiction_code'),
    }),
  },
  responses: { ...ok(ListAssemblyMembersOutput), ...getErrors },
})

export const assemblyRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.listMeetings.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(getRoute, async (c) => c.json(await t.getMeeting.run(c.get('ctx'), c.req.valid('param')), 200))
  .openapi(speechesRoute, async (c) => c.json(await t.listSpeeches.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(membersRoute, async (c) => c.json(await t.listMembers.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(memberRoute, async (c) => c.json(await t.getMember.run(c.get('ctx'), c.req.valid('param')), 200))
