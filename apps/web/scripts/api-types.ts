import { join } from 'node:path'
import { API_ORIGIN } from '../server/api-origin'

type Schema = {
  $ref?: string
  type?: string | string[]
  enum?: unknown[]
  const?: unknown
  oneOf?: Schema[]
  anyOf?: Schema[]
  items?: Schema
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean | Schema
}
type Content = { content: Record<string, { schema: Schema }> }
type Operation = {
  operationId: string
  parameters?: { name: string; in: string; required?: boolean; schema: Schema }[]
  requestBody?: Content
  responses: Record<string, Content>
}
export type OpenApi = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, Schema> } }

const HANDLED = new Set(['$ref', 'type', 'enum', 'const', 'oneOf', 'anyOf', 'items', 'properties', 'required', 'additionalProperties', 'description', 'default', 'pattern', 'format', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'example', 'discriminator'])
const SCALARS: Record<string, string> = { string: 'string', integer: 'number', number: 'number', boolean: 'boolean', null: 'null' }

const union = (parts: string[]) => [...new Set(parts)].join(' | ')
const field = (key: string, type: string, required: boolean) => `${/^\w+$/.test(key) ? key : JSON.stringify(key)}${required ? '' : '?'}: ${type}`

function typeOf(schema: Schema): string {
  const unknown = Object.keys(schema).filter((k) => !HANDLED.has(k))
  if (unknown.length) throw new Error(`型にできない JSON Schema の語です: ${unknown.join(', ')}`)
  if (schema.$ref) return schema.$ref.replace('#/components/schemas/', '')
  if (schema.const !== undefined) return JSON.stringify(schema.const)
  if (schema.enum) return union(schema.enum.map((v) => JSON.stringify(v)))
  const choices = schema.oneOf ?? schema.anyOf
  if (choices) return union(choices.map(typeOf))
  if (Array.isArray(schema.type)) return union(schema.type.map((type) => typeOf({ ...schema, type })))
  if (schema.type === 'array') return `Array<${typeOf(schema.items ?? {})}>`
  if (schema.type === 'object') {
    if (schema.properties) return `{ ${Object.entries(schema.properties).map(([k, v]) => field(k, typeOf(v), schema.required?.includes(k) ?? false)).join('; ')} }`
    return `Record<string, ${typeof schema.additionalProperties === 'object' ? typeOf(schema.additionalProperties) : 'unknown'}>`
  }
  return schema.type ? SCALARS[schema.type]! : 'unknown'
}

function inputOf(op: Operation): string {
  const params = op.parameters ?? []
  const target = params.some((p) => p.in === 'path') ? [op.operationId.startsWith('get_') ? field('name', 'string', true) : field('parent', 'string', !op.requestBody)] : []
  const query = params.filter((p) => p.in === 'query').map((p) => field(p.name, typeOf(p.schema), p.required ?? false))
  const own = `{ ${[...target, ...query].join('; ')} }`
  return op.requestBody ? `${own} & ${typeOf(op.requestBody.content['application/json']!.schema)}` : own
}

export function apiTypes({ paths, components }: OpenApi): string {
  const schemas = Object.entries(components.schemas).map(([name, schema]) => `export type ${name} = ${typeOf(schema)}`)
  const operations = Object.values(paths).flatMap((methods) => Object.values(methods)).map((op) => `  ${op.operationId}: { input: ${inputOf(op)}; output: ${typeOf(op.responses['200']!.content['application/json']!.schema)} }`)
  return `${schemas.join('\n')}\n\nexport interface ApiOperations {\n${operations.join('\n')}\n}\n`
}

export const OPENAPI_PATH = join(import.meta.dir, '../server/openapi.json')
export const TYPES_PATH = join(import.meta.dir, '../server/api-types.ts')

if (import.meta.main) {
  const source = process.argv[2]
  const doc = (await (source ? Bun.file(source) : await fetch(`${API_ORIGIN}/openapi.json`)).json()) as OpenApi
  await Bun.write(OPENAPI_PATH, `${JSON.stringify(doc, null, 2)}\n`)
  await Bun.write(TYPES_PATH, apiTypes(doc))
}
