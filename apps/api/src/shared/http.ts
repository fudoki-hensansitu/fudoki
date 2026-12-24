import { OpenAPIHono, z } from '@hono/zod-openapi'
import { ERROR_DOMAIN, ERROR_REASONS, ERROR_STATUSES, errorBody, exclusiveUnions, namedEnums } from './domain'
import type { Ctx } from './usecase'

export type AppEnv = { Variables: { ctx: Ctx; json: unknown } }

export const MAX_BODY_BYTES = 16 * 1024

const segment = (pattern: RegExp, description: string) => z.string().regex(pattern, `${description}の形が不正です`).describe(description)

export const JurisdictionSegment = segment(/^\d{6}$/, '全国地方公共団体コード（6桁）')
export const AnyJurisdictionSegment = segment(/^(?:\d{6}|-)$/, '全国地方公共団体コード（6桁）。- ならすべての自治体')
export const IdSegment = (what: string) => segment(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, `${what}の ID（UUID）`)
export const AnyIdSegment = (what: string) => segment(/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|-)$/, `${what}の ID（UUID）。- ならすべての${what}`)

const typeOf = <T extends string>(name: T) => z.literal(`type.googleapis.com/google.rpc.${name}` as const)

const ErrorDetail = z.discriminatedUnion('@type', [
  z.object({
    '@type': typeOf('ErrorInfo'),
    reason: z.enum(ERROR_REASONS).describe('誤りの理由。細かい分岐にはこの値を使う。'),
    domain: z.literal(ERROR_DOMAIN),
    metadata: z.record(z.string(), z.string()).describe('message に入る値。無料枠を使い切ったときは limit・used・window・time_zone・reset_time、見つからないときは name。'),
  }).meta({ id: 'ErrorInfo', description: '誤りの理由。必ず1つ入る。' }),
  z.object({
    '@type': typeOf('BadRequest'),
    fieldViolations: z.array(z.object({ field: z.string().describe('誤りのある入力の場所（例: where.level.eq.0）。'), description: z.string() })),
  }).meta({ id: 'BadRequest', description: '入力の誤りの場所。' }),
  z.object({ '@type': typeOf('RetryInfo'), retryDelay: z.string().describe('次に試すまでの秒数（例: 3600s）。') }).meta({ id: 'RetryInfo', description: '次に試せるまでの時間。' }),
  z.object({ '@type': typeOf('Help'), links: z.array(z.object({ description: z.string(), url: z.string() })) }).meta({ id: 'Help', description: '案内と連絡先。' }),
])

export const ErrorBody = z
  .object({
    error: z.object({
      code: z.int().describe('HTTP の状態コード。'),
      message: z.string().describe('人と AI が読む説明（日本語）。分岐には使わない。'),
      status: z.enum(ERROR_STATUSES).describe('誤りの種類（google.rpc.Code の名前）。分岐にはこの値を使う。'),
      details: z.array(ErrorDetail).describe('誤りの詳しい内容。@type で見分ける。'),
    }),
  })
  .meta({ id: 'ErrorResponse', description: '誤りの応答（AIP-193 の形）。知らない status・reason・@type が来ても落ちないようにする。' })

const json = <S extends z.ZodType>(schema: S) => ({ 'application/json': { schema } })

export const getErrors = {
  400: { description: '入力が不正', content: json(ErrorBody) },
  401: { description: 'API キーが無い・無効', content: json(ErrorBody) },
  404: { description: '見つからない', content: json(ErrorBody) },
  429: { description: '今月の無料枠を使い切った（https://docs.fudoki.dev/limits）', content: json(ErrorBody) },
  503: { description: '提供を止めている、または API キーと無料枠を確かめられない', content: json(ErrorBody) },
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
  const fieldViolations = issues.filter((i) => i.path.length > 0).map((i) => ({ field: i.path.join('.'), description: i.message }))
  return c.json(errorBody('INVALID_INPUT', message, { fieldViolations }), 400)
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
