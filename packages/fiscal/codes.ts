export const SUBJECT_LEVELS = ['kan', 'kou', 'moku'] as const
export type SubjectLevel = (typeof SUBJECT_LEVELS)[number]
export const LEVEL_LABELS: Record<SubjectLevel, string> = { kan: '款', kou: '項', moku: '目' }

export const DETAIL_BREAKDOWNS = ['project', 'setsu', 'other'] as const
export type DetailBreakdown = (typeof DETAIL_BREAKDOWNS)[number]
export const BREAKDOWN_LABELS: Record<DetailBreakdown, string> = { project: '事業', setsu: '節', other: 'その他' }

export const REVENUE_CATEGORIES = ['local_tax', 'general_grant', 'specific_grant', 'borrowing', 'other'] as const
export type RevenueCategory = (typeof REVENUE_CATEGORIES)[number]
export const REVENUE_CATEGORY_LABELS: Record<RevenueCategory, string> = {
  local_tax: 'まちの税',
  general_grant: '国・都道府県から配られるお金',
  specific_grant: '国・都道府県の支出金',
  borrowing: '借入れ',
  other: 'その他',
}

export const COFOG_STATUSES = ['assigned', 'tentative', 'unclassifiable', 'out_of_scope'] as const
export type CofogStatus = (typeof COFOG_STATUSES)[number]

export const AMOUNT_PHASES = ['proposed', 'approved', 'adjusted', 'adjusted_before_transfer', 'executed'] as const
export type AmountPhase = (typeof AMOUNT_PHASES)[number]

export const DIRECTION_CODES = ['new', 'expand', 'keep', 'statutory', 'as_planned', 'improve', 'resize', 'reduce', 'merge', 'complete', 'end', 'consider_end'] as const
export type DirectionCode = (typeof DIRECTION_CODES)[number]
export const DIRECTION_LABELS: Record<DirectionCode, string> = {
  new: '新しい取り組みを始める',
  expand: '拡大・拡充する',
  keep: '今のまま続ける',
  statutory: '法令で決まっている',
  as_planned: '計画どおり続ける',
  improve: 'やり方を見直す',
  resize: '対象・規模を見直す',
  reduce: '縮小・一部をやめる',
  merge: 'ほかの事業へ統合',
  complete: '完了した',
  end: 'やめた',
  consider_end: 'やめるか検討中',
}

export const GRADES = ['A', 'B', 'C', 'D'] as const
export type Grade = (typeof GRADES)[number]
export const GRADE_LABELS: Record<Grade, string> = { A: '広げる', B: '続ける', C: '見直す', D: '終える' }
