// 議会の論点の集約の REST。論点の集約の上に置く（自治体の下に生やさない、docs/prd/assembly-topics/dd.md の 5.）。
import { createRoute, z } from '@hono/zod-openapi'
import { getErrors, ok, queryPageSize, routes } from '../shared/http'
import { JurisdictionCode } from '../shared/domain'
import { pageTokenOf } from '../shared/usecase'
import { Trend, TopicId } from './domain'
import { GetAssemblyTopicOutput, ListAssemblyTopicsOutput, topicTools as t } from './usecase'

const listRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-topics',
  operationId: t.list.name,
  summary: '議会の論点の一覧',
  description: t.list.description,
  request: {
    query: z.strictObject({
      jurisdiction_code: JurisdictionCode,
      domain: t.list.input.shape.domain,
      page_size: queryPageSize(200, 100, 'topics'),
      page_token: pageTokenOf('jurisdiction_code and domain'),
    }),
  },
  responses: { ...ok(ListAssemblyTopicsOutput), ...getErrors },
})

const trendRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-topics/trends/{jurisdiction_code}',
  operationId: t.trend.name,
  summary: '議会の直近の傾向（風土記の見立て）',
  description: t.trend.description,
  request: { params: z.strictObject({ jurisdiction_code: JurisdictionCode }) },
  responses: { ...ok(Trend), ...getErrors },
})

const getRoute = createRoute({
  method: 'get',
  path: '/v1/assembly-topics/{topic_id}',
  operationId: t.get.name,
  summary: '議会の論点を議会での流れまで取得する',
  description: t.get.description,
  request: { params: z.strictObject({ topic_id: TopicId }) },
  responses: { ...ok(GetAssemblyTopicOutput), ...getErrors },
})

// trends/{jurisdiction_code} は {topic_id} より先に登録する
export const topicRoutes = routes()
  .openapi(listRoute, async (c) => c.json(await t.list.run(c.get('ctx'), c.req.valid('query')), 200))
  .openapi(trendRoute, async (c) => c.json(await t.trend.run(c.get('ctx'), c.req.valid('param')), 200))
  .openapi(getRoute, async (c) => c.json(await t.get.run(c.get('ctx'), c.req.valid('param')), 200))
