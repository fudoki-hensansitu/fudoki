import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'

test('api/src の本番コードに while・do・for (;...) が無い', () => {
  const dir = new URL('.', import.meta.url).pathname
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter(
    (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.generated.ts') && f !== 'testing.ts' && !f.startsWith('gen/')
  )
  expect(files).toContain('shared/repository/search.ts')
  for (const f of files) {
    const code = readFileSync(dir + f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(code, f).not.toMatch(/\bwhile\s*\(/)
    expect(code, f).not.toMatch(/\bdo\s*\{/)
    expect(code, f).not.toMatch(/\bfor\s*\(\s*;/)
  }
})
