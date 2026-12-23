import { z } from 'zod'
import openapi from '../../api/openapi.json'

type Post = { operationId: string; requestBody: { content: { 'application/json': { schema: object } } } }
type SearchBody = { fiscal_year: { min: number; max: number }; where?: Record<string, unknown>; page_size: number; page_token?: string }

const doc = JSON.parse(JSON.stringify(openapi).replaceAll('#/components/schemas/', '#/$defs/')) as { paths: Record<string, { post?: Post }>; components: { schemas: object } }

export function searchBody(operationId: 'search_expenditure_subjects' | 'search_expenditure_details') {
  const { requestBody } = Object.values(doc.paths).find((p) => p.post?.operationId === operationId)!.post!
  return z.fromJSONSchema({ ...requestBody.content['application/json'].schema, $defs: doc.components.schemas } as never) as z.ZodType<SearchBody>
}
