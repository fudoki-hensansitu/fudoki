import type { UIMessage } from 'ai'
import { OMITTED, toolText } from '../tool-text'

type Part = UIMessage['parts'][number]

export const MAX_CONTEXT = 2000
export type UserMetadata = { context?: string }
export const QUOTE_PREFIX = '選んだ文: '

export function splitContext(context: string): { quote: string; screen: string } {
  const lines = context.split('\n')
  const quote = lines.find((l) => l.startsWith(QUOTE_PREFIX))?.slice(QUOTE_PREFIX.length) ?? ''
  const screen = lines.filter((l) => !l.startsWith(QUOTE_PREFIX)).join('\n')
  return { quote, screen }
}

export function forServer<M extends UIMessage>(messages: M[]) {
  const lastUser = messages.findLastIndex((m) => m.role === 'user')
  return messages.map((m, i) => ({
    id: m.id,
    role: m.role,
    ...(m.role === 'user' && typeof (m.metadata as UserMetadata | undefined)?.context === 'string' ? { context: (m.metadata as UserMetadata).context!.slice(0, MAX_CONTEXT) } : {}),
    parts: m.parts
      .filter((p) => p.type === 'text' || p.type === 'step-start' || p.type === 'dynamic-tool')
      .map((p: Part) => {
        if (p.type !== 'dynamic-tool' || p.state !== 'output-available') return p
        const isError = !!(p.output as { isError?: boolean } | undefined)?.isError
        const text = i < lastUser ? OMITTED : toolText(p.output)
        return { ...p, output: { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) } }
      }),
  }))
}
