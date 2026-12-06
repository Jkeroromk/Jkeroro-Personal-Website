/**
 * introFx — 开场的液态铬层
 *
 * 头像嵌在一团会流动的液态金属里：
 * - 一圈铬环包着头像，几团小液滴沿着环慢慢游走，把环的边缘顶得鼓鼓囊囊
 * - 环的底部不停地长出水滴，拉长、断开、掉进下面的一汪铬池
 * - 加载进度 = 铬池的大小：每完成一项（bgm / photo / muse），就有一颗大水滴落下，铬池变宽一截
 * - 进门时由 CSS 把整团铬放大淡出
 *
 * 实现：一张 SVG。所有液滴都是普通的 circle / ellipse，外面套一个「融球」滤镜
 * （高斯模糊 + alpha 阈值），相邻的圆就会像液体一样粘在一起；
 * 再用 feSpecularLighting 在融合后的形状上打一道高光，做出金属的立体感。
 * 所有形状共用一条 userSpaceOnUse 的渐变，所以看起来是同一块反光的金属。
 *
 * 另外：一圈斜着的细铬轨道环，几颗铬球沿着它绕铬团转（转到前面挡住铬团，转到后面被挡住）；
 * 铬环受光的地方会闪星芒；水滴落进铬池时荡开一圈涟漪。整屏的环境（水银海、远近铬团）在 chromeWorld.ts。
 *
 * 性能：
 * - 每帧只改十几个 SVG 属性，不重建 DOM
 * - 连续一秒多掉帧 → 去掉高光那一步，只保留融球
 * - prefers-reduced-motion：画一帧静止的样子就停
 */

import { createChromeWorld, type ChromeWorld } from './chromeWorld'

export type RingKey = 'bgm' | 'photo' | 'muse'

export interface IntroFx {
  start(): void
  lock(key: RingKey, offset?: number): void
  warp(): void
  destroy(): void
}

const NS = 'http://www.w3.org/2000/svg'
const CX = 200, CY = 180   // 头像中心（viewBox 坐标，viewBox 是 400 × 430）
const RIM = 102            // 铬环外半径；头像半径 72，见 CSS
const POOL_Y = 402
const G = 900              // 重力，单位 viewBox/s²

interface Sat { a: number; w: number; r: number; R: number; f: number; ph: number; el: SVGCircleElement }
interface Drip {
  el: SVGEllipseElement; neck: SVGCircleElement
  x: number; y: number; ax: number; ay: number
  r: number; born: number; grow: number; vy: number; falling: boolean; big: boolean; counts: boolean
}
interface Splash { el: SVGCircleElement; x: number; y: number; vx: number; vy: number; r: number }

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const ease = (x: number) => 1 - Math.pow(1 - Math.min(Math.max(x, 0), 1), 3)

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(NS, tag)
  for (const k in attrs) e.setAttribute(k, String(attrs[k]))
  parent?.appendChild(e)
  return e
}

export function createIntroFx(svg: SVGSVGElement, back?: SVGSVGElement | null, front?: SVGSVGElement | null): IntroFx {
  const world: ChromeWorld | null = back && front ? createChromeWorld(back, front) : null
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  svg.replaceChildren()

  // ---------- defs：渐变 + 两个滤镜（完整版 / 精简版） ----------
  const defs = el('defs', {}, svg)
  const grad = el('linearGradient', { id: 'jk-chrome', gradientUnits: 'userSpaceOnUse', x1: 60, y1: 40, x2: 340, y2: 470 }, defs)
  const stops: [number, string][] = [
    [0, '#f6f6f4'], [0.16, '#9a9aa0'], [0.27, '#202024'], [0.36, '#ececef'], [0.46, '#6e6e74'],
    [0.53, '#16161a'], [0.64, '#d4d5d9'], [0.78, '#3c3c42'], [0.9, '#b9babf'], [1, '#f4f4f2'],
  ]
  for (const [o, c] of stops) el('stop', { offset: o, 'stop-color': c }, grad)

  const goo = '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11'
  const full = el('filter', { id: 'jk-goo', x: '-20%', y: '-20%', width: '140%', height: '140%', 'color-interpolation-filters': 'sRGB' }, defs)
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 9, result: 'b' }, full)
  el('feColorMatrix', { in: 'b', values: goo, result: 'goo' }, full)
  el('feGaussianBlur', { in: 'goo', stdDeviation: 3.5, result: 'bump' }, full)
  const spec = el('feSpecularLighting', {
    in: 'bump', surfaceScale: 5, specularConstant: 0.9, specularExponent: 24, 'lighting-color': '#ffffff', result: 'spec',
  }, full)
  const light = el('fePointLight', { x: 120, y: -60, z: 260 }, spec)
  el('feComposite', { in: 'spec', in2: 'goo', operator: 'in', result: 'specIn' }, full)
  el('feComposite', { in: 'goo', in2: 'specIn', operator: 'arithmetic', k1: 0, k2: 1, k3: 0.75, k4: 0 }, full)

  const lite = el('filter', { id: 'jk-goo-lite', x: '-20%', y: '-20%', width: '140%', height: '140%' }, defs)
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 9, result: 'b' }, lite)
  el('feColorMatrix', { in: 'b', values: goo }, lite)

  const ball = el('radialGradient', { id: 'jk-ball', cx: '38%', cy: '30%', r: '75%' }, defs)
  for (const [o, c] of [[0, '#ffffff'], [0.12, '#e8e8ec'], [0.38, '#6c6c72'], [0.62, '#141418'], [0.85, '#4a4a50'], [1, '#c9cacf']] as const) {
    el('stop', { offset: o, 'stop-color': c }, ball)
  }

  // 后面一层（被铬团挡住的轨道半圈和铬球）→ 铬团 → 前面一层
  const backG = el('g', {}, svg)
  const g = el('g', { filter: 'url(#jk-goo)', fill: 'url(#jk-chrome)' }, svg)
  const frontG = el('g', {}, svg)

  // ---------- 轨道环 ----------
  const OX = CX, OY = CY + 8, ORX = 182, ORY = 42, OROT = -14
  const cr = Math.cos(OROT * Math.PI / 180), sr = Math.sin(OROT * Math.PI / 180)
  const orbitPt = (a: number) => {
    const x = Math.cos(a) * ORX, y = Math.sin(a) * ORY
    return [OX + x * cr - y * sr, OY + x * sr + y * cr] as const
  }
  const arc = (a0: number, a1: number) => {
    const [x0, y0] = orbitPt(a0), [x1, y1] = orbitPt(a1)
    return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${ORX} ${ORY} ${OROT} 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`
  }
  const ringStyle = { fill: 'none', stroke: 'url(#jk-chrome)', 'stroke-width': 2.2, 'stroke-linecap': 'round' }
  el('path', { ...ringStyle, d: arc(Math.PI, Math.PI * 2), opacity: 0.55 }, backG)
  el('path', { ...ringStyle, d: arc(0, Math.PI), opacity: 0.9 }, frontG)
  const riders = [
    { a: 0.3, r: 13, sp: 0.42 },
    { a: 2.4, r: 8, sp: 0.42 },
    { a: 4.3, r: 10.5, sp: 0.42 },
  ].map(o => ({ ...o, el: el('circle', { fill: 'url(#jk-ball)', r: o.r }, frontG) }))

  // ---------- 星芒：铬环受光处一闪一闪 ----------
  const STAR = 'M0 -1L.16 -.16L1 0L.16 .16L0 1L-.16 .16L-1 0L-.16 -.16Z'
  const stars = [
    { a: -2.25, d: RIM - 4, ph: 0, sz: 11 },
    { a: -1.35, d: RIM + 2, ph: 2.1, sz: 8 },
    { a: 2.75, d: RIM - 2, ph: 4.0, sz: 7 },
  ].map(o => ({ ...o, el: el('path', { d: STAR, fill: '#fff' }, frontG) }))

  // 铬池涟漪
  let rings: { el: SVGEllipseElement; x: number; born: number; big: boolean }[] = []

  // ---------- 形状 ----------
  const core = el('circle', { cx: CX, cy: CY, r: RIM }, g)
  const pool = el('ellipse', { cx: CX, cy: POOL_Y, rx: 0, ry: 0 }, g)
  const poolBump = el('circle', { cx: CX, cy: POOL_Y, r: 0 }, g)
  const sats: Sat[] = Array.from({ length: 7 }, (_, i) => ({
    a: (i / 7) * Math.PI * 2 + rnd(-0.3, 0.3),
    w: rnd(0.12, 0.3) * (i % 2 ? 1 : -1),
    r: rnd(18, 30),
    R: RIM - rnd(2, 8),
    f: rnd(0.4, 0.9),
    ph: rnd(0, 6.28),
    el: el('circle', { cx: CX, cy: CY, r: 0 }, g),
  }))
  // 一颗会脱离铬环、在旁边漂一会儿再被吸回去的小液滴
  const floater = el('circle', { cx: CX, cy: CY, r: 11 }, g)
  // 环底下常挂着的一道「熔化」垂坠，水滴从这里滴下去
  const hang = [
    el('circle', { cx: CX + 8, cy: CY + RIM + 4, r: 22 }, g),
    el('ellipse', { cx: CX + 10, cy: CY + RIM + 30, rx: 13, ry: 20 }, g),
  ]

  let drips: Drip[] = []
  let splashes: Splash[] = []
  let progress = 0, poolTarget = 0
  let shine = 0
  let pending: { at: number; counts: boolean }[] = []
  let locked = new Set<RingKey>()
  let nextDrip = 0
  let poolBumpAt = 0, poolBumpR = 0
  let running = false, raf = 0, t0 = 0, lastT = 0, slow = 0, isLite = false
  let stopTimer: ReturnType<typeof setTimeout> | null = null
  const ptr = { x: 0, y: 0 }, sway = { x: 0, y: 0 }

  function spawnDrip(now: number, big: boolean, counts: boolean) {
    // 在环的下半部、靠近正下方的位置长出来
    // 大水滴和大部分小水滴从垂坠的尖上滴；偶尔从环底别处长出来
    const fromTip = big || Math.random() < 0.6
    const a = Math.PI / 2 + rnd(-0.6, 0.6)
    const ax = fromTip ? CX + 10 : CX + Math.cos(a) * (RIM - 6)
    const ay = fromTip ? CY + RIM + 40 : CY + Math.sin(a) * (RIM - 6)
    drips.push({
      el: el('ellipse', { cx: ax, cy: ay, rx: 0, ry: 0 }, g),
      neck: el('circle', { cx: ax, cy: ay, r: 0 }, g),
      x: ax, y: ay, ax, ay,
      r: big ? rnd(15, 18) : rnd(7, 11), born: now, grow: big ? 0.7 : rnd(0.9, 1.5),
      vy: 0, falling: false, big, counts,
    })
  }

  function splash(x: number, big: boolean) {
    for (let i = 0; i < (big ? 4 : 2); i++) {
      splashes.push({
        el: el('circle', { cx: x, cy: POOL_Y, r: 0 }, g),
        x, y: POOL_Y - 4, vx: rnd(-90, 90), vy: -rnd(140, big ? 300 : 200), r: rnd(3, big ? 7 : 5),
      })
    }
  }

  function frame(now: number) {
    if (!running) return
    raf = requestAnimationFrame(frame)
    const dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 1 / 60
    if (!isLite && lastT && now - lastT > 26 && ++slow > 40) {
      isLite = true
      g.setAttribute('filter', 'url(#jk-goo-lite)')
    }
    lastT = now
    const t = (now - t0) / 1000

    sway.x += (ptr.x - sway.x) * 0.06
    sway.y += (ptr.y - sway.y) * 0.06

    // 渐变缓慢转动 + 跟着鼠标偏一点，像金属在反光；每完成一项会扫过一道亮光
    shine = Math.max(0, shine - dt * 1.4)
    const ang = Math.sin(t * 0.35) * 18 + sway.x * 25 + ease(shine) * 60
    grad.setAttribute('gradientTransform', `rotate(${ang.toFixed(2)} ${CX} ${CY + 60})`)
    light.setAttribute('x', (120 + sway.x * 160).toFixed(1))
    light.setAttribute('y', (-60 + sway.y * 120).toFixed(1))

    // 铬环轻轻呼吸
    core.setAttribute('r', (RIM + Math.sin(t * 1.3) * 1.8).toFixed(2))

    for (const s of sats) {
      const a = s.a + t * s.w
      const R = s.R + Math.sin(t * s.f + s.ph) * 7
      s.el.setAttribute('cx', (CX + Math.cos(a) * R).toFixed(2))
      s.el.setAttribute('cy', (CY + Math.sin(a) * R).toFixed(2))
      s.el.setAttribute('r', (s.r * (0.85 + 0.15 * Math.sin(t * 1.7 + s.ph))).toFixed(2))
    }
    hang[0].setAttribute('r', (22 + Math.sin(t * 0.9) * 2).toFixed(2))
    hang[1].setAttribute('ry', (20 + Math.sin(t * 0.9 - 0.6) * 5).toFixed(2))
    hang[1].setAttribute('cy', (CY + RIM + 30 + Math.sin(t * 0.9 - 0.6) * 4).toFixed(2))
    const fa = -0.6 + t * 0.18
    const fd = RIM + 10 + (0.5 - 0.5 * Math.cos(t * 0.55)) * 46
    floater.setAttribute('cx', (CX + Math.cos(fa) * fd).toFixed(2))
    floater.setAttribute('cy', (CY + Math.sin(fa) * fd).toFixed(2))

    // 轨道上的铬球：转到下半圈（离你近）就放到前面那层
    for (const rd of riders) {
      const a = rd.a + t * rd.sp
      const [x, y] = orbitPt(a)
      const near = Math.sin(a) > 0
      if (near && rd.el.parentNode !== frontG) frontG.appendChild(rd.el)
      if (!near && rd.el.parentNode !== backG) backG.appendChild(rd.el)
      rd.el.setAttribute('cx', x.toFixed(2))
      rd.el.setAttribute('cy', y.toFixed(2))
      rd.el.setAttribute('r', (rd.r * (1 + 0.22 * Math.sin(a))).toFixed(2))
    }
    for (const st of stars) {
      const k = Math.pow(Math.max(0, Math.sin(t * 1.6 + st.ph)), 6)
      const x = CX + Math.cos(st.a) * st.d, y = CY + Math.sin(st.a) * st.d
      st.el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(t * 40).toFixed(1)}) scale(${(st.sz * k).toFixed(2)})`)
    }
    rings = rings.filter(rg => {
      const k = (now - rg.born) / 900
      if (k >= 1) { rg.el.remove(); return false }
      const e = ease(k), R = rg.big ? 90 : 55
      rg.el.setAttribute('rx', (8 + e * R).toFixed(1))
      rg.el.setAttribute('ry', (2 + e * R * 0.16).toFixed(1))
      rg.el.setAttribute('stroke-opacity', (0.7 * (1 - k)).toFixed(2))
      return true
    })

    // 定时长出小水滴；加载完成后滴得慢一些
    if (now >= nextDrip) {
      spawnDrip(now, false, false)
      nextDrip = now + (locked.size >= 3 ? rnd(2600, 4200) : rnd(1100, 1900))
    }
    pending = pending.filter(p => {
      if (now < p.at) return true
      spawnDrip(now, true, p.counts)
      return false
    })

    // ---- 水滴：长出来 → 拉长 → 断开下落 → 掉进铬池
    drips = drips.filter(d => {
      if (!d.falling) {
        const k = ease((now - d.born) / (d.grow * 1000))
        d.y = d.ay + k * d.r * 2.4
        d.el.setAttribute('cy', d.y.toFixed(2))
        d.el.setAttribute('rx', (d.r * (0.5 + 0.5 * k)).toFixed(2))
        d.el.setAttribute('ry', (d.r * (0.5 + 0.75 * k)).toFixed(2))
        d.neck.setAttribute('cy', ((d.ay + d.y) / 2).toFixed(2))
        d.neck.setAttribute('r', (d.r * 0.55 * k).toFixed(2))
        if (k >= 1) { d.falling = true; d.neck.remove() }
        return true
      }
      d.vy += G * dt
      d.y += d.vy * dt
      const stretch = Math.min(1.8, 1.2 + d.vy / 900)
      d.el.setAttribute('cy', d.y.toFixed(2))
      d.el.setAttribute('rx', (d.r / Math.sqrt(stretch)).toFixed(2))
      d.el.setAttribute('ry', (d.r * stretch * 0.85).toFixed(2))
      if (d.y >= POOL_Y - 6) {
        d.el.remove()
        splash(d.x, d.big)
        rings.push({ el: el('ellipse', { cx: d.x, cy: POOL_Y, fill: 'none', stroke: '#d4d5d9', 'stroke-width': 1.2 }, frontG), x: d.x, born: now, big: d.big })
        poolBump.setAttribute('cx', d.x.toFixed(2))
        poolBumpAt = now
        poolBumpR = d.big ? 18 : 11
        if (d.counts) poolTarget = Math.min(1, poolTarget + 1 / 3)
        return false
      }
      return true
    })

    // ---- 溅起的小液滴
    splashes = splashes.filter(s => {
      s.vy += G * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      if (s.y > POOL_Y && s.vy > 0) { s.el.remove(); return false }
      s.el.setAttribute('cx', s.x.toFixed(2))
      s.el.setAttribute('cy', s.y.toFixed(2))
      s.el.setAttribute('r', s.r.toFixed(2))
      return true
    })

    // ---- 铬池：宽度跟着进度长，落水处鼓一下
    progress += (poolTarget - progress) * Math.min(1, dt * 3)
    pool.setAttribute('rx', (22 + progress * 128 + Math.sin(t * 2.1) * 2).toFixed(2))
    pool.setAttribute('ry', (9 + progress * 6).toFixed(2))
    const bk = poolBumpAt ? Math.max(0, 1 - (now - poolBumpAt) / 500) : 0
    poolBump.setAttribute('r', (poolBumpR * Math.sin(bk * Math.PI)).toFixed(2))
    poolBump.setAttribute('cy', String(POOL_Y - 4))

    if (reduce) running = false
  }

  const onPointer = (e: PointerEvent) => {
    ptr.x = (e.clientX / window.innerWidth) * 2 - 1
    ptr.y = (e.clientY / window.innerHeight) * 2 - 1
  }
  window.addEventListener('pointermove', onPointer, { passive: true })

  return {
    start() {
      drips.forEach(d => { d.el.remove(); d.neck.remove() })
      splashes.forEach(s => s.el.remove())
      drips = []; splashes = []; pending = []; locked = new Set()
      progress = reduce ? 1 : 0; poolTarget = progress; shine = 0
      t0 = performance.now(); lastT = 0; slow = 0
      nextDrip = t0 + 500
      world?.start()
      if (!running) { running = true; raf = requestAnimationFrame(frame) }
    },
    lock(key, offset = 0) {
      if (locked.has(key)) return
      locked.add(key)
      shine = 1
      if (reduce) return
      if (offset < 0) {
        // 同一会话再次进入：池子直接涨，水滴只是装饰
        poolTarget = Math.min(1, poolTarget + 1 / 3)
        pending.push({ at: performance.now() + (offset + 400), counts: false })
      } else {
        pending.push({ at: performance.now() + offset, counts: true })
      }
    },
    warp() {
      shine = 1
      world?.warp()
      stopTimer = setTimeout(() => { running = false }, 1400)
    },
    destroy() {
      running = false
      cancelAnimationFrame(raf)
      if (stopTimer) clearTimeout(stopTimer)
      window.removeEventListener('pointermove', onPointer)
      world?.destroy()
    },
  }
}
