import { z } from 'zod'

export const PLATFORM_TIMEOUT_MS = 5_000

const PRICE_CLASS = 'standard'

const remaining = z.int().nonnegative()
const amount = z.int().positive()
const freeResetTime = z
  .string()
  .regex(/^\d{4}-\d{2}-01T00:00:00\+09:00$/)
  .transform((iso) => Date.parse(iso))
  .pipe(z.number())

const Balance = z.object({ remainingMicros: remaining, freeResetTime })
export type Balance = z.infer<typeof Balance>

const organizationId = z.string().min(1)

const Call = z.object({ organizationId, day: z.iso.date(), surface: z.enum(['rest', 'mcp']), taken: z.array(z.object({ source: z.string().min(1), amountMicros: amount })).min(1) })
export type Call = z.infer<typeof Call>

const Unauthenticated = z.object({ code: z.literal('UNAUTHENTICATED') })
const Unavailable = z.object({ code: z.literal('UNAVAILABLE') })

const CountCallResponse = z.discriminatedUnion('code', [
  z.object({ code: z.literal('OK'), call: Call, balance: Balance }),
  z.object({ code: z.literal('RESOURCE_EXHAUSTED'), organizationId, priceMicros: amount, balance: Balance }),
  Unauthenticated,
  Unavailable,
])
export type CountCallResponse = z.infer<typeof CountCallResponse>

const VerifyAccessTokenResponse = z.discriminatedUnion('code', [z.object({ code: z.literal('OK'), organizationId }), Unauthenticated, Unavailable])
export type VerifyAccessTokenResponse = z.infer<typeof VerifyAccessTokenResponse>

export type Caller = { apiKey: string; surface: 'rest' } | { accessToken: string; surface: 'mcp' }
export type CountCallRequest = Caller & { priceClass: typeof PRICE_CLASS }

export interface UsageRpc {
  countCall(request: CountCallRequest): Promise<unknown>
  verifyAccessToken(request: { accessToken: string }): Promise<unknown>
  refundCall(call: Call): Promise<unknown>
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), PLATFORM_TIMEOUT_MS)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
  }
}

async function ask<T>(platform: UsageRpc | undefined, schema: z.ZodType<T>, call: (platform: UsageRpc) => Promise<unknown>): Promise<T | z.infer<typeof Unavailable>> {
  if (!platform) {
    console.error('PLATFORM の binding が無い')
    return { code: 'UNAVAILABLE' }
  }
  try {
    const answer = schema.safeParse(await withTimeout(call(platform)))
    if (answer.success) return answer.data
    console.error('platform の答えが契約と違う')
  } catch (e) {
    console.error('platform に聞けない', e instanceof Error ? e.name : 'unknown')
  }
  return { code: 'UNAVAILABLE' }
}

export const countCall = (platform: UsageRpc | undefined, caller: Caller): Promise<CountCallResponse> =>
  ask(platform, CountCallResponse, (p) => p.countCall({ ...caller, priceClass: PRICE_CLASS }))

export const verifyAccessToken = (platform: UsageRpc | undefined, accessToken: string): Promise<VerifyAccessTokenResponse> =>
  ask(platform, VerifyAccessTokenResponse, (p) => p.verifyAccessToken({ accessToken }))

export async function refundCall(platform: UsageRpc | undefined, call: Call): Promise<void> {
  try {
    await platform?.refundCall(call)
  } catch (e) {
    console.error('platform で引いた金額を取り消せない', e instanceof Error ? e.name : 'unknown')
  }
}
