import { expect, test } from 'bun:test'
import { apiTypes, OPENAPI_PATH, TYPES_PATH } from '../scripts/api-types'

test('API の型は公開の OpenAPI から書き出したものと同じ（違えば bun run --cwd apps/web api-types）', async () => {
  expect(await Bun.file(TYPES_PATH).text()).toBe(apiTypes(await Bun.file(OPENAPI_PATH).json()))
})
