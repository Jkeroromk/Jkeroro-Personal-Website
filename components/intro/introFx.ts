/**
 * introFx — 开场的超现实主义层（达利 / 马格利特）
 *
 * 画面：头像窗口是一轮挂在地平线上的「月亮」。
 * - 地面：一直延伸到地平线的棋盘格（缓慢朝你漂过来），月光在地上拉出一条光带
 * - 天空：零星的星点 + 马格利特式的蓬松云朵，有一朵会从月亮前面飘过
 * - 三件漂浮物绕着月亮转，各对应一项真实加载（bgm / photo / muse）：
 *     bgm   → 达利融化的钟
 *     photo → 装着一朵云的空画框（马格利特）
 *     muse  → 一扇半开的门
 *   还没加载好时，它们软塌塌地融化、沉在地面附近；lock(key) 后升起、凝固、闪一下绿色。
 *   每件物体都在地上投下被月光拉长的影子。
 * - warp()：进门时地面猛地冲过来，云和漂浮物向四周散开。
 *
 * 不用 Three.js：开场要在页面一打开就动起来，手写的 2D 投影足够轻。
 * 画在两张 canvas 上：back 在头像后面，front 在头像前面（飘过月亮的云、转到月亮前面的物体）。
 *
 * 性能：
 * - 云朵在 resize 时预先画进离屏 canvas，每帧只 drawImage
 * - 棋盘格按行合并成一次 path + 一次 fill
 * - canvas 分辨率最多 1.5 倍；连续一秒多掉帧会自动进入精简模式（少画云和地面）
 */

export type RingKey = 'bgm' | 'photo' | 'muse'

export interface IntroFx {
  start(): void
  lock(key: RingKey, offset?: number): void
  warp(): void
  destroy(): void
}

type Shape = 'clock' | 'frame' | 'door'
interface ObjDef { key: RingKey; shape: Shape; r: number; y: number; spin: number; a0: number; size: number; keepMelt: number }
interface Star { x: number; y: number; m: number; tw: number; ph: number }
interface Cloud { sp: number; x: number; y: number; s: number; v: number; a: number; depth: number }
interface Pebble { ox: number; oy: number; r: number; ph: number }

const OBJS: ObjDef[] = [
  { key: 'bgm',   shape: 'clock', r: 215, y: -46, spin:  0.21, a0: 0.4, size: 62, keepMelt: 0.42 },
  { key: 'photo', shape: 'frame', r: 270, y:  14, spin: -0.16, a0: 2.6, size: 70, keepMelt: 0 },
  { key: 'muse',  shape: 'door',  r: 320, y: -18, spin:  0.12, a0: 4.4, size: 74, keepMelt: 0 },
]
const BASE_SIZE = 176  // 设计时头像窗口的直径
const STAR_COUNT = 170
const ROWS = 34        // 地面格子的行数
const INK = '241,233,216'
const OK = '159,216,164'

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1)
const ease = (x: number) => 1 - Math.pow(1 - clamp01(x), 3)

/** 预先画一朵马格利特式的云：一排圆鼓鼓的团块，底部略暗 */
function makeCloud(seed: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  const W = 420, H = 190
  c.width = W; c.height = H
  const g = c.getContext('2d')!
  let s = seed
  const r = () => { s = (s * 9301 + 49297) % 233280; return s / 233280 }
  const blobs: [number, number, number][] = []
  const n = 6 + Math.floor(r() * 3)
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const bx = 70 + t * (W - 140)
    const hump = Math.sin(t * Math.PI)
    const br = 34 + hump * 38 + r() * 14
    blobs.push([bx, H - 46 - br * 0.55 - hump * 18, br])
  }
  for (let i = 0; i < 4; i++) blobs.push([90 + r() * (W - 180), H - 52, 30 + r() * 14])
  g.filter = 'blur(1.5px)'
  g.fillStyle = 'rgb(214,218,228)'
  g.beginPath()
  for (const [x, y, rr] of blobs) { g.moveTo(x + rr, y); g.arc(x, y, rr, 0, Math.PI * 2) }
  g.fill()
  // 底部阴影 + 顶部受光
  g.filter = 'none'
  g.globalCompositeOperation = 'source-atop'
  const sh = g.createLinearGradient(0, 20, 0, H)
  sh.addColorStop(0, 'rgba(255,252,244,0.9)')
  sh.addColorStop(0.55, 'rgba(190,196,210,0)')
  sh.addColorStop(1, 'rgba(70,76,92,0.85)')
  g.fillStyle = sh
  g.fillRect(0, 0, W, H)
  return c
}

export function createIntroFx(back: HTMLCanvasElement, front: HTMLCanvasElement, win: HTMLElement): IntroFx {
  const bc = back.getContext('2d')!
  const fc = front.getContext('2d')!
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  let stars: Star[] = []
  let clouds: Cloud[] = []
  let pebbles: Pebble[] = []
  let sprites: HTMLCanvasElement[] = []
  let lockAt: Partial<Record<RingKey, number>> = {}
  let flashAt: Partial<Record<RingKey, number>> = {}
  let warpAt: number | null = null
  let w = 0, h = 0, dpr = 1
  const ptr = { x: 0, y: 0 }
  const sway = { x: 0, y: 0 }
  let t0 = performance.now()
  let running = false
  let raf = 0
  let rect: { cx: number; cy: number; wd: number } | null = null
  let frameNo = 0, lastT = 0, slowFrames = 0, lite = false
  let floorZ = 0
  let stopTimer: ReturnType<typeof setTimeout> | null = null

  function reset() {
    lockAt = {}; flashAt = {}; warpAt = null; floorZ = 0
    stars = Array.from({ length: STAR_COUNT }, () => ({
      x: Math.random(), y: Math.pow(Math.random(), 1.4),
      m: Math.random() < 0.06 ? rnd(1.6, 2.2) : rnd(0.6, 1.1), tw: rnd(1.2, 3.5), ph: rnd(0, 6.28),
    }))
    if (!sprites.length) sprites = [11, 47, 83, 131].map(makeCloud)
    // depth：越小越远（越淡越慢）。最后一朵是会从月亮前面飘过的那朵
    clouds = [
      { sp: 0, x: 0.12, y: 0.10, s: 0.75, v: 0.006, a: 0.10, depth: 0.3 },
      { sp: 1, x: 0.70, y: 0.16, s: 0.95, v: 0.008, a: 0.13, depth: 0.45 },
      { sp: 2, x: 0.40, y: 0.30, s: 0.55, v: 0.005, a: 0.08, depth: 0.2 },
      { sp: 3, x: 0.92, y: 0.36, s: 0.7,  v: 0.007, a: 0.10, depth: 0.35 },
      { sp: 1, x: 0.05, y: 0.46, s: 0.5,  v: 0.004, a: 0.07, depth: 0.15 },
      { sp: 0, x: -0.2, y: 0,    s: 0.62, v: 0.011, a: 0.30, depth: 0.8 },
    ]
    pebbles = [
      { ox: -1.75, oy: -0.95, r: 9, ph: 0.3 },
      { ox: 1.9, oy: -0.55, r: 6, ph: 1.7 },
      { ox: -2.6, oy: 0.05, r: 5, ph: 3.1 },
      { ox: 2.4, oy: -1.35, r: 4, ph: 4.4 },
    ]
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    w = window.innerWidth; h = window.innerHeight
    for (const c of [back, front]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
    bc.setTransform(dpr, 0, 0, dpr, 0, 0)
    fc.setTransform(dpr, 0, 0, dpr, 0, 0)
    rect = null
  }

  function measure() {
    const r = win.getBoundingClientRect()
    rect = { cx: r.left + r.width / 2, cy: r.top + r.height / 2, wd: r.width || BASE_SIZE }
  }

  // ---------- 融化：形状下半部分往下淌，几处挂着水滴 ----------
  function melt(ux: number, uy: number, m: number, ph: number, t: number): [number, number] {
    if (m <= 0) return [ux, uy]
    // 越往下越软：下沿整体往下坠，再叠两三处圆润的垂坠，像达利挂在树枝上的钟
    const below = Math.max(0, uy + 0.2)
    const drip = 0.5 + 0.5 * Math.sin(ux * 6 + ph + t * 0.35)
    const wob = Math.sin(t * 1.2 + ux * 4 + ph) * 0.03
    return [
      ux * (1 + m * below * 0.25) + wob * m * below * 2,
      uy + m * below * below * (0.5 + 0.7 * drip) + m * 0.04 * Math.sin(t * 0.8 + ph),
    ]
  }

  function poly(ctx: CanvasRenderingContext2D, pts: [number, number][], X: (p: [number, number]) => [number, number], close = true) {
    pts.forEach((p, i) => { const [x, y] = X(p); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) })
    if (close) ctx.closePath()
  }
  const circlePts = (r: number, n = 56): [number, number][] =>
    Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r])
  const rectPts = (hw: number, hh: number, n = 10): [number, number][] => {
    const out: [number, number][] = []
    const edge = (x0: number, y0: number, x1: number, y1: number) => {
      for (let i = 0; i < n; i++) out.push([x0 + (x1 - x0) * (i / n), y0 + (y1 - y0) * (i / n)])
    }
    edge(-hw, -hh, hw, -hh); edge(hw, -hh, hw, hh); edge(hw, hh, -hw, hh); edge(-hw, hh, -hw, -hh)
    return out
  }
  const CLOCK_OUT = circlePts(0.5)
  const CLOCK_IN = circlePts(0.43)
  const FRAME_OUT = rectPts(0.4, 0.5)
  const FRAME_IN = rectPts(0.29, 0.38)
  const DOOR_OUT = rectPts(0.27, 0.5)
  const DOOR_IN = rectPts(0.2, 0.42)

  function drawObj(
    ctx: CanvasRenderingContext2D, d: ObjDef, x: number, y: number, size: number,
    m: number, alpha: number, flash: number, t: number,
  ) {
    const ph = d.a0 * 3
    const X = (p: [number, number]): [number, number] => {
      const [ux, uy] = melt(p[0], p[1], m, ph, t)
      return [x + ux * size, y + uy * size]
    }
    const stroke = flash > 0 ? `rgba(${OK},${Math.min(1, alpha + flash * 0.5)})` : `rgba(${INK},${alpha})`
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = Math.max(1, size / 46)
    ctx.strokeStyle = stroke

    if (d.shape === 'clock') {
      // 表盘：象牙色的面 + 刻度 + 慢慢走的指针
      ctx.fillStyle = `rgba(${INK},${alpha * 0.16})`
      ctx.beginPath(); poly(ctx, CLOCK_OUT, X); ctx.fill(); ctx.stroke()
      ctx.globalAlpha = 0.5
      ctx.beginPath(); poly(ctx, CLOCK_IN, X); ctx.stroke()
      ctx.globalAlpha = 1
      ctx.beginPath()
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2
        poly(ctx, [[Math.cos(a) * 0.36, Math.sin(a) * 0.36], [Math.cos(a) * 0.41, Math.sin(a) * 0.41]], X, false)
      }
      const hm = t * 0.9, hh = t * 0.075
      poly(ctx, [[0, 0], [Math.cos(hm - 1.57) * 0.33, Math.sin(hm - 1.57) * 0.33]], X, false)
      poly(ctx, [[0, 0], [Math.cos(hh) * 0.22, Math.sin(hh) * 0.22]], X, false)
      ctx.stroke()
    } else if (d.shape === 'frame') {
      // 空画框，框里飘着一朵小云
      ctx.fillStyle = `rgba(${INK},${alpha * 0.22})`
      ctx.beginPath(); poly(ctx, FRAME_OUT, X); poly(ctx, FRAME_IN, X); ctx.fill('evenodd')
      ctx.beginPath(); poly(ctx, FRAME_OUT, X); ctx.stroke()
      ctx.beginPath(); poly(ctx, FRAME_IN, X); ctx.stroke()
      const [qx, qy] = X([Math.sin(t * 0.5) * 0.06, 0.04])
      ctx.fillStyle = `rgba(${INK},${alpha * 0.55})`
      ctx.beginPath()
      for (const [bx, by, br] of [[-0.1, 0.02, 0.07], [0, -0.03, 0.1], [0.1, 0.02, 0.07]] as const) {
        ctx.moveTo(qx + bx * size + br * size, qy + by * size)
        ctx.arc(qx + bx * size, qy + by * size, br * size, 0, Math.PI * 2)
      }
      ctx.fill()
    } else {
      // 半开的门：门缝里漏出光
      const [gx0, gy0] = X([0.27, -0.5])
      const [gx1, gy1] = X([0.27, 0.5])
      const glow = ctx.createLinearGradient(gx0, 0, gx0 + size * 0.22, 0)
      glow.addColorStop(0, `rgba(${INK},${alpha * 0.5})`)
      glow.addColorStop(1, `rgba(${INK},0)`)
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.moveTo(gx0, gy0); ctx.lineTo(gx0 + size * 0.22, gy0 - size * 0.04)
      ctx.lineTo(gx1 + size * 0.22, gy1 + size * 0.06); ctx.lineTo(gx1, gy1)
      ctx.fill()
      ctx.fillStyle = `rgba(${INK},${alpha * 0.14})`
      ctx.beginPath(); poly(ctx, DOOR_OUT, X); ctx.fill(); ctx.stroke()
      ctx.globalAlpha = 0.45
      ctx.beginPath(); poly(ctx, DOOR_IN, X); ctx.stroke()
      ctx.globalAlpha = 1
      const [kx, ky] = X([0.15, 0.04])
      ctx.fillStyle = stroke
      ctx.beginPath(); ctx.arc(kx, ky, Math.max(1.2, size * 0.028), 0, Math.PI * 2); ctx.fill()
    }
  }

  /** 月光投下的长影子：从月亮那边往外拉 */
  function shadow(ctx: CanvasRenderingContext2D, x: number, fy: number, cx: number, width: number, lift: number, a: number) {
    const dir = Math.max(-1, Math.min(1, (x - cx) / 260))
    const len = width * (1.4 + Math.abs(dir) * 1.6)
    ctx.save()
    ctx.translate(x + dir * len * 0.45, fy)
    ctx.scale(1, 0.16 + lift * 0.06)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, len * 0.5)
    g.addColorStop(0, `rgba(0,0,0,${a})`)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(0, 0, len * 0.5, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  function frame(now: number) {
    if (!running) return
    raf = requestAnimationFrame(frame)
    if (!rect || frameNo++ % 30 === 0) measure()
    const dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 1 / 60
    if (!lite && lastT && now - lastT > 26 && ++slowFrames > 40) {
      lite = true
      clouds = clouds.filter((_, i) => i % 2 === 1)
      pebbles = []
    }
    lastT = now

    const t = reduce ? 0 : (now - t0) / 1000
    const { cx, cy, wd } = rect!
    const k = wd / BASE_SIZE
    const ok = Math.max(0.75, Math.min(1.15, w / 900))  // 手机上轨道别缩太小，免得全挤在月亮上
    const warp = warpAt == null ? 0 : ease((now - warpAt) / 1100)
    const moonR = wd / 2 - 12

    sway.x += (ptr.x - sway.x) * 0.05
    sway.y += (ptr.y - sway.y) * 0.05

    bc.clearRect(0, 0, w, h)
    fc.clearRect(0, 0, w, h)

    // 地平线：贴着月亮下沿，引题和字标都落在地面上
    const hy = Math.min(h - 40, cy + wd * 0.5 + 6) - sway.y * 6

    // ---- 星点（只在地平线以上）
    bc.fillStyle = `rgba(${INK},1)`
    for (const st of stars) {
      const sy = st.y * (hy - 30) - sway.y * 4
      const sx = st.x * w - sway.x * 4
      const tw = reduce ? 0.8 : 0.55 + 0.45 * Math.sin(t * st.tw + st.ph)
      bc.globalAlpha = 0.55 * tw * (1 - warp) * (0.4 + 0.6 * (1 - st.y))
      bc.fillRect(sx, sy, st.m, st.m)
    }
    bc.globalAlpha = 1

    // ---- 月晕
    const halo = bc.createRadialGradient(cx, cy, moonR * 0.9, cx, cy, moonR * 4.2)
    halo.addColorStop(0, `rgba(${INK},${0.12 + warp * 0.2})`)
    halo.addColorStop(0.35, `rgba(${INK},0.035)`)
    halo.addColorStop(1, `rgba(${INK},0)`)
    bc.fillStyle = halo
    bc.fillRect(0, 0, w, hy + 2)

    // ---- 云（back 上的几朵）
    const drawCloud = (ctx: CanvasRenderingContext2D, c: Cloud, x: number, y: number, scale: number, a: number) => {
      const sp = sprites[c.sp]
      const sw = sp.width * scale, sh = sp.height * scale
      ctx.globalAlpha = a
      ctx.drawImage(sp, x - sw / 2, y - sh / 2, sw, sh)
      ctx.globalAlpha = 1
    }
    const spread = 1 + warp * 2.5
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i]
      const isFront = i === clouds.length - 1 && !lite
      const span = w + 500 * k
      const px = ((c.x * span + t * c.v * span) % span + span) % span - 250 * k
      const x = cx + (px - cx) * spread - sway.x * 24 * c.depth
      const scale = c.s * Math.max(0.6, k) * (1 + warp * 1.5)
      const a = c.a * (1 - warp)
      if (isFront) {
        // 这一朵贴着月亮下半边飘过去，挡在头像前面
        drawCloud(fc, c, x, cy + moonR * 0.55 - sway.y * 10, scale, a)
      } else {
        const y = 40 * k + c.y * (hy - 80 * k) - sway.y * 10 * c.depth
        drawCloud(bc, c, x, y, scale, a)
      }
    }

    // ---- 地面：棋盘格一直铺到地平线
    const floorH = h - hy
    if (floorH > 4) {
      const fog = bc.createLinearGradient(0, hy - 30, 0, hy + 24)
      fog.addColorStop(0, `rgba(${INK},0)`)
      fog.addColorStop(0.55, `rgba(${INK},${0.07 + warp * 0.25})`)
      fog.addColorStop(1, `rgba(${INK},0)`)
      bc.fillStyle = fog
      bc.fillRect(0, hy - 30, w, 54)
      bc.fillStyle = `rgba(${INK},${0.22 + warp * 0.4})`
      bc.fillRect(0, hy, w, 1)

      floorZ += (reduce ? 0 : 0.35 + warp * 60) * dt
      const fr = floorZ % 2
      const P = floorH * 0.9           // 投影系数：z=0.9 时正好到屏幕底
      const tile = 1
      const vx = cx - sway.x * 18      // 消失点
      const rows = lite ? ROWS / 2 : ROWS
      for (let i = 0; i < rows; i++) {
        const z0 = 0.6 + i * tile - fr, z1 = z0 + tile
        if (z1 <= 0.3) continue
        const za = Math.max(0.3, z0)
        const y0 = hy + P / za, y1 = hy + P / z1
        if (y1 > h) continue
        const fade = clamp01(1 - z1 / (rows * 0.85))
        const a = 0.055 * fade * fade + warp * 0.04
        if (a < 0.004) continue
        bc.fillStyle = `rgba(${INK},${a.toFixed(3)})`
        bc.beginPath()
        const halfX = Math.ceil((w / 2 + Math.abs(cx - w / 2) + 40) * z1 / P) + 1
        const parity = (i + Math.floor(floorZ / 2) * 2) % 2
        for (let j = -halfX; j <= halfX; j++) {
          if (((j % 2) + 2) % 2 !== parity) continue
          const X0 = j * tile, X1 = X0 + tile
          bc.moveTo(vx + X0 * P / za, y0)
          bc.lineTo(vx + X1 * P / za, y0)
          bc.lineTo(vx + X1 * P / z1, y1)
          bc.lineTo(vx + X0 * P / z1, y1)
        }
        bc.fill()
      }
      // 月光在地上拉出的一条光带
      const path = bc.createLinearGradient(0, hy, 0, h)
      path.addColorStop(0, `rgba(${INK},${0.09 + warp * 0.2})`)
      path.addColorStop(1, `rgba(${INK},0)`)
      bc.fillStyle = path
      bc.beginPath()
      bc.moveTo(cx - moonR * 0.3, hy)
      bc.lineTo(cx + moonR * 0.3, hy)
      bc.lineTo(cx + moonR * 1.6, h)
      bc.lineTo(cx - moonR * 1.6, h)
      bc.fill()
    }

    // ---- 漂浮的小石子（带影子）
    for (const p of pebbles) {
      const px = cx + p.ox * wd * ok * (1 + warp * 2) - sway.x * 14
      const py = cy + p.oy * wd + Math.sin(t * 0.7 + p.ph) * 5 - warp * 200
      const r = p.r * k
      const a = 1 - warp
      shadow(bc, px, hy + 10 + (py - cy + wd) * 0.12, cx, r * 2.2, 1, 0.5 * a)
      const g = bc.createRadialGradient(px - (px - cx) * 0.01 - r * 0.3, py - r * 0.35, r * 0.1, px, py, r)
      g.addColorStop(0, `rgba(${INK},${0.75 * a})`)
      g.addColorStop(1, `rgba(60,58,54,${0.6 * a})`)
      bc.fillStyle = g
      bc.beginPath(); bc.arc(px, py, r, 0, Math.PI * 2); bc.fill()
    }

    // ---- 三件漂浮物
    for (const d of OBJS) {
      const L = lockAt[d.key]
      const e = L == null ? 0 : ease((now - L) / 1100)
      const fa = flashAt[d.key]
      const flash = fa != null && now >= fa ? Math.max(0, 1 - (now - fa) / 900) : 0
      const a = d.a0 + t * d.spin * (0.45 + 0.55 * e)
      const depth = Math.sin(a)                       // >0 在月亮后面
      const sc = (1 - depth * 0.22) * Math.max(0.7, k)
      const R = d.r * ok * k * (1 + warp * 2.2)
      const lowY = hy - 12 - d.size * 0.25 * sc      // 没加载好：软塌塌地沉在地面附近
      const highY = cy + d.y * k + Math.sin(t * 0.9 + d.a0) * 6
      const x = cx + Math.cos(a) * R - sway.x * 18 * (1 - depth * 0.5)
      // 轨道略微倾斜：转到后面时偏高，转到前面时偏低，少挡住头像的脸
      const tiltY = -depth * R * 0.14 * e
      const y = lowY + (highY - lowY) * e + tiltY - warp * 260 - sway.y * 8
      const m = 1 - e * (1 - d.keepMelt)
      let alpha = (0.32 + 0.6 * e) * (1 - depth * 0.3) * (1 - warp)
      const size = d.size * sc
      // 从月亮前面经过时变得半透明，像幻影一样穿过去，不挡头像
      const dist = Math.hypot(x - cx, y - cy)
      if (depth < 0) alpha *= 0.22 + 0.78 * clamp01((dist - moonR * 0.6) / (size * 0.9 + moonR * 0.4))
      if (alpha <= 0.01) continue
      const fy = hy + (1 - depth) * 0.5 * Math.min(floorH, 140) * 0.55 + 6
      shadow(bc, x, fy, cx, size, 1 - e, 0.55 * (1 - warp))
      const inFront = depth < 0 && dist < moonR + size * 0.6
      drawObj(inFront ? fc : bc, d, x, y, size, m, alpha, flash, t)
    }
  }

  const onPointer = (e: PointerEvent) => {
    ptr.x = (e.clientX / window.innerWidth) * 2 - 1
    ptr.y = (e.clientY / window.innerHeight) * 2 - 1
  }
  window.addEventListener('resize', resize)
  window.addEventListener('pointermove', onPointer, { passive: true })
  resize()
  reset()

  return {
    start() {
      reset()
      rect = null; lastT = 0; slowFrames = 0; lite = false
      t0 = performance.now()
      if (!running) { running = true; raf = requestAnimationFrame(frame) }
    },
    lock(key, offset = 0) {
      if (lockAt[key] != null) return
      lockAt[key] = performance.now() + offset
      flashAt[key] = lockAt[key]! + 700
    },
    warp() {
      warpAt = performance.now()
      stopTimer = setTimeout(() => { running = false }, 1400)
    },
    destroy() {
      running = false
      cancelAnimationFrame(raf)
      if (stopTimer) clearTimeout(stopTimer)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onPointer)
    },
  }
}
