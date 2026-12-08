import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [cloudflare({ inspectorPort: 9235 })],
  publicDir: 'dist',
  build: { outDir: '.build' },
  server: { host: '127.0.0.1', port: 5175, strictPort: true },
})
