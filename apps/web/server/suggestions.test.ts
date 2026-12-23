import { expect, test } from 'bun:test'
import type { ApiCall } from './fudoki-api'
import { suggestionsFor } from './suggestions'

const EXPENDITURE = 'jurisdictions/132039/expenditures/e'
const row = (id: string, display_name: string, amount_yen: number | null, is_leaf: boolean) => ({ name: `${EXPENDITURE}/subjects/${id}`, display_name, amount_yen, is_leaf })

const calls: string[] = []
const call = (async (op: string, { name }: { name: string }) => {
  calls.push(`${op} ${name}`)
  return op === 'get_expenditure' ? { name, fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計' } : { name, display_name: '武蔵野市' }
}) as unknown as ApiCall

test('額のいちばん大きい科目から、内訳・他の年度・他の自治体の質問の候補を作る', async () => {
  const subjects = [row('1', '総務費', 100, false), row('2', '民生費', 900, false), row('3', '予備費', null, true)]
  expect(await suggestionsFor(call, 'search_expenditure_subjects', { subjects })).toEqual([
    { label: '「民生費」の内訳を見る', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」の内訳を見せて' },
    { label: '「民生費」を他の年度と比べる', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」を他の年度と比べて' },
    { label: '「民生費」を他の自治体と比べる', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」を他の自治体と比べて' },
  ])
  expect(calls.toSorted()).toEqual([`get_expenditure ${EXPENDITURE}`, 'get_jurisdiction jurisdictions/132039'])
})

test('歳出の科目・内訳でない tool と、API に繋がらないときも答えを止めない', async () => {
  const down = (async () => {
    throw new Error('down')
  }) as unknown as ApiCall
  expect(await suggestionsFor(down, 'list_jurisdictions', { jurisdictions: [] })).toEqual([])
  const found = await suggestionsFor(down, 'search_expenditure_subjects', { subjects: [row('2', '民生費', 900, true)] })
  expect(found.map((s) => s.prompt)).toEqual(['同じ自治体の「民生費」を他の年度と比べて', '同じ自治体の「民生費」を他の自治体と比べて'])
})
