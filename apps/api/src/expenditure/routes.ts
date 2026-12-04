// 歳出の集約の REST。route は書き下ろし、型を AppType に載せる。
import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, ok, postErrors, queryPageSize, routes } from '../shared/http'
import { pageTokenOf } from '../shared/usecase'
import { DEFAULT_EXPENDITURE_PAGE_SIZE, MAX_EXPENDITURE_PAGE_SIZE } from './domain'
import { DETAIL_SEARCH_EXAMPLE, ExpenditureList, DetailSearchOutput, LineId, LineOutput, SUBJECT_SEARCH_EXAMPLE, SubjectSearchOutput, expenditureTools as t } from './usecase'

const listRoute = createRoute({
  method: 'get',
  path: '/v1/expenditures',
  operationId: t.list.name,
  summary: '収録した歳出の資料（資料×会計）と、その総額の一覧',
  description: t.list.description,
  request: {
    query: z.strictObject({
      jurisdiction_code: t.list.input.shape.jurisdiction_code,
      fiscal_year: z.coerce.number().pipe(t.list.input.shape.fiscal_year.unwrap()).optional(),
      document_kind: t.list.input.shape.document_kind,
      account_name: t.list.input.shape.account_name,
      page_size: queryPageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'expenditures'),
      page_token: t.list.input.shape.page_token,
    }),
  },
  responses: { ...ok(ExpenditureList), ...getErrors },
})

const searchSubjectsRoute = createRoute({
  method: 'post',
  path: '/v1/expenditures/subjects:search',
  operationId: t.searchSubjects.name,
  summary: '歳出の科目（款・項・目）を検索する',
  description: t.searchSubjects.description,
  request: { body: { required: true, content: { 'application/json': { schema: t.searchSubjects.input, example: SUBJECT_SEARCH_EXAMPLE } } } },
  responses: { ...ok(SubjectSearchOutput), ...postErrors },
})

const searchDetailsRoute = createRoute({
  method: 'post',
  path: '/v1/expenditures/details:search',
  operationId: t.searchDetails.name,
  summary: '歳出の内訳（事業・節）を検索する',
  description: t.searchDetails.description,
  request: { body: { required: true, content: { 'application/json': { schema: t.searchDetails.input, example: DETAIL_SEARCH_EXAMPLE } } } },
  responses: { ...ok(DetailSearchOutput), ...postErrors },
})

const getLineRoute = createRoute({
  method: 'get',
  path: '/v1/expenditures/lines/{line_id}',
  operationId: t.getLine.name,
  summary: '歳出の行（科目か内訳）と、その直下を取得する',
  description: t.getLine.description,
  request: {
    params: z.strictObject({ line_id: LineId }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: pageTokenOf('line_id') }),
  },
  responses: { ...ok(LineOutput), ...getErrors },
})

export const expenditureRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), c.req.valid('query')), 200))
  .openapi(searchSubjectsRoute, async (c) => c.json(await t.searchSubjects.run(c.get('ctx'), c.req.valid('json')), 200))
  .openapi(searchDetailsRoute, async (c) => c.json(await t.searchDetails.run(c.get('ctx'), c.req.valid('json')), 200))
  .openapi(getLineRoute, async (c) => c.json(await t.getLine.run(c.get('ctx'), { ...c.req.valid('param'), ...c.req.valid('query') }), 200))
