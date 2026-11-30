// 議会の論点の操作（REST）。割合の分母（論点に振った区間の合計）・年度の切り方・議員の数・流れの選び方を小さな固定の行で確かめる。
import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { speakerOf } from './assembly/domain'
import { createApp } from './app'
import type { Db } from './shared/repository/db'
import { trendOf, windowOf, type Topic } from './topic/domain'
import { GetAssemblyTopicOutput, ListAssemblyTopicsOutput } from './topic/usecase'
import { testDb } from './testing'

let db: Db
let sqlite: Database
const app = createApp()
const get = (path: string) => app.request(path, {}, { DB: db })
const insert = (table: string, row: Record<string, string | number | null>) => {
  const keys = Object.keys(row)
  sqlite.query(`INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row))
}

const w = windowOf(new Date().toISOString().slice(0, 10))
const [y1, , y3] = w.done as [number, number, number]
const C = '131024'

function meeting(id: string, heldOn: string, bodyName = '本会議') {
  insert('assembly_meeting', { meeting_id: `${C}:${id}`, jurisdiction_code: C, title: id, kind: bodyName === '本会議' ? 'plenary' : 'committee', body_name: bodyName, held_on: heldOn, source_url: `https://example.test/${id}`, agenda: '', content_hash: 'x' })
}
function speech(id: string, seq: number, kind: string, label: string, member: string | null, body = 'あ'.repeat(400)) {
  insert('assembly_speech', { meeting_id: `${C}:${id}`, seq, speaker_label: label, speaker_kind: kind, member_name: member, body })
}
function chunk(id: string, seq: number, start: number, topic: string, score: number) {
  insert('assembly_topic_chunk', { meeting_id: `${C}:${id}`, seq, char_start: start, char_end: start + 300, topic_id: `${C}:${topic}`, score })
}

beforeEach(() => {
  ;({ db, sqlite } = testDb())
  for (const [t, name, domain] of [['t001', '保育', 'fukushi'], ['t002', '防災', 'bosai'], ['t003', '昔の論点', 'gyosei']] as const)
    insert('assembly_topic', { jurisdiction_code: C, topic_id: `${C}:${t}`, name, short: name, summary: `${name}の要約`, domain, centroid: '' })
  // 終わった最初の年度: 保育3・防災1（議員 A・B）。3月の会議はその年度に入る
  meeting('a', `${y1 + 1}-03-10`)
  speech('a', 1, 'member', '六番（青木一郎議員）', '青木一郎')
  speech('a', 2, 'chair', '議長', null)
  speech('a', 3, 'official', '区長（山本泰人君）', null, '区長の答え')
  speech('a', 4, 'member', '七番（馬場二郎議員）', '馬場二郎')
  chunk('a', 1, 0, 't001', 0.95)
  chunk('a', 1, 300, 't001', 0.91)
  chunk('a', 4, 0, 't001', 0.9)
  chunk('a', 4, 300, 't002', 0.92)
  // 終わった最後の年度: 保育1・防災3（議員 B）。委員会の区側の印字は本会議の役職で分ける
  meeting('b', `${y3}-10-01`, '決算特別委員会')
  speech('b', 1, 'member', '馬場委員', '馬場二郎')
  speech('b', 2, 'official', '平川地域振興課長', null, '課長の発言')
  chunk('b', 1, 0, 't001', 0.93)
  for (const s of [300, 600, 900]) chunk('b', 1, s, 't002', 0.9)
  // 窓の外の論点は一覧に出さない
  meeting('old', `${y1 - 2}-05-01`)
  speech('old', 1, 'member', '一番（青木一郎議員）', '青木一郎')
  chunk('old', 1, 0, 't003', 0.9)
  chunk('old', 1, 300, 't001', 0.8) // 流れは類似度の下の3割の会議を外す
  // 委員会の役職を分けるための本会議の印字
  meeting('p', `${y3}-06-01`)
  speech('p', 1, 'official', '地域振興課長（平川花子君）', null, '本会議')
})

describe('議会の論点', () => {
  test('割合の分母は、その年度にどれかの論点に振った区間の合計', async () => {
    const res = await get(`/v1/assembly-topics?jurisdiction_code=${C}`)
    expect(res.status).toBe(200)
    const body = ListAssemblyTopicsOutput.parse(await res.json())
    expect(body.topics.map((t) => t.topic_id)).toEqual([`${C}:t001`, `${C}:t002`]) // 議員の数の多い順。t003 は窓の外
    const [care, safety] = body.topics as [Topic, Topic]
    expect(care.shares.map((s) => s.share)).toEqual([3 / 4, 0, 1 / 4, 0])
    expect(safety.shares.map((s) => s.share)).toEqual([1 / 4, 0, 3 / 4, 0])
    expect(care.shares.at(-1)!.partial).toBe(true)
    expect(care.growth).toBeCloseTo(-0.5)
    expect([care.members, safety.members]).toEqual([2, 1])
    expect(care.seats).toBe(30)
    const fukushi = ListAssemblyTopicsOutput.parse(await (await get(`/v1/assembly-topics?jurisdiction_code=${C}&domain=fukushi`)).json())
    expect(fukushi.topics.map((t) => t.topic_id)).toEqual([`${C}:t001`])
  })

  test('流れは会議ごとの一番近い区間と、直後の区側の発言（先に議員が話したら無し）', async () => {
    const body = GetAssemblyTopicOutput.parse(await (await get(`/v1/assembly-topics/${C}:t001`)).json())
    expect(body.flow.map((f) => f.meeting_id)).toEqual([`${C}:b`, `${C}:a`])
    const [b, a] = body.flow
    expect(a!.member).toMatchObject({ seq: 1, role: '議員', name: '青木一郎', span: [0, 300] })
    expect(a!.official).toMatchObject({ seq: 3, role: '区長', name: '山本泰人' })
    expect(b!.official).toMatchObject({ role: '地域振興課長', name: '平川' })
    expect((await get(`/v1/assembly-topics/${C}:t999`)).status).toBe(404)
    expect((await get(`/v1/assembly-topics/x`)).status).toBe(400)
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

  test('話し手は議員を「議員」とフルネームにそろえ、区側は役職と名前に分ける', () => {
    expect(speakerOf('小栗委員', 'member', null)).toEqual({ role: '議員', name: '小栗' })
    expect(speakerOf('かみや副委員長', 'member', '神谷かみや')).toEqual({ role: '議員', name: '神谷かみや' })
    expect(speakerOf('委員長', 'chair', null)).toEqual({ role: '委員長', name: null })
    expect(speakerOf('総務課長', 'official', null, ['地域振興課長'])).toEqual({ role: '総務課長', name: null })
  })
})
