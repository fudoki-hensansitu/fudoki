import { createRoute, z } from '@hono/zod-openapi'
import { AnyIdSegment, AnyJurisdictionSegment, getErrors, IdSegment, JurisdictionSegment, ok, postErrors, queryPageSize, routes } from '../shared/http'
import { PROJECT_SEARCH_EXAMPLE, ProjectSearchBody, projectTools as t } from './usecase'

const project = IdSegment('事業')
const ROOT = '/v1/jurisdictions/{jurisdiction}/projects/{project}'
const rootOf = (p: { jurisdiction: string; project: string }) => `jurisdictions/${p.jurisdiction}/projects/${p.project}`

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction}/projects',
  operationId: t.list.name,
  summary: '事業の一覧',
  description: t.list.description,
  request: {
    params: z.strictObject({ jurisdiction: JurisdictionSegment }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: t.list.input.shape.page_token }),
  },
  responses: { ...ok(t.list.output), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: ROOT,
  operationId: t.get.name,
  summary: '事業を取得する',
  description: t.get.description,
  request: { params: z.strictObject({ jurisdiction: JurisdictionSegment, project }), query: z.strictObject({}) },
  responses: { ...ok(t.get.output), ...getErrors },
})

const listYearsRoute = createRoute({
  method: 'get',
  path: `${ROOT}/years`,
  operationId: t.listYears.name,
  summary: '事業の年度の一覧',
  description: t.listYears.description,
  request: {
    params: z.strictObject({ jurisdiction: JurisdictionSegment, project }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: t.listYears.input.shape.page_token }),
  },
  responses: { ...ok(t.listYears.output), ...getErrors },
})

const searchRoute = createRoute({
  method: 'post',
  path: `${ROOT}/years:search`,
  operationId: t.search.name,
  summary: '事業の年度を検索する',
  description: t.search.description,
  request: {
    params: z.strictObject({ jurisdiction: AnyJurisdictionSegment, project: AnyIdSegment('事業') }),
    body: { required: true, content: { 'application/json': { schema: ProjectSearchBody, example: PROJECT_SEARCH_EXAMPLE } } },
  },
  responses: { ...ok(t.search.output), ...postErrors },
})

export const projectRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), { parent: `jurisdictions/${c.req.valid('param').jurisdiction}`, ...c.req.valid('query') } as never), 200))
  .openapi(getRoute, async (c) => c.json(await t.get.run(c.get('ctx'), { name: rootOf(c.req.valid('param')) }), 200))
  .openapi(listYearsRoute, async (c) => c.json(await t.listYears.run(c.get('ctx'), { parent: rootOf(c.req.valid('param')), ...c.req.valid('query') } as never), 200))
  .openapi(searchRoute, async (c) => c.json(await t.search.run(c.get('ctx'), { ...c.req.valid('json'), parent: rootOf(c.req.valid('param')) } as never), 200))
