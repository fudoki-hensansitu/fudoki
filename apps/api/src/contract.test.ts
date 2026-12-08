import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { YMLS } from './shared/repository/columns'

test('bun と Worker の build で、dbt の yml を同じに読む', () => {
  const source = readFileSync(new URL('./shared/repository/columns.ts', import.meta.url), 'utf8')
  const paths = [...source.matchAll(/^import (\w+Yml) from '([^']+\.yml)'$/gm)].map(([, name, path]) => [name!, new URL(path!, new URL('./shared/repository/', import.meta.url))] as const)
  expect(paths.map(([name]) => name).sort()).toEqual(Object.keys(YMLS).sort())
  for (const [name, url] of paths) expect(parse(readFileSync(url, 'utf8')), name).toEqual(YMLS[name])
})
