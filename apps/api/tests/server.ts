import { fixture } from './fixture'

// 出典の PDF の中継の e2e（origin-pdf-api.e2e.ts）が叩く、試験の Worker・D1・Durable Object と自治体の HTTP サーバー
const f = await fixture()
const server = Bun.serve({
  hostname: '127.0.0.1',
  idleTimeout: 30,
  port: Number(process.env.PORT ?? 4317),
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (path === '/__stats') return Response.json(Object.fromEntries(f.hits))
    if (path === '/__reset') await f.reset()
    const response = await f.mf.dispatchFetch(req.url, {
      method: req.method,
      headers: req.headers,
      ...(req.method !== 'GET' && req.method !== 'HEAD'
        ? { body: await req.text() }
        : {}),
    })
    return new Response(await response.arrayBuffer(), {
      status: response.status,
      headers: Object.fromEntries(response.headers),
    })
  },
})
console.log(`PDF QA host: ${server.url}`)
async function stop() {
  server.stop(true)
  await f.dispose()
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
