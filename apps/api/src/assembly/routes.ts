import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, JurisdictionSegment, ok, queryPageSize, routes } from '../shared/http'
import {
  assemblyTools as t,
  DEFAULT_MEETING_PAGE_SIZE,
  DEFAULT_MEMBER_PAGE_SIZE,
  DEFAULT_SPEECH_PAGE_SIZE,
  ListAssemblyMeetingsOutput,
  ListAssemblyMembersOutput,
  ListAssemblySpeechesOutput,
  MAX_MEETING_PAGE_SIZE,
  MAX_MEMBER_PAGE_SIZE,
  MAX_SPEECH_PAGE_SIZE,
  meetingFilters,
} from './usecase'

const meeting = z.string().max(200).describe('会議の段（会議録のシステムが会議に付けた ID）')
const member = z.string().max(200).describe('議員の段（自治体コードとフルネームから決まる UUID）')
const MEETING = '/v1/jurisdictions/{jurisdiction}/assemblyMeetings/{meeting}'
const meetingOf = (p: { jurisdiction: string; meeting: string }) => `jurisdictions/${p.jurisdiction}/assemblyMeetings/${p.meeting}`

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction}/assemblyMeetings',
  operationId: t.listMeetings.name,
  summary: '議会の会議の一覧',
  description: t.listMeetings.description,
  request: {
    params: z.strictObject({ jurisdiction: JurisdictionSegment }),
    query: z.strictObject({ ...meetingFilters, page_size: queryPageSize(MAX_MEETING_PAGE_SIZE, DEFAULT_MEETING_PAGE_SIZE, 'meetings') }),
  },
  responses: { ...ok(ListAssemblyMeetingsOutput), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: MEETING,
  operationId: t.getMeeting.name,
  summary: '議会の会議',
  description: t.getMeeting.description,
  request: { params: z.strictObject({ jurisdiction: JurisdictionSegment, meeting }), query: z.strictObject({}) },
  responses: { ...ok(t.getMeeting.output), ...getErrors },
})

const speechesRoute = createRoute({
  method: 'get',
  path: `${MEETING}/speeches`,
  operationId: t.listSpeeches.name,
  summary: '会議の発言の一覧',
  description: t.listSpeeches.description,
  request: {
    params: z.strictObject({ jurisdiction: JurisdictionSegment, meeting }),
    query: z.strictObject({
      page_size: queryPageSize(MAX_SPEECH_PAGE_SIZE, DEFAULT_SPEECH_PAGE_SIZE, 'speeches'),
      page_token: t.listSpeeches.input.shape.page_token,
    }),
  },
  responses: { ...ok(ListAssemblySpeechesOutput), ...getErrors },
})

const memberRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction}/assemblyMembers/{member}',
  operationId: t.getMember.name,
  summary: '議員',
  description: t.getMember.description,
  request: { params: z.strictObject({ jurisdiction: JurisdictionSegment, member }), query: z.strictObject({}) },
  responses: { ...ok(t.getMember.output), ...getErrors },
})

const membersRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction}/assemblyMembers',
  operationId: t.listMembers.name,
  summary: '議員の一覧',
  description: t.listMembers.description,
  request: {
    params: z.strictObject({ jurisdiction: JurisdictionSegment }),
    query: z.strictObject({
      page_size: queryPageSize(MAX_MEMBER_PAGE_SIZE, DEFAULT_MEMBER_PAGE_SIZE, 'members'),
      page_token: t.listMembers.input.shape.page_token,
    }),
  },
  responses: { ...ok(ListAssemblyMembersOutput), ...getErrors },
})

const jurisdictionOf = (p: { jurisdiction: string }) => `jurisdictions/${p.jurisdiction}`

export const assemblyRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.listMeetings.run(c.get('ctx'), { parent: jurisdictionOf(c.req.valid('param')), ...c.req.valid('query') } as never), 200))
  .openapi(getRoute, async (c) => c.json(await t.getMeeting.run(c.get('ctx'), { name: meetingOf(c.req.valid('param')) } as never), 200))
  .openapi(speechesRoute, async (c) => c.json(await t.listSpeeches.run(c.get('ctx'), { parent: meetingOf(c.req.valid('param')), ...c.req.valid('query') } as never), 200))
  .openapi(membersRoute, async (c) => c.json(await t.listMembers.run(c.get('ctx'), { parent: jurisdictionOf(c.req.valid('param')), ...c.req.valid('query') } as never), 200))
  .openapi(memberRoute, async (c) => {
    const p = c.req.valid('param')
    return c.json(await t.getMember.run(c.get('ctx'), { name: `jurisdictions/${p.jurisdiction}/assemblyMembers/${p.member}` } as never), 200)
  })
