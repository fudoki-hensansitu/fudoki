export const SUGGESTIONS_META_KEY = 'fudoki.dev/suggestions'

export const MAX_SUGGESTIONS = 3
const MAX_LABEL = 40
const MAX_PROMPT = 200

export interface Suggestion {
  label: string
  prompt: string
}

export function validSuggestions(list: unknown[]): Suggestion[] {
  return list
    .filter((s): s is Suggestion => typeof (s as Suggestion)?.label === 'string' && typeof (s as Suggestion)?.prompt === 'string')
    .filter((s) => s.label.length > 0 && s.label.length <= MAX_LABEL && s.prompt.length > 0 && s.prompt.length <= MAX_PROMPT)
    .slice(0, MAX_SUGGESTIONS)
}

export function readSuggestions(meta: unknown): Suggestion[] {
  const raw = (meta as Record<string, unknown> | null | undefined)?.[SUGGESTIONS_META_KEY]
  return Array.isArray(raw) ? validSuggestions(raw) : []
}
