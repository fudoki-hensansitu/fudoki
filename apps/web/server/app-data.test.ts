import { expect, test } from 'bun:test'
import { kanTree } from './app-data'

const base = (id: string, yen: number, leaf: boolean, code: string) => ({ name: id, display_name: id, code, amount_yen: yen, is_leaf: leaf })
const kan = (id: string, yen: number, code: string) => ({ level: 'kan' as const, ...base(id, yen, false, code), parent_subject: null })
const kou = (id: string, parent: string, yen: number, leaf: boolean, code: string) => ({ level: 'kou' as const, ...base(id, yen, leaf, code), parent_subject: parent })
const moku = (id: string, parent: string, yen: number, code: string) => ({ level: 'moku' as const, ...base(id, yen, true, code), parent_subject: parent })

test('款は印字の番号の順に並び、項と目は印字の親の下に入る', () => {
  const rows = [
    kan('款2', 50, '2'),
    kan('款1', 300, '1'),
    kou('項1', '款1', 200, false, '1'),
    moku('目2', '項1', 80, '2'),
    moku('目1', '項1', 120, '1'),
    kou('項2', '款1', 100, true, '2'),
  ]
  const tree = kanTree(rows as unknown as Parameters<typeof kanTree>[0])
  expect(tree.map((k) => [k.name, k.yen, k.kou.map((o) => [o.name, o.yen, o.moku.map((m) => m.yen)])])).toEqual([
    ['款1', 300, [['項1', 200, [120, 80]], ['項2', 100, []]]],
    ['款2', 50, []],
  ])
})
