import { createRoute, z } from '@hono/zod-openapi'
import { AnyIdSegment, AnyJurisdictionSegment, getErrors, IdSegment, JurisdictionSegment, ok, postErrors, queryPageSize, routes } from '../shared/http'
import { SHEET_COUNT_EXAMPLE, SHEET_SEARCH_EXAMPLE, SheetCountBody, SheetSearchBody, evaluationTools as t } from './usecase'

const evaluation = IdSegment('事業評価')
const ROOT = '/v1/jurisdictions/{jurisdiction}/evaluations/{evaluation}'
const rootOf = (p: { jurisdiction: string; evaluation: string }) => `jurisdictions/${p.jurisdiction}/evaluations/${p.evaluation}`
const anyRoot = z.strictObject({ jurisdiction: AnyJurisdictionSegment, evaluation: AnyIdSegment('事業評価') })

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction}/evaluations',
  operationId: t.list.name,
  summary: '事業評価（自治体×年度）の一覧',
  description: t.list.description,
  request: {
    params: z.strictObject({ jurisdiction: AnyJurisdictionSegment }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: t.list.input.shape.page_token }),
  },
  responses: { ...ok(t.list.output), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: ROOT,
  operationId: t.get.name,
  summary: '事業評価を取得する',
  description: t.get.description,
  request: { params: z.strictObject({ jurisdiction: JurisdictionSegment, evaluation }), query: z.strictObject({}) },
  responses: { ...ok(t.get.output), ...getErrors },
})

const listSheetsRoute = createRoute({
  method: 'get',
  path: `${ROOT}/sheets`,
  operationId: t.listSheets.name,
  summary: '事業評価の評価シートの一覧',
  description: t.listSheets.description,
  request: {
    params: z.strictObject({ jurisdiction: JurisdictionSegment, evaluation }),
    query: z.strictObject({ page_size: queryPageSize(), page_token: t.listSheets.input.shape.page_token }),
  },
  responses: { ...ok(t.listSheets.output), ...getErrors },
})

const getSheetRoute = createRoute({
  method: 'get',
  path: `${ROOT}/sheets/{sheet}`,
  operationId: t.getSheet.name,
  summary: '評価シートを取得する',
  description: t.getSheet.description,
  request: { params: z.strictObject({ jurisdiction: JurisdictionSegment, evaluation, sheet: IdSegment('評価シート') }), query: z.strictObject({}) },
  responses: { ...ok(t.getSheet.output), ...getErrors },
})

const getSheetTextRoute = createRoute({
  method: 'get',
  path: `${ROOT}/sheets/{sheet}/text`,
  operationId: t.getSheetText.name,
  summary: '評価シートが載った資料の1頁の文字を取得する',
  description: t.getSheetText.description,
  request: {
    params: z.strictObject({ jurisdiction: JurisdictionSegment, evaluation, sheet: IdSegment('評価シート') }),
    query: z.strictObject({ page: z.coerce.number().int().min(1).optional().describe('PDF の1始まりの頁。省くと評価シートの始まる頁') }),
  },
  responses: { ...ok(t.getSheetText.output), ...getErrors },
})

const searchSheetsRoute = createRoute({
  method: 'post',
  path: `${ROOT}/sheets:search`,
  operationId: t.searchSheets.name,
  summary: '評価シートを検索する',
  description: t.searchSheets.description,
  request: { params: anyRoot, body: { required: true, content: { 'application/json': { schema: SheetSearchBody, example: SHEET_SEARCH_EXAMPLE } } } },
  responses: { ...ok(t.searchSheets.output), ...postErrors },
})

const countSheetsRoute = createRoute({
  method: 'post',
  path: `${ROOT}/sheets:count`,
  operationId: t.countSheets.name,
  summary: '評価シートを方向性の区分ごとに数える',
  description: t.countSheets.description,
  request: { params: anyRoot, body: { required: true, content: { 'application/json': { schema: SheetCountBody, example: SHEET_COUNT_EXAMPLE } } } },
  responses: { ...ok(t.countSheets.output), ...postErrors },
})

export const evaluationRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), { parent: `jurisdictions/${c.req.valid('param').jurisdiction}`, ...c.req.valid('query') } as never), 200))
  .openapi(getRoute, async (c) => c.json(await t.get.run(c.get('ctx'), { name: rootOf(c.req.valid('param')) }), 200))
  .openapi(listSheetsRoute, async (c) => c.json(await t.listSheets.run(c.get('ctx'), { parent: rootOf(c.req.valid('param')), ...c.req.valid('query') } as never), 200))
  .openapi(getSheetRoute, async (c) => {
    const p = c.req.valid('param')
    return c.json(await t.getSheet.run(c.get('ctx'), { name: `${rootOf(p)}/sheets/${p.sheet}` }), 200)
  })
  .openapi(getSheetTextRoute, async (c) => {
    const p = c.req.valid('param')
    return c.json(await t.getSheetText.run(c.get('ctx'), { name: `${rootOf(p)}/sheets/${p.sheet}`, ...c.req.valid('query') }), 200)
  })
  .openapi(searchSheetsRoute, async (c) => c.json(await t.searchSheets.run(c.get('ctx'), { ...c.req.valid('json'), parent: rootOf(c.req.valid('param')) } as never), 200))
  .openapi(countSheetsRoute, async (c) => c.json(await t.countSheets.run(c.get('ctx'), { ...c.req.valid('json'), parent: rootOf(c.req.valid('param')) } as never), 200))
