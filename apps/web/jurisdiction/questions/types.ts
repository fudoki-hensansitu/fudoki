export interface Question {
  id: string
  field?: string
  lead?: boolean
  q: string
  big?: { value: string; note: string }
  answer: string
  source: string
  follow: string[]
}

export interface QuestionFeed {
  order: string[]
  questions: Question[]
}
