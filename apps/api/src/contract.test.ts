import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { createApp, openApiDocument, tools } from './app'
import { YMLS } from './shared/repository/columns'
import { assistantTools } from './web-ops'

test('bun と Worker の build で、dbt の yml を同じに読む', () => {
  const source = readFileSync(new URL('./shared/repository/columns.ts', import.meta.url), 'utf8')
  const paths = [...source.matchAll(/^import (\w+Yml) from '([^']+\.yml)'$/gm)].map(([, name, path]) => [name!, new URL(path!, new URL('./shared/repository/', import.meta.url))] as const)
  expect(paths.map(([name]) => name).sort()).toEqual(Object.keys(YMLS).sort())
  for (const [name, url] of paths) expect(parse(readFileSync(url, 'utf8')), name).toEqual(YMLS[name])
})

test('公開の OpenAPI は repo の apps/api/openapi.json と同じ（違うなら bun run --cwd apps/api openapi openapi.json で書き直し、差を PR で見せる）', () => {
  const committed = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'))
  expect(JSON.parse(JSON.stringify(openApiDocument(createApp())))).toEqual(committed)
})

test('tool は全部 REST にも出る', () => {
  const operations = Object.values(openApiDocument(createApp()).paths ?? {}).flatMap((methods) => Object.values(methods as Record<string, { operationId: string }>).map((o) => o.operationId))
  expect(operations.sort()).toEqual(tools.map((t) => t.name).sort())
})

test('公開の OpenAPI に null を許す参照を allOf で書かない（allOf は null を通さず、型と実際の値がずれる）', () => {
  expect(JSON.stringify(openApiDocument(createApp()))).not.toContain('"allOf"')
})

test('公開の OpenAPI と tool の入力に COFOG を出さない（モデルだけが持つ）', () => {
  expect(JSON.stringify([openApiDocument(createApp()), assistantTools()])).not.toMatch(/cofog/i)
})
