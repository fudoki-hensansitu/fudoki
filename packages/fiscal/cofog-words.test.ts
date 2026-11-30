import { expect, test } from 'bun:test'
import { COFOG_WORDS } from './cofog-words'
import { frameOf } from './domains'

// 表が崩れると import 時に throw し、聞く欄を読む自治体の頁が SSR で落ちる。CI で先に止める
test('語表の全コードが分野に引ける', () => {
  expect(COFOG_WORDS.size).toBeGreaterThan(0)
  const orphan = [...COFOG_WORDS].filter(([, code]) => !frameOf(code)).map(([w]) => w)
  expect(orphan).toEqual([])
})
