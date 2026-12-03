import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { YMLS } from './shared/repository/columns'

// D1 の表の契約は dbt の yml を build のときに読む（ADR 0058）。試験は bun が yml を読み、Worker の build は
// vite.config.ts の plugin（yaml の package）が読む。二つの読み方で中身が違うと、試験に通った契約と配る契約がずれる
test('bun と Worker の build で、dbt の yml を同じに読む', () => {
  const source = readFileSync(new URL('./shared/repository/columns.ts', import.meta.url), 'utf8')
  const paths = [...source.matchAll(/^import (\w+Yml) from '([^']+\.yml)'$/gm)].map(([, name, path]) => [name!, new URL(path!, new URL('./shared/repository/', import.meta.url))] as const)
  expect(paths.map(([name]) => name).sort()).toEqual(Object.keys(YMLS).sort())
  for (const [name, url] of paths) expect(parse(readFileSync(url, 'utf8')), name).toEqual(YMLS[name])
})
