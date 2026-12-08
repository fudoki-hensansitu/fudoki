import { MCP_URL } from './fudoki-api'

const API_ORIGIN = 'https://api.fudoki.dev'
const OPENAPI_URL = `${API_ORIGIN}/openapi.json`
const DOCS_URL = 'https://docs.fudoki.dev/'
const OPENAPI_TYPE = 'application/vnd.oai.openapi+json'

export const API_CATALOG = {
  linkset: [
    {
      anchor: API_ORIGIN,
      'service-desc': [{ href: OPENAPI_URL, type: OPENAPI_TYPE }],
      'service-doc': [{ href: DOCS_URL, type: 'text/html' }],
    },
  ],
}
export const API_CATALOG_LINK = '</.well-known/api-catalog>; rel="api-catalog"'
export const API_CATALOG_TYPE = 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"'

export const MCP_SERVER_CARD = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
  name: 'dev.fudoki/fudoki-api',
  title: '風土記(fudoki)',
  version: '1.0.0',
  description: 'Read-only search of Japanese municipal budgets, settlements, project evaluations and projects followed across years.',
  websiteUrl: 'https://fudoki.dev/',
  repository: { url: 'https://github.com/fudoki-hensansitu/fudoki', source: 'github', subfolder: 'apps/api' },
  remotes: [{ type: 'streamable-http', url: MCP_URL }],
}

export const DISCOVERY_LINK = [
  API_CATALOG_LINK,
  `<${OPENAPI_URL}>; rel="service-desc"; type="${OPENAPI_TYPE}"`,
  `<${DOCS_URL}>; rel="service-doc"`,
].join(', ')

export function wantsMarkdown(accept: string | undefined): boolean {
  const q = (type: string) => {
    for (const part of (accept ?? '').split(',')) {
      const [media, ...params] = part.trim().toLowerCase().split(';')
      if (media?.trim() !== type) continue
      const value = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
      return value ? Number(value.slice(2)) || 0 : 1
    }
    return undefined
  }
  const markdown = q('text/markdown')
  if (!markdown) return false
  return markdown >= (q('text/html') ?? 0)
}

interface MarkdownConverter {
  toMarkdown(
    file: { name: string; blob: Blob },
    options?: { conversionOptions?: { html?: { hostname?: string; cssSelector?: string } } },
  ): Promise<{ format: string; data?: string; error?: string }>
}

export async function htmlToMarkdown(ai: unknown, html: string, url: string): Promise<string | undefined> {
  if (!ai) return undefined
  const cssSelector = /<main[\s>]/.test(html) ? 'main' : undefined
  try {
    const result = await (ai as MarkdownConverter).toMarkdown(
      { name: 'page.html', blob: new Blob([html], { type: 'text/html' }) },
      { conversionOptions: { html: { hostname: url, cssSelector } } },
    )
    return result.format === 'markdown' && result.data ? result.data : undefined
  } catch {
    return undefined
  }
}
