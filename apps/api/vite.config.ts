import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig, type Plugin } from 'vite'
import { parse } from 'yaml'

/** dbt の yml（D1 の表の契約、ADR 0058）を build のときに読む。bun（試験）は yml を自分で import できるので、Worker の build だけに要る */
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
