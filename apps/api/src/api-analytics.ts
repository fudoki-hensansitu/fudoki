export const GA_MEASUREMENT_ID = 'G-B06LJF9XEG'
const ENDPOINT = 'https://www.google-analytics.com/mp/collect'

export interface ApiCall {
  surface: 'rest' | 'mcp'
  endpoint: string
  status: number
  client: string
  exceeded: boolean
  country?: string
  caller: string
  day: number
}

const short = (s: string) => s.slice(0, 100)

async function clientId(caller: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(caller)))
  return [...mac.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function gaPayload(call: ApiCall, secret: string) {
  return {
    client_id: await clientId(call.caller, secret),
    ...(call.country && /^[A-Z]{2}$/.test(call.country) ? { user_location: { country_id: call.country } } : {}),
    events: [
      {
        name: 'api_call',
        params: {
          surface: call.surface,
          endpoint: short(call.endpoint),
          http_status: call.status,
          mcp_client: short(call.client),
          free_tier_exceeded: call.exceeded ? 'yes' : 'no',
          session_id: String(call.day),
          engagement_time_msec: 1,
        },
      },
    ],
  }
}

export async function sendApiCall(call: ApiCall, secret: string | undefined, fetcher: typeof fetch = fetch): Promise<void> {
  if (!secret) return
  try {
    const url = `${ENDPOINT}?measurement_id=${GA_MEASUREMENT_ID}&api_secret=${encodeURIComponent(secret)}`
    const res = await fetcher(url, { method: 'POST', body: JSON.stringify(await gaPayload(call, secret)) })
    if (!res.ok) console.error(`GA4 への送信に失敗: ${res.status}`)
  } catch (e) {
    console.error(e)
  }
}

export function clientName(body: unknown, userAgent: string): string {
  const params = (body as { params?: Record<string, unknown> } | null)?.params
  const meta = params?._meta as Record<string, unknown> | undefined
  const info = (meta?.['io.modelcontextprotocol/clientInfo'] ?? params?.clientInfo) as { name?: unknown } | undefined
  if (typeof info?.name === 'string' && info.name) return info.name
  return userAgent.split(/[\s/]/)[0] || 'unknown'
}
