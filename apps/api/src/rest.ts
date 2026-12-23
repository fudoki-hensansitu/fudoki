import { createRoute, z } from '@hono/zod-openapi'
import type { Context } from 'hono'
import { ANY, collectionOf, formatName, PARENT_KINDS, RESOURCE_KINDS, type ChildKind, type ResourceKind } from '../../../packages/fiscal/names'
import { assemblyTools } from './assembly/usecase'
import { evaluationTools } from './evaluation/usecase'
import { expenditureTools } from './expenditure/usecase'
import { jurisdictionTools } from './jurisdiction/usecase'
import { projectTools } from './project/usecase'
import { revenueTools } from './revenue/usecase'
import { AnyIdSegment, AnyJurisdictionSegment, getErrors, IdSegment, JurisdictionSegment, ok, postErrors, routes, type AppEnv } from './shared/http'
import type { Tool } from './shared/usecase'

const REST_TOOLS: Tool[] = [jurisdictionTools, assemblyTools, expenditureTools, evaluationTools, projectTools, revenueTools].flatMap((group) => Object.values<Tool>(group))

const uuid = (what: string) => ({ one: IdSegment(what), any: AnyIdSegment(what) })
const text = (description: string) => {
  const schema = z.string().max(200).describe(description)
  return { one: schema, any: schema }
}
const SEGMENTS: Partial<Record<ResourceKind, { one: z.ZodType; any: z.ZodType }>> = {
  jurisdiction: { one: JurisdictionSegment, any: AnyJurisdictionSegment },
  expenditure: uuid('歳出'),
  expenditure_subject: uuid('科目'),
  expenditure_detail: uuid('内訳'),
  revenue: uuid('歳入'),
  revenue_subject: uuid('科目'),
  revenue_detail: uuid('内訳'),
  evaluation: uuid('事業評価'),
  evaluation_sheet: uuid('評価シート'),
  project: uuid('事業'),
  assembly_meeting: text('会議の段（自治体コードと会議録から決まる UUID）'),
  assembly_member: text('議員の段（自治体コードとフルネームから決まる UUID）'),
}

const lineage = (kind: ResourceKind): ResourceKind[] => (kind in PARENT_KINDS ? [...lineage(PARENT_KINDS[kind as ChildKind]), kind] : [kind])
const paramOf = (kind: ResourceKind) => kind.slice(kind.lastIndexOf('_') + 1)
const segmentsOf = (kinds: ResourceKind[]) => kinds.map((k) => `/${collectionOf(k)}/{${paramOf(k)}}`).join('')

function restOf(name: string): { method: 'get' | 'post'; path: string; kinds: ResourceKind[] } {
  const [, verb, noun = ''] = /^([a-z]+)_(.+)$/.exec(name) ?? []
  const matched = RESOURCE_KINDS.filter((k) => (verb === 'get' ? `${noun}_`.startsWith(`${k}_`) : noun === `${k}s` || noun === `${k}es`))
  const kind = matched.sort((a, b) => a.length - b.length).at(-1)
  if (!kind) throw new Error(`${name} から REST の path が決まらない。get_<資源>・get_<資源>_<その一部>・list_<資源の複数形>・<動詞>_<資源の複数形> のどれかにする`)
  if (verb === 'get') {
    const part = noun.slice(kind.length + 1)
    return { method: 'get', path: `/v1${segmentsOf(lineage(kind))}${part && `/${part}`}`, kinds: lineage(kind) }
  }
  const kinds = lineage(kind).slice(0, -1)
  const collection = `/v1${segmentsOf(kinds)}/${collectionOf(kind)}`
  return verb === 'list' ? { method: 'get', path: collection, kinds } : { method: 'post', path: `${collection}:${verb}`, kinds }
}

function pageSizeQuery(schema: z.ZodType<number>) {
  const max = schema.parse(Number.MAX_SAFE_INTEGER)
  return z.coerce.number().int().min(1).default(schema.parse(undefined)).transform((v) => Math.min(v, max)).describe(schema.description!)
}

function integerQuery(schema: z.ZodNumber) {
  const atLeast = z.coerce.number().int().min(schema.minValue!)
  return schema.maxValue === Number.MAX_SAFE_INTEGER ? atLeast : atLeast.max(schema.maxValue!)
}

const queryOf = (shape: Record<string, z.ZodType>) =>
  z.strictObject(
    Object.fromEntries(
      Object.entries(shape).map(([key, schema]) => {
        if (key === 'page_size') return [key, pageSizeQuery(schema as z.ZodType<number>)]
        const inner = schema instanceof z.ZodOptional ? schema.unwrap() : schema
        return [key, inner instanceof z.ZodNumber ? integerQuery(inner).optional().describe((schema.description ?? inner.description)!) : schema]
      })
    )
  )

export const apiRoutes = routes()

for (const tool of REST_TOOLS) {
  const { method, path, kinds } = restOf(tool.name)
  const { name, parent, ...filters } = tool.input.shape as Record<string, z.ZodType>
  const across = tool.body !== undefined || parent?.safeParse(`jurisdictions/${ANY}`).success
  const params = Object.fromEntries(kinds.map((k) => [paramOf(k), SEGMENTS[k]![across ? 'any' : 'one']]))
  const route = createRoute({
    method,
    path,
    operationId: tool.name,
    summary: tool.summary,
    description: tool.description,
    request: {
      ...(kinds.length ? { params: z.strictObject(params) } : {}),
      ...(tool.body ? { body: { required: true, content: { 'application/json': tool.body } } } : { query: queryOf(filters) }),
    },
    responses: { ...ok(tool.output), ...(tool.body ? postErrors : getErrors) },
  })
  const run = async (c: Context<AppEnv>) => {
    const valid = (target: 'param' | 'query' | 'json') => c.req.valid(target as never) as Record<string, string>
    const resource = kinds.length ? formatName(kinds.at(-1)!, ...(kinds.map((k) => valid('param')[paramOf(k)]!) as never)) : undefined
    const input = { ...valid(tool.body ? 'json' : 'query'), ...(name ? { name: resource } : {}), ...(parent ? { parent: resource } : {}) }
    return c.json((await tool.run(c.get('ctx'), input)) as object, 200)
  }
  apiRoutes.openapi(route, run as never)
}
