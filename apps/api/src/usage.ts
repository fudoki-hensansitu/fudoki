import { z } from 'zod'

export const PLATFORM_TIMEOUT_MS = 5_000

const limit = z.int().nonnegative()
const resetAt = z
  .string()
  .regex(/^\d{4}-\d{2}-01T00:00:00\+09:00$/)
  .transform((iso) => Date.parse(iso))
  .pipe(z.number())

const UseResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ok'), organizationId: z.string().min(1), day: z.iso.date(), limit, used: z.int().positive(), resetAt }),
  z.object({ kind: z.literal('exceeded'), organizationId: z.string().min(1), limit, used: z.int().nonnegative(), resetAt }),
  z.object({ kind: z.literal('invalid') }),
  z.object({ kind: z.literal('unavailable') }),
])
export type UseResult = z.infer<typeof UseResult>

export interface UsageEntry {
  organizationId: string
  day: string
  surface: 'rest'
}

export interface UsageRpc {
  use(key: string, surface: 'rest'): Promise<unknown>
  refund(entry: UsageEntry): Promise<unknown>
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

export async function useOnce(platform: UsageRpc | undefined, key: string): Promise<UseResult> {
  if (!platform) {
    console.error('PLATFORM の binding が無い')
    return { kind: 'unavailable' }
  }
  try {
    const answer = UseResult.safeParse(await withTimeout(platform.use(key, 'rest')))
    if (answer.success) return answer.data
    console.error('platform の答えが契約と違う')
  } catch (e) {
    console.error('platform に聞けない', e instanceof Error ? e.name : 'unknown')
  }
  return { kind: 'unavailable' }
}

export async function refund(platform: UsageRpc | undefined, entry: UsageEntry): Promise<void> {
  try {
    await platform?.refund(entry)
  } catch (e) {
    console.error('platform で1回分を取り消せない', e instanceof Error ? e.name : 'unknown')
  }
}
