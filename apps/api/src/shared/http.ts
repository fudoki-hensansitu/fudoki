import { OpenAPIHono, z } from '@hono/zod-openapi'
import { DEFAULT_PAGE_SIZE, ERROR_CODES, errorBody, exclusiveUnions, MAX_PAGE_SIZE, namedEnums } from './domain'
import { pageSizeDescription, type Ctx } from './usecase'

export type AppEnv = { Variables: { ctx: Ctx; json: unknown } }

export const queryPageSize = (max = MAX_PAGE_SIZE, def = DEFAULT_PAGE_SIZE, what?: string) =>
  z.coerce.number().int().min(1).default(def).transform((v) => Math.min(v, max)).describe(pageSizeDescription(max, def, what))

export const MAX_BODY_BYTES = 16 * 1024

const segment = (pattern: RegExp, description: string) => z.string().regex(pattern, `${description}の形が不正です`).describe(description)

export const JurisdictionSegment = segment(/^\d{6}$/, '全国地方公共団体コード（6桁）')
export const AnyJurisdictionSegment = segment(/^(?:\d{6}|-)$/, '全国地方公共団体コード（6桁）。- ならすべての自治体')
export const IdSegment = (what: string) => segment(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, `${what}の ID（UUID）`)
export const AnyIdSegment = (what: string) => segment(/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|-)$/, `${what}の ID（UUID）。- ならすべての${what}`)

export const Sha256Segment = (what: string) => segment(/^[0-9a-f]{64}$/, `${what}（SHA-256）`)
export const PageSegment = segment(/^[1-9]\d{0,8}$/, 'PDF の1始まりの頁')

export const ErrorBody = z
  .object({
    error: z.object({
      code: z.enum(ERROR_CODES).describe('誤りの種類。分岐にはこの値を使う。'),
      message: z.string().describe('人と AI が読む説明（日本語）。分岐には使わない。'),
      details: z.object({ field: z.string().optional().describe('誤りのある入力の場所（例: where.level.eq.0）。') }).optional(),
      free_tier: z
        .object({
          limit: z.int(),
          used: z.int(),
          window: z.literal('day'),
          timezone: z.literal('Asia/Tokyo'),
          reset_at: z.string(),
          retry_after_seconds: z.int(),
        })
        .optional()
        .describe('RESOURCE_EXHAUSTED のときの無料枠。'),
      more: z.object({ contact: z.string(), guide: z.string() }).optional().describe('RESOURCE_EXHAUSTED のときの連絡先と案内。'),
    }),
  })
  .meta({ id: 'ErrorResponse', description: '誤りの応答。知らない code や項目が来ても落ちないようにする。' })

const json = <S extends z.ZodType>(schema: S) => ({ 'application/json': { schema } })

export const getErrors = {
  400: { description: '入力が不正', content: json(ErrorBody) },
  401: { description: 'API キーが無い・無効', content: json(ErrorBody) },
  404: { description: '見つからない', content: json(ErrorBody) },
  429: { description: '1分の上限か1日の無料枠を超えた（https://docs.fudoki.dev/limits）', content: json(ErrorBody) },
  503: { description: '提供を止めている', content: json(ErrorBody) },
}

export const postErrors = {
  ...getErrors,
  413: { description: `body が ${MAX_BODY_BYTES} バイトを超える`, content: json(ErrorBody) },
  415: { description: 'Content-Type が application/json でない', content: json(ErrorBody) },
}

export const ok = <S extends z.ZodType>(schema: S) => ({ 200: { description: '成功', content: json(schema) } })

export const validationHook = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, c: { json: (body: unknown, status: 400) => Response }) => {
  if (result.success) return
  const issues = result.error!.issues
  const message = issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ')
  return c.json(errorBody('INVALID_ARGUMENT', message, issues[0]?.path.length ? issues[0].path.join('.') : undefined), 400)
}

export const routes = () => new OpenAPIHono<AppEnv>({ defaultHook: validationHook as never })

type Node = Record<string, unknown>

const keyOf = (values: readonly unknown[]) => [...values].map(String).sort().join('\n')

export function withNamedEnums<T extends { components?: { schemas?: Record<string, unknown> } }>(doc: T): T {
  const byValues = new Map(namedEnums().map((e) => [keyOf(e.values), e]))
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit)
    if (!value || typeof value !== 'object') return value
    const node = Object.fromEntries(Object.entries(value as Node).map(([k, v]) => [k, visit(v)]))
    if (!Array.isArray(node.enum)) return node
    const values = node.enum.filter((v) => v !== null)
    const named = byValues.get(keyOf(values))
    if (!named) return node
    const { enum: _, type, ...rest } = node
    const nullable = values.length < node.enum.length || (Array.isArray(type) && type.includes('null'))
    const ref = { $ref: `#/components/schemas/${named.name}` }
    return nullable ? { anyOf: [ref, { type: 'null' }], ...rest } : { ...ref, ...rest }
  }
  const out = visit(doc) as T
  const schemas = { ...out.components?.schemas }
  for (const e of namedEnums()) schemas[e.name] = { type: 'string', enum: [...e.values], description: e.description }
  return { ...out, components: { ...out.components, schemas } }
}

export function withExclusiveUnions<T extends { components?: { schemas?: Record<string, unknown> } }>(doc: T): T {
  const schemas = { ...doc.components?.schemas }
  for (const id of exclusiveUnions()) {
    const schema = schemas[id] as Node | undefined
    if (!schema || !Array.isArray(schema.anyOf)) throw new Error(`${id} が anyOf の component になっていない`)
    const { anyOf, ...rest } = schema
    schemas[id] = { oneOf: anyOf, ...rest }
  }
  return { ...doc, components: { ...doc.components, schemas } }
}

function ipv6Groups(ip: string): string[] | null {
  const [head, tail, ...rest] = ip.split('::')
  if (rest.length > 0) return null
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const fill = tail === undefined ? 0 : 8 - left.length - right.length
  if (fill < 0) return null
  const groups = [...left, ...Array<string>(fill).fill('0'), ...right]
  return groups.length === 8 && groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? groups.map((g) => g.toLowerCase().padStart(4, '0')) : null
}

export function callerKey(ip: string): string {
  if (!ip) return 'unknown'
  if (!ip.includes(':')) return ip
  const groups = ipv6Groups(ip)
  return groups ? `${groups.slice(0, 4).join(':')}::/64` : ip
}
