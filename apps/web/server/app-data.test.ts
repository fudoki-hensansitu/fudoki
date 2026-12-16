import { expect, test } from 'bun:test'
import { subjectTree } from './app-data'

const base = (id: string, yen: number, leaf: boolean, code: string) => ({ subject_id: id, name: id, code, amount_yen: yen, is_leaf: leaf })
const printed = (name: string, code: string) => ({ name, code })
const kan = (id: string, yen: number, code: string) => ({ level: 'kan' as const, ...base(id, yen, false, code), parent_subject_id: null })
const kou = (id: string, parent: string, yen: number, leaf: boolean, code: string) => ({ level: 'kou' as const, ...base(id, yen, leaf, code), parent_subject_id: parent, kan: printed(parent, '1') })
const moku = (id: string, parent: string, yen: number, cofog: string, code: string) => ({ level: 'moku' as const, ...base(id, yen, true, code), parent_subject_id: parent, kan: printed('款1', '1'), kou: printed(parent, '1'), cofog: { status: 'assigned' as const, code: cofog } })
const tree = (rows: unknown[]) => subjectTree(rows as Parameters<typeof subjectTree>[0])

test('分野の合計は末端の科目（目と、目の無い項）の和で、総額と合う', () => {
  const { kan: kans, fields } = tree([
    kan('款1', 300, '1'),
    kou('項1', '款1', 200, false, '1'),
    moku('目1', '項1', 120, '01.1', '1'),
    moku('目2', '項1', 80, '10.1', '2'),
    kou('項2', '款1', 100, true, '2'),
  ])
  const total = kans.reduce((s, k) => s + k.yen, 0)
  expect(Object.values(fields).reduce((s, v) => s + v, 0)).toBe(total)
  expect(Object.keys(fields).length).toBe(3)
})
