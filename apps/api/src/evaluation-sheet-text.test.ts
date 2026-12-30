import { expect, test } from 'bun:test'
import { authedApp, charId, testAssemblyDb, testDb } from './testing'
import { callFiscalOp } from './fiscal-ops'

const SHA = 'a'.repeat(64)
const EVALUATION = charId('e')
const SHEET = charId('5')
const NAME = `jurisdictions/131091/evaluations/${EVALUATION}/sheets/${SHEET}`
const ORIGIN = { origin_id: SHA, title: '評価シート', url: 'https://city.example.jp/a.pdf', landing_url: null, sha256: SHA, url_unavailable_since: '2026-12-26' }

function setup(pages: string[], truncated = false) {
  const { db, sqlite } = testDb()
  sqlite
    .query(`INSERT INTO evaluation_origin (origin_id, evaluation_id, jurisdiction_code, fiscal_year, title, url, landing_url, sha256, url_unavailable_since) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(SHA, EVALUATION, '131091', 2026, ORIGIN.title, ORIGIN.url, null, SHA, ORIGIN.url_unavailable_since)
  sqlite
    .query(`INSERT INTO evaluation_sheet (sheet_id, evaluation_id, origin_id, jurisdiction_code, fiscal_year, page, name) VALUES (?,?,?,?,?,?,?)`)
    .run(SHEET, EVALUATION, SHA, '131091', 2026, 2, '子育て')
  pages.forEach((text, i) =>
    sqlite.query(`INSERT INTO source_page_text (page_id, jurisdiction_code, sha256, page, text, truncated) VALUES (?,?,?,?,?,?)`).run(`p${i + 1}`, '131091', SHA, i + 1, text, truncated ? 1 : 0))
  const env = { DB: db, ASSEMBLY_DB: testAssemblyDb().db }
  const get = async (path: string) => {
    const res = await authedApp().request(`/v1/${path}`, {}, env)
    return { status: res.status, body: await res.json() }
  }
  return { env, get }
}

test('評価シートの name で、シートの始まる頁の文字と出典を返す。page で続きを読める。REST と tool は同じ', async () => {
  const { env, get } = setup(['1頁', '2頁の本文', '3頁の続き'])
  const first = { sheet: NAME, page: 2, page_count: 3, text: '2頁の本文', truncated: false, origin: ORIGIN }
  const next = { ...first, page: 3, text: '3頁の続き' }
  expect(await get(`${NAME}/text`)).toEqual({ status: 200, body: first })
  expect(await get(`${NAME}/text?page=3`)).toEqual({ status: 200, body: next })
  expect(await callFiscalOp(env, 'get_evaluation_sheet_text', { name: NAME })).toMatchObject({ ok: true, value: first })
  expect(await callFiscalOp(env, 'get_evaluation_sheet_text', { name: NAME, page: 3 })).toMatchObject({ ok: true, value: next })
})

test('別の自治体・評価の下のシートと、無いシートは 404', async () => {
  const { get } = setup(['1', '2'])
  for (const name of [NAME.replace('131091', '131148'), NAME.replace(EVALUATION, charId('f')), NAME.replace(SHEET, charId('6'))])
    expect((await get(`${name}/text`)).status, name).toBe(404)
})

test('頁の範囲外は 404、形の違う頁は 400、切った頁は truncated を返す', async () => {
  const { get } = setup(['1', '切った本文'], true)
  expect((await get(`${NAME}/text?page=3`)).status).toBe(404)
  for (const bad of ['0', '1.5', 'x', '']) expect((await get(`${NAME}/text?page=${bad}`)).status, bad).toBe(400)
  expect((await get(`${NAME}/text`)).body).toMatchObject({ text: '切った本文', truncated: true })
})

test('文字を抜き出せていない資料は 404 で、公式の資料の URL を案内する', async () => {
  const { status, body } = await setup([]).get(`${NAME}/text`)
  expect(status).toBe(404)
  expect(body.error.message).toContain(ORIGIN.url)
})
