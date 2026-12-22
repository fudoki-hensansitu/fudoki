import { expect, test } from 'bun:test'
import { evaluationPageTool } from './evaluation-page'

const SECRET = '事業の目的と実績の本文'
const def = { name: 'get_evaluation_page', description: '', inputSchema: { type: 'object' } }
const origin = { origin_id: 'a'.repeat(64), sha256: 'a'.repeat(64), title: '評価シート', url: 'https://web.archive.org/web/2025id_/https://city.example.jp/a.pdf', landing_url: 'https://city.example.jp/a.html' }

test('頁の文字は AI に渡す形にだけ入り、画面と会話の保存に流れる結果には入らない。示す URL は自治体の公式の頁', async () => {
  const tool = evaluationPageTool(def, { runTool: async () => ({ ok: true, value: { value: { name: 'n', page: 3, page_count: 9, text: SECRET, truncated: false, origin }, suggestions: [] } }) })
  const output = await tool.execute!({ name: 'n' }, { toolCallId: 'c1', messages: [] } as never)
  expect(JSON.stringify(output)).not.toContain(SECRET)
  expect(JSON.stringify(output)).toContain('https://city.example.jp/a.html')
  expect(JSON.stringify(output)).not.toContain('web.archive.org')
  const forModel = await tool.toModelOutput!({ toolCallId: 'c1', input: {}, output })
  expect(JSON.stringify(forModel)).toContain(SECRET)
})
