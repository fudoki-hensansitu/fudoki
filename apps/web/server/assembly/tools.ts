// アシスタントの議会の論点の tool。論点は風土記の api ではなく web の D1 にあるので、MCP の tool とは別に足す（ADR 0059）。
// 名前・説明は api にあったときと同じにし、議会の頁の「AI に聞く」が渡す topic_id をそのまま引ける
import { dynamicTool, jsonSchema } from 'ai'
import { apiCall } from '../fudoki-api'
import type { Env, WebDatabase } from '../env'
import { getTopic, getTrend, listTopics, TOPIC_ID } from './topics'

const TOPICS =
  "A topic is a group of council members' speech chunks (about 300 characters each) whose vectors are close, grouped and named by AI from the council minutes (Fudoki's judgment). " +
  "shares are, per fiscal year, the topic's chunks divided by all chunks assigned to any topic that year (council members only; officials are not counted), over the last three finished fiscal years and the current one; partial marks a year with only part of its meetings (the current year, or a year before the minutes were ingested from its start). " +
  'growth is the difference between the first and last complete (not partial) years. members counts council members who raised the topic in that window; seats is the council size. '

const CODE = { type: 'string', pattern: '^\\d{6}$', description: '6桁の自治体コード（list_jurisdictions の jurisdiction_code）' } as const
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] })
const fail = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] })

export const ASSEMBLY_TOPIC_TOOLS = ['list_assembly_topics', 'get_assembly_topic', 'get_assembly_trend'] as const

export function assemblyTopicTools(env: Env & { DB: WebDatabase }) {
  const db = env.DB
  return {
    list_assembly_topics: dynamicTool({
      description:
        'List the topics discussed in a municipal council (from the council minutes), most members first. ' + TOPICS +
        'Pass topic_id to get_assembly_topic for what was said in recent meetings, and use get_assembly_trend for what is rising or settling.',
      inputSchema: jsonSchema({
        type: 'object',
        properties: { jurisdiction_code: CODE, domain: { type: 'string', maxLength: 32, description: 'Only topics in this domain (bosai, fukushi, kyoiku, iryo, kurashi, sangyo, kankyo, bunka, gyosei).' } },
        required: ['jurisdiction_code'],
        additionalProperties: false,
      }),
      execute: async (input) => {
        const { jurisdiction_code, domain } = input as { jurisdiction_code: string; domain?: string }
        if (!/^\d{6}$/.test(jurisdiction_code)) return fail('jurisdiction_code は6桁の自治体コード')
        return text({ topics: await listTopics(db, jurisdiction_code, domain) })
      },
    }),
    get_assembly_topic: dynamicTool({
      description:
        "Return one council topic with its flow: up to five recent meetings, each with the member's speech closest to the topic (span marks the closest chunk) and the official's speech that came right after it (null if another member spoke first). " +
        "The official's speech is the next one in the minutes, not a matched answer. Quote speeches with the meeting and source_url. " + TOPICS,
      inputSchema: jsonSchema({
        type: 'object',
        properties: { topic_id: { type: 'string', pattern: '^\\d{6}:t\\d{3,}$', description: '論点の ID（131024:t001 のように自治体コードを頭に付ける）' } },
        required: ['topic_id'],
        additionalProperties: false,
      }),
      execute: async (input) => {
        const { topic_id } = input as { topic_id: string }
        if (!TOPIC_ID.test(topic_id)) return fail('topic_id の形が違う（131024:t001 のように）')
        const topic = await getTopic({ db, call: apiCall(env) }, topic_id)
        return topic ? text(topic) : fail(`論点が見つからないか、直近3年度と今年度に話されていません: ${topic_id}`)
      },
    }),
    get_assembly_trend: dynamicTool({
      description:
        "Return Fudoki's reading of recent council trends for a municipality: a lead and up to four items each for topics drawing attention (rising) and settling down (settling), each with the topic it points to. " +
        "The whole trend is Fudoki's inference written by AI from the topic shares and flows, not a fact in the minutes; say so when citing it.",
      inputSchema: jsonSchema({ type: 'object', properties: { jurisdiction_code: CODE }, required: ['jurisdiction_code'], additionalProperties: false }),
      execute: async (input) => {
        const { jurisdiction_code } = input as { jurisdiction_code: string }
        if (!/^\d{6}$/.test(jurisdiction_code)) return fail('jurisdiction_code は6桁の自治体コード')
        const trend = await getTrend(db, jurisdiction_code)
        return trend ? text(trend) : fail(`議会の傾向がありません: ${jurisdiction_code}`)
      },
    }),
  }
}
