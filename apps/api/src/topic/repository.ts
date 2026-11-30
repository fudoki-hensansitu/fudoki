// 議会の論点の集約の表と同梱の JSON。表は pipeline/assembly/topics.py が書く（ADR 0056）。傾向は trends/<自治体コード>.json を同梱して読む。
import type { Ctx } from '../shared/repository/db'
import { TrendJson, type TopicRow } from './domain'
import t131024 from './trends/131024.json'
import t131105 from './trends/131105.json'
import t131121 from './trends/131121.json'
import t131156 from './trends/131156.json'
import t131164 from './trends/131164.json'
import t131229 from './trends/131229.json'
import t133621 from './trends/133621.json'
import t133647 from './trends/133647.json'
import t134015 from './trends/134015.json'

export const TOPIC_TABLE = 'assembly_topic'
export const CHUNK_TABLE = 'assembly_topic_chunk'

/** 傾向の JSON。自治体を足すときは import を足す（topics.py がここに載っているかを検査する） */
const TRENDS: Record<string, TrendJson> = Object.fromEntries([t131024, t131105, t131121, t131156, t131164, t131229, t133621, t133647, t134015].map((t) => [t.jurisdiction_code, TrendJson.parse(t)]))

export const trendJsonOf = (code: string): TrendJson | undefined => TRENDS[code]

/** 自治体の論点の topic_id の範囲（131024: から 131024; の手前まで）。区間の表の topic_id の索引で引ける */
export const topicRange = (code: string) => [`${code}:`, `${code};`] as const

const TOPIC_COLUMNS = '"topic_id", "name", "short", "summary", "domain"'

export async function listTopicRows(ctx: Ctx, code: string): Promise<TopicRow[]> {
  const r = await ctx.db.prepare(`SELECT ${TOPIC_COLUMNS} FROM ${TOPIC_TABLE} WHERE "jurisdiction_code" = ? ORDER BY "topic_id"`).bind(code).all<TopicRow>()
  return r.results
}

export async function getTopicRow(ctx: Ctx, topicId: string): Promise<TopicRow | null> {
  return ctx.db.prepare(`SELECT ${TOPIC_COLUMNS} FROM ${TOPIC_TABLE} WHERE "jurisdiction_code" = ? AND "topic_id" = ?`).bind(topicId.slice(0, 6), topicId).first<TopicRow>()
}
