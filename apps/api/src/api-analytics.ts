// API の呼び出しを GA4（web と同じ property）へ Measurement Protocol で送る。需要を見るためで、無料枠の判定には使わない。
// IP は送らない: 呼び出し元（free-tier.ts の callerKey）を api secret を鍵にした HMAC にして client_id にし、国だけを載せる。
// api secret（Worker の secret GA_API_SECRET）が無ければ送らない（手元・試験）。

/** web の Zaraz（apps/web/analytics/zaraz.json）と同じ測定 ID */
export const GA_MEASUREMENT_ID = 'G-B06LJF9XEG'
const ENDPOINT = 'https://www.google-analytics.com/mp/collect'

export interface ApiCall {
  surface: 'rest' | 'mcp'
  /** REST は route の path（/v1/jurisdictions/:jurisdiction_code）、MCP は tool の名前か method */
  endpoint: string
  status: number
  /** MCP の clientInfo の名前、無ければ User-Agent の最初の製品名 */
  client: string
  /** 無料枠を超えて断ったか */
  exceeded: boolean
  /** Cloudflare が判定した国（ISO 3166-1 alpha-2） */
  country?: string
  caller: string
  day: number
}

/** GA4 の値は100文字まで */
const short = (s: string) => s.slice(0, 100)

async function clientId(caller: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(caller)))
  return [...mac.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Measurement Protocol の body。IP・User-Agent の全文・要求の中身は載せない */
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
          // 呼び出し元の日ごとを1つの session にし、GA4 の利用者・session の数に載せる
          session_id: String(call.day),
          engagement_time_msec: 1,
        },
      },
    ],
  }
}

/** 送るのに失敗しても API の応答には響かせない */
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

/** MCP の client の名前。2026 年の規格は _meta、それより前は initialize の params に載る。無ければ User-Agent の最初の製品名 */
export function clientName(body: unknown, userAgent: string): string {
  const params = (body as { params?: Record<string, unknown> } | null)?.params
  const meta = params?._meta as Record<string, unknown> | undefined
  const info = (meta?.['io.modelcontextprotocol/clientInfo'] ?? params?.clientInfo) as { name?: unknown } | undefined
  if (typeof info?.name === 'string' && info.name) return info.name
  return userAgent.split(/[\s/]/)[0] || 'unknown'
}
