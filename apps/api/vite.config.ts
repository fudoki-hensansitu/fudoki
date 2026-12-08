import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig, type Plugin } from 'vite'
import { parse } from 'yaml'

const yml = (): Plugin => ({
  name: 'fudoki-yml',
  transform(code, id) {
    if (!id.endsWith('.yml')) return null
    return { code: `export default ${JSON.stringify(parse(code))}`, map: null }
  },
})

export default defineConfig({
  plugins: [yml(), cloudflare({ inspectorPort: 9237 })],
  publicDir: false,
  server: { host: '127.0.0.1', port: 8787, strictPort: true },
})
