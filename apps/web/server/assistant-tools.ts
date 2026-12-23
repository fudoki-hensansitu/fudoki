import { dynamicTool, jsonSchema, type ToolSet } from 'ai'
import { SUGGESTIONS_META_KEY } from '../../../packages/fiscal/suggestions'
import { toolText } from '../tool-text'
import type { Env } from './env'
import { SHEET_TEXT_TOOL, evaluationSheetTextTool } from './evaluation-sheet-text'
import { fudokiApi } from './fudoki-api'

const text = (value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }]

export async function fudokiTools(env: Pick<Env, 'WEB'>): Promise<ToolSet> {
  const rpc = fudokiApi(env)
  const defs = await rpc.tools()
  return Object.fromEntries(
    defs.map((def) => [
      def.name,
      def.name === SHEET_TEXT_TOOL ? evaluationSheetTextTool(def, rpc) : dynamicTool({
        description: def.description,
        inputSchema: jsonSchema(def.inputSchema),
        execute: async (input) => {
          const r = await rpc.runTool(def.name, input)
          if (!r.ok) return { isError: true, content: text({ error: { code: r.code, message: r.message } }) }
          const { value, suggestions } = r.value
          return { content: text(value), ...(suggestions.length > 0 ? { _meta: { [SUGGESTIONS_META_KEY]: suggestions } } : {}) }
        },
        toModelOutput: ({ output }) => ({ type: 'text', value: toolText(output) }),
      }),
    ]),
  )
}
