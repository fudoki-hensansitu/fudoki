// 議会の論点の読み方。割合の分母（論点に振った区間の合計）・年度の切り方・議員の数・流れの選び方を、web の D1 の migration を当てた SQLite と
// 会議録の口の偽物で確かめる（server/assembly/topics.ts）。間違えても画面では気づきにくい数字なので試験を置く
import { beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WebDatabase } from './env'
import { FudokiApiError, type ApiCall } from './fudoki-api'
import { speakerOf, trendOf, windowOf, type Topic } from './assembly/domain'
import { getTopic, listTopics } from './assembly/topics'

const MIGRATIONS = join(import.meta.dir, '../migrations')
const C = '131024'
const today = new Date().toISOString().slice(0, 10)
const w = windowOf(today)
const [y1, , y3] = w.done as [number, number, number]

let sqlite: Database
let db: WebDatabase
type Speech = {
  seq: number
  speaker_label: string
  speaker_kind: 'member' | 'chair' | 'official' | 'other'
  speaker_role: string | null
  speaker_name: string | null
  member_name: string | null
  body: string
}
type Meeting = { meeting_id: string; held_on: string; body_name: string; source_url: string; speeches: Speech[] }
let minutes: Map<string, Meeting>
const calls: unknown[] = []

/** api の get_assembly_meeting の偽物。from_seq から page_size 本 */
const call = (async (name: string, input: { meeting_id: string; from_seq?: number; page_size?: number }) => {
  calls.push(input)
  if (name !== 'get_assembly_meeting') throw new Error(name)
  const m = minutes.get(input.meeting_id)
  if (!m) throw new FudokiApiError(404, 'NOT_FOUND', input.meeting_id)
  const from = input.from_seq ?? 1
  const speeches = m.speeches.filter((s) => s.seq >= from).slice(0, input.page_size ?? 20)
  return { meeting: { meeting_id: m.meeting_id, held_on: m.held_on, body_name: m.body_name, source_url: m.source_url }, speeches, next_from_seq: null }
}) as unknown as ApiCall

const insert = (table: string, row: Record<string, string | number | null>) => {
  const keys = Object.keys(row)
  sqlite.query(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row))
}

function meeting(id: string, heldOn: string, bodyName = '本会議') {
  minutes.set(`${C}:${id}`, { meeting_id: `${C}:${id}`, held_on: heldOn, body_name: bodyName, source_url: `https://example.test/${id}`, speeches: [] })
}
/** official の member は会議録の取り込みが分けた [役職, 名前] */
function speech(id: string, seq: number, kind: Speech['speaker_kind'], label: string, member: string | null | [string, string | null], body = 'あ'.repeat(400)) {
  const [role, name] = Array.isArray(member) ? member : [null, null]
  minutes.get(`${C}:${id}`)!.speeches.push({ seq, speaker_label: label, speaker_kind: kind, speaker_role: role, speaker_name: name, member_name: Array.isArray(member) ? null : member, body })
}
/** 区間。開催日・議員の名前・直後の区側の発言は topics.py が会議録から写すもの */
function chunk(id: string, seq: number, start: number, topic: string, score: number, answer: number | null = null) {
  const m = minutes.get(`${C}:${id}`)!
  const member = m.speeches.find((s) => s.seq === seq)!.member_name
  insert('assembly_topic_chunk', { meeting_id: m.meeting_id, seq, char_start: start, char_end: start + 300, topic_id: `${C}:${topic}`, score, held_on: m.held_on, member_name: member, answer_seq: answer })
}

beforeEach(() => {
  sqlite = new Database(':memory:')
  for (const f of readdirSync(MIGRATIONS).sort()) sqlite.exec(readFileSync(join(MIGRATIONS, f), 'utf8'))
  db = {
    prepare: (sql) => {
      let values: unknown[] = []
      const statement = {
        bind: (...v: unknown[]) => ((values = v), statement),
        all: async <T,>() => ({ results: sqlite.query(sql).all(...(values as never[])) as T[] }),
      }
      return statement
    },
    batch: async () => [],
  }
  minutes = new Map()
  calls.length = 0
  for (const [t, name, domain] of [['t001', '保育', 'fukushi'], ['t002', '防災', 'bosai'], ['t003', '昔の論点', 'gyosei']] as const)
    insert('assembly_topic', { jurisdiction_code: C, topic_id: `${C}:${t}`, name, short: name, summary: `${name}の要約`, domain, centroid: '' })
  insert('assembly_topic_minutes', { jurisdiction_code: C, started_on: `${y1 - 2}-05-01` })
  // 終わった最初の年度: 保育3・防災1（議員 A・B）。3月の会議はその年度に入る
  meeting('a', `${y1 + 1}-03-10`)
  speech('a', 1, 'member', '六番（青木一郎議員）', '青木一郎')
  speech('a', 2, 'chair', '議長', null)
  speech('a', 3, 'official', '区長（山本泰人君）', ['区長', '山本泰人'], '区長の答え')
  speech('a', 4, 'member', '七番（馬場二郎議員）', '馬場二郎')
  chunk('a', 1, 0, 't001', 0.95, 3)
  chunk('a', 1, 300, 't001', 0.91, 3)
  chunk('a', 4, 0, 't001', 0.9)
  chunk('a', 4, 300, 't002', 0.92)
  // 終わった最後の年度: 保育1・防災3（議員 B）。委員会の区側の印字は本会議の役職で分ける
  meeting('b', `${y3}-10-01`, '決算特別委員会')
  speech('b', 1, 'member', '馬場委員', '馬場二郎')
  speech('b', 2, 'official', '平川地域振興課長', ['地域振興課長', '平川'], '課長の発言')
  chunk('b', 1, 0, 't001', 0.93, 2)
  for (const s of [300, 600, 900]) chunk('b', 1, s, 't002', 0.9, 2)
  // 窓の外の論点は一覧に出さない
  meeting('old', `${y1 - 2}-05-01`)
  speech('old', 1, 'member', '一番（青木一郎議員）', '青木一郎')
  chunk('old', 1, 0, 't003', 0.9)
  chunk('old', 1, 300, 't001', 0.8) // 流れは類似度の下の3割の会議を外す
})

describe('議会の論点', () => {
  test('割合の分母は、その年度にどれかの論点に振った区間の合計', async () => {
    const topics = await listTopics(db, C)
    expect(topics.map((t) => t.topic_id)).toEqual([`${C}:t001`, `${C}:t002`]) // 議員の数の多い順。t003 は窓の外
    const [care, safety] = topics as [Topic, Topic]
    expect(care.shares.map((s) => s.share)).toEqual([3 / 4, 0, 1 / 4, 0])
    expect(safety.shares.map((s) => s.share)).toEqual([1 / 4, 0, 3 / 4, 0])
    expect(care.shares.at(-1)!.partial).toBe(true)
    expect(care.growth).toBeCloseTo(-0.5)
    expect([care.members, safety.members]).toEqual([2, 1])
    expect(care.seats).toBe(30)
    expect((await listTopics(db, C, 'fukushi')).map((t) => t.topic_id)).toEqual([`${C}:t001`])
  })

  test('流れは会議ごとの一番近い区間と、直後の区側の発言（先に議員が話したら無し）', async () => {
    const detail = await getTopic({ db, call }, `${C}:t001`)
    expect(detail!.flow.map((f) => f.meeting_id)).toEqual([`${C}:b`, `${C}:a`])
    const [b, a] = detail!.flow
    expect(a!.member).toMatchObject({ seq: 1, role: '議員', name: '青木一郎', span: [0, 300] })
    expect(a!.official).toMatchObject({ seq: 3, role: '区長', name: '山本泰人' })
    expect(b!.official).toMatchObject({ role: '地域振興課長', name: '平川' })
    // 直後の区側の発言までを1回で読む
    expect(calls).toContainEqual({ meeting_id: `${C}:a`, from_seq: 1, page_size: 3 })
    expect(await getTopic({ db, call }, `${C}:t999`)).toBeNull()
  })

  test('会議録から消えた会議は流れから外す', async () => {
    minutes.delete(`${C}:b`)
    expect((await getTopic({ db, call }, `${C}:t001`))!.flow.map((f) => f.meeting_id)).toEqual([`${C}:a`])
  })

  test('傾向は指す先の無い項目を落とし、論点を中に入れる', () => {
    const topic = { topic_id: `${C}:t001` } as Topic
    const trend = trendOf(
      { jurisdiction_code: C, written_on: '2026-11-30', lead: '見立て', items: [
        { direction: 'rising', topic_id: `${C}:t001`, title: '保育', body: '考えられます' },
        { direction: 'settling', topic_id: `${C}:t404`, title: '消えた論点', body: '' },
      ] },
      new Map([[topic.topic_id, topic]])
    )
    expect(trend.items.map((i) => i.topic.topic_id)).toEqual([`${C}:t001`])
  })

  test('preview のダミー（seeds/preview.sql）は今の表の形に入り、論点として読める', async () => {
    sqlite.exec(readFileSync(join(import.meta.dir, '../seeds/preview.sql'), 'utf8'))
    const topics = await listTopics(db, C)
    expect(topics.map((t) => t.topic_id).sort()).toEqual([`${C}:t901`, `${C}:t902`, `${C}:t903`])
    expect(topics.every((t) => t.members > 0)).toBe(true)
  })

  test('話し手は議員を「議員」とフルネームにそろえ、区側は取り込みが分けた役職と名前にする', () => {
    const s = (speaker_label: string, speaker_kind: Speech['speaker_kind'], member_name: string | null, speaker_role: string | null = null, speaker_name: string | null = null) =>
      speakerOf({ speaker_label, speaker_kind, member_name, speaker_role, speaker_name })
    expect(s('小栗委員', 'member', null)).toEqual({ role: '議員', name: '小栗' })
    expect(s('かみや副委員長', 'member', '神谷かみや')).toEqual({ role: '議員', name: '神谷かみや' })
    expect(s('委員長', 'chair', null)).toEqual({ role: '委員長', name: null })
    expect(s('（財政課長）', 'official', null, '財政課長')).toEqual({ role: '財政課長', name: null })
  })
})
