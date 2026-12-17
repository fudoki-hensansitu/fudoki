import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const USAGE = `使い方（fnox exec の下で動かす。bun run --cwd apps/web preview:access ... が包む）:
  preview:access <PR番号|URL> curl [curl の引数...]   service token の header を付けて curl する
  preview:access <PR番号|URL> cookie [--page <id>]     Orca 内蔵ブラウザの tab に CF_Authorization を入れて開く（--page が無ければ tab を作る）`

const [target, mode, ...rest] = process.argv.slice(2)
if (!target || (mode !== 'curl' && mode !== 'cookie')) {
  console.error(USAGE)
  process.exit(2)
}
const id = process.env.CF_ACCESS_CLIENT_ID
const secret = process.env.CF_ACCESS_CLIENT_SECRET
if (!id || !secret) throw new Error('CF_ACCESS_CLIENT_ID・CF_ACCESS_CLIENT_SECRET が無い。fnox exec --if-missing error -- の下で動かす')

const url = new URL(/^\d+$/.test(target) ? `https://pr-${target}.fudoki.dev/` : target)
if (url.protocol !== 'https:' || !/^pr-\d+\.fudoki\.dev$/.test(url.hostname)) throw new Error(`${url.origin} は https の preview ではない。token を preview 以外へ送らない`)

const run = (cmd: string[], opts: { quiet?: boolean } = {}) => {
  const res = Bun.spawnSync(cmd, { stdout: opts.quiet ? 'pipe' : 'inherit', stderr: 'inherit' })
  if (res.exitCode !== 0) throw new Error(`${cmd[0]} ${cmd[1] ?? ''} が終了コード ${res.exitCode} で失敗`)
  return res.stdout?.toString() ?? ''
}

if (mode === 'curl') {
  const dir = mkdtempSync(join(tmpdir(), 'preview-access-'))
  let code: number | null
  try {
    const headers = join(dir, 'headers')
    writeFileSync(headers, `CF-Access-Client-Id: ${id}\nCF-Access-Client-Secret: ${secret}\n`, { mode: 0o600 })
    code = Bun.spawnSync(['curl', '-H', `@${headers}`, ...rest, url.href], { stdout: 'inherit', stderr: 'inherit' }).exitCode
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  process.exit(code ?? 1)
}

const res = await fetch(url, { headers: { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret }, redirect: 'manual' })
const cookie = res.headers.getSetCookie().find((c) => c.startsWith('CF_Authorization='))
const jwt = cookie?.split(';')[0]?.slice('CF_Authorization='.length)
if (res.status !== 200 || !jwt) throw new Error(`service token で ${url.host} に入れなかった（${res.status}）。Access の policy を bun run --cwd apps/web access で確かめる`)
const exp = (JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString()) as { exp: number }).exp

const pageFlag = rest.indexOf('--page')
const page = pageFlag >= 0 ? rest[pageFlag + 1] : JSON.parse(run(['orca', 'tab', 'create', '--url', 'about:blank', '--json'], { quiet: true })).result.browserPageId
if (!page) throw new Error('--page の値が無い')
run(['orca', 'cookie', 'set', '--page', page, '--name', 'CF_Authorization', '--value', jwt, '--domain', url.hostname, '--path', '/', '--secure', '--httpOnly', '--sameSite', 'None', '--expires', String(exp)], { quiet: true })
run(['orca', 'goto', '--page', page, '--url', url.href], { quiet: true })
console.log(`page ${page} で ${url.href} を開いた（cookie は ${new Date(exp * 1000).toISOString()} まで）`)
