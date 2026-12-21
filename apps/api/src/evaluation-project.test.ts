import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { Db } from './shared/repository/db'
import { Evaluation, EvaluationSheet } from './evaluation/domain'
import { EvaluationList, SheetCountOutput, SheetList, SheetSearchOutput } from './evaluation/usecase'
import { callWebOp } from './web-ops'
import { Project, type ProjectYear } from './project/domain'
import { ProjectList, ProjectYearList, ProjectYearSearchOutput } from './project/usecase'
import { authedApp, charId, insertDetail, insertJurisdiction, insertSubject, testAssemblyDb, testDb, testId } from './testing'

let db: Db
let sqlite: Database
const app = authedApp()
const H = (c: string) => charId(c)
const EV = H('e')
const EV2 = H('d')
const IND = testId('indicator', 1)
const get = (path: string) => app.request(path, {}, { DB: db })
const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, { DB: db })
const J = '131091'
const last = (name: string) => name.slice(name.lastIndexOf('/') + 1)
const EVN = (e: string) => `jurisdictions/${J}/evaluations/${e}`
const SHN = (sheetId: string, e = EV) => `${EVN(e)}/sheets/${sheetId}`
const PN = (p: string) => `jurisdictions/${J}/projects/${p}`
const SHEETS_SEARCH = '/v1/jurisdictions/-/evaluations/-/sheets:search'
const SHEETS_COUNT = '/v1/jurisdictions/-/evaluations/-/sheets:count'
const count = (input: unknown) => callWebOp({ DB: db, ASSEMBLY_DB: testAssemblyDb().db }, 'count_evaluation_sheets', input)

const insert = (table: string, row: Record<string, string | number | null>) => {
  const keys = Object.keys(row)
  sqlite.query(`INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row))
}

const sheet = (id: string, page: number, name: string, yen: number, code: string | null) =>
  insert('evaluation_sheet', {
    sheet_id: id, evaluation_id: EV, origin_id: 's1', jurisdiction_code: '131091', fiscal_year: 2024, page,
    name, account_name: '一般会計', kan_name: '民生費', kou_name: null, moku_name: null, jigyo_name: null,
    department: null, division: null, budget_yen: 1000 * yen, settled_yen: 900 * yen, grade_label: null, direction: null, direction_code: code, kan_code: null, kou_code: null, moku_code: null, initial_expenditure_subject_id: null, settlement_expenditure_subject_id: null,
  })

beforeEach(() => {
  ;({ db, sqlite } = testDb())
  insertJurisdiction(sqlite, { jurisdiction_code: '131091', name: '品川区' })
  insert('evaluation', { evaluation_id: EV, jurisdiction_code: '131091', fiscal_year: 2024 })
  insert('evaluation', { evaluation_id: EV2, jurisdiction_code: '131091', fiscal_year: 2025 })
  insert('evaluation_origin', { origin_id: 's1', evaluation_id: EV, jurisdiction_code: '131091', fiscal_year: 2024, title: '評価シート', url: 'https://example.test/s1.pdf', landing_url: null, sha256: '1'.repeat(64) })
  for (const [i, code] of ['expand', 'keep', 'improve'].entries()) sheet(H(String(i)), i + 1, `子ども事業${i}`, i + 1, code)
  insert('evaluation_indicator', { indicator_id: IND, sheet_id: H('0'), position: 1, name: '参加者数', unit: '人', definition: null, final_target_text: '100', final_target_year_text: '令和8年度' })
  insert('evaluation_indicator_value', { value_id: 'v1', indicator_id: IND, fiscal_year: 2024, target_text: '80', actual_text: '75' })
})

describe('事業評価', () => {
  test('事業評価は根と出典だけを返し、シートは評価の下の一覧でページに切る', async () => {
    const list = EvaluationList.parse(await (await get('/v1/jurisdictions/131091/evaluations')).json())
    expect(list.evaluations.map((e) => [e.name, e.origins.map((o) => o.origin_id)])).toEqual([[EVN(EV), ['s1']], [EVN(EV2), []]])
    const root = Evaluation.parse(await (await get(`/v1/${EVN(EV)}`)).json())
    expect([root.name, root.fiscal_year, root.origins.map((o) => o.origin_id)]).toEqual([EVN(EV), 2024, ['s1']])
    expect((await get(`/v1/${EVN(EV)}?page_size=2`)).status).toBe(400)
    const first = SheetList.parse(await (await get(`/v1/${EVN(EV)}/sheets?page_size=2`)).json())
    expect(first.sheets.map((s) => s.outlook?.grade)).toEqual(['A', 'B'])
    expect(first.sheets.map((s) => s.name)).toEqual([SHN(H('0')), SHN(H('1'))])
    const second = SheetList.parse(await (await get(`/v1/${EVN(EV)}/sheets?page_size=2&page_token=${first.next_page_token}`)).json())
    expect([second.sheets.length, second.next_page_token]).toEqual([1, null])
    expect((await get(`/v1/${EVN(EV2)}/sheets?page_size=2&page_token=${first.next_page_token}`)).status).toBe(400)
    expect(SheetList.parse(await (await get(`/v1/${EVN(EV2)}/sheets`)).json()).sheets).toEqual([])
    expect((await get(`/v1/${EVN(H('f'))}`)).status).toBe(404)
    expect((await get(`/v1/${EVN(H('f'))}/sheets`)).status).toBe(404)
    expect((await get(`/v1/jurisdictions/131016/evaluations/${EV}`)).status).toBe(404)
    expect((await get(`/v1/jurisdictions/131016/evaluations/${EV}/sheets`)).status).toBe(404)
    expect((await get(`/v1/${EVN('xyz')}`)).status).toBe(400)
  })

  test('シートは印字の予算科目と、指標の年度ごとの値を返す', async () => {
    const body = EvaluationSheet.parse(await (await get(`/v1/${SHN(H('0'))}`)).json())
    expect([body.name, body.display_name, body.initial_expenditure_subject, body.projects]).toEqual([SHN(H('0')), '子ども事業0', null, []])
    expect(body.budget_subject).toEqual({ account_name: '一般会計', kan: { code: null, name: '民生費' }, kou: null, moku: null, project_name: null })
    expect([body.outlook, body.origin_id, body.page]).toEqual([{ code: 'expand', grade: 'A' }, 's1', 1])
    expect(body.indicators).toEqual([
      { indicator_id: IND, display_name: '参加者数', unit: '人', definition: null, final_target: '100', final_target_year: '令和8年度', values: [{ fiscal_year: 2024, target: '80', actual: '75' }] },
    ])
    expect((await get(`/v1/${SHN(H('f'))}`)).status).toBe(404)
    expect((await get(`/v1/${SHN(H('0'), EV2)}`)).status).toBe(404)
    sqlite.query(`UPDATE evaluation_sheet SET "department" = '子ども未来部', "division" = '子ども育成課', "grade_label" = '拡充', "jigyo_name" = '子育て' WHERE "sheet_id" = ?`).run(H('0'))
    const printed = EvaluationSheet.parse(await (await get(`/v1/${SHN(H('0'))}`)).json())
    expect([printed.bureau, printed.department, printed.printed_grade, printed.budget_subject.project_name]).toEqual(['子ども未来部', '子ども育成課', '拡充', '子育て'])
    const byBureau = SheetSearchOutput.parse(await (await post(SHEETS_SEARCH, { fiscal_year: { min: 2024, max: 2024 }, where: { bureau: { eq: ['子ども未来部'] }, department: { eq: ['子ども育成課'] }, printed_grade: { eq: ['拡充'] }, project_name: { eq: ['子育て'] } } })).json()).sheets
    expect(byBureau).toEqual([printed])
    expect((await get(`/v1/${SHN(H('0'))}?page_size=1`)).status).toBe(400)
  })

  test('シートの検索は年度が必須で、値は bind する', async () => {
    const body = SheetSearchOutput.parse(
      await (await post(SHEETS_SEARCH, { fiscal_year: { min: 2024, max: 2024 }, where: { display_name: { contains: '子ども' }, direction_code: { eq: ['expand', 'improve'] } } })).json()
    )
    expect([body.sheets.map((s) => s.outlook?.code), body.origins.map((o) => o.origin_id)]).toEqual([['expand', 'improve'], ['s1']])
    expect(body.sheets[0]!.indicators[0]!.values).toEqual([{ fiscal_year: 2024, target: '80', actual: '75' }])
    expect((await post(SHEETS_SEARCH, { where: {} })).status).toBe(400)
    expect((await post(SHEETS_SEARCH, { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } })).status).toBe(400)
    const injected = SheetSearchOutput.parse(await (await post(SHEETS_SEARCH, { fiscal_year: { min: 2024, max: 2024 }, where: { display_name: { eq: [`x' OR 1=1 --`] } } })).json())
    expect(injected.sheets).toEqual([])
    const under = async (parent: string) => SheetSearchOutput.parse(await (await post(`/v1/${parent}/sheets:search`, { fiscal_year: { min: 2024, max: 2024 } })).json()).sheets.length
    expect([await under(EVN(EV)), await under(EVN(EV2)), await under(`jurisdictions/${J}/evaluations/-`), await under('jurisdictions/131016/evaluations/-')]).toEqual([3, 0, 3, 0])
  })
})

describe('事業評価の数（count_evaluation_sheets）', () => {
  test('条件に当たるシートを方向性の区分ごとに数え、区分の当たらないシートは outlook を空にまとめる', async () => {
    sheet(H('9'), 9, '区分の無い事業', 0, null)
    const year = { min: 2024, max: 2024 }
    const all = await count({ fiscal_year: year, where: { jurisdiction_code: { eq: ['131091'] } } })
    const counts = all.ok ? (all.value as SheetCountOutput).counts.map((c) => [c.outlook?.code ?? null, c.outlook?.grade ?? null, c.size]) : null
    expect(counts).toEqual([[null, null, 1], ['expand', 'A', 1], ['improve', 'C', 1], ['keep', 'B', 1]])
    const some = await count({ fiscal_year: year, where: { display_name: { contains: '子ども' }, direction_code: { eq: ['expand', 'keep'] } } })
    expect(some.ok && (some.value as SheetCountOutput).counts.map((c) => c.size)).toEqual([1, 1])
    expect(await count({ where: {} })).toMatchObject({ ok: false, status: 400 })
    const rest = SheetCountOutput.parse(await (await post(SHEETS_COUNT, { fiscal_year: year, where: { jurisdiction_code: { eq: ['131091'] } } })).json())
    expect(rest.counts.map((c) => c.size)).toEqual([1, 1, 1, 1])
    const other = SheetCountOutput.parse(await (await post('/v1/jurisdictions/131016/evaluations/-/sheets:count', { fiscal_year: year })).json())
    expect(other.counts).toEqual([])
    expect(await count({ fiscal_year: year, parent: `jurisdictions/131016/evaluations/-` })).toMatchObject({ ok: true, value: { counts: [] } })
    expect((await post(SHEETS_COUNT, { where: {} })).status).toBe(400)
    expect(await count({ fiscal_year: year, page_size: 10 })).toMatchObject({ ok: false, status: 400 })
  })
})

describe('事業', () => {
  const P = H('a')
  const CHILD = H('c')
  const SUBJECT = (kind: string, fy: number) => testId('subject', kind, fy)
  const DETAIL = (name: string) => testId('detail', name)
  const EXP = (kind: string, fy: number) => `jurisdictions/${J}/expenditures/${testId(J, fy, kind, '一般会計')}`
  const fyOf = (y: ProjectYear) => Number(last(y.name))
  const projectOf = (y: ProjectYear) => y.name.split('/years/')[0]!
  const lineOf = (y: ProjectYear) => [
    y.kind,
    fyOf(y),
    y.display_name,
    'initial' in y ? [y.initial.detail, y.initial.subject, y.initial.amount_yen] : null,
    'settlement' in y ? [y.settlement.detail, y.settlement.subject, y.settlement.amount_yen] : null,
  ]
  const line = (kind: string, fy: number, detail: string, yen: number) => [`${EXP(kind, fy)}/details/${DETAIL(detail)}`, `${EXP(kind, fy)}/subjects/${SUBJECT(kind, fy)}`, yen]
  const searchYears = async (where: object, fiscal_year = { min: 2024, max: 2026 }, parent = 'jurisdictions/-/projects/-') =>
    ProjectYearSearchOutput.parse(await (await post(`/v1/${parent}/years:search`, { fiscal_year, where })).json())

  beforeEach(() => {
    insert('evaluation_sheet_project', { link_id: H('e'), sheet_id: H('0'), jurisdiction_code: '131091', fiscal_year: 2024, project_id: P, method: 'code' })
    insert('project', { project_id: P, jurisdiction_code: '131091', first_year: 2024, first_year_kind: 'before_coverage', last_year: null, last_year_kind: 'latest', parent_project_id: null })
    insert('project', { project_id: CHILD, jurisdiction_code: '131091', first_year: 2024, first_year_kind: 'confirmed', last_year: 2026, last_year_kind: 'unknown', parent_project_id: P })
    for (const [fy, kind] of [[2024, 'initial'], [2024, 'settlement'], [2026, 'initial']] as const) {
      const root = { jurisdiction_code: '131091', fiscal_year: fy, document_kind: kind, account_name: '一般会計' }
      insertSubject(sqlite, { ...root, subject_id: `k-${kind}-${fy}`, level: 'kan', name: '民生費', amount_yen: 1 })
      insertSubject(sqlite, { ...root, subject_id: `h-${kind}-${fy}`, parent_subject_id: `k-${kind}-${fy}`, level: 'kou', name: '児童福祉費', amount_yen: 1 })
      insertSubject(sqlite, { ...root, subject_id: SUBJECT(kind, fy), parent_subject_id: `h-${kind}-${fy}`, level: 'moku', name: '児童福祉総務費', amount_yen: 1 })
    }
    for (const [name, fy, kind, label, yen] of [
      ['d-old', 2024, 'initial', '子育て支援費', 1000],
      ['d-settled', 2024, 'settlement', '子育て支援費', 900],
      ['d-initial', 2026, 'initial', '子育て支援事業費', 1100],
      ['d-child-settled', 2024, 'settlement', '家庭相談', 80],
      ['d-child', 2026, 'initial', '家庭相談', 100],
    ] as const)
      insertDetail(sqlite, { detail_id: DETAIL(name), subject_id: SUBJECT(kind, fy), jurisdiction_code: '131091', fiscal_year: fy, document_kind: kind, account_name: '一般会計', breakdown: 'project', depth: 1, name: label, amount_yen: yen })
    for (const [yid, pid, fy, budget, settled] of [
      [H('4'), P, 2024, 'd-old', 'd-settled'],
      [H('6'), P, 2026, 'd-initial', null],
      [H('5'), CHILD, 2024, null, 'd-child-settled'],
      [H('7'), CHILD, 2026, 'd-child', null],
    ] as const)
      insert('project_year', { project_year_id: yid, project_id: pid, fiscal_year: fy, initial_expenditure_detail_id: budget && DETAIL(budget), settlement_expenditure_detail_id: settled && DETAIL(settled) })
  })

  test('事業は最初と最後の年度をその確かさごとの形で返し、年度は事業の下の一覧で引く', async () => {
    const project = Project.parse(await (await get(`/v1/${PN(P)}`)).json())
    expect(project).toEqual({
      name: PN(P), display_name: '子育て支援事業費', account_name: '一般会計', parent_project: null,
      first_year: { kind: 'before_coverage', fiscal_year: 2024 }, last_year: { kind: 'latest' },
    })
    const child = Project.parse(await (await get(`/v1/${PN(CHILD)}`)).json())
    expect([child.parent_project, child.first_year, child.last_year]).toEqual([PN(P), { kind: 'confirmed', fiscal_year: 2024 }, { kind: 'unknown', fiscal_year: 2026 }])
    expect((await get(`/v1/${PN(P)}?page_size=1`)).status).toBe(400)
    const years = ProjectYearList.parse(await (await get(`/v1/${PN(P)}/years`)).json())
    expect(years.project_years.map(lineOf)).toEqual([
      ['both', 2024, '子育て支援費', line('initial', 2024, 'd-old', 1000), line('settlement', 2024, 'd-settled', 900)],
      ['initial', 2026, '子育て支援事業費', line('initial', 2026, 'd-initial', 1100), null],
    ])
    expect(years.project_years[0]!.name).toBe(`${PN(P)}/years/2024`)
    for (const key of ['jurisdiction_code', 'project_id', 'project_year_id', 'fiscal_year', 'account_name', 'kan', 'kou', 'moku']) expect(years.project_years[0]).not.toHaveProperty(key)
    sqlite.query(`UPDATE expenditure_subject SET "code" = '3', "name" = '民生費（決算）' WHERE "subject_id" = 'k-settlement-2024'`).run()
    const byKan = async (name: string) => (await searchYears({ kan_name: { eq: [name] } }, { min: 2024, max: 2024 })).project_years.map(projectOf)
    expect(await byKan('民生費')).toEqual([PN(P)])
    expect(await byKan('民生費（決算）')).toEqual([PN(CHILD)])
    const childYears = ProjectYearList.parse(await (await get(`/v1/${PN(CHILD)}/years`)).json())
    expect(childYears.project_years.map((y) => [y.kind, fyOf(y)])).toEqual([['settlement', 2024], ['initial', 2026]])
    const firstPage = ProjectYearList.parse(await (await get(`/v1/${PN(P)}/years?page_size=1`)).json())
    const secondPage = ProjectYearList.parse(await (await get(`/v1/${PN(P)}/years?page_size=1&page_token=${firstPage.next_page_token}`)).json())
    expect([...firstPage.project_years, ...secondPage.project_years].map(fyOf)).toEqual([2024, 2026])
    expect(secondPage.next_page_token).toBeNull()
    expect((await get(`/v1/${PN(CHILD)}/years?page_size=1&page_token=${firstPage.next_page_token}`)).status).toBe(400)
    expect((await get(`/v1/${PN(H('f'))}`)).status).toBe(404)
    expect((await get(`/v1/${PN(H('f'))}/years`)).status).toBe(404)
    expect((await get(`/v1/jurisdictions/131016/projects/${P}`)).status).toBe(404)
    expect((await get(`/v1/${PN('xyz')}`)).status).toBe(400)
    expect((await searchYears({}, { min: 2024, max: 2026 }, PN(CHILD))).project_years.map((y) => y.name)).toEqual([`${PN(CHILD)}/years/2024`, `${PN(CHILD)}/years/2026`])
  })

  test('事業は自治体の下の一覧で引き、ページに切る。無い自治体は 404', async () => {
    const all = ProjectList.parse(await (await get('/v1/jurisdictions/131091/projects')).json())
    expect(all.projects.map((p) => [p.name, p.display_name, p.parent_project])).toEqual([[PN(P), '子育て支援事業費', null], [PN(CHILD), '家庭相談', PN(P)]])
    expect(all.projects[0]).toEqual(Project.parse(await (await get(`/v1/${PN(P)}`)).json()))
    const first = ProjectList.parse(await (await get('/v1/jurisdictions/131091/projects?page_size=1')).json())
    const second = ProjectList.parse(await (await get(`/v1/jurisdictions/131091/projects?page_size=1&page_token=${first.next_page_token}`)).json())
    expect([...first.projects, ...second.projects].map((p) => p.name)).toEqual([PN(P), PN(CHILD)])
    expect(second.next_page_token).toBeNull()
    insertJurisdiction(sqlite, { jurisdiction_code: '131016', name: '千代田区' })
    expect(ProjectList.parse(await (await get('/v1/jurisdictions/131016/projects')).json()).projects).toEqual([])
    expect((await get(`/v1/jurisdictions/131016/projects?page_size=1&page_token=${first.next_page_token}`)).status).toBe(400)
    expect((await get('/v1/jurisdictions/999999/projects')).status).toBe(404)
    expect((await get('/v1/jurisdictions/-/projects')).status).toBe(400)
  })

  test('直下の事業は親で検索し、評価シートはつなぎの表で引く', async () => {
    expect((await searchYears({ parent_project_id: { eq: [P] } }, { min: 2026, max: 2026 })).project_years.map(projectOf)).toEqual([PN(CHILD)])
    const search = async (where: unknown) => SheetSearchOutput.parse(await (await post(SHEETS_SEARCH, { fiscal_year: { min: 2024, max: 2026 }, where })).json()).sheets
    const sheets = await search({ project_id: { eq: [P] } })
    expect(sheets.map((s) => [s.name, s.projects])).toEqual([[SHN(H('0')), [PN(P)]]])
    const all = (await search(undefined)).map((s) => s.name).sort()
    const linked = (await search({ project_id: { is_null: false } })).map((s) => s.name)
    expect(linked).toContain(SHN(H('0')))
    expect((await search({ project_id: { not_eq: [P] } })).map((s) => s.name).sort()).toEqual(all.filter((n) => n !== SHN(H('0'))))
    expect([...(await search({ project_id: { is_null: true } })), ...(await search({ project_id: { is_null: false } }))].map((s) => s.name).sort()).toEqual(all)
    expect((await search({ project_id: { prefix: P.slice(0, 8) } })).map((s) => s.name)).toContain(SHN(H('0')))
    const counted = await count({ fiscal_year: { min: 2024, max: 2026 }, where: { project_id: { eq: [P] } } })
    expect(counted.ok && (counted.value as SheetCountOutput).counts.reduce((n, c) => n + c.size, 0)).toBe(1)
    expect((await post(SHEETS_SEARCH, { fiscal_year: { min: 2024, max: 2026 }, projects: [PN(P)] })).status).toBe(400)
  })

  test('事業の年度と評価シートは、科目の COFOG で絞れる（科目の ID を並べずに済む）', async () => {
    sqlite.query(`UPDATE expenditure_subject SET "cofog_code" = '10.4' WHERE "subject_id" = ?`).run(SUBJECT('initial', 2026))
    sqlite.query(`UPDATE evaluation_sheet SET "initial_expenditure_subject_id" = ? WHERE "sheet_id" = ?`).run(SUBJECT('initial', 2026), H('1'))
    const year = { min: 2026, max: 2026 }
    const hit = await searchYears({ initial_cofog_code: { eq: ['09', '10.4'] } }, year)
    expect(hit.project_years.map((y) => y.name).sort()).toEqual([`${PN(P)}/years/2026`, `${PN(CHILD)}/years/2026`].sort())
    expect((await searchYears({ initial_cofog_code: { eq: ['10'] } }, year)).project_years).toEqual([])
    const sheets = SheetSearchOutput.parse(await (await post(SHEETS_SEARCH, { fiscal_year: { min: 2024, max: 2024 }, where: { initial_cofog_code: { eq: ['10.4'] } } })).json())
    expect(sheets.sheets.map((s) => [s.name, s.initial_expenditure_subject])).toEqual([[SHN(H('1')), `${EXP('initial', 2026)}/subjects/${SUBJECT('initial', 2026)}`]])
    const counted = await count({ fiscal_year: { min: 2024, max: 2024 }, where: { initial_cofog_code: { eq: ['10.4'] } } })
    expect(counted.ok ? (counted.value as SheetCountOutput).counts.map((c) => [c.outlook?.code, c.size]) : null).toEqual([['keep', 1]])
  })

  test('事業の年度の検索は年度が必須で、値は bind し、事業の最初と最後の年度で絞れる', async () => {
    expect((await post('/v1/jurisdictions/-/projects/-/years:search', { where: {} })).status).toBe(400)
    expect((await searchYears({ display_name: { contains: "子育て' OR 1=1 --" } }, { min: 2026, max: 2026 })).project_years).toEqual([])
    const hit = await searchYears({ display_name: { contains: '子育て' } })
    expect(hit.project_years.map((y) => [projectOf(y), fyOf(y), y.kind]).sort()).toEqual([[PN(P), 2024, 'both'], [PN(P), 2026, 'initial']])
    const top = await searchYears({ parent_project_id: { is_null: true }, last_year_kind: { eq: ['latest'] } })
    expect(top.project_years.map(projectOf)).toEqual([PN(P), PN(P)])
    expect((await searchYears({ last_year_kind: { eq: ['confirmed'] } })).project_years).toEqual([])
    const started = await searchYears({ first_year_kind: { eq: ['confirmed'] } })
    expect(started.project_years.map(projectOf)).toEqual([PN(CHILD), PN(CHILD)])
  })
})
