import { createApp, openApiDocument } from './src/app'

const out = process.argv[2]
if (!out) throw new Error('usage: bun openapi.ts <output.json>')
await Bun.write(out, `${JSON.stringify(openApiDocument(createApp()), null, 2)}\n`)
