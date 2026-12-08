import * as THREE from 'three'

const BACK = 0xf4f1ea
export const TURN_R = 16
const SHIFT = 20
const STEP = 6

function path(attach: number, turn: number) {
  const drop = Math.max(0, turn - attach)
  const arc = Math.PI * TURN_R
  return (s: number) => {
    if (s <= drop) return { v: attach + s, w: 0, dx: 0 }
    if (s <= drop + arc) {
      const t = (s - drop) / TURN_R
      const r = t / Math.PI
      return { v: turn + Math.sin(t) * TURN_R, w: -(1 - Math.cos(t)) * TURN_R, dx: SHIFT * r * r * (3 - 2 * r) }
    }
    return { v: turn - (s - drop - arc), w: -2 * TURN_R, dx: SHIFT }
  }
}

export type Sheet = { key: string; texture: HTMLCanvasElement; height: number }

type Mesh = { geo: THREE.BufferGeometry; map: THREE.CanvasTexture; front: THREE.MeshLambertMaterial; back: THREE.MeshLambertMaterial; group: THREE.Group; rows: number }

export function ribbon(canvas: HTMLCanvasElement, margin: number) {
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
  } catch {
    return null
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const scene = new THREE.Scene()
  scene.add(new THREE.AmbientLight(0xffffff, 0.47 * Math.PI))
  const sun = new THREE.DirectionalLight(0xffffff, 0.55 * Math.PI)
  sun.position.set(0, 0.25, 1)
  scene.add(sun)
  const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -4000, 4000)
  const meshes = new Map<string, Mesh>()
  let size = { w: 0, h: 0 }

  const sheet = (s: Sheet) => {
    let m = meshes.get(s.key)
    if (m) return m
    const rows = Math.max(2, Math.ceil(s.height / STEP))
    const geo = new THREE.BufferGeometry()
    const uv = new Float32Array((rows + 1) * 3 * 2)
    const index: number[] = []
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i < 3; i++) {
        uv[(j * 3 + i) * 2] = i / 2
        uv[(j * 3 + i) * 2 + 1] = 1 - j / rows
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < 2; i++) {
        const a = j * 3 + i
        const b = a + 3
        index.push(a, b, a + 1, a + 1, b, b + 1)
      }
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((rows + 1) * 3 * 3), 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    geo.setIndex(index)
    const map = new THREE.CanvasTexture(s.texture)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = renderer.capabilities.getMaxAnisotropy()
    const front = new THREE.MeshLambertMaterial({ map, side: THREE.FrontSide })
    const back = new THREE.MeshLambertMaterial({ color: BACK, side: THREE.BackSide })
    const group = new THREE.Group()
    group.add(new THREE.Mesh(geo, front), new THREE.Mesh(geo, back))
    scene.add(group)
    m = { geo, map, front, back, group, rows }
    meshes.set(s.key, m)
    return m
  }

  const drop = (k: string) => {
    const m = meshes.get(k)
    if (!m) return
    scene.remove(m.group)
    m.geo.dispose()
    m.map.dispose()
    m.front.dispose()
    m.back.dispose()
    meshes.delete(k)
  }

  const draw = (sheets: Sheet[], attach: number, turn: number, width: number, w: number, h: number) => {
    if (w !== size.w || h !== size.h) {
      size = { w, h }
      renderer.setSize(w, h, false)
      camera.left = 0
      camera.right = w
      camera.top = 0
      camera.bottom = -h
      camera.updateProjectionMatrix()
    }
    const keys = new Set(sheets.map((s) => s.key))
    for (const k of [...meshes.keys()]) if (!keys.has(k)) drop(k)
    const at = path(attach, turn)
    let s0 = 0
    for (const s of sheets) {
      const m = sheet(s)
      const pos = m.geo.attributes.position as THREE.BufferAttribute
      for (let j = 0; j <= m.rows; j++) {
        const p = at(s0 + (j / m.rows) * s.height)
        for (let i = 0; i < 3; i++) pos.setXYZ(j * 3 + i, margin + p.dx + (i / 2) * width, -p.v, p.w)
      }
      pos.needsUpdate = true
      m.geo.computeVertexNormals()
      m.geo.computeBoundingSphere()
      s0 += s.height
    }
    renderer.render(scene, camera)
  }

  const dispose = () => {
    for (const k of [...meshes.keys()]) drop(k)
    renderer.dispose()
  }
  return { draw, dispose }
}
