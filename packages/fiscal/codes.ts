export const SUBJECT_LEVELS = ['kan', 'kou', 'moku'] as const

export const DETAIL_BREAKDOWNS = ['project', 'setsu', 'other'] as const

export const REVENUE_CATEGORIES = ['local_tax', 'general_grant', 'specific_grant', 'borrowing', 'other'] as const
export type RevenueCategory = (typeof REVENUE_CATEGORIES)[number]
export const REVENUE_CATEGORY_LABELS: Record<RevenueCategory, string> = {
  local_tax: 'まちの税',
  general_grant: '国・都道府県から配られるお金',
  specific_grant: '国・都道府県の支出金',
  borrowing: '借入れ',
  other: 'その他',
}

export const AMOUNT_PHASES = ['proposed', 'approved', 'adjusted', 'adjusted_before_transfer', 'executed'] as const
export type AmountPhase = (typeof AMOUNT_PHASES)[number]

export const DIRECTION_CODES = ['new', 'expand', 'keep', 'statutory', 'as_planned', 'improve', 'resize', 'reduce', 'merge', 'complete', 'end', 'consider_end'] as const

export const GRADES = ['A', 'B', 'C', 'D'] as const
export type Grade = (typeof GRADES)[number]
export const GRADE_LABELS: Record<Grade, string> = { A: '広げる', B: '続ける', C: '見直す', D: '終える' }
