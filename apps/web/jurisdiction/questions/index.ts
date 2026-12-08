import { OTHER_FRAME } from '../domains'
import { GENERIC } from './generic'
import type { Question, QuestionFeed } from './types'

const FEEDS: Record<string, () => Promise<QuestionFeed>> = {
  '131091': () => import('./131091').then((m) => m.feed),
}

export function loadQuestions(code: string): Promise<QuestionFeed> {
  return (FEEDS[code] ?? GENERIC[code])?.() ?? Promise.resolve({ order: [], questions: [] })
}

export function feedOf(feed: QuestionFeed, field: string | null): Question[] {
  const byId = new Map(feed.questions.map((q) => [q.id, q]))
  if (!field) return feed.order.flatMap((id) => byId.get(id) ?? [])
  const of = (q: Question) => (q.field ?? OTHER_FRAME.id) === field
  return [...feed.questions.filter((q) => of(q) && q.lead), ...feed.questions.filter((q) => of(q) && !q.lead)]
}
