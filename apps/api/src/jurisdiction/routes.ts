import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, JurisdictionSegment, ok, queryPageSize, routes } from '../shared/http'
import { DEFAULT_JURISDICTION_PAGE_SIZE, MAX_JURISDICTION_PAGE_SIZE } from './domain'
import { filters, JurisdictionList, jurisdictionTools as t } from './usecase'

const ListQuerySchema = z.strictObject({ ...filters, page_size: queryPageSize(MAX_JURISDICTION_PAGE_SIZE, DEFAULT_JURISDICTION_PAGE_SIZE, 'municipalities') })

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions',
  operationId: t.list.name,
  summary: '自治体の一覧',
  description: t.list.description,
  request: { query: ListQuerySchema },
  responses: { ...ok(JurisdictionList), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction}',
  operationId: t.get.name,
  summary: '自治体を取得する',
  description: t.get.description,
  request: { params: z.strictObject({ jurisdiction: JurisdictionSegment }), query: z.strictObject({}) },
  responses: { ...ok(t.get.output), ...getErrors },
})

export const jurisdictionRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), c.req.valid('query')), 200))
  .openapi(getRoute, async (c) => c.json(await t.get.run(c.get('ctx'), { name: `jurisdictions/${c.req.valid('param').jurisdiction}` }), 200))
