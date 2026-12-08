export async function paperCanvas(el: HTMLElement, { scale, shade = true, skip, height }: { scale?: number; shade?: boolean; skip?: string; height?: number } = {}): Promise<HTMLCanvasElement> {
  const full = el.getBoundingClientRect()
  const box = height === undefined ? full : { left: full.left, top: full.top, width: full.width, height: Math.min(height, full.height) }
  const dpr = scale ?? Math.min(window.devicePixelRatio || 1, 2)
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(box.width * dpr)
  canvas.height = Math.ceil(box.height * dpr)
  const g = canvas.getContext('2d')!
  g.scale(dpr, dpr)
  const page = getComputedStyle(el)
  g.fillStyle = page.backgroundColor
  g.fillRect(0, 0, box.width, box.height)
  if (shade) {
    const fade = g.createLinearGradient(0, 0, 0, 40)
    fade.addColorStop(0, 'black')
    fade.addColorStop(0.45, 'transparent')
    g.globalAlpha = 0.18
    g.fillStyle = fade
    g.fillRect(0, 0, box.width, 40)
    g.globalAlpha = 1
  }
  const line = (x0: number, y: number, x1: number, color: string, dash: number[]) => {
    g.save()
    g.strokeStyle = color
    g.lineWidth = 1
    g.setLineDash(dash)
    g.beginPath()
    g.moveTo(x0, y + 0.5)
    g.lineTo(x1, y + 0.5)
    g.stroke()
    g.restore()
  }
  const svgs: Promise<void>[] = []
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      const parent = node.parentElement
      if (!parent || !text.trim()) return
      const s = getComputedStyle(parent)
      g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
      g.fillStyle = s.color
      g.textBaseline = 'middle'
      if ('letterSpacing' in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px'
      const range = document.createRange()
      let i = 0
      for (const ch of text) {
        const at = i
        i += ch.length
        if (!ch.trim()) continue
        range.setStart(node, at)
        range.setEnd(node, i)
        const r = range.getBoundingClientRect()
        if (!r.width) continue
        g.fillText(ch, r.left - box.left, r.top - box.top + r.height / 2)
      }
      return
    }
    if (!(node instanceof Element)) return
    if (skip && node.matches(skip)) return
    const s = getComputedStyle(node)
    if (s.display === 'none' || s.visibility === 'hidden') return
    const r = node.getBoundingClientRect()
    const x = r.left - box.left
    const y = r.top - box.top
    if (node !== el && !/^(transparent|rgba\(.*,\s*0\))$/.test(s.backgroundColor)) {
      g.fillStyle = s.backgroundColor
      g.beginPath()
      g.roundRect(x, y, r.width, r.height, Math.min(parseFloat(s.borderTopLeftRadius) || 0, r.height / 2))
      g.fill()
    }
    if (s.borderTopStyle === 'dashed') line(x, y, x + r.width, s.borderTopColor, [3, 3])
    if (s.borderBottomStyle === 'dotted') line(x, y + r.height - 1, x + r.width, s.borderBottomColor, [1, 2])
    if (node instanceof SVGSVGElement) {
      const svg = node.cloneNode(true) as SVGSVGElement
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      svg.setAttribute('width', String(r.width))
      svg.setAttribute('height', String(r.height))
      svg.setAttribute('color', s.color)
      const img = new Image()
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.outerHTML)}`
      svgs.push(
        img
          .decode()
          .then(() => g.drawImage(img, x, y, r.width, r.height))
          .catch(() => {}),
      )
      return
    }
    node.childNodes.forEach(walk)
  }
  el.childNodes.forEach(walk)
  await Promise.all(svgs)
  return canvas
}
