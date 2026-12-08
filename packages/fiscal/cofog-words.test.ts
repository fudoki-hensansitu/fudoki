import { expect, test } from 'bun:test'
import { COFOG_WORDS } from './cofog-words'
import { frameOf } from './domains'

test('語表の全コードが分野に引ける', () => {
  expect(COFOG_WORDS.size).toBeGreaterThan(0)
  const orphan = [...COFOG_WORDS].filter(([, code]) => !frameOf(code)).map(([w]) => w)
  expect(orphan).toEqual([])
})
