import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, ok, postErrors, queryPageSize, routes } from '../shared/http'
import { pageTokenOf } from '../shared/usecase'
import { EvaluationId, SHEET_COUNT_EXAMPLE, SHEET_SEARCH_EXAMPLE, SheetId, evaluationTools as t } from './usecase'

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction_code}/evaluations',
  operationId: t.list.name,
  summary: '事業評価（自治体×年度）の一覧',
  description: t.list.description,
  request: {
    params: z.strictObject({ jurisdiction_code: t.list.input.shape.jurisdiction_code }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: t.list.input.shape.page_token }),
  },
  responses: { ...ok(t.list.output), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: '/v1/evaluations/{evaluation_id}',
  operationId: t.get.name,
  summary: '事業評価を取得する',
  description: t.get.description,
  request: { params: z.strictObject({ evaluation_id: EvaluationId }), query: z.strictObject({}) },
  responses: { ...ok(t.get.output), ...getErrors },
})

const listSheetsRoute = createRoute({
  method: 'get',
  path: '/v1/evaluations/{evaluation_id}/sheets',
  operationId: t.listSheets.name,
  summary: '事業評価の評価シートの一覧',
  description: t.listSheets.description,
  request: {
    params: z.strictObject({ evaluation_id: EvaluationId }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: pageTokenOf('evaluation_id') }),
  },
  responses: { ...ok(t.listSheets.output), ...getErrors },
})

const getSheetRoute = createRoute({
  method: 'get',
  path: '/v1/evaluation-sheets/{sheet_id}',
  operationId: t.getSheet.name,
  summary: '評価シートを取得する',
  description: t.getSheet.description,
  request: { params: z.strictObject({ sheet_id: SheetId }), query: z.strictObject({}) },
  responses: { ...ok(t.getSheet.output), ...getErrors },
})

const searchSheetsRoute = createRoute({
  method: 'post',
  path: '/v1/evaluation-sheets:search',
  operationId: t.searchSheets.name,
  summary: '評価シートを検索する',
  description: t.searchSheets.description,
  request: { body: { required: true, content: { 'application/json': { schema: t.searchSheets.input, example: SHEET_SEARCH_EXAMPLE } } } },
  responses: { ...ok(t.searchSheets.output), ...postErrors },
})

const countSheetsRoute = createRoute({
  method: 'post',
  path: '/v1/evaluation-sheets:count',
  operationId: t.countSheets.name,
  summary: '評価シートを方向性の区分ごとに数える',
  description: t.countSheets.description,
  request: { body: { required: true, content: { 'application/json': { schema: t.countSheets.input, example: SHEET_COUNT_EXAMPLE } } } },
  responses: { ...ok(t.countSheets.output), ...postErrors },
})

export const evaluationRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(getRoute, async (c) => c.json(await t.get.run(c.get('ctx'), c.req.valid('param')), 200))
  .openapi(listSheetsRoute, async (c) => c.json(await t.listSheets.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
  .openapi(getSheetRoute, async (c) => c.json(await t.getSheet.run(c.get('ctx'), c.req.valid('param')), 200))
  .openapi(searchSheetsRoute, async (c) => c.json(await t.searchSheets.run(c.get('ctx'), c.req.valid('json')), 200))
  .openapi(countSheetsRoute, async (c) => c.json(await t.countSheets.run(c.get('ctx'), c.req.valid('json')), 200))
