import { readFile, writeFile } from 'node:fs/promises'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import { OG_FONT, ogChars } from '../server/og'
import { homeOgSvg, siteOgSvg } from '../server/og-site'

await initWasm(await readFile(require.resolve('@resvg/resvg-wasm/index_bg.wasm')))
for (const [name, svg] of [['og.png', siteOgSvg()], ['og-home.png', homeOgSvg()]] as const) {
  const css = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(OG_FONT)}:wght@500&text=${encodeURIComponent(ogChars(svg))}`, { headers: { 'User-Agent': 'fudoki-og' } })
  const url = (await css.text()).match(/src:\s*url\(([^)]+)\)\s*format\('truetype'\)/)?.[1]
  if (!url) throw new Error('Google Fonts の CSS に truetype の url がありません')
  const font = new Uint8Array(await (await fetch(url)).arrayBuffer())
  const png = new Resvg(svg, { font: { fontBuffers: [font], defaultFontFamily: OG_FONT, loadSystemFonts: false } }).render().asPng()
  await writeFile(new URL(`../public/${name}`, import.meta.url), png)
  console.log(`public/${name}（${png.length} bytes）`)
}
