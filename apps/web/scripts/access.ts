import { resolve } from 'node:path'
import declared from '../access/previews.json'

type Rule = Record<string, Record<string, string>>
type Policy = { id?: string; name: string; reusable?: boolean; decision: string; include: Rule[]; exclude?: Rule[]; require?: Rule[] }
type Token = { id: string; name: string; client_id: string; client_secret?: string; expires_at: string; enabled: boolean }
type App = Record<string, unknown> & { id: string; policies: (Policy & { precedence: number })[] }

const ROOT = resolve(import.meta.dir, '../../..')
const APP_FIELDS = ['name', 'type', 'destinations', 'allowed_idps', 'auto_redirect_to_identity', 'session_duration', 'http_only_cookie_attribute'] as const
const READONLY = new Set(['id', 'uid', 'aud', 'created_at', 'updated_at', 'policies'])
const RENEW_DAYS = 30
const apply = process.argv.includes('--apply')

const cf = <T>(args: string[], body?: unknown): T => {
  const res = Bun.spawnSync(['cf', '-q', ...args, ...(body === undefined ? [] : ['--body', JSON.stringify(body)])], { stdout: 'pipe', stderr: 'pipe' })
  if (res.exitCode !== 0) throw new Error(`cf ${args.slice(0, 4).join(' ')} が失敗: ${res.stderr.toString().trim() || res.stdout.toString().trim()}`)
  const out = res.stdout.toString().trim()
  return (out ? JSON.parse(out) : undefined) as T
}

const fnoxSet = (key: string, value: string) => {
  if (!value) throw new Error(`${key} の値が空`)
  const res = Bun.spawnSync(['fnox', 'set', key, '--provider', 'age'], { cwd: ROOT, stdin: new Blob([value]), stdout: 'ignore', stderr: 'pipe' })
  if (res.exitCode !== 0) throw new Error(`fnox set ${key} が失敗: ${res.stderr.toString().trim()}`)
}

const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canonical(x)])) : v
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

const diffs: string[] = []
const tokens = new Map(cf<Token[]>(['zero-trust', 'access', 'service-tokens', 'list']).map((t) => [t.name, t]))

for (const want of declared.service_tokens) {
  const cur = tokens.get(want.name)
  if (!cur) {
    diffs.push(`service token ${want.name} が無い`)
    if (!apply) continue
    const created = cf<Token>(['zero-trust', 'access', 'service-tokens', 'create'], { name: want.name, duration: want.duration })
    fnoxSet(want.fnox.client_id, created.client_id)
    fnoxSet(want.fnox.client_secret, created.client_secret ?? '')
    tokens.set(want.name, created)
    console.log(`service token ${want.name} を作り、${want.fnox.client_id}・${want.fnox.client_secret} を fnox.toml に入れた（期限 ${created.expires_at}）`)
    continue
  }
  const days = (Date.parse(cur.expires_at) - Date.now()) / 86_400_000
  if (!cur.enabled) {
    diffs.push(`service token ${want.name} が無効になっている`)
    if (apply) {
      try {
        cf(['zero-trust', 'access', 'service-tokens', 'update', cur.id], { name: cur.name, enabled: true })
      } catch (e) {
        throw new Error(`service token ${want.name} を有効にできない。漏洩で無効になった token は消して --apply で作り直す: ${(e as Error).message}`)
      }
      console.log(`service token ${want.name} を有効にした`)
    }
  }
  if (days < RENEW_DAYS) {
    diffs.push(`service token ${want.name} の期限が近い（${cur.expires_at}）`)
    if (apply) {
      const refreshed = cf<Token>(['zero-trust', 'access', 'service-tokens', 'refresh', cur.id])
      console.log(`service token ${want.name} の期限を ${refreshed.expires_at} に延ばした`)
    }
  }
}

const resolveRule = (rule: Rule): Rule => {
  const name = rule.service_token?.name
  if (!name) return rule
  const token = tokens.get(name)
  if (!token) throw new Error(`service token ${name} が無い（--apply で作る）`)
  return { service_token: { token_id: token.id } }
}
const rules = (p: Policy) => ({ decision: p.decision, include: p.include.map(resolveRule), exclude: (p.exclude ?? []).map(resolveRule), require: (p.require ?? []).map(resolveRule) })

const current = cf<App>(['zero-trust', 'access', 'applications', 'get', declared.id])
for (const k of APP_FIELDS) if (!same(current[k], declared[k])) diffs.push(`${k}: ${JSON.stringify(current[k])} → ${JSON.stringify(declared[k])}`)

const curPolicies = [...current.policies].sort((a, b) => a.precedence - b.precedence)
const wantPolicies = declared.policies as Policy[]
if (!same(curPolicies.map((p) => p.name), wantPolicies.map((p) => p.name))) diffs.push(`policy の並び: ${curPolicies.map((p) => p.name).join(', ')} → ${wantPolicies.map((p) => p.name).join(', ')}`)
let sharedDiffers = false
for (const want of wantPolicies) {
  const cur = curPolicies.find((p) => (want.id ? p.id === want.id : p.name === want.name && !p.reusable))
  if (!cur) {
    if (want.reusable) throw new Error(`共有の policy ${want.name}（${want.id}）が app に付いていない。共有の policy はこのスクリプトでは付け外ししない`)
    continue
  }
  if (!same(rules(cur), rules(want))) {
    diffs.push(`policy ${want.name} の条件が違う`)
    if (want.reusable) sharedDiffers = true
  }
}

if (diffs.length === 0) {
  console.log(`Access app「${declared.name}」は access/previews.json と同じ`)
  process.exit(0)
}
console.log(diffs.join('\n'))
if (!apply) process.exit(1)
if (sharedDiffers) throw new Error('共有の policy の条件が宣言と違う。platform も使うので、このスクリプトでは書き換えない')

const body: Record<string, unknown> = Object.fromEntries(Object.entries(current).filter(([k]) => !READONLY.has(k)))
for (const k of APP_FIELDS) body[k] = declared[k]
body.policies = wantPolicies.map((want, i) => {
  const precedence = i + 1
  if (want.reusable) return { id: want.id, precedence }
  const cur = curPolicies.find((p) => p.name === want.name && !p.reusable)
  return { ...(cur ? { id: cur.id } : {}), name: want.name, ...rules(want), precedence }
})
cf(['zero-trust', 'access', 'applications', 'update', declared.id], body)
console.log(`Access app「${declared.name}」を access/previews.json に合わせた`)
