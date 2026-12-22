import { expect, test } from 'bun:test'
import { authedApp, charId, testAssemblyDb, testDb } from './testing'
import { callAssistantTool } from './web-ops'

const SHA = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const EVALUATION = charId('e')
const ROOT = `jurisdictions/131091/evaluations/${EVALUATION}`
const ORIGIN = { origin_id: SHA, title: '評価シート', url: 'https://city.example.jp/a.pdf', landing_url: null, sha256: SHA }

function setup(pages: string[], truncated = false) {
  const { db, sqlite } = testDb()
  sqlite
    .query(`INSERT INTO evaluation_origin (origin_id, evaluation_id, jurisdiction_code, fiscal_year, title, url, landing_url, sha256) VALUES (?,?,?,?,?,?,?,?)`)
    .run(SHA, EVALUATION, '131091', 2026, ORIGIN.title, ORIGIN.url, null, SHA)
  const addPages = (sha: string, texts: string[]) =>
    texts.forEach((text, i) =>
      sqlite.query(`INSERT INTO source_page_text (page_id, jurisdiction_code, sha256, page, text, truncated) VALUES (?,?,?,?,?,?)`).run(`${sha}-${i + 1}`, '131091', sha, i + 1, text, truncated ? 1 : 0))
  addPages(SHA, pages)
  const env = { DB: db, ASSEMBLY_DB: testAssemblyDb().db }
  const get = async (name: string) => {
    const res = await authedApp().request(`/v1/${name}`, {}, env)
    return { status: res.status, body: await res.json() }
  }
  return { env, sqlite, addPages, get }
}

test('評価シートの origin_id と頁で、頁の文字と出典を返す。REST と tool は同じ', async () => {
  const { env, get } = setup(['1頁', '2頁の本文'])
  const name = `${ROOT}/origins/${SHA}/pages/2`
  const expected = { name, page: 2, page_count: 2, text: '2頁の本文', truncated: false, origin: ORIGIN }
  expect(await get(name)).toEqual({ status: 200, body: expected })
  expect(await callAssistantTool(env, 'get_evaluation_page', { name })).toEqual({ ok: true, value: { value: expected, suggestions: [] } })
})

test('予算書・決算書の出典と、別の自治体・評価の下の出典は、頁の文字があっても返さない', async () => {
  const { sqlite, addPages, get } = setup(['x'])
  sqlite.query(`INSERT INTO fiscal_origin (origin_id, jurisdiction_code, fiscal_year, document_kind, title, url, format, sha256) VALUES (?,?,?,?,?,?,?,?)`)
    .run(OTHER, '131091', 2026, 'initial', '予算書', 'https://city.example.jp/x.pdf', 'pdf', OTHER)
  addPages(OTHER, ['予算書の本文'])
  for (const name of [`${ROOT}/origins/${OTHER}/pages/1`, `jurisdictions/131148/evaluations/${EVALUATION}/origins/${SHA}/pages/1`, `jurisdictions/131091/evaluations/${charId('f')}/origins/${SHA}/pages/1`])
    expect((await get(name)).status, name).toBe(404)
})

test('頁の範囲外は 404、形の違う出典・頁は 400、切った頁は truncated を返す', async () => {
  const { get } = setup(['切った本文'], true)
  expect((await get(`${ROOT}/origins/${SHA}/pages/2`)).status).toBe(404)
  for (const bad of [`origins/${SHA}/pages/0`, `origins/${SHA}/pages/1.5`, 'origins/o1/pages/1']) expect((await get(`${ROOT}/${bad}`)).status, bad).toBe(400)
  expect((await get(`${ROOT}/origins/${SHA}/pages/1`)).body).toMatchObject({ text: '切った本文', truncated: true })
})

test('文字を抜き出せていない資料は 404 で、公式の資料の URL を案内する', async () => {
  const { get } = setup([])
  const { status, body } = await get(`${ROOT}/origins/${SHA}/pages/1`)
  expect(status).toBe(404)
  expect(body.error.message).toContain(ORIGIN.url)
})
