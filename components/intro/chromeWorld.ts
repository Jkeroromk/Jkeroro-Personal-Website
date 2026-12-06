/**
 * chromeWorld — 液态铬开场的「环境」层，让整屏都浸在液态金属里
 *
 * back（在内容后面）：
 * - 水银海：屏幕下部一片缓慢起伏的液态金属，一道道反光的波纹从地平线铺到眼前，中间有一条月光似的倒影
 * - 远处两团漂浮的铬团，在水银海里有倒影
 * - 半空中零散漂浮的小铬球，跟着鼠标有远近视差
 * front（在内容前面，不挡点击）：
 * - 两角各一团巨大的、失焦的铬团，慢慢蠕动，视差最强，做出镜头前景的纵深
 *
 * 和 introFx 一样只改 SVG 属性；掉帧时去掉前景失焦和高光滤镜。
 */

const NS = 'http://www.w3.org/2000/svg'
const rnd = (a: number, b: number) => a + Math.random() * (b - a)

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(NS, tag)
  for (const k in attrs) e.setAttribute(k, String(attrs[k]))
  parent?.appendChild(e)
  return e
}

const CHROME: [number, string][] = [
  [0, '#f6f6f4'], [0.14, '#8e8e94'], [0.26, '#1c1c20'], [0.36, '#e6e6ea'], [0.47, '#66666c'],
  [0.55, '#141418'], [0.66, '#cfd0d4'], [0.8, '#36363c'], [0.92, '#b4b5ba'], [1, '#f2f2f0'],
]
const GOO = '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11'

interface Blob { el: SVGCircleElement; a: number; w: number; d: number; r: number; ph: number }
interface Cluster { g: SVGGElement; fx: number; fy: number; size: number; depth: number; blobs: Blob[]; ph: number }
interface Ball { el: SVGCircleElement; fx: number; fy: number; r: number; depth: number; ph: number }

export interface ChromeWorld { start(): void; warp(): void; destroy(): void }

export function createChromeWorld(back: SVGSVGElement, front: SVGSVGElement): ChromeWorld {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  back.replaceChildren(); front.replaceChildren()
  let w = 0, h = 0, s = 1

  function defsFor(svg: SVGSVGElement, id: string, blur: number) {
    const defs = el('defs', {}, svg)
    // 反光带短一点、来回重复，这样每一团铬上都有完整的明暗变化
    const grad = el('linearGradient', { id: `${id}-c`, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0, x2: 1, y2: 1, spreadMethod: 'reflect' }, defs)
    for (const [o, c] of CHROME) el('stop', { offset: o, 'stop-color': c }, grad)
    const f = el('filter', { id: `${id}-goo`, x: '-30%', y: '-30%', width: '160%', height: '160%', 'color-interpolation-filters': 'sRGB' }, defs)
    el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 10, result: 'b' }, f)
    el('feColorMatrix', { in: 'b', values: GOO, result: 'goo' }, f)
    el('feGaussianBlur', { in: 'goo', stdDeviation: 4, result: 'bump' }, f)
    const sp = el('feSpecularLighting', { in: 'bump', surfaceScale: 6, specularConstant: 0.85, specularExponent: 22, 'lighting-color': '#fff', result: 'spec' }, f)
    el('fePointLight', { x: 0, y: -400, z: 500 }, sp)
    el('feComposite', { in: 'spec', in2: 'goo', operator: 'in', result: 'si' }, f)
    el('feComposite', { in: 'goo', in2: 'si', operator: 'arithmetic', k2: 1, k3: 0.7, result: 'lit' }, f)
    if (blur) el('feGaussianBlur', { in: 'lit', stdDeviation: blur }, f)
    const lite = el('filter', { id: `${id}-lite`, x: '-30%', y: '-30%', width: '160%', height: '160%' }, defs)
    el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 10, result: 'b' }, lite)
    el('feColorMatrix', { in: 'b', values: GOO }, lite)
    return { defs, grad }
  }

  const B = defsFor(back, 'jkw-b', 0)
  const F = defsFor(front, 'jkw-f', 7)

  // 铬球：径向渐变，左上一个高光点、底部一圈反光
  const ballGrad = el('radialGradient', { id: 'jkw-ball', cx: '38%', cy: '30%', r: '75%' }, B.defs)
  for (const [o, c] of [[0, '#ffffff'], [0.12, '#e8e8ec'], [0.38, '#6c6c72'], [0.62, '#141418'], [0.85, '#4a4a50'], [1, '#c9cacf']] as const) {
    el('stop', { offset: o, 'stop-color': c }, ballGrad)
  }

  // ---------- 水银海 ----------
  const seaGrad = el('linearGradient', { id: 'jkw-sea', x1: 0, y1: 0, x2: 0, y2: 1 }, B.defs)
  for (const [o, c, a] of [[0, '#5a5a60', 1], [0.06, '#131316', 1], [0.5, '#0c0c0e', 1], [1, '#18181b', 1]] as const) {
    el('stop', { offset: o, 'stop-color': c, 'stop-opacity': a }, seaGrad)
  }
  const glow = el('radialGradient', { id: 'jkw-glow', cx: '50%', cy: '0%', r: '50%' }, B.defs)
  el('stop', { offset: 0, 'stop-color': '#f4f4f2', 'stop-opacity': 0.22 }, glow)
  el('stop', { offset: 1, 'stop-color': '#f4f4f2', 'stop-opacity': 0 }, glow)

  const seaG = el('g', {}, back)
  const sea = el('path', { fill: 'url(#jkw-sea)' }, seaG)
  // 铬团在水银海里的一道倒影光（只在地平线以下）
  const streak = el('rect', { fill: 'url(#jkw-glow)' }, seaG)
  const ripples = Array.from({ length: 9 }, (_, i) => el('path', {
    fill: 'none', stroke: 'url(#jkw-b-c)', 'stroke-linecap': 'round', 'data-i': i,
  }, seaG))
  const rim = el('path', { fill: 'none', stroke: '#d9dadd', 'stroke-opacity': 0.55, 'stroke-width': 1 }, seaG)

  // ---------- 远处的铬团（带倒影） ----------
  function makeCluster(svg: SVGSVGElement, id: string, fx: number, fy: number, size: number, depth: number, n: number): Cluster {
    const g = el('g', { id, filter: `url(#${svg === back ? 'jkw-b' : 'jkw-f'}-goo)`, fill: `url(#${svg === back ? 'jkw-b' : 'jkw-f'}-c)` }, svg)
    const blobs = Array.from({ length: n }, (_, i) => ({
      el: el('circle', { r: 0 }, g),
      a: (i / n) * Math.PI * 2, w: rnd(0.15, 0.35) * (i % 2 ? 1 : -1), d: i === 0 ? 0 : rnd(0.35, 0.7), r: i === 0 ? 0.62 : rnd(0.28, 0.45), ph: rnd(0, 6),
    }))
    return { g, fx, fy, size, depth, blobs, ph: rnd(0, 6) }
  }
  const far = [
    makeCluster(back, 'jkw-far0', 0.13, -1, 46, 0.35, 4),
    makeCluster(back, 'jkw-far1', 0.87, -1, 60, 0.45, 5),
  ]
  const reflections = far.map(c => el('use', { href: `#${c.g.id}`, opacity: 0.22 }, seaG))

  // ---------- 半空中的小铬球 ----------
  const balls: Ball[] = [
    [0.08, 0.22, 9, 0.5], [0.2, 0.12, 5, 0.3], [0.27, 0.42, 14, 0.8], [0.12, 0.58, 6, 0.4],
    [0.78, 0.18, 7, 0.4], [0.92, 0.34, 16, 0.9], [0.72, 0.52, 5, 0.3], [0.86, 0.62, 10, 0.6], [0.5, 0.07, 4, 0.25],
  ].map(([fx, fy, r, depth]) => ({ el: el('circle', { fill: 'url(#jkw-ball)' }, back), fx, fy, r, depth, ph: rnd(0, 6) }))

  // ---------- 前景：两角巨大的失焦铬团 ----------
  const near = [
    makeCluster(front, 'jkw-near0', -0.02, 1.02, 210, 1.6, 5),
    makeCluster(front, 'jkw-near1', 1.06, -0.06, 170, 1.4, 5),
  ]

  let running = false, raf = 0, t0 = 0, lastT = 0, slow = 0, lite = false
  let warpAt: number | null = null
  const ptr = { x: 0, y: 0 }, sway = { x: 0, y: 0 }

  function resize() {
    w = window.innerWidth; h = window.innerHeight
    s = Math.max(0.55, Math.min(1.25, Math.min(w, h) / 820))
    for (const svg of [back, front]) svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
    for (const g of [B.grad, F.grad]) { g.setAttribute('x2', String(Math.round(240 * s))); g.setAttribute('y2', String(Math.round(300 * s))) }
  }

  function placeCluster(c: Cluster, cx: number, cy: number, t: number) {
    const R = c.size * s
    for (const b of c.blobs) {
      const a = b.a + t * b.w
      b.el.setAttribute('cx', (cx + Math.cos(a) * b.d * R).toFixed(1))
      b.el.setAttribute('cy', (cy + Math.sin(a) * b.d * R * 0.8).toFixed(1))
      b.el.setAttribute('r', (b.r * R * (0.9 + 0.1 * Math.sin(t * 1.3 + b.ph))).toFixed(1))
    }
  }

  function wave(y0: number, amp: number, k: number, sp: number, t: number, ph: number) {
    let d = ''
    const step = Math.max(14, w / 70)
    for (let x = -20; x <= w + 20; x += step) {
      const y = y0 + Math.sin(x * k + t * sp + ph) * amp + Math.sin(x * k * 2.7 - t * sp * 1.4 + ph) * amp * 0.4
      d += (d ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
    }
    return d
  }

  function frame(now: number) {
    if (!running) return
    raf = requestAnimationFrame(frame)
    if (!lite && lastT && now - lastT > 26 && ++slow > 40) {
      lite = true
      for (const c of [...far, ...near]) c.g.setAttribute('filter', `url(#${c.g.id.startsWith('jkw-near') ? 'jkw-f' : 'jkw-b'}-lite)`)
      near.forEach(c => c.g.setAttribute('opacity', '0.55'))
    }
    lastT = now
    const t = reduce ? 0 : (now - t0) / 1000
    const warp = warpAt == null ? 0 : Math.min(1, (now - warpAt) / 1100)
    sway.x += (ptr.x - sway.x) * 0.05
    sway.y += (ptr.y - sway.y) * 0.05

    const ang = Math.sin(t * 0.25) * 20 + sway.x * 20
    B.grad.setAttribute('gradientTransform', `rotate(${ang.toFixed(1)} ${w / 2} ${h / 2})`)
    F.grad.setAttribute('gradientTransform', `rotate(${(-ang).toFixed(1)} ${w / 2} ${h / 2})`)

    // 地平线：屏幕下部，跟着鼠标上下浮一点
    const hy = h * (w < 600 ? 0.8 : 0.78) - sway.y * 10 + warp * h * 0.3
    const seaTop = wave(hy, 2.5 * s, 0.011, 0.6, t, 0)
    sea.setAttribute('d', `${seaTop}L${w + 20} ${h + 20}L-20 ${h + 20}Z`)
    rim.setAttribute('d', seaTop)
    ripples.forEach((p, i) => {
      const d = (i + 1) / ripples.length
      const y = hy + (h - hy) * Math.pow(d, 1.7) + 2
      p.setAttribute('d', wave(y, (1.5 + d * 9) * s, 0.006 + (1 - d) * 0.01, 0.4 + d * 0.8, t, i * 1.3))
      p.setAttribute('stroke-width', (0.6 + d * 2.4).toFixed(2))
      p.setAttribute('stroke-opacity', (0.1 + d * 0.32).toFixed(2))
    })
    const sw = (150 + Math.sin(t * 0.8) * 10) * s
    streak.setAttribute('x', (w / 2 - sway.x * 20 - sw).toFixed(1))
    streak.setAttribute('y', hy.toFixed(1))
    streak.setAttribute('width', (sw * 2).toFixed(1))
    streak.setAttribute('height', Math.max(0, h - hy).toFixed(1))

    // 远处铬团 + 水里的倒影（窄屏上会挡到按钮，不画）
    const showFar = w >= 600
    far.forEach((c, i) => {
      c.g.style.display = reflections[i].style.display = showFar ? '' : 'none'
      if (!showFar) return
      const cx = w * c.fx - sway.x * 30 * c.depth
      const cy = hy - (70 + Math.sin(t * 0.7 + c.ph) * 10) * s
      placeCluster(c, cx, cy, t)
      reflections[i].setAttribute('transform', `translate(0 ${(2 * hy).toFixed(1)}) scale(1 -1)`)
    })

    // 漂浮的小铬球
    for (const b of balls) {
      const x = w * b.fx - sway.x * 50 * b.depth + (b.fx - 0.5) * warp * w
      const y = h * b.fy * (hy / h) + Math.sin(t * 0.8 + b.ph) * 8 * b.depth - sway.y * 30 * b.depth
      b.el.setAttribute('cx', x.toFixed(1))
      b.el.setAttribute('cy', y.toFixed(1))
      b.el.setAttribute('r', (b.r * s * (1 + warp)).toFixed(1))
    }

    // 前景失焦铬团
    near.forEach(c => {
      const out = 1 + warp * 0.8
      const cx = w * c.fx - sway.x * 70 * c.depth + Math.sin(t * 0.3 + c.ph) * 18 * s
      const cy = h * c.fy - sway.y * 50 * c.depth + Math.cos(t * 0.25 + c.ph) * 14 * s
      placeCluster(c, w / 2 + (cx - w / 2) * out, h / 2 + (cy - h / 2) * out, t)
    })

    if (reduce) running = false
  }

  const onPointer = (e: PointerEvent) => {
    ptr.x = (e.clientX / window.innerWidth) * 2 - 1
    ptr.y = (e.clientY / window.innerHeight) * 2 - 1
  }
  window.addEventListener('resize', resize)
  window.addEventListener('pointermove', onPointer, { passive: true })
  resize()

  return {
    start() {
      t0 = performance.now(); lastT = 0; slow = 0; warpAt = null
      if (!running) { running = true; raf = requestAnimationFrame(frame) }
    },
    warp() { warpAt = performance.now() },
    destroy() {
      running = false
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onPointer)
    },
  }
}
