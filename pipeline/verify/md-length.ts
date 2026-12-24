import { $ } from 'bun'
import { join } from 'node:path'
import config from './md-length.json'

const MAX = 2000
const CODE_BLOCK = /^[ \t]*(`{3,}|~{3,})[^`\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![\s\S]))/gm

const { ignore }: { ignore: string[] } = config
const root = (await $`git rev-parse --show-toplevel`.cwd(import.meta.dir).text()).trim()
const listed = await $`git ls-files -z --cached --others --exclude-standard -- '*.md'`.cwd(root).text()
const ignored = ignore.map((pattern) => new Bun.Glob(pattern))

let count = 0
const errors: string[] = []
for (const path of listed.split('\0').filter(Boolean)) {
  const file = Bun.file(join(root, path))
  if (ignored.some((glob) => glob.match(path)) || !(await file.exists())) continue
  count++
  const length = [...(await file.text()).replace(CODE_BLOCK, '')].length
  if (length > MAX) errors.push(`${path}: ${length}字（上限 ${MAX}字、コードブロックを除く）。短くするか、ファイルを分ける`)
}

if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
console.log(`md ${count}本: すべて ${MAX}字以内`)
