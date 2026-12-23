import { expect, test } from 'bun:test'
import { searchTree, type Searchable } from '../jurisdiction/flow-search'

interface Row extends Searchable<Row> {}
const TREE: Row[] = [
  { id: 'a', name: '民生費', subRows: [{ id: 'a1', name: '社会福祉費', subRows: [{ id: 'a11', name: '障害者福祉費' }, { id: 'a12', name: '老人費' }] }] },
  { id: 'b', name: '教育費', subRows: [{ id: 'b1', name: '小学校費', subRows: [{ id: 'b11', name: '学校管理費', subRows: [{ id: 'b11p', name: '事業', group: true, subRows: [{ id: 'b111', name: '給食の運営' }] }] }] }] },
]

test('名前の当たった行は中身を残したまま閉じて出し、行を開けるようにする', () => {
  expect(searchTree(TREE, '民生費')).toEqual({ rows: [TREE[0]!], open: {} })
})

test('下の行だけが当たったときは、当たらない兄弟を外し、当たった行まで開く', () => {
  const { rows, open } = searchTree(TREE, '障害者')
  expect(rows).toEqual([{ id: 'a', name: '民生費', subRows: [{ id: 'a1', name: '社会福祉費', subRows: [{ id: 'a11', name: '障害者福祉費' }] }] }])
  expect(open).toEqual({ a: true, a1: true })
})

test('当たった行の下にも当たる行があれば、中身を全部残してそこまで開く', () => {
  const { rows, open } = searchTree(TREE, '費')
  expect(rows).toEqual(TREE)
  expect(open).toEqual({ a: true, a1: true, b: true, b1: true })
})

test('事業をまとめる見出しは名前で当てない', () => {
  expect(searchTree(TREE, '事業')).toEqual({ rows: [], open: {} })
  expect(searchTree(TREE, '給食').open).toEqual({ b: true, b1: true, b11: true, b11p: true })
})
