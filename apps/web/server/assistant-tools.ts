import { dynamicTool, jsonSchema, type ToolSet } from 'ai'
import { SUGGESTIONS_META_KEY } from '../../../packages/fiscal/suggestions'
import { toolText } from '../tool-text'
import type { Env } from './env'
import { SHEET_TEXT_TOOL, evaluationSheetTextTool } from './evaluation-sheet-text'
import { apiCall, fudokiApi, type WebOpName } from './fudoki-api'
import { suggestionsFor } from './suggestions'

const text = (value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }]

export async function fudokiTools(env: Pick<Env, 'WEB'>): Promise<ToolSet> {
  const rpc = fudokiApi(env)
  const call = apiCall(env)
  const defs = await rpc.tools()
  return Object.fromEntries(
    defs.map((def) => [
      def.name,
      def.name === SHEET_TEXT_TOOL ? evaluationSheetTextTool(def, rpc) : dynamicTool({
        description: def.description,
        inputSchema: jsonSchema(def.inputSchema),
        execute: async (input) => {
          const r = await rpc.call(def.name as WebOpName, input as never)
          if (!r.ok) return { isError: true, content: text({ error: { code: r.code, message: r.message } }) }
          const suggestions = await suggestionsFor(call, def.name, r.value)
          return { content: text(r.value), ...(suggestions.length > 0 ? { _meta: { [SUGGESTIONS_META_KEY]: suggestions } } : {}) }
        },
        toModelOutput: ({ output }) => ({ type: 'text', value: toolText(output) }),
      }),
    ]),
  )
}
