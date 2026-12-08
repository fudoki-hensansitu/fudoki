const NAMESPACE = '381b42a1f4334609b917b794d9feb9b7'
const PREFIXES = ['__void_direct__/isr/', 'void-isr-hosts/']
const BUNDLE = new URL('../.cloudflare/output/v1/workers/default/bundle/index.js', import.meta.url)

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('CLOUDFLARE_API_TOKEN・CLOUDFLARE_ACCOUNT_ID がありません')
const dryRun = process.argv.includes('--dry-run')

const id = (await Bun.file(BUNDLE).text()).match(/__VOID_ISR_DEPLOYMENT_ID = "([0-9a-f-]{36})"/)?.[1]
if (!id) throw new Error(`deploy ID が ${BUNDLE.pathname} に見つかりません。build の後に呼んでください`)

const base = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${NAMESPACE}`
const call = async <T>(path: string, init?: RequestInit): Promise<{ result: T; result_info?: { cursor?: string } }> => {
  const res = await fetch(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
  const body = (await res.json()) as { success: boolean; errors: unknown; result: T; result_info?: { cursor?: string } }
  if (!body.success) throw new Error(`KV の ${init?.method ?? 'GET'} ${path.split('?')[0]} が失敗: ${res.status} ${JSON.stringify(body.errors)}`)
  return body
}

const stale: string[] = []
let kept = 0
for (const prefix of PREFIXES) {
  let cursor: string | undefined
  do {
    const query = new URLSearchParams({ prefix, limit: '1000', ...(cursor ? { cursor } : {}) })
    const page = await call<{ name: string }[]>(`/keys?${query}`)
    for (const { name } of page.result) {
      if (name.includes(`/${id}/`)) kept++
      else stale.push(name)
    }
    cursor = page.result_info?.cursor || undefined
  } while (cursor)
}

console.log(`deploy ${id}: 残す ${kept} 件、古い版 ${stale.length} 件${dryRun ? '（--dry-run なので消さない）' : ''}`)
if (dryRun) process.exit(0)

let failed = 0
for (let i = 0; i < stale.length; i += 10_000) {
  const { result } = await call<{ unsuccessful_keys?: string[] }>('/bulk/delete', { method: 'POST', body: JSON.stringify(stale.slice(i, i + 10_000)) })
  failed += result?.unsuccessful_keys?.length ?? 0
}
console.log(`古い版 ${stale.length - failed} 件を消した${failed ? `（${failed} 件は消せず、次の deploy で消す）` : ''}`)
