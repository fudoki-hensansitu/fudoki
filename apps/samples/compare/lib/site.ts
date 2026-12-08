export const FUDOKI_ORIGIN = 'https://fudoki.dev'
export const BASE = '/compare'

export const cn = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ')

const SIZE = {
  h1: 'text-[28px] leading-[1.35] tracking-[0.02em] sm:text-[32px]',
  h3: 'text-xl leading-snug',
  headline: 'text-base',
} as const
export const titleClass = (size: keyof typeof SIZE) => `font-semibold ${SIZE[size]}`

export const reiwa = (year: number) => (year >= 2019 ? `R${year - 2018}年度` : `${year}年度`)
