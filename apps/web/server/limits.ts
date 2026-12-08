export const CHAT_RATE_LIMIT = { limit: 10, period: 60 } as const
export const VIEW_RATE_LIMIT = { limit: 60, period: 60 } as const

export const MAX_STEPS = 6
export const MAX_OUTPUT_TOKENS = 4096
export const MAX_CHAT_BODY_BYTES = 256 * 1024
export const MAX_MESSAGES = 40
export const MAX_USER_TEXT = 2000
export const MAX_VIEW_CONTEXT = 2000
export const SESSION_TTL_SECONDS = 2 * 60 * 60
