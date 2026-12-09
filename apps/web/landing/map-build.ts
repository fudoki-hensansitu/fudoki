import { readFileSync } from 'node:fs'

type Pt = [number, number]
type Ring = Pt[]

const JAPAN_URL = 'https://raw.githubusercontent.com/dataofjapan/land/master/japan.topojson'
const JAPAN_SHA256 = 'eca320674e2a5aa6bffe641bb4cd67a18f6a816b340a7e0aec29a784b6386753'

const OKINAWA = '47'
const OKINAWA_SHIFT: Pt = [11.5, 5]
const ZOOM_W = 190
const ZOOM_GAP: Pt = [46, 36]
const JAPAN_SCALE = 34
const JAPAN_TOLERANCE = 0.03
const JAPAN_MIN_AREA = 0.004
const TOKYO_SCALE = 420
const TOKYO_TOLERANCE = 0.0012

const area = (r: Ring) => Math.abs(r.reduce((a, [x, y], i) => { const [nx, ny] = r[(i + 1) % r.length]!; return a + x * ny - nx * y }, 0) / 2)

function rdp(points: Ring, eps: number): Ring {
  if (points.length < 4) return points
  const keep = new Array<boolean>(points.length).fill(false)
  keep[0] = keep[points.length - 1] = true
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [i0, i1] = stack.pop()!
    const [ax, ay] = points[i0]!
    const [bx, by] = points[i1]!
    const dx = bx - ax
    const dy = by - ay
    const len = dx * dx + dy * dy
    let dmax = -1
    let idx = -1
    for (let i = i0 + 1; i < i1; i++) {
      const [x, y] = points[i]!
      const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0
      const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy))
      if (d > dmax) (dmax = d), (idx = i)
    }
    if (dmax > eps) {
      keep[idx] = true
      stack.push([i0, idx], [idx, i1])
    }
  }
  return points.filter((_, i) => keep[i])
}

function project(lat0: number, scale: number, lon0: number, latTop: number) {
  const k = Math.cos((lat0 * Math.PI) / 180)
  return ([lon, lat]: Pt): Pt => [(lon - lon0) * k * scale, (latTop - lat) * scale]
}

function toPath(rings: Ring[], proj: (p: Pt) => Pt) {
  return rings
    .map((r) => {
      const pts = r.map(proj).map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`)
      return `M${pts.join('L')}Z`
    })
    .join('')
}

function bounds(rings: Ring[]) {
  const xs = rings.flat().map((p) => p[0])
  const ys = rings.flat().map((p) => p[1])
  return { minLon: Math.min(...xs), maxLon: Math.max(...xs), minLat: Math.min(...ys), maxLat: Math.max(...ys) }
}

type Topo = {
  transform: { scale: Pt; translate: Pt }
  arcs: Pt[][]
  objects: { japan: { geometries: { type: 'Polygon' | 'MultiPolygon'; arcs: number[][] | number[][][]; properties: { id: number; nam_ja: string } }[] } }
}

async function japan(tokyoBounds: ReturnType<typeof bounds>, tokyoAspect: number) {
  const res = await fetch(JAPAN_URL)
  if (!res.ok) throw new Error(`${JAPAN_URL} ${res.status}`)
  const buf = new Uint8Array(await res.arrayBuffer())
  const sha = new Bun.CryptoHasher('sha256').update(buf).digest('hex')
  if (sha !== JAPAN_SHA256) throw new Error(`${JAPAN_URL} sha256 ${sha}`)
  const topo = JSON.parse(new TextDecoder().decode(buf)) as Topo
  const [sx, sy] = topo.transform.scale
  const [tx, ty] = topo.transform.translate
  const arcs = topo.arcs.map((arc) => {
    let x = 0
    let y = 0
    return arc.map(([dx, dy]): Pt => ((x += dx), (y += dy), [x * sx + tx, y * sy + ty]))
  })
  const arc = (i: number) => (i < 0 ? [...arcs[~i]!].reverse() : arcs[i]!)
  const ring = (ids: number[]): Ring => ids.flatMap((i, n) => (n === 0 ? arc(i) : arc(i).slice(1)))
  const prefs = topo.objects.japan.geometries.map((g) => {
    const polys = g.type === 'Polygon' ? [g.arcs as number[][]] : (g.arcs as number[][][])
    const code = String(g.properties.id).padStart(2, '0')
    const rings = polys
      .map((p) => ring(p[0]!))
      .filter((r) => area(r) >= JAPAN_MIN_AREA)
      .filter((r) => (code === OKINAWA ? bounds([r]).minLon > 126.5 : bounds([r]).minLat > 29))
      .map((r): Ring => (code === OKINAWA ? r.map(([x, y]) => [x + OKINAWA_SHIFT[0], y + OKINAWA_SHIFT[1]]) : r))
      .map((r) => rdp(r, JAPAN_TOLERANCE))
    return { code, name: g.properties.nam_ja, rings }
  })
  const b = bounds(prefs.flatMap((p) => p.rings))
  const proj = project(36, JAPAN_SCALE, b.minLon, b.maxLat)
  const [w, h] = proj([b.maxLon, b.minLat])
  const okinawa = bounds(prefs.find((p) => p.code === OKINAWA)!.rings)
  const [ox, oy] = proj([okinawa.minLon - 0.3, okinawa.maxLat + 0.3])
  const [ox2, oy2] = proj([okinawa.maxLon + 0.3, okinawa.minLat - 0.3])
  const [fx, fy] = proj([tokyoBounds.minLon, tokyoBounds.maxLat])
  const [fx2, fy2] = proj([tokyoBounds.maxLon, tokyoBounds.minLat])
  const zoom = [Math.round(fx2 + ZOOM_GAP[0]), Math.round(fy2 + ZOOM_GAP[1]), ZOOM_W, Math.round(ZOOM_W * tokyoAspect)]
  return {
    width: Math.ceil(Math.max(w, zoom[0]! + zoom[2]! + 2)),
    height: Math.ceil(Math.max(h, zoom[1]! + zoom[3]! + 2)),
    focus: [+fx.toFixed(1), +fy.toFixed(1), +(fx2 - fx).toFixed(1), +(fy2 - fy).toFixed(1)],
    zoom,
    inset: [Math.round(ox), Math.round(oy), Math.round(ox2 - ox), Math.round(oy2 - oy)],
    prefectures: prefs.map((p) => ({ code: p.code, name: p.name, d: toPath(p.rings, proj) })),
  }
}

type Feature = { properties: { code: string; name: string; island: boolean }; geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: Ring[] | Ring[][] } }

function tokyo() {
  const geo = JSON.parse(readFileSync(new URL('../map/tokyo.geojson', import.meta.url), 'utf8')) as { features: Feature[] }
  const munis = geo.features
    .filter((f) => !f.properties.island)
    .map((f) => {
      const polys = f.geometry.type === 'MultiPolygon' ? (f.geometry.coordinates as Ring[][]) : [f.geometry.coordinates as Ring[]]
      return { code: f.properties.code, name: f.properties.name, rings: polys.map((p) => rdp(p[0]!, TOKYO_TOLERANCE)).filter((r) => r.length > 3) }
    })
  const b = bounds(munis.flatMap((m) => m.rings))
  const proj = project(35.7, TOKYO_SCALE, b.minLon, b.maxLat)
  const [w, h] = proj([b.maxLon, b.minLat])
  return {
    bounds: b,
    width: Math.ceil(w),
    height: Math.ceil(h),
    municipalities: munis.map((m) => ({ code: m.code, name: m.name, d: toPath(m.rings, proj) })),
    islands: geo.features.filter((f) => f.properties.island).map((f) => ({ code: f.properties.code, name: f.properties.name })),
  }
}

const { bounds: tokyoBounds, ...tokyoMap } = tokyo()
const japanMap = await japan(tokyoBounds, tokyoMap.height / tokyoMap.width)
const out = `export const JAPAN_MAP = ${JSON.stringify(japanMap)} as const
export const TOKYO_MAP = ${JSON.stringify(tokyoMap)} as const
`
await Bun.write(new URL('./map.generated.ts', import.meta.url), out)
console.log(`landing/map.generated.ts ${Math.round(out.length / 1024)} KiB`)
