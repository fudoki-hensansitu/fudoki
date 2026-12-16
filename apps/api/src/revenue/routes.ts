import { createRoute, z } from '@hono/zod-openapi'
import { DEFAULT_EXPENDITURE_PAGE_SIZE, MAX_EXPENDITURE_PAGE_SIZE } from '../expenditure/domain'
import { getErrors, ok, postErrors, queryPageSize, routes } from '../shared/http'
import { pageTokenOf } from '../shared/usecase'
import { REVENUE_DETAIL_SEARCH_EXAMPLE, REVENUE_SUBJECT_SEARCH_EXAMPLE, RevenueDetailSearchOutput, RevenueLineId, RevenueLineOutput, RevenueList, RevenueSubjectSearchOutput, revenueTools as t } from './usecase'

const listRoute = createRoute({
  method: 'get',
  path: '/v1/revenues',
  operationId: t.list.name,
  summary: '収録した歳入の資料（資料×会計）と、その総額・款の一覧',
  description: t.list.description,
  request: {
    query: z.strictObject({
      jurisdiction_code: t.list.input.shape.jurisdiction_code,
      fiscal_year: z.coerce.number().pipe(t.list.input.shape.fiscal_year.unwrap()).optional(),
      document_kind: t.list.input.shape.document_kind,
      account_name: t.list.input.shape.account_name,
      page_size: queryPageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'revenues'),
      page_token: t.list.input.shape.page_token,
    }),
  },
  responses: { ...ok(RevenueList), ...getErrors },
})

const searchSubjectsRoute = createRoute({
  method: 'post',
  path: '/v1/revenues/subjects:search',
  operationId: t.searchSubjects.name,
  summary: '歳入の科目（款・項・目）を検索する',
  description: t.searchSubjects.description,
  request: { body: { required: true, content: { 'application/json': { schema: t.searchSubjects.input, example: REVENUE_SUBJECT_SEARCH_EXAMPLE } } } },
  responses: { ...ok(RevenueSubjectSearchOutput), ...postErrors },
})

const searchDetailsRoute = createRoute({
  method: 'post',
  path: '/v1/revenues/details:search',
  operationId: t.searchDetails.name,
  summary: '歳入の内訳（節）を検索する',
  description: t.searchDetails.description,
  request: { body: { required: true, content: { 'application/json': { schema: t.searchDetails.input, example: REVENUE_DETAIL_SEARCH_EXAMPLE } } } },
  responses: { ...ok(RevenueDetailSearchOutput), ...postErrors },
})

const getLineRoute = createRoute({
  method: 'get',
  path: '/v1/revenues/lines/{line_id}',
  operationId: t.getLine.name,
  summary: '歳入の行（科目か内訳）と、その直下を取得する',
  description: t.getLine.description,
  request: {
    params: z.strictObject({ line_id: RevenueLineId }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: pageTokenOf('line_id') }),
  },
  responses: { ...ok(RevenueLineOutput), ...getErrors },
})

export const revenueRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), c.req.valid('query')), 200))
  .openapi(searchSubjectsRoute, async (c) => c.json(await t.searchSubjects.run(c.get('ctx'), c.req.valid('json')), 200))
  .openapi(searchDetailsRoute, async (c) => c.json(await t.searchDetails.run(c.get('ctx'), c.req.valid('json')), 200))
  .openapi(getLineRoute, async (c) => c.json(await t.getLine.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
