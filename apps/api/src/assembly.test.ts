import { beforeEach, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { ListAssemblyMeetingsOutput, ListAssemblyMembersOutput, ListAssemblySpeechesOutput } from './assembly/usecase'
import { MemberRow, PublicMeeting } from './assembly/repository'
import type { Db } from './shared/repository/db'
import { insertJurisdiction, testAssemblyDb, testDb, authedApp } from './testing'

let db: Db
let assembly: Db
let sqlite: Database
const app = authedApp()
const get = (path: string) => app.request(path, {}, { DB: db, ASSEMBLY_DB: assembly })
const insert = (table: string, row: Record<string, string | number | null>) => {
  const keys = Object.keys(row)
  sqlite.query(`INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row))
}
const C = '131024'
const AOKI_ID = '7f105b4b-95a3-53f4-a208-13d9b1094e65'
const AOKI = `jurisdictions/${C}/assemblyMembers/${AOKI_ID}`
const IDS = { a: '3124f5f1-804c-5659-86bd-df2323525d0c', b: '5bd1c3a2-6a1e-5f0b-9c57-1f2e3d4c5b6a', c: '9e0f1a2b-3c4d-5e6f-8a7b-8c9d0e1f2a3b', x: 'c0d1e2f3-a4b5-5c6d-9e8f-7a6b5c4d3e2f', none: 'ffffffff-ffff-5fff-8fff-ffffffffffff' }
const MEETING = (id: keyof typeof IDS, j = C) => `jurisdictions/${j}/assemblyMeetings/${IDS[id]}`
const last = (name: string) => name.slice(name.lastIndexOf('/') + 1)
const speeches = async (path: string) => ListAssemblySpeechesOutput.parse(await (await get(path)).json())

beforeEach(() => {
  const main = testDb()
  db = main.db
  insertJurisdiction(main.sqlite, { jurisdiction_code: C, name: '中央区' })
  insertJurisdiction(main.sqlite, { jurisdiction_code: '131016', name: '千代田区' })
  ;({ db: assembly, sqlite } = testAssemblyDb())
  for (const [id, heldOn, kind] of [['a', '2025-06-10', 'plenary'], ['b', '2025-10-01', 'settlement'], ['c', '2026-03-05', 'budget']] as const)
    insert('assembly_meeting', { meeting_id: IDS[id], jurisdiction_code: C, title: `会議 ${id}`, kind, body_name: '本会議', held_on: heldOn, source_url: `https://example.test/${id}`, agenda: '', content_hash: 'h' })
  insert('assembly_meeting', { meeting_id: IDS.x, jurisdiction_code: '131016', title: '別の区', kind: 'plenary', body_name: '本会議', held_on: '2026-01-01', source_url: 'https://example.test/x', agenda: '', content_hash: 'h' })
  for (let seq = 1; seq <= 5; seq++)
    insert('assembly_speech', { meeting_id: IDS.a, seq, speaker_label: seq % 2 ? '六番（青木一郎議員）' : '区長（山本泰人君）', speaker_kind: seq % 2 ? 'member' : 'official', speaker_role: seq % 2 ? null : '区長', speaker_name: seq % 2 ? null : '山本泰人', member_name: seq % 2 ? '青木一郎' : null, body: `発言 ${seq}` })
  insert('assembly_member', { jurisdiction_code: C, name: '青木一郎', member_id: AOKI_ID })
})

test('会議は自治体ごとに新しい開催日から並び、日付と種類で絞れる', async () => {
  const all = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/jurisdictions/${C}/assemblyMeetings`)).json())
  expect(all.meetings.map((m) => m.name)).toEqual([MEETING('c'), MEETING('b'), MEETING('a')])
  for (const key of ['content_hash', 'meeting_id', 'jurisdiction_code']) expect(all.meetings[0]).not.toHaveProperty(key)
  const since = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/jurisdictions/${C}/assemblyMeetings?held_on_from=2025-07-01&held_on_to=2025-12-31`)).json())
  expect(since.meetings.map((m) => m.name)).toEqual([MEETING('b')])
  const budget = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/jurisdictions/${C}/assemblyMeetings?kind=budget`)).json())
  expect(budget.meetings.map((m) => m.name)).toEqual([MEETING('c')])
})

test('会議の一覧はページで辿れる', async () => {
  const first = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/jurisdictions/${C}/assemblyMeetings?page_size=2`)).json())
  expect(first.meetings).toHaveLength(2)
  const second = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/jurisdictions/${C}/assemblyMeetings?page_size=2&page_token=${first.next_page_token}`)).json())
  expect(second.meetings.map((m) => m.name)).toEqual([MEETING('a')])
  expect(second.next_page_token).toBeNull()
  expect((await get(`/v1/jurisdictions/${C}/assemblyMeetings?kind=plenary&page_size=2&page_token=${first.next_page_token}`)).status).toBe(400)
  expect((await get('/v1/jurisdictions/999999/assemblyMeetings')).status).toBe(404)
  expect((await get('/v1/jurisdictions/-/assemblyMeetings')).status).toBe(400)
})

test('会議の取得は会議だけを返し、問い合わせの項目は受け付けない。会議の段に自治体コードを付けない', async () => {
  const meeting = PublicMeeting.parse(await (await get(`/v1/${MEETING('a')}`)).json())
  expect([meeting.name, meeting.title, meeting.kind]).toEqual([MEETING('a'), '会議 a', 'plenary'])
  expect((await get(`/v1/${MEETING('a')}?page_size=2`)).status).toBe(400)
  expect((await get(`/v1/${MEETING('none')}`)).status).toBe(404)
  expect((await get(`/v1/jurisdictions/${C}/assemblyMeetings/not:an-id`)).status).toBe(400)
  expect((await get(`/v1/jurisdictions/${C}/assemblyMeetings/r08_yosan20260305`)).status).toBe(400)
  expect((await get(`/v1/${MEETING('a', '131016')}`)).status).toBe(404)
  expect((await get(`/v1/${MEETING('x', '131016')}`)).status).toBe(200)
})

test('会議の発言は会議の下の一覧で、順番に page_token で辿れる', async () => {
  const first = await speeches(`/v1/${MEETING('a')}/speeches?page_size=2`)
  expect(first.speeches.map((s) => last(s.name))).toEqual(['1', '2'])
  expect(first.speeches[1]).toEqual({ name: `${MEETING('a')}/speeches/2`, speaker: { kind: 'official', label: '区長（山本泰人君）', role: '区長', name: '山本泰人' }, body: '発言 2' })
  expect(first.speeches[0]?.speaker).toEqual({ kind: 'member', label: '六番（青木一郎議員）', member: AOKI })
  const second = await speeches(`/v1/${MEETING('a')}/speeches?page_size=2&page_token=${first.next_page_token}`)
  expect(second.speeches.map((s) => last(s.name))).toEqual(['3', '4'])
  const end = await speeches(`/v1/${MEETING('a')}/speeches?page_size=2&page_token=${second.next_page_token}`)
  expect(end.speeches.map((s) => last(s.name))).toEqual(['5'])
  expect(end.next_page_token).toBeNull()
  expect((await get(`/v1/${MEETING('b')}/speeches?page_size=2&page_token=${first.next_page_token}`)).status).toBe(400)
  expect((await get(`/v1/${MEETING('a')}/speeches?from_seq=3`)).status).toBe(400)
  expect((await speeches(`/v1/${MEETING('b')}/speeches`)).speeches).toEqual([])
  expect((await get(`/v1/${MEETING('none')}/speeches`)).status).toBe(404)
  expect((await get(`/v1/jurisdictions/${C}/assemblyMeetings/not:an-id/speeches`)).status).toBe(400)
  expect((await get(`/v1/${MEETING('a', '131016')}/speeches`)).status).toBe(404)
})

test('議員は自治体ごとに名前の順で、発言の member から引ける', async () => {
  const out = ListAssemblyMembersOutput.parse(await (await get(`/v1/jurisdictions/${C}/assemblyMembers`)).json())
  const aoki = { name: AOKI, display_name: '青木一郎' }
  expect(out.members).toEqual([aoki])
  expect(ListAssemblyMembersOutput.parse(await (await get('/v1/jurisdictions/131016/assemblyMembers')).json()).members).toEqual([])
  expect((await get('/v1/jurisdictions/999999/assemblyMembers')).status).toBe(404)
  const speaker = (await speeches(`/v1/${MEETING('a')}/speeches?page_size=1`)).speeches[0]!.speaker
  const member = speaker.kind === 'member' ? speaker.member : null
  const path = (name: string) => `/v1/${name.split('/').map(encodeURIComponent).join('/')}`
  expect(MemberRow.parse(await (await get(path(member!))).json())).toEqual(aoki)
  expect((await get(`${path(AOKI)}?page_size=1`)).status).toBe(400)
  expect((await get(`/v1/jurisdictions/${C}/assemblyMembers/48418109-54c0-5db1-b209-101ecb2ddbba`)).status).toBe(404)
  expect((await get(`/v1/jurisdictions/131016/assemblyMembers/${AOKI_ID}`)).status).toBe(404)
  expect((await get(path(`jurisdictions/${C}/assemblyMembers/${C}:青木一郎`))).status).toBe(400)
  expect((await get(`/v1/jurisdictions/${C}/assemblyMembers/${AOKI_ID.toUpperCase()}`)).status).toBe(400)
  expect((await get(`/v1/jurisdictions/${C}/assemblyMembers/not-an-id`)).status).toBe(400)
})

test('発言の議員は会議の自治体の議員で、ID の無い議員は一覧と発言に出さない', async () => {
  const other = 'f6e09258-88d2-5d91-b914-b232c75308b7'
  insert('assembly_member', { jurisdiction_code: '131016', name: '青木一郎', member_id: other })
  insert('assembly_member', { jurisdiction_code: '131016', name: '佐藤次郎', member_id: null })
  for (const [seq, name] of [[1, '青木一郎'], [2, '佐藤次郎']] as const)
    insert('assembly_speech', { meeting_id: IDS.x, seq, speaker_label: `${name}議長`, speaker_kind: 'chair', speaker_role: null, speaker_name: null, member_name: name, body: '発言' })
  const out = await speeches(`/v1/${MEETING('x', '131016')}/speeches`)
  expect(out.speeches.map((s) => (s.speaker.kind === 'chair' ? s.speaker.member : undefined))).toEqual([`jurisdictions/131016/assemblyMembers/${other}`, null])
  const members = ListAssemblyMembersOutput.parse(await (await get('/v1/jurisdictions/131016/assemblyMembers')).json()).members
  expect(members.map((m) => m.name)).toEqual([`jurisdictions/131016/assemblyMembers/${other}`])
})
