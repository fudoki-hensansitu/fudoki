import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, ok, postErrors, queryPageSize, routes } from '../shared/http'
import { pageTokenOf } from '../shared/usecase'
import { PROJECT_SEARCH_EXAMPLE, ProjectId, projectTools as t } from './usecase'

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction_code}/projects',
  operationId: t.list.name,
  summary: '事業の一覧',
  description: t.list.description,
  request: {
    params: z.strictObject({ jurisdiction_code: t.list.input.shape.jurisdiction_code }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: t.list.input.shape.page_token }),
  },
  responses: { ...ok(t.list.output), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: '/v1/projects/{project_id}',
  operationId: t.get.name,
  summary: '事業を取得する',
  description: t.get.description,
  request: { params: z.strictObject({ project_id: ProjectId }), query: z.strictObject({}) },
  responses: { ...ok(t.get.output), ...getErrors },
})

const listYearsRoute = createRoute({
  method: 'get',
  path: '/v1/projects/{project_id}/years',
  operationId: t.listYears.name,
  summary: '事業の年度の一覧',
  description: t.listYears.description,
  request: {
    params: z.strictObject({ project_id: ProjectId }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: pageTokenOf('project_id') }),
  },
  responses: { ...ok(t.listYears.output), ...getErrors },
})

const searchRoute = createRoute({
  method: 'post',
  path: '/v1/project-years:search',
  operationId: t.search.name,
  summary: '事業の年度を検索する',
  description: t.search.description,
  request: { body: { required: true, content: { 'application/json': { schema: t.search.input, example: PROJECT_SEARCH_EXAMPLE } } } },
  responses: { ...ok(t.search.output), ...postErrors },
})

export const projectRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(getRoute, async (c) => c.json(await t.get.run(c.get('ctx'), c.req.valid('param')), 200))
  .openapi(listYearsRoute, async (c) => c.json(await t.listYears.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(searchRoute, async (c) => c.json(await t.search.run(c.get('ctx'), c.req.valid('json')), 200))
