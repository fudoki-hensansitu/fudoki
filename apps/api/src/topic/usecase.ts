// 議会の論点の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
import { z } from 'zod'
import { ApiError, JurisdictionCode } from '../shared/domain'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { nextPageToken, pageSize, pageTokenOf, type Ctx, type Tool } from '../shared/usecase'
import { FlowMeeting, Topic, TopicId, Trend, trendOf } from './domain'
import { flowOf, withStats } from './query'
import { getTopicRow, listTopicRows, trendJsonOf } from './repository'

const notFound = (message: string) => new ApiError(404, 'NOT_FOUND', message)

const TOPICS =
  'A topic is a group of council members\' speech chunks (about 300 characters each) whose vectors are close, grouped and named by AI from the council minutes (Fudoki\'s judgment). ' +
  'shares are, per fiscal year, the topic\'s chunks divided by all chunks assigned to any topic that year (council members only; officials are not counted), over the last three finished fiscal years and the current one; partial marks a year with only part of its meetings (the current year, or a year before the minutes were ingested from its start). ' +
  'growth is the difference between the first and last complete (not partial) years. members counts council members who raised the topic in that window; seats is the council size. '

export const ListAssemblyTopicsInput = z.strictObject({
  jurisdiction_code: JurisdictionCode,
  domain: z.string().max(32).optional().describe('Only topics in this domain (bosai, fukushi, kyoiku, iryo, kurashi, sangyo, kankyo, bunka, gyosei).'),
  page_size: pageSize(200, 100, 'topics'),
  page_token: pageTokenOf('jurisdiction_code and domain'),
})
export const ListAssemblyTopicsOutput = z.strictObject({
  topics: z.array(Topic).describe('議員の数の多い順。窓に区間の無い論点は出さない'),
  next_page_token: nextPageToken,
})
export type ListAssemblyTopicsOutput = z.infer<typeof ListAssemblyTopicsOutput>

export const GetAssemblyTopicOutput = Topic.extend({ flow: z.array(FlowMeeting).describe('議会での流れ。新しい5会議まで') })
export type GetAssemblyTopicOutput = z.infer<typeof GetAssemblyTopicOutput>

const byMembers = (a: Topic, b: Topic) => b.members - a.members || a.topic_id.localeCompare(b.topic_id)

async function listTopics(ctx: Ctx, input: z.output<typeof ListAssemblyTopicsInput>): Promise<ListAssemblyTopicsOutput> {
  const parts = [input.jurisdiction_code, input.domain ?? null]
  const offset = await decodeToken(input.page_token, parts)
  const all = (await withStats(ctx, input.jurisdiction_code, await listTopicRows(ctx, input.jurisdiction_code))).filter((t) => !input.domain || t.domain === input.domain).sort(byMembers)
  const end = offset + input.page_size
  return { topics: all.slice(offset, end), next_page_token: end < all.length ? await nextToken(end, parts) : null }
}

async function getTopic(ctx: Ctx, input: { topic_id: string }): Promise<GetAssemblyTopicOutput> {
  const row = await getTopicRow(ctx, input.topic_id)
  if (!row) throw notFound(`論点が見つかりません: ${input.topic_id}`)
  const [stats, flow] = await Promise.all([withStats(ctx, input.topic_id.slice(0, 6), await listTopicRows(ctx, input.topic_id.slice(0, 6))), flowOf(ctx, input.topic_id)])
  const topic = stats.find((t) => t.topic_id === input.topic_id)
  if (!topic) throw notFound(`論点は直近3年度と今年度に話されていません: ${input.topic_id}`)
  return { ...topic, flow }
}

async function getTrend(ctx: Ctx, input: { jurisdiction_code: string }): Promise<Trend> {
  const json = trendJsonOf(input.jurisdiction_code)
  if (!json) throw notFound(`議会の傾向がありません: ${input.jurisdiction_code}`)
  const topics = await withStats(ctx, input.jurisdiction_code, await listTopicRows(ctx, input.jurisdiction_code))
  return trendOf(json, new Map(topics.map((t) => [t.topic_id, t])))
}

export const topicTools = {
  list: {
    name: 'list_assembly_topics',
    title: 'Council topics',
    description:
      'List the topics discussed in a municipal council (from the council minutes), most members first. ' + TOPICS +
      'Pass topic_id to get_assembly_topic for what was said in recent meetings, and use get_assembly_trend for what is rising or settling.',
    input: ListAssemblyTopicsInput,
    output: ListAssemblyTopicsOutput,
    run: (ctx: Ctx, input: z.output<typeof ListAssemblyTopicsInput>) => listTopics(ctx, input),
  },
  get: {
    name: 'get_assembly_topic',
    title: 'Council topic',
    description:
      'Return one council topic with its flow: up to five recent meetings, each with the member\'s speech closest to the topic (span marks the closest chunk) and the official\'s speech that came right after it (null if another member spoke first). ' +
      'The official\'s speech is the next one in the minutes, not a matched answer. Quote speeches with the meeting and source_url. ' + TOPICS,
    input: z.strictObject({ topic_id: TopicId }),
    output: GetAssemblyTopicOutput,
    run: (ctx: Ctx, input: { topic_id: string }) => getTopic(ctx, input),
  },
  trend: {
    name: 'get_assembly_trend',
    title: 'Council trend',
    description:
      'Return Fudoki\'s reading of recent council trends for a municipality: a lead and up to four items each for topics drawing attention (rising) and settling down (settling), each with the topic it points to. ' +
      'The whole trend is Fudoki\'s inference written by AI from the topic shares and flows, not a fact in the minutes; say so when citing it.',
    input: z.strictObject({ jurisdiction_code: JurisdictionCode }),
    output: Trend,
    run: (ctx: Ctx, input: { jurisdiction_code: string }) => getTrend(ctx, input),
  },
} satisfies Record<string, Tool>
