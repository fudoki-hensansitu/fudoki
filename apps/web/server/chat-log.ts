import type { UIMessage } from 'ai'
import type { WebDatabase } from './env'
import { logError } from './log'
import { redact } from '../redact'

export const CHAT_LOG_RETENTION_DAYS = 90
const MAX_PARTS_CHARS = 200_000

export interface ChatTurn {
  conversationId: string
  turn: number
  entry: string
  questionId: string
  question: string
  context: string
  answer?: UIMessage
  model: string
  error: string
  inputTokens: number
  outputTokens: number
  steps: number
  durationMs: number
}

export { redact } from '../redact'

type Part = UIMessage['parts'][number]

export function answerParts(parts: Part[]): string {
  const hide = (p: Part): Part => {
    if (p.type === 'text') return { ...p, text: redact(p.text) }
    if (p.type === 'dynamic-tool' && p.state === 'output-available' && typeof p.output === 'object' && p.output !== null && 'view' in p.output) {
      const { view: _view, ...output } = p.output as Record<string, unknown>
      return hide({ ...p, output })
    }
    return 'input' in p && p.input !== undefined ? ({ ...p, input: JSON.parse(JSON.stringify(p.input, (_, v: unknown) => (typeof v === 'string' ? redact(v) : v))) } as Part) : p
  }
  const full = JSON.stringify(parts.filter((p) => p.type !== 'reasoning').map(hide))
  if (full.length <= MAX_PARTS_CHARS) return full
  const withoutOutput = JSON.stringify(
    parts.filter((p) => p.type !== 'reasoning').map((p) => {
      const { output: _output, ...rest } = hide(p) as Part & { output?: unknown }
      return 'output' in p ? ({ ...rest, outputDropped: true } as unknown as Part) : rest
    }),
  )
  if (withoutOutput.length <= MAX_PARTS_CHARS) return withoutOutput
  return JSON.stringify(parts.filter((p) => p.type === 'text').map((p) => ({ ...p, text: redact((p as { text: string }).text).slice(0, MAX_PARTS_CHARS / 2) })))
}

export function writeChatTurn(db: WebDatabase | undefined, t: ChatTurn, now = Date.now()): Promise<unknown> {
  if (!db) return Promise.resolve()
  const expired = now - CHAT_LOG_RETENTION_DAYS * 86_400_000
  const insertMessage =
    'INSERT OR REPLACE INTO messages (conversation_id, seq, message_id, role, parts, context, model, error, input_tokens, output_tokens, steps, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  return db
    .batch([
      db
        .prepare('INSERT INTO conversations (id, user_id, entry, created_at, updated_at) VALUES (?, NULL, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at')
        .bind(t.conversationId, t.entry, now, now),
      db
        .prepare(insertMessage)
        .bind(t.conversationId, t.turn * 2 - 1, t.questionId, 'user', JSON.stringify([{ type: 'text', text: redact(t.question) }]), redact(t.context), null, null, null, null, null, null, now),
      db
        .prepare(insertMessage)
        .bind(t.conversationId, t.turn * 2, t.answer?.id ?? '', 'assistant', answerParts(t.answer?.parts ?? []), '', t.model, t.error, t.inputTokens, t.outputTokens, t.steps, t.durationMs, now),
      db.prepare('DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id IS NULL AND updated_at < ?)').bind(expired),
      db.prepare('DELETE FROM conversations WHERE user_id IS NULL AND updated_at < ?').bind(expired),
    ])
    .catch((e: unknown) => {
      logError(e)
    })
}
