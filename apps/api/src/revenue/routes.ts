import { createRoute, z } from '@hono/zod-openapi'
import { AnyIdSegment, AnyJurisdictionSegment, getErrors, IdSegment, JurisdictionSegment, ok, postErrors, queryPageSize, routes } from '../shared/http'
import { DEFAULT_EXPENDITURE_PAGE_SIZE, MAX_EXPENDITURE_PAGE_SIZE } from '../expenditure/domain'
import { REVENUE_DETAIL_SEARCH_EXAMPLE as DETAIL_SEARCH_EXAMPLE, RevenueDetailSearchBody as DetailSearchBody, REVENUE_SUBJECT_SEARCH_EXAMPLE as SUBJECT_SEARCH_EXAMPLE, RevenueSubjectSearchBody as SubjectSearchBody, revenueTools as t } from './usecase'

const int = (s: z.ZodType) => z.coerce.number().pipe(s as never).optional()

const jurisdiction = JurisdictionSegment
const revenue = IdSegment('歳入')
const ROOT = '/v1/jurisdictions/{jurisdiction}/revenues/{revenue}'
const rootOf = (p: { jurisdiction: string; revenue: string }) => `jurisdictions/${p.jurisdiction}/revenues/${p.revenue}`

const listRoute = createRoute({
  method: 'get',
  path: '/v1/jurisdictions/{jurisdiction}/revenues',
  operationId: t.list.name,
  summary: '歳入（資料×会計）の一覧',
  description: t.list.description,
  request: {
    params: z.strictObject({ jurisdiction: AnyJurisdictionSegment }),
    query: z.strictObject({
      fiscal_year: int(t.list.input.shape.fiscal_year.unwrap()),
      document_kind: t.list.input.shape.document_kind,
      account_name: t.list.input.shape.account_name,
      page_size: queryPageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'revenues'),
      page_token: t.list.input.shape.page_token,
    }),
  },
  responses: { ...ok(t.list.output), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: ROOT,
  operationId: t.get.name,
  summary: '歳入を取得する',
  description: t.get.description,
  request: { params: z.strictObject({ jurisdiction, revenue }), query: z.strictObject({}) },
  responses: { ...ok(t.get.output), ...getErrors },
})

const listSubjectsRoute = createRoute({
  method: 'get',
  path: `${ROOT}/subjects`,
  operationId: t.listSubjects.name,
  summary: '歳入の科目（款・項・目）の一覧',
  description: t.listSubjects.description,
  request: {
    params: z.strictObject({ jurisdiction, revenue }),
    query: z.strictObject({
      level: t.listSubjects.input.shape.level,
      parent_subject: t.listSubjects.input.shape.parent_subject,
      page_size: queryPageSize(),
      page_token: t.listSubjects.input.shape.page_token,
    }),
  },
  responses: { ...ok(t.listSubjects.output), ...getErrors },
})

const getSubjectRoute = createRoute({
  method: 'get',
  path: `${ROOT}/subjects/{subject}`,
  operationId: t.getSubject.name,
  summary: '歳入の科目を取得する',
  description: t.getSubject.description,
  request: { params: z.strictObject({ jurisdiction, revenue, subject: IdSegment('科目') }), query: z.strictObject({}) },
  responses: { ...ok(t.getSubject.output), ...getErrors },
})

const listDetailsRoute = createRoute({
  method: 'get',
  path: `${ROOT}/details`,
  operationId: t.listDetails.name,
  summary: '歳入の内訳（節）の一覧',
  description: t.listDetails.description,
  request: {
    params: z.strictObject({ jurisdiction, revenue }),
    query: z.strictObject({
      subject: t.listDetails.input.shape.subject,
      depth: int(t.listDetails.input.shape.depth.unwrap()),
      parent_detail: t.listDetails.input.shape.parent_detail,
      page_size: queryPageSize(),
      page_token: t.listDetails.input.shape.page_token,
    }),
  },
  responses: { ...ok(t.listDetails.output), ...getErrors },
})

const getDetailRoute = createRoute({
  method: 'get',
  path: `${ROOT}/details/{detail}`,
  operationId: t.getDetail.name,
  summary: '歳入の内訳を取得する',
  description: t.getDetail.description,
  request: { params: z.strictObject({ jurisdiction, revenue, detail: IdSegment('内訳') }), query: z.strictObject({}) },
  responses: { ...ok(t.getDetail.output), ...getErrors },
})

const searchParams = z.strictObject({ jurisdiction: AnyJurisdictionSegment, revenue: AnyIdSegment('歳入') })

const searchSubjectsRoute = createRoute({
  method: 'post',
  path: `${ROOT}/subjects:search`,
  operationId: t.searchSubjects.name,
  summary: '歳入の科目（款・項・目）を検索する',
  description: t.searchSubjects.description,
  request: { params: searchParams, body: { required: true, content: { 'application/json': { schema: SubjectSearchBody, example: SUBJECT_SEARCH_EXAMPLE } } } },
  responses: { ...ok(t.searchSubjects.output), ...postErrors },
})

const searchDetailsRoute = createRoute({
  method: 'post',
  path: `${ROOT}/details:search`,
  operationId: t.searchDetails.name,
  summary: '歳入の内訳（節）を検索する',
  description: t.searchDetails.description,
  request: { params: searchParams, body: { required: true, content: { 'application/json': { schema: DetailSearchBody, example: DETAIL_SEARCH_EXAMPLE } } } },
  responses: { ...ok(t.searchDetails.output), ...postErrors },
})

export const revenueRoutes = routes()
  .openapi(listRoute, async (c) => {
    const { jurisdiction: j, ...query } = { ...c.req.valid('param'), ...c.req.valid('query') }
    return c.json(await t.list.run(c.get('ctx'), { parent: `jurisdictions/${j}`, ...query } as never), 200)
  })
  .openapi(getRoute, async (c) => c.json(await t.get.run(c.get('ctx'), { name: rootOf(c.req.valid('param')) }), 200))
  .openapi(listSubjectsRoute, async (c) => c.json(await t.listSubjects.run(c.get('ctx'), { parent: rootOf(c.req.valid('param')), ...c.req.valid('query') } as never), 200))
  .openapi(getSubjectRoute, async (c) => c.json(await t.getSubject.run(c.get('ctx'), { name: `${rootOf(c.req.valid('param'))}/subjects/${c.req.valid('param').subject}` }), 200))
  .openapi(listDetailsRoute, async (c) => c.json(await t.listDetails.run(c.get('ctx'), { parent: rootOf(c.req.valid('param')), ...c.req.valid('query') } as never), 200))
  .openapi(getDetailRoute, async (c) => c.json(await t.getDetail.run(c.get('ctx'), { name: `${rootOf(c.req.valid('param'))}/details/${c.req.valid('param').detail}` }), 200))
  .openapi(searchSubjectsRoute, async (c) => c.json(await t.searchSubjects.run(c.get('ctx'), { ...c.req.valid('json'), parent: rootOf(c.req.valid('param')) } as never), 200))
  .openapi(searchDetailsRoute, async (c) => c.json(await t.searchDetails.run(c.get('ctx'), { ...c.req.valid('json'), parent: rootOf(c.req.valid('param')) } as never), 200))
