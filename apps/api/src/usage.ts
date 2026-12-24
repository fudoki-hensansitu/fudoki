import { z } from 'zod'

export const PLATFORM_TIMEOUT_MS = 5_000

const limit = z.int().nonnegative()
const resetTime = z
  .string()
  .regex(/^\d{4}-\d{2}-01T00:00:00\+09:00$/)
  .transform((iso) => Date.parse(iso))
  .pipe(z.number())

const quota = z.object({ limit, used: z.int().nonnegative(), resetTime })
const organizationId = z.string().min(1)

const Call = z.object({ organizationId, day: z.iso.date(), surface: z.literal('rest') })
export type Call = z.infer<typeof Call>

const CountCallResponse = z.discriminatedUnion('code', [
  z.object({ code: z.literal('OK'), call: Call, quota: quota.extend({ used: z.int().positive() }) }),
  z.object({ code: z.literal('RESOURCE_EXHAUSTED'), organizationId, quota }),
  z.object({ code: z.literal('UNAUTHENTICATED') }),
  z.object({ code: z.literal('UNAVAILABLE') }),
])
export type CountCallResponse = z.infer<typeof CountCallResponse>

export interface UsageRpc {
  countCall(request: { apiKey: string; surface: 'rest' }): Promise<unknown>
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

export async function countCall(platform: UsageRpc | undefined, apiKey: string): Promise<CountCallResponse> {
  if (!platform) {
    console.error('PLATFORM の binding が無い')
    return { code: 'UNAVAILABLE' }
  }
  try {
    const answer = CountCallResponse.safeParse(await withTimeout(platform.countCall({ apiKey, surface: 'rest' })))
    if (answer.success) return answer.data
    console.error('platform の答えが契約と違う')
  } catch (e) {
    console.error('platform に聞けない', e instanceof Error ? e.name : 'unknown')
  }
  return { code: 'UNAVAILABLE' }
}

export async function refundCall(platform: UsageRpc | undefined, call: Call): Promise<void> {
  try {
    await platform?.refundCall(call)
  } catch (e) {
    console.error('platform で1回分を取り消せない', e instanceof Error ? e.name : 'unknown')
  }
}
