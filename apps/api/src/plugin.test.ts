import { expect, test } from 'bun:test'
import { pluginFiles } from '../plugin'

test('配っている plugin.json と marketplace は MCP の tool から生成したものと同じ', async () => {
  const root = new URL('../../../', import.meta.url)
  for (const [path, content] of Object.entries(pluginFiles())) expect(await Bun.file(new URL(path, root)).text(), path).toBe(content)
})
