import { $ } from 'bun'
import { join } from 'node:path'
import config from './md-length.json'

const MAX = 2000
const CODE_BLOCK = /^[ \t]*(`{3,}|~{3,})[^`\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![\s\S]))/gm

const { ignore, limits }: { ignore: string[]; limits: Record<string, number> } = config
const root = (await $`git rev-parse --show-toplevel`.cwd(import.meta.dir).text()).trim()
const listed = await $`git ls-files -z --cached --others --exclude-standard -- '*.md'`.cwd(root).text()
const ignored = ignore.map((pattern) => new Bun.Glob(pattern))

const lengths = new Map<string, number>()
for (const path of listed.split('\0').filter(Boolean)) {
  const file = Bun.file(join(root, path))
  if (ignored.some((glob) => glob.match(path)) || !(await file.exists())) continue
  lengths.set(path, [...(await file.text()).replace(CODE_BLOCK, '')].length)
}

const errors = [...lengths].flatMap(([path, length]) => {
  const limit = limits[path] ?? MAX
  return length > limit ? [`${path}: ${length}字（上限 ${limit}字、コードブロックを除く）。短くするか、ファイルを分ける`] : []
})
for (const path of Object.keys(limits))
  if ((lengths.get(path) ?? 0) <= MAX) errors.push(`${path}: ${MAX}字以内か、ファイルが無い。md-length.json の limits から外す`)

if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
console.log(`md ${lengths.size}本: 超過なし（limits に載せた ${Object.keys(limits).length}本を含む）`)
