import { beforeEach, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { GetAssemblyMeetingOutput, ListAssemblyMeetingsOutput, ListAssemblyMembersOutput } from './assembly/usecase'
import type { Db } from './shared/repository/db'
import { testAssemblyDb, testDb, authedApp } from './testing'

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

beforeEach(() => {
  db = testDb().db
  ;({ db: assembly, sqlite } = testAssemblyDb())
  for (const [id, heldOn, kind] of [['a', '2025-06-10', 'plenary'], ['b', '2025-10-01', 'settlement'], ['c', '2026-03-05', 'budget']] as const)
    insert('assembly_meeting', { meeting_id: `${C}:${id}`, jurisdiction_code: C, title: `会議 ${id}`, kind, body_name: '本会議', held_on: heldOn, source_url: `https://example.test/${id}`, agenda: '', content_hash: 'h' })
  insert('assembly_meeting', { meeting_id: '131016:x', jurisdiction_code: '131016', title: '別の区', kind: 'plenary', body_name: '本会議', held_on: '2026-01-01', source_url: 'https://example.test/x', agenda: '', content_hash: 'h' })
  for (let seq = 1; seq <= 5; seq++)
    insert('assembly_speech', { meeting_id: `${C}:a`, seq, speaker_label: seq % 2 ? '六番（青木一郎議員）' : '区長（山本泰人君）', speaker_kind: seq % 2 ? 'member' : 'official', speaker_role: seq % 2 ? null : '区長', speaker_name: seq % 2 ? null : '山本泰人', member_name: seq % 2 ? '青木一郎' : null, body: `発言 ${seq}` })
  insert('assembly_member', { jurisdiction_code: C, name: '青木一郎', surname: '青木', given: '一郎' })
})

test('会議は自治体ごとに新しい開催日から並び、日付と種類で絞れる', async () => {
  const all = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/assembly-meetings?jurisdiction_code=${C}`)).json())
  expect(all.meetings.map((m) => m.meeting_id)).toEqual([`${C}:c`, `${C}:b`, `${C}:a`])
  expect(all.meetings[0]).not.toHaveProperty('content_hash')
  const since = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/assembly-meetings?jurisdiction_code=${C}&held_on_from=2025-07-01&held_on_to=2025-12-31`)).json())
  expect(since.meetings.map((m) => m.meeting_id)).toEqual([`${C}:b`])
  const budget = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/assembly-meetings?jurisdiction_code=${C}&kind=budget`)).json())
  expect(budget.meetings.map((m) => m.meeting_id)).toEqual([`${C}:c`])
})

test('会議の一覧はページで辿れる', async () => {
  const first = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/assembly-meetings?jurisdiction_code=${C}&page_size=2`)).json())
  expect(first.meetings).toHaveLength(2)
  const second = ListAssemblyMeetingsOutput.parse(await (await get(`/v1/assembly-meetings?jurisdiction_code=${C}&page_size=2&page_token=${first.next_page_token}`)).json())
  expect(second.meetings.map((m) => m.meeting_id)).toEqual([`${C}:a`])
  expect(second.next_page_token).toBeNull()
  expect((await get(`/v1/assembly-meetings?jurisdiction_code=${C}&kind=plenary&page_size=2&page_token=${first.next_page_token}`)).status).toBe(400)
})

test('会議の発言を seq の順に、page_token で辿れる', async () => {
  const first = GetAssemblyMeetingOutput.parse(await (await get(`/v1/assembly-meetings/${C}:a?page_size=2`)).json())
  expect(first.meeting.title).toBe('会議 a')
  expect(first.speeches.map((s) => s.seq)).toEqual([1, 2])
  expect(first.speeches[1]).toEqual({ seq: 2, speaker: { kind: 'official', label: '区長（山本泰人君）', role: '区長', name: '山本泰人' }, body: '発言 2' })
  expect(first.speeches[0]?.speaker).toEqual({ kind: 'member', label: '六番（青木一郎議員）', member_id: `${C}:青木一郎` })
  const second = GetAssemblyMeetingOutput.parse(await (await get(`/v1/assembly-meetings/${C}:a?page_size=2&page_token=${first.next_page_token}`)).json())
  expect(second.speeches.map((s) => s.seq)).toEqual([3, 4])
  const last = GetAssemblyMeetingOutput.parse(await (await get(`/v1/assembly-meetings/${C}:a?page_size=2&page_token=${second.next_page_token}`)).json())
  expect(last.speeches.map((s) => s.seq)).toEqual([5])
  expect(last.next_page_token).toBeNull()
  expect((await get(`/v1/assembly-meetings/${C}:b?page_size=2&page_token=${first.next_page_token}`)).status).toBe(400)
  expect((await get(`/v1/assembly-meetings/${C}:a?from_seq=3`)).status).toBe(400)
  expect((await get(`/v1/assembly-meetings/${C}:none`)).status).toBe(404)
  expect((await get('/v1/assembly-meetings/not-an-id')).status).toBe(400)
})

test('議員は自治体ごとに名前の順', async () => {
  const out = ListAssemblyMembersOutput.parse(await (await get(`/v1/assembly-members?jurisdiction_code=${C}`)).json())
  expect(out.members).toEqual([{ member_id: `${C}:青木一郎`, name: '青木一郎', surname: '青木', given: '一郎' }])
  expect(ListAssemblyMembersOutput.parse(await (await get('/v1/assembly-members?jurisdiction_code=131016')).json()).members).toEqual([])
})
