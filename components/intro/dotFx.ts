/**
 * dotFx — 开场画面：黑白点阵（纯 2D canvas，不用 three，旧显卡也跑得动）
 *
 * 整个屏幕由和网站鼠标同款的小白点组成，开场的主角就是「那个点」：
 *   boot     点阵从屏幕中心一圈圈亮起来
 *   load     一道扫描线从左往右扫，按真实加载进度把巨字 JKERORO 的点点亮；
 *            鼠标经过的地方点会变大，并从鼠标连出几根细线
 *   ready    加载完：字里有一道光慢慢流过，等访客点「进入」
 *   shock    （点了进入）从点击处荡开一圈波纹
 *   cuts     巨字黑白反相硬切 + 横向错位切片
 *   suck     所有点被吸进点击的位置（= 访客的鼠标），字的点拖出速度线
 *   iris     那个点炸开成冲击波圆环，圈里直接露出下面已经渲染好的首页
 *
 * 性能：不亮的背景点只在尺寸变化时画一次到离屏画布上，每帧 drawImage；
 * 每帧单独画的只有字里的点、鼠标附近的点和波纹经过的点。掉帧时自动降分辨率、关连线。
 * 读到「减少动态效果」时：静止的点阵和亮好的字，点进入后整层淡出。
 */

export type StageKey = 'bgm' | 'photo' | 'muse'

export interface Point { x: number; y: number }

export interface IntroFx {
  start(): void
  /** 真实加载进度 0..1 和三项资源的状态 */
  setProgress(p: number, stages: Record<StageKey, boolean>): void
  /**
   * 进门：origin 是访客点的位置（视口坐标），所有点往这里收，圆环也从这里扩。
   * onReveal 在圆环开始扩的那一刻调用，onDone 在首页完全露出后调用
   */
  launch(opts: { quick?: boolean; origin?: Point; onReveal: () => void; onDone: () => void }): void
  destroy(): void
}

type Phase = 'boot' | 'load' | 'shock' | 'cuts' | 'suck' | 'iris' | 'fade' | 'end'
type Dot = { x: number; y: number; on: boolean; r: number; lit: number }

const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace'
const WORD = 'JKERORO'
const TAU = Math.PI * 2

const easeIn3 = (t: number) => t * t * t
const easeOut4 = (t: number) => 1 - Math.pow(1 - t, 4)
const clamp01 = (t: number) => Math.max(0, Math.min(1, t))
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const rnd = (s: number) => {
  const v = Math.sin(s * 12.9898) * 43758.5453
  return v - Math.floor(v)
}

export function createDotFx(canvas: HTMLCanvasElement, opts: { reduced?: boolean; quick?: boolean } = {}): IntroFx {
  const ctx = canvas.getContext('2d', { alpha: true })!
  const reduced = !!opts.reduced
  const brand = (getComputedStyle(document.body).getPropertyValue('--font-brand') || '').trim() || 'sans-serif'

  let W = 0, H = 0, cx = 0, cy = 0, R = 0, mob = false
  let dpr = Math.min(2, window.devicePixelRatio || 1)

  // ---------- 点阵 ----------
  let gs = 14                       // 点的间距
  let sc = 1                        // 点的大小跟着间距缩放（手机上点更密、更小，字才看得清）
  let cols = 0, rows = 0
  let dots: Dot[] = []
  let word: Dot[] = []              // 字里的点（每帧单独画）
  let wordMinX = 0, wordMaxX = 0, wordTop = 0, wordBottom = 0
  const bg = document.createElement('canvas')   // 不亮的背景点，画一次
  const bgx = bg.getContext('2d')!
  let fontReady = false

  const build = () => {
    gs = mob ? 8 : 14
    sc = gs / 14
    cols = Math.ceil(W / gs)
    rows = Math.ceil(H / gs)
    // 先把字画到一张小画布上，按点阵采样哪些点在字里
    const m = document.createElement('canvas')
    m.width = Math.ceil(W)
    m.height = Math.ceil(H)
    const mx = m.getContext('2d', { willReadFrequently: true })!
    let size = mob ? W * 0.3 : W * 0.21
    mx.font = `700 ${size}px ${brand}`
    const tw = mx.measureText(WORD).width
    size *= Math.min(1, (W * 0.9) / tw, (H * 0.34) / size)
    mx.font = `700 ${size}px ${brand}`
    mx.fillStyle = '#fff'
    mx.textAlign = 'center'
    mx.textBaseline = 'middle'
    const wy = cy - (mob ? H * 0.06 : H * 0.05)
    mx.fillText(WORD, cx, wy)
    const img = mx.getImageData(0, 0, m.width, m.height).data
    const old = new Map(dots.map(d => [`${d.x}|${d.y}`, d.lit]))
    dots = []
    word = []
    wordMinX = W; wordMaxX = 0; wordTop = H; wordBottom = 0
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = i * gs + gs / 2, y = j * gs + gs / 2
        const on = img[((Math.floor(y) * m.width) + Math.floor(x)) * 4] > 128
        const d: Dot = { x, y, on, r: rnd(x * 0.13 + y * 0.71), lit: old.get(`${x}|${y}`) ?? 0 }
        dots.push(d)
        if (on) {
          word.push(d)
          wordMinX = Math.min(wordMinX, x); wordMaxX = Math.max(wordMaxX, x)
          wordTop = Math.min(wordTop, y); wordBottom = Math.max(wordBottom, y)
        }
      }
    }
    // 背景点：一次画好
    bg.width = Math.round(W * dpr)
    bg.height = Math.round(H * dpr)
    bgx.setTransform(dpr, 0, 0, dpr, 0, 0)
    bgx.clearRect(0, 0, W, H)
    bgx.fillStyle = '#fff'
    bgx.globalAlpha = mob ? 0.16 : 0.22
    bgx.beginPath()
    for (const d of dots) {
      bgx.moveTo(d.x + 0.9, d.y)
      bgx.arc(d.x, d.y, 0.9, 0, TAU)
    }
    bgx.fill()
    bgx.globalAlpha = 1
  }

  const resize = () => {
    W = window.innerWidth
    H = window.innerHeight
    mob = W < 600
    cx = W / 2
    cy = H / 2
    R = Math.hypot(W, H) / 2
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    build()
  }
  resize()
  window.addEventListener('resize', resize)
  // 品牌字体到了再重新采样一次字形（第一次可能还是后备字体）
  document.fonts?.ready.then(() => { fontReady = true; if (running) build() })

  // ---------- 鼠标 ----------
  let mouseX = -9999, mouseY = -9999, hasMouse = false
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    mouseX = e.clientX
    mouseY = e.clientY
    hasMouse = true
  }
  window.addEventListener('pointermove', onMove, { passive: true })
  if (typeof window.lastMouseX === 'number' && typeof window.lastMouseY === 'number') {
    mouseX = window.lastMouseX
    mouseY = window.lastMouseY
    hasMouse = !window.matchMedia?.('(hover: none)').matches
  }

  // ---------- 状态 ----------
  let phase: Phase = 'boot'
  let pt = 0            // 当前阶段已经走了多久（秒）
  let clock = 0         // 总时长，给 HUD 计时
  let progress = 0
  let shown = 0         // 扫描线实际走到的进度（追着 progress 跑，不跳）
  let readyAt = -1
  let stages: Record<StageKey, boolean> = { bgm: false, photo: false, muse: false }
  let quick = !!opts.quick
  let ox = 0, oy = 0    // 进门的点
  let onReveal: (() => void) | null = null
  let onDone: (() => void) | null = null
  let raf = 0
  let last = 0
  let running = false
  let links = true

  const D = () => quick
    ? { boot: 0.25, shock: 0.3, cuts: 0.35, suck: 0.45, iris: 1.0, fade: 0.45 }
    : { boot: 0.5, shock: 0.5, cuts: 0.5, suck: 0.6, iris: 1.1, fade: 0.45 }

  // 掉帧自适应：连续 40 帧中位数超过 26ms 就降分辨率、关连线（最多两次）
  const frameTimes: number[] = []
  let downgrades = 0
  const watchPerf = (dtMs: number) => {
    if (downgrades >= 2 || phase !== 'load') return
    frameTimes.push(dtMs)
    if (frameTimes.length < 40) return
    const sorted = [...frameTimes].sort((a, b) => a - b)
    frameTimes.length = 0
    if (sorted[20] > 26) {
      downgrades++
      if (dpr > 1) { dpr = 1; resize() } else links = false
    }
  }

  const go = (p: Phase) => { phase = p; pt = 0 }

  // ---------- 画 ----------
  const mono = (sz: number) => `${sz}px ${MONO}`

  function hud(p: number, inv: boolean, label: string, alpha = 0.75) {
    const fg = inv ? '#000' : '#fff'
    const fs = mob ? 9 : 11
    const pad = mob ? 14 : 18
    ctx.font = mono(fs)
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    ctx.globalAlpha = alpha
    ctx.fillStyle = fg
    const put = (str: string, x0: number, y0: number, right = false) => {
      ctx.fillText(str, right ? x0 - ctx.measureText(str).width : x0, y0)
    }
    put('JKERORO.COM  //  ' + label, pad, 16)
    put('CN ✈ HK ✈ US   ' + String(Math.floor(clock * 1000) % 100000).padStart(5, '0') + 'MS', W - pad, 16, true)
    const st = (k: StageKey, l: string) => `${l} ${stages[k] ? '■' : '□'}`
    put(`${st('bgm', 'BGM')}  ${st('photo', 'IMG')}  ${st('muse', 'MUSE')}`, pad, H - 28 - fs - 6)
    const pos = hasMouse && !mob
      ? 'X ' + String(Math.max(0, Math.round(mouseX))).padStart(4, '0') + '  Y ' + String(Math.max(0, Math.round(mouseY))).padStart(4, '0')
      : 'GRID ' + cols + '×' + rows
    put(pos, pad, H - 28)
    put(String(Math.min(100, Math.floor(p * 100))).padStart(3, '0') + '%', W - pad, H - 28, true)
    // 四角括号
    ctx.globalAlpha = alpha * 0.9
    ctx.strokeStyle = fg
    ctx.lineWidth = 1
    const b = 14, m = 10
    const corners: [number, number, number, number][] = [
      [m, m + 30, 1, 1], [W - m, m + 30, -1, 1], [m, H - m - 46, 1, -1], [W - m, H - m - 46, -1, -1],
    ]
    for (const [px, py, sx, sy] of corners) {
      ctx.beginPath()
      ctx.moveTo(px, py + sy * b)
      ctx.lineTo(px, py)
      ctx.lineTo(px + sx * b, py)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  const dot = (x: number, y: number, r: number) => {
    ctx.moveTo(x + r, y)
    ctx.arc(x, y, r, 0, TAU)
  }

  /** 加载中 / 等进入：背景点 + 字 + 鼠标附近 */
  function field(dt: number, bootK: number) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)

    // 背景点阵：开场时从中心一圈圈亮起来
    if (bootK < 1) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, easeOut4(bootK) * R * 1.05, 0, TAU)
      ctx.clip()
      ctx.drawImage(bg, 0, 0, W, H)
      ctx.restore()
    } else {
      ctx.drawImage(bg, 0, 0, W, H)
    }

    // 扫描线追着真实进度走
    shown += (progress - shown) * Math.min(1, dt * 5)
    if (progress >= 1 && shown > 0.995) shown = 1
    const sweep = lerp(wordMinX - gs * 3, wordMaxX + gs * 3, shown)
    const ready = readyAt >= 0
    const since = ready ? clock - readyAt : 0
    if (shown < 1 || since < 0.4) {
      const a = shown < 1 ? 1 : 1 - since / 0.4
      ctx.fillStyle = '#fff'
      ctx.globalAlpha = 0.07 * a
      ctx.fillRect(sweep - 30, 0, 60, H)
      ctx.globalAlpha = 0.7 * a
      ctx.fillRect(sweep, 0, 1, H)
      ctx.globalAlpha = 1
    }

    // 字里的点：扫过就亮；亮好之后有一道光慢慢流过
    ctx.fillStyle = '#fff'
    const k = Math.min(1, dt * 8)
    const wave = ready ? Math.min(1, since / 0.6) : 0
    for (const d of word) {
      const target = d.x < sweep ? 1 : 0
      d.lit += (target - d.lit) * k
      if (d.lit < 0.01) continue
      let r = 0.9 + d.lit * 2.6 * sc
      if (wave > 0) r += Math.max(0, Math.sin((d.x - cx) * 0.02 - since * 5)) * 0.6 * wave
      ctx.globalAlpha = 0.22 + d.lit * 0.78
      ctx.beginPath()
      dot(d.x, d.y, r)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    // 鼠标附近：点变大，再从鼠标连几根细线到最近的点
    if (hasMouse && !mob && bootK >= 1) {
      const reach = 130
      const i0 = Math.max(0, Math.floor((mouseX - reach) / gs)), i1 = Math.min(cols - 1, Math.ceil((mouseX + reach) / gs))
      const j0 = Math.max(0, Math.floor((mouseY - reach) / gs)), j1 = Math.min(rows - 1, Math.ceil((mouseY + reach) / gs))
      const near: [Dot, number][] = []
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const d = dots[j * cols + i]
          if (!d) continue
          const mk = 1 - Math.hypot(d.x - mouseX, d.y - mouseY) / reach
          if (mk <= 0) continue
          const lit = d.on ? d.lit : 0
          ctx.globalAlpha = Math.min(1, 0.22 + lit * 0.78 + mk * 0.5)
          ctx.beginPath()
          dot(d.x, d.y, 0.9 + lit * 2.6 * sc + mk * 2.2 * (1 - lit * 0.5))
          ctx.fill()
          if (mk > 0.35) near.push([d, mk])
        }
      }
      if (links && near.length) {
        near.sort((a, b) => b[1] - a[1])
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 0.7
        for (const [d, mk] of near.slice(0, 7)) {
          ctx.globalAlpha = mk * 0.45
          ctx.beginPath()
          ctx.moveTo(mouseX, mouseY)
          ctx.lineTo(d.x, d.y)
          ctx.stroke()
        }
      }
      ctx.globalAlpha = 1
    }
  }

  /** 点了进入：从点击处荡开一圈波纹 */
  function shock(k: number) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    ctx.drawImage(bg, 0, 0, W, H)
    ctx.fillStyle = '#fff'
    const wr = k * R * 1.6
    ctx.beginPath()
    for (const d of word) dot(d.x, d.y, 0.9 + 2.6 * sc)
    ctx.fill()
    // 波纹经过的点
    for (const d of dots) {
      const dd = Math.hypot(d.x - ox, d.y - oy) - wr
      if (dd < -110 || dd > 110) continue
      const w = Math.exp(-Math.pow(dd / 50, 2))
      if (w < 0.05) continue
      ctx.globalAlpha = Math.min(1, 0.22 + w * 0.8)
      ctx.beginPath()
      dot(d.x, d.y, 0.9 + (d.on ? 2.6 * sc : 0) + w * 2.5 * sc)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    hud(1, false, 'EXECUTE')
  }

  /** 巨字黑白反相硬切 + 横向错位切片 */
  function cuts(k: number, f: number) {
    const inv = f % 2 === 0
    ctx.fillStyle = inv ? '#fff' : '#000'
    ctx.fillRect(0, 0, W, H)
    if (!inv) ctx.drawImage(bg, 0, 0, W, H)
    ctx.fillStyle = inv ? '#000' : '#fff'
    const off = (rnd(f) - 0.5) * 20
    ctx.beginPath()
    for (const d of word) dot(d.x + off, d.y, 0.9 + 2.7 * sc)
    ctx.fill()
    for (let i = 0; i < 5; i++) {
      const y = rnd(f * 7 + i) * H
      const h = 6 + rnd(f * 3 + i) * 36
      const dx = (rnd(f * 11 + i) - 0.5) * 90 * (1 - k * 0.5)
      ctx.drawImage(canvas, 0, y * dpr, W * dpr, h * dpr, dx, y, W, h)
    }
    hud(1, inv, 'EXECUTE')
  }

  /** 所有点被吸进点击的位置 */
  function suck(k: number) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    // 背景点：整张图往点击处缩、变淡（一次 drawImage）
    const bk = easeIn3(k)
    ctx.globalAlpha = 1 - bk
    ctx.save()
    ctx.translate(ox, oy)
    ctx.scale(1 - bk, 1 - bk)
    ctx.translate(-ox, -oy)
    ctx.drawImage(bg, 0, 0, W, H)
    ctx.restore()
    // 字的点：远的晚一点出发，拖出速度线
    ctx.strokeStyle = '#fff'
    ctx.lineCap = 'round'
    ctx.lineWidth = Math.max(1.2, 2.2 * sc)
    ctx.globalAlpha = 1
    ctx.beginPath()
    for (const d of word) {
      const delay = (Math.hypot(d.x - ox, d.y - oy) / R) * 0.4
      const k2 = clamp01((k - delay * 0.4) / 0.6)
      const e = easeIn3(k2)
      if (e >= 1) continue
      const tail = easeIn3(clamp01(k2 - 0.15))
      ctx.moveTo(lerp(d.x, ox, tail), lerp(d.y, oy, tail))
      ctx.lineTo(lerp(d.x, ox, e), lerp(d.y, oy, e))
    }
    ctx.stroke()
    ctx.lineCap = 'butt'
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.arc(ox, oy, 5 + bk * 5, 0, TAU)
    ctx.fill()
  }

  function iris(k: number) {
    const e = easeOut4(k)
    const far = Math.max(Math.hypot(ox, oy), Math.hypot(W - ox, oy), Math.hypot(ox, H - oy), Math.hypot(W - ox, H - oy))
    const rad = 4 + e * far * 1.05
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    // 挖洞：圈里透出首页
    ctx.globalCompositeOperation = 'destination-out'
    const g = ctx.createRadialGradient(ox, oy, Math.max(0, rad - 24), ox, oy, rad)
    g.addColorStop(0, 'rgba(0,0,0,1)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(ox, oy, rad, 0, TAU)
    ctx.fill()
    ctx.globalCompositeOperation = 'source-over'
    // 圆环 = 窗口的边
    ctx.strokeStyle = '#fff'
    ctx.globalAlpha = Math.max(0, 1 - k * 1.1)
    ctx.lineWidth = 1.5 + (1 - k) * 4
    ctx.beginPath()
    ctx.arc(ox, oy, rad, 0, TAU)
    ctx.stroke()
    ctx.globalAlpha = Math.max(0, 0.35 - k * 0.5)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(ox, oy, rad * 0.82, 0, TAU)
    ctx.stroke()
    ctx.globalAlpha = 1
    // 开头一小团光，代替整屏白闪
    if (k < 0.25) {
      const gg = ctx.createRadialGradient(ox, oy, 0, ox, oy, 120)
      gg.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - k * 4)})`)
      gg.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = gg
      ctx.fillRect(ox - 120, oy - 120, 240, 240)
    }
  }

  function still() {
    // 减少动态效果：静止的点阵 + 亮好的字 + HUD
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    ctx.drawImage(bg, 0, 0, W, H)
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    for (const d of word) dot(d.x, d.y, 0.9 + 2.6 * sc)
    ctx.fill()
    hud(progress, false, 'READY')
  }

  // ---------- 主循环 ----------
  function frame(now: number) {
    if (!running) return
    const dtMs = last ? now - last : 16.7
    last = now
    watchPerf(dtMs)
    // 切后台回来不要一下跳过好几个阶段
    const dt = Math.min(0.05, dtMs / 1000)
    pt += dt
    clock += dt
    const d = D()
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    if (progress >= 1 && readyAt < 0) readyAt = clock

    if (reduced) {
      if (phase === 'fade') {
        still()
        if (pt >= d.fade) { go('end'); onDone?.() }
      } else if (phase !== 'end') {
        still()
      }
      if (phase !== 'end') raf = requestAnimationFrame(frame)
      return
    }

    switch (phase) {
      case 'boot': {
        const k = clamp01(pt / d.boot)
        field(dt, k)
        hud(progress, false, 'BOOT', 0.75 * k)
        if (k >= 1) go('load')
        break
      }
      case 'load': {
        field(dt, 1)
        hud(shown, false, readyAt >= 0 ? 'READY' : 'COMPILING')
        break
      }
      case 'shock': {
        const k = clamp01(pt / d.shock)
        shock(k)
        if (k >= 1) go('cuts')
        break
      }
      case 'cuts': {
        const k = clamp01(pt / d.cuts)
        cuts(k, Math.floor(pt * 16))
        if (k >= 1) go('suck')
        break
      }
      case 'suck': {
        const k = clamp01(pt / d.suck)
        suck(k)
        if (k >= 1) { go('iris'); onReveal?.() }
        break
      }
      case 'iris': {
        const k = clamp01(pt / d.iris)
        iris(k)
        if (k >= 1) { ctx.clearRect(0, 0, W, H); go('end'); onDone?.() }
        break
      }
    }
    if (phase !== 'end') raf = requestAnimationFrame(frame)
  }

  return {
    start() {
      if (running) return
      running = true
      last = 0
      if (fontReady) build()
      raf = requestAnimationFrame(frame)
    },
    setProgress(p, s) {
      progress = clamp01(p)
      stages = s
    },
    launch(o) {
      if (phase === 'shock' || phase === 'cuts' || phase === 'suck' || phase === 'iris' || phase === 'fade' || phase === 'end') return
      quick = !!o.quick || quick
      onReveal = o.onReveal
      onDone = o.onDone
      ox = Math.max(0, Math.min(W, o.origin?.x ?? cx))
      oy = Math.max(0, Math.min(H, o.origin?.y ?? cy))
      if (reduced) { go('fade'); onReveal?.(); return }
      // 快速版：字直接全亮
      for (const w of word) w.lit = 1
      go('shock')
    },
    destroy() {
      running = false
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onMove)
    },
  }
}
