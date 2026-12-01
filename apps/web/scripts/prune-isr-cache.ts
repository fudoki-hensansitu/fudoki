// CDN（Void の ISR）の KV（ISR_CACHE）から、今の deploy 以外の版の key を消す。deploy-web が deploy の後に呼ぶ。
// Void は key に build ごとの deploy ID を入れ（`__void_direct__/isr/v3/<ID>/…`・`void-isr-hosts/<ID>/…`）、期限なしで書くので、消さないと古い版が残り続ける。
// 版で key を分けるのは、古い HTML が deploy で消えた古い JS（/assets/*-<hash>.js）を指すため。key を固定して版をまたいで使い回すことはしない
// 使い方: bun scripts/prune-isr-cache.ts（消す） / bun scripts/prune-isr-cache.ts --dry-run（数えるだけ）。build（.cloudflare/output）の後に呼ぶ。
// CLOUDFLARE_API_TOKEN に Account の Workers KV Storage Edit（--dry-run は Read）、CLOUDFLARE_ACCOUNT_ID が要る。
// KV の list・delete は月100万回まで無料（delete は key 1件で1回、list は1000件で1回）
const NAMESPACE = '381b42a1f4334609b917b794d9feb9b7' // 本番の ISR_CACHE（void.config.ts の kv_namespaces）
const PREFIXES = ['__void_direct__/isr/', 'void-isr-hosts/']
const BUNDLE = new URL('../.cloudflare/output/v1/workers/default/bundle/index.js', import.meta.url)

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('CLOUDFLARE_API_TOKEN・CLOUDFLARE_ACCOUNT_ID がありません')
const dryRun = process.argv.includes('--dry-run')

// 出す build に焼き込まれた deploy ID（void が build ごとに crypto.randomUUID() で作る）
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

// bulk delete は1回に1万件まで。消し損ねた key（unsuccessful_keys）は次の deploy で古い版として拾い直すので、ここでは数えるだけ
let failed = 0
for (let i = 0; i < stale.length; i += 10_000) {
  const { result } = await call<{ unsuccessful_keys?: string[] }>('/bulk/delete', { method: 'POST', body: JSON.stringify(stale.slice(i, i + 10_000)) })
  failed += result?.unsuccessful_keys?.length ?? 0
}
console.log(`古い版 ${stale.length - failed} 件を消した${failed ? `（${failed} 件は消せず、次の deploy で消す）` : ''}`)
