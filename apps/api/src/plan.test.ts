import { describe, expect, test } from 'bun:test'
import { EXPENDITURE } from './expenditure/repository'
import { PROJECT_YEAR_SEARCH, projectYearSearchOf, searchProjectYearKeys } from './project/query'
import type { Ctx } from './shared/repository/db'
import { buildWhere } from './shared/repository/search'
import { testDb } from './testing'

const t = EXPENDITURE.subjects
const { sqlite } = testDb()

function plan(fy: { min: number; max: number }, where: Parameters<typeof buildWhere>[3]) {
  const w = buildWhere(t, 'settlement', fy, where)
  const sql = `SELECT ${t.selectList} FROM ${t.table} WHERE ${w.sql} ORDER BY "subject_id" LIMIT ? OFFSET ?`
  const rows = sqlite.query(`EXPLAIN QUERY PLAN ${sql}`).all(...([...w.params, 101, 0] as never[])) as { detail: string }[]
  return rows.map((r) => r.detail).join('\n')
}

describe('EXPLAIN QUERY PLAN', () => {
  test('索引の無い列の絞り込みは、年度・資料区分で根を引いてから根の下の科目を引く', () => {
    const p = plan({ min: 2023, max: 2025 }, { code: { prefix: '10' }, level: { eq: ['moku'] } })
    expect(p).toMatch(/SEARCH e USING INDEX expenditure_fiscal_year_document_kind_jurisdiction_code \(fiscal_year=\? AND document_kind=\?\)/)
    expect(p).toMatch(/SEARCH x USING INDEX expenditure_subject_expenditure_id_level \(expenditure_id=\? AND level=\?\)/)
  })

  test('jurisdiction_code と level の等値が、根の index と (expenditure_id, level) の index に乗る', () => {
    const p = plan({ min: 2023, max: 2025 }, { jurisdiction_code: { eq: ['132039'] }, level: { eq: ['moku'] } })
    expect(p).toMatch(/SEARCH e USING INDEX expenditure_fiscal_year_document_kind_jurisdiction_code \(fiscal_year=\? AND document_kind=\? AND jurisdiction_code=\?\)/)
    expect(p).toMatch(/SEARCH x USING INDEX expenditure_subject_expenditure_id_level \(expenditure_id=\? AND level=\?\)/)
  })

  test('所属の款・項と末端の判定は主キーと parent index で引く（表を走査しない）', () => {
    const p = plan({ min: 2025, max: 2025 }, { kan_name: { eq: ['総務費'] }, is_leaf: { eq: true } })
    expect(p).not.toMatch(/SCAN/)
    expect(p).toMatch(/SEARCH c USING COVERING INDEX expenditure_subject_parent_subject_id \(parent_subject_id=\?\)/)
  })

  test('子の科目を辿る問い合わせは parent index', () => {
    const rows = sqlite.query(`EXPLAIN QUERY PLAN SELECT * FROM ${t.table} WHERE parent_subject_id = ? ORDER BY "code", "subject_id" LIMIT ?`).all('x', 10) as { detail: string }[]
    expect(rows.map((r) => r.detail).join('\n')).toMatch(/_parent_subject_id \(parent_subject_id=\?\)/)
  })

  test('科目の内訳は (subject_id, breakdown, depth) の index で引く', () => {
    const rows = sqlite
      .query(`EXPLAIN QUERY PLAN SELECT * FROM ${EXPENDITURE.details.table} WHERE subject_id = ? AND depth = 1 ORDER BY "breakdown", "detail_id" LIMIT ? OFFSET ?`)
      .all('x', 10, 0) as { detail: string }[]
    expect(rows.map((r) => r.detail).join('\n')).toMatch(/_subject_id_breakdown_depth \(subject_id=\?/)
  })

  test('事業の一覧（自治体の eq と親の is_null）は (jurisdiction_code, parent_project_id) の索引で引く', () => {
    const t = PROJECT_YEAR_SEARCH
    const w = buildWhere(t, undefined, { min: 2025, max: 2025 }, { jurisdiction_code: { eq: ['132195'] }, parent_project_id: { is_null: true } })
    const rows = sqlite.query(`EXPLAIN QUERY PLAN SELECT ${t.selectList} FROM ${t.table} WHERE ${w.sql} ORDER BY "budget_yen" DESC LIMIT ?`).all(...([...w.params, 11] as never[])) as { detail: string }[]
    expect(rows.map((r) => r.detail).join('\n')).toMatch(/SEARCH p USING INDEX project_jurisdiction_code_parent_project_id \(jurisdiction_code=\? AND parent_project_id=\?\)/)
  })

  test('全国の事業の検索は、年度・資料区分で根を引いてから、その事業の行と年度を引く（project を全部なめない）', () => {
    const t = projectYearSearchOf({ fiscal_year: { min: 2023, max: 2025 }, page_size: 1 }, ['-', '-'])
    const w = buildWhere(t, undefined, { min: 2023, max: 2025 }, { display_name: { contains: '防災' } })
    const rows = sqlite.query(`EXPLAIN QUERY PLAN SELECT "project_year_id" FROM ${t.table} WHERE ${w.sql} ORDER BY "budget_yen" DESC LIMIT ?`).all(...([...w.params, 11] as never[])) as { detail: string }[]
    const p = rows.map((r) => r.detail)
    for (const kind of ['initial', 'settlement'])
      expect(p.join('\n')).toMatch(
        new RegExp(
          `SEARCH e USING INDEX expenditure_fiscal_year_document_kind_jurisdiction_code \\(fiscal_year=\\? AND document_kind=\\?\\)\nSEARCH x USING INDEX expenditure_detail_expenditure_id_breakdown_name_amount_yen \\(expenditure_id=\\? AND breakdown=\\?\\)\nSEARCH y USING INDEX project_year_${kind}_expenditure_detail_id`
        )
      )
    expect(p.some((d) => /^(SCAN|SEARCH) (p|s) /.test(d))).toBe(false)
  })

  test('款項目で絞る全国の検索は、根の下の科目を引いてから、その科目の内訳を引く', () => {
    const projects = projectYearSearchOf({ fiscal_year: { min: 2023, max: 2025 }, page_size: 1, where: { kan_name: { eq: ['x'] } } }, ['-', '-'])
    for (const [t, subject] of [[EXPENDITURE.detailsBySubject!, 's'], [projects, 'k']] as const) {
      const w = buildWhere(t, 'initial', { min: 2023, max: 2025 }, { kan_name: { eq: ['x'] } })
      const rows = sqlite.query(`EXPLAIN QUERY PLAN SELECT "${t.primaryKey}" FROM ${t.table} WHERE ${w.sql} ORDER BY "${t.primaryKey}" LIMIT 11`).all(...(w.params as never[])) as { detail: string }[]
      const p = rows.map((r) => r.detail).filter((d) => /^(SCAN|SEARCH) [a-z]/.test(d))
      expect(p[0]).toContain('expenditure_fiscal_year_document_kind_jurisdiction_code (fiscal_year=? AND document_kind=?)')
      expect(p[1]).toStartWith(`SEARCH ${subject} USING INDEX expenditure_subject_expenditure_id_level (expenditure_id=?)`)
      expect(p[4]).toStartWith('SEARCH x USING INDEX expenditure_detail_subject_id_breakdown_depth (subject_id=?')
      expect(p.some((d) => d.startsWith('SCAN'))).toBe(false)
    }
  })

  test('全国の内訳の検索は、ID か額の索引を並びの順に読む（全部を並べ替えない）', () => {
    const t = EXPENDITURE.detailsInOrder!
    const w = buildWhere(t, 'settlement', { min: 2023, max: 2025 }, { display_name: { contains: '事業' } })
    const planOf = (range: string, order: string) =>
      (sqlite.query(`EXPLAIN QUERY PLAN SELECT "detail_id" FROM ${t.table} WHERE ${w.sql} AND ${range} ORDER BY ${order} LIMIT 11`).all(...(w.params as never[])) as { detail: string }[]).map((r) => r.detail)
    const byId = planOf(`"detail_id" <= 'x'`, '"detail_id"')
    expect(byId[0]).toBe('SEARCH x USING INDEX sqlite_autoindex_expenditure_detail_1 (detail_id<?)')
    expect(byId.filter((d) => d.startsWith('USE TEMP'))).toEqual([])
    const byAmount = planOf(`("amount_yen", "expenditure_id") >= (1, 'x')`, '"amount_yen" DESC, "expenditure_id" DESC, "detail_id" DESC')
    expect(byAmount[0]).toStartWith('SEARCH x USING INDEX expenditure_detail_amount_yen_expenditure_id_breakdown (')
    expect(byAmount.filter((d) => d.startsWith('USE TEMP'))).toEqual(['USE TEMP B-TREE FOR LAST TERM OF ORDER BY'])
  })

  test('全国の事業の検索は、ID か額の索引を並びの順に読む（全部を並べ替えない）', async () => {
    const seen: [string, unknown[]][] = []
    const ctx = { db: { prepare: (sql: string) => ({ bind: (...params: unknown[]) => (seen.push([sql, params]), { all: async () => ({ results: [] }) }) }) } } as unknown as Ctx
    const first = async (order_by?: { column: string; desc?: boolean }[]) => {
      seen.length = 0
      await searchProjectYearKeys(ctx, { fiscal_year: { min: 2023, max: 2025 }, page_size: 100, where: { display_name: { contains: '事業' } }, order_by }, ['-', '-'])
      return (sqlite.query(`EXPLAIN QUERY PLAN ${seen[0]![0]}`).all(...(seen[0]![1] as never[])) as { detail: string }[]).map((r) => r.detail)
    }
    const byId = await first()
    expect(byId[0]).toMatch(/^SEARCH y USING INDEX sqlite_autoindex_project_year_1 \(project_year_id<\?\)/)
    expect(byId.filter((d) => d.startsWith('USE TEMP'))).toEqual([])
    for (const [column, alias] of [['budget_yen', 'x'], ['settled_yen', 'w']] as const)
      for (const desc of [true, false]) {
        const p = await first([{ column, desc }])
        expect(p[0]).toStartWith(`SEARCH ${alias} USING INDEX expenditure_detail_amount_yen_expenditure_id_breakdown (`)
        expect(p[0]).toContain('(amount_yen,expenditure_id)')
        expect(p.filter((d) => d.startsWith('USE TEMP'))).toEqual(['USE TEMP B-TREE FOR LAST TERM OF ORDER BY'])
      }
  })

  test('額の範囲だけで絞る検索も、年度・資料区分で根を引いてから内訳を引く', () => {
    const t = EXPENDITURE.details
    const w = buildWhere(t, 'settlement', { min: 2023, max: 2025 }, { amount_yen: { min: 1000 }, jurisdiction_code: { eq: ['132039'] } })
    const rows = sqlite.query(`EXPLAIN QUERY PLAN SELECT "detail_id" FROM ${t.table} WHERE ${w.sql} ORDER BY "detail_id" LIMIT ?`).all(...([...w.params, 11] as never[])) as { detail: string }[]
    expect(rows.map((r) => r.detail).join('\n')).toMatch(/SEARCH e USING INDEX .*\nSEARCH x USING INDEX expenditure_detail_expenditure_id_breakdown_name_amount_yen/)
  })

  test('自治体のページの収録範囲は jurisdiction_code の index で引く', () => {
    const rows = sqlite
      .query(`EXPLAIN QUERY PLAN SELECT * FROM expenditure WHERE jurisdiction_code IN (SELECT jurisdiction_code FROM jurisdiction ORDER BY jurisdiction_code LIMIT ? OFFSET ?)`)
      .all(10, 0) as { detail: string }[]
    expect(rows.map((r) => r.detail).join('\n')).toMatch(/expenditure USING INDEX expenditure_jurisdiction_code \(jurisdiction_code=\?\)/)
  })
})
