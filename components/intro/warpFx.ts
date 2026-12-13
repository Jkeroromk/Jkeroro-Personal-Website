/**
 * warpFx — 开场画面：黑白光速隧道（纯 2D canvas，不用 three，旧显卡也跑得动）
 *
 * 时间线：
 *   boot     一条白色扫描线横穿屏幕
 *   cruise   光速隧道，速度跟着真实加载进度往上走；加载完就稳在巡航速度，等访客点「进入」
 *   launch   （点了进入）猛加速，最后几帧白闪
 *   type     巨字 JKERORO 黑白反相硬切 + 横向错位切片
 *   collapse 巨字缩成一个点
 *   iris     冲击波圆环就是窗口：圆环往外扩，圈里直接露出下面已经渲染好的首页
 *
 * 读到「减少动态效果」时：没有隧道和闪烁，只有静止的 HUD，点进入后整层淡出。
 * 掉帧时自动减线、降分辨率。
 */

export type StageKey = 'bgm' | 'photo' | 'muse'

export interface WarpFx {
  start(): void
  /** 真实加载进度 0..1 和三项资源的状态 */
  setProgress(p: number, stages: Record<StageKey, boolean>): void
  /** 进门：onReveal 在圆环开始扩的那一刻调用，onDone 在首页完全露出后调用 */
  launch(opts: { quick?: boolean; onReveal: () => void; onDone: () => void }): void
  destroy(): void
}

type Phase = 'boot' | 'cruise' | 'launch' | 'type' | 'collapse' | 'iris' | 'fade' | 'end'
type Streak = { a: number; z: number; w: number; id: number }
type Bolt = { a: number; age: number; life: number; seed: number; reach: number }

const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace'
const WORDS = ['JKERORO', 'JKERORO', '.COM', 'JKERORO', 'SPEED', 'JKERORO', 'TECH', 'JKERORO', 'JKERORO', 'JKERORO']

const easeIn3 = (t: number) => t * t * t
const easeOut4 = (t: number) => 1 - Math.pow(1 - t, 4)
const clamp01 = (t: number) => Math.max(0, Math.min(1, t))
const rnd = (s: number) => {
  const v = Math.sin(s * 12.9898) * 43758.5453
  return v - Math.floor(v)
}

export function createWarpFx(canvas: HTMLCanvasElement, opts: { reduced?: boolean; quick?: boolean } = {}): WarpFx {
  const ctx = canvas.getContext('2d', { alpha: true })!
  const reduced = !!opts.reduced
  const brand = (getComputedStyle(document.body).getPropertyValue('--font-brand') || '').trim() || 'sans-serif'

  let W = 0, H = 0, cx = 0, cy = 0, R = 0, mob = false
  let dpr = Math.min(2, window.devicePixelRatio || 1)
  let streaks: Streak[] = []

  const makeStreaks = (n: number) => {
    streaks = []
    for (let i = 0; i < n; i++) streaks.push({ a: Math.random() * Math.PI * 2, z: Math.random(), w: Math.random(), id: i })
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
  }
  resize()
  makeStreaks(mob ? 260 : 520)
  window.addEventListener('resize', resize)

  // ---------- 状态 ----------
  let phase: Phase = 'boot'
  let pt = 0            // 当前阶段已经走了多久（秒）
  let clock = 0         // 总时长，给 HUD 计时
  let speed = 0.004     // 隧道速度
  let launchFrom = 0.004
  let progress = 0
  let stages: Record<StageKey, boolean> = { bgm: false, photo: false, muse: false }
  let quick = !!opts.quick
  let onReveal: (() => void) | null = null
  let onDone: (() => void) | null = null
  let raf = 0
  let last = 0
  let running = false

  // 各阶段时长：完整版 / 同一会话回访的快速版
  const D = () => quick
    ? { boot: 0.3, launch: 0.45, type: 0.5, collapse: 0.28, iris: 1.0, fade: 0.45 }
    : { boot: 0.45, launch: 0.7, type: 0.9, collapse: 0.35, iris: 1.1, fade: 0.45 }

  // 掉帧自适应：连续 40 帧中位数超过 26ms 就减线、降分辨率（最多两次）
  const frameTimes: number[] = []
  let downgrades = 0
  const watchPerf = (dtMs: number) => {
    if (downgrades >= 2 || (phase !== 'cruise' && phase !== 'launch')) return
    frameTimes.push(dtMs)
    if (frameTimes.length < 40) return
    const sorted = [...frameTimes].sort((a, b) => a - b)
    frameTimes.length = 0
    if (sorted[20] > 26) {
      downgrades++
      makeStreaks(Math.round(streaks.length * 0.5))
      if (dpr > 1) { dpr = 1; resize() }
    }
  }

  const go = (p: Phase) => { phase = p; pt = 0 }

  // ---------- 画 ----------
  const bolts: Bolt[] = []

  /** 沿角度 a 从半径 r0 到 r1 画一条折线闪电；forkAlpha>0 时从中段分出一个叉 */
  function jagged(a: number, r0: number, r1: number, amp: number, seed: number, forkAlpha: number, maxSeg = 7) {
    const len = r1 - r0
    const n = Math.max(2, Math.min(maxSeg, 2 + Math.floor(len / 22)))
    const ca = Math.cos(a), sa = Math.sin(a)
    const px = -sa, py = ca
    let mx = 0, my = 0
    ctx.beginPath()
    ctx.moveTo(cx + ca * r0, cy + sa * r0)
    for (let i = 1; i < n; i++) {
      const r = r0 + (len * i) / n
      const off = (rnd(seed + i * 1.37) - 0.5) * 2 * amp
      const x0 = cx + ca * r + px * off, y0 = cy + sa * r + py * off
      ctx.lineTo(x0, y0)
      if (i === Math.floor(n / 2)) { mx = x0; my = y0 }
    }
    ctx.lineTo(cx + ca * r1, cy + sa * r1)
    ctx.stroke()
    if (forkAlpha > 0 && mx) {
      const fa = a + (rnd(seed + 9.1) > 0.5 ? 1 : -1) * (0.35 + rnd(seed + 3.3) * 0.35)
      const fl = len * (0.3 + rnd(seed + 5.5) * 0.2)
      const fca = Math.cos(fa), fsa = Math.sin(fa)
      const prev = ctx.globalAlpha, lw = ctx.lineWidth
      ctx.globalAlpha = Math.min(prev, forkAlpha)
      ctx.lineWidth = Math.max(0.5, lw * 0.6)
      const off = (rnd(seed + 7.7) - 0.5) * amp
      ctx.beginPath()
      ctx.moveTo(mx, my)
      ctx.lineTo(mx + fca * fl * 0.5 - fsa * off, my + fsa * fl * 0.5 + fca * off)
      ctx.lineTo(mx + fca * fl, my + fsa * fl)
      ctx.stroke()
      ctx.globalAlpha = prev
      ctx.lineWidth = lw
    }
  }

  const mono = (sz: number) => `${sz}px ${MONO}`

  function hud(p: number, inv: boolean, alpha = 0.75) {
    const fg = inv ? '#000' : '#fff'
    const fs = mob ? 9 : 11
    const pad = mob ? 14 : 18
    ctx.font = mono(fs)
    ctx.textBaseline = 'top'
    // 先给每段字垫一块黑底，不然隧道的拖尾会把上一帧的数字留成重影
    const put = (str: string, x0: number, y0: number, right = false) => {
      const w = ctx.measureText(str).width
      const left = right ? x0 - w : x0
      if (!inv) {
        ctx.globalAlpha = 1
        ctx.fillStyle = '#000'
        ctx.fillRect(left - 3, y0 - 2, w + 6, fs + 5)
      }
      ctx.globalAlpha = alpha
      ctx.fillStyle = fg
      ctx.textAlign = 'left'
      ctx.fillText(str, left, y0)
    }
    put('JKERORO.COM  //  SYS.BOOT', pad, 16)
    put('CN \u2708 HK \u2708 US   ' + String(Math.floor(clock * 1000) % 100000).padStart(5, '0') + 'MS', W - pad, 16, true)
    const st = (k: StageKey, label: string) => `${label} ${stages[k] ? '\u25A0' : '\u25A1'}`
    put(`${st('bgm', 'BGM')}  ${st('photo', 'IMG')}  ${st('muse', 'MUSE')}`, pad, H - 28 - fs - 6)
    put('VEL ' + String(Math.floor(Math.min(1, speed / 0.094) * 299792)).padStart(6, '0') + ' KM/S', pad, H - 28)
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

  function tunnel(dt: number, k: number) {
    // 半透明黑盖上一层 = 拖尾；越快拖尾越长
    ctx.fillStyle = `rgba(0,0,0,${0.55 - 0.4 * k})`
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = '#fff'
    const step = speed * (dt * 60)
    // 闪电的折点每秒换 18 次，线就会「噼啪」地抖
    const flick = Math.floor(clock * 18)
    for (const s of streaks) {
      s.z -= step * (0.6 + s.w)
      if (s.z <= 0.002) { s.z = 1; s.a = Math.random() * Math.PI * 2 }
      const r1 = R * (0.02 / s.z)
      const r2 = R * (0.02 / (s.z + speed * (3 + k * 14)))
      if (r1 > R * 1.2) continue
      const alpha = Math.min(1, (1 - s.z) * 1.4)
      ctx.globalAlpha = alpha
      ctx.lineWidth = 0.6 + (1 - s.z) * 2.2
      const len = r1 - r2
      // 大约三分之一的线是闪电，其余保持直线当速度感
      if (len < 18 || s.w < 0.65) {
        const ca = Math.cos(s.a), sa = Math.sin(s.a)
        ctx.beginPath()
        ctx.moveTo(cx + ca * r2, cy + sa * r2)
        ctx.lineTo(cx + ca * r1, cy + sa * r1)
        ctx.stroke()
        continue
      }
      // 长的线画成折线闪电，个别再分一个叉
      // 形状每秒只换 7 次，拖尾跟着同一条折线走，不会糊成一团
      const seed = s.id * 13.7 + Math.floor(clock * 7 + s.w * 3)
      const fork = s.w > 0.85 && len > 60
      jagged(s.a, r2, r1, Math.min(16, len * 0.12), seed, fork ? alpha * 0.7 : 0, 9)
    }
    // 偶尔从中心劈出一道大闪电，越快越频繁
    if (Math.random() < dt * (0.9 + k * 5)) {
      bolts.push({ a: Math.random() * Math.PI * 2, age: 0, life: 0.14 + Math.random() * 0.12, seed: Math.random() * 1000, reach: R * (0.55 + Math.random() * 0.55) })
    }
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i]
      b.age += dt
      if (b.age > b.life) { bolts.splice(i, 1); continue }
      if (rnd(b.seed + flick) < 0.25) continue // 闪烁：有几帧是灭的
      const bs = b.seed + Math.floor(clock * 30)
      // 外面一层粗的淡光当辉光，里面一条细的亮芯
      ctx.globalAlpha = 0.16
      ctx.lineWidth = 7
      jagged(b.a, R * 0.03, b.reach, 34, bs, 0, 14)
      ctx.globalAlpha = 1
      ctx.lineWidth = 1.6
      jagged(b.a, R * 0.03, b.reach, 34, bs, 0.75, 14)
    }
    ctx.globalAlpha = 1
    // 圆环脉冲
    for (let i = 0; i < 3; i++) {
      const rr = (clock * 1.6 + i / 3) % 1
      ctx.globalAlpha = (1 - rr) * 0.35 * Math.max(0.25, k)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(cx, cy, rr * R * 1.1, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    // 中心的核
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.arc(cx, cy, 2 + k * 3 + Math.sin(clock * 4) * 0.6, 0, Math.PI * 2)
    ctx.fill()
  }

  function giantType(k: number, f: number) {
    const inv = f % 2 === 0
    ctx.fillStyle = inv ? '#fff' : '#000'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = inv ? '#000' : '#fff'
    const word = WORDS[f % WORDS.length]
    let size = mob ? W * 0.28 : W * 0.2
    ctx.font = `700 ${size}px ${brand}`
    const tw = ctx.measureText(word).width
    size *= Math.min(1, (W * 0.94) / tw) * (1 + 0.08 * Math.sin(f))
    ctx.font = `700 ${size}px ${brand}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(word, cx, cy)
    ctx.textAlign = 'left'
    // 横向错位切片
    for (let i = 0; i < 6; i++) {
      const y = rnd(f * 7 + i) * H
      const h = 6 + rnd(f * 3 + i) * 40
      const dx = (rnd(f * 11 + i) - 0.5) * 80 * (1 - k * 0.6)
      ctx.drawImage(canvas, 0, y * dpr, W * dpr, h * dpr, dx, y, W, h)
    }
    hud(1, inv)
  }

  function collapse(k: number) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#fff'
    ctx.font = `700 ${(mob ? W * 0.25 : W * 0.18) * (1 - easeIn3(k)) + 1}px ${brand}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.globalAlpha = 1 - k
    ctx.fillText('JKERORO', cx, cy)
    ctx.globalAlpha = 1
    ctx.textAlign = 'left'
    ctx.beginPath()
    ctx.arc(cx, cy, 3 + k * 2, 0, Math.PI * 2)
    ctx.fill()
  }

  function iris(k: number) {
    const e = easeOut4(k)
    const rad = 4 + e * R * 1.08
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    // 圈外剩下的光线继续往外飞、慢慢消失
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1
    ctx.globalAlpha = (1 - k) * 0.6
    for (const s of streaks) {
      const r1 = R * (0.02 / Math.max(0.004, s.z))
      if (r1 < rad || r1 > R * 1.2) continue
      const ca = Math.cos(s.a), sa = Math.sin(s.a)
      const len = 30 + 80 * (1 - k)
      ctx.beginPath()
      ctx.moveTo(cx + ca * r1, cy + sa * r1)
      ctx.lineTo(cx + ca * (r1 + len), cy + sa * (r1 + len))
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    // 挖洞：圈里透出首页
    ctx.globalCompositeOperation = 'destination-out'
    const g = ctx.createRadialGradient(cx, cy, Math.max(0, rad - 24), cx, cy, rad)
    g.addColorStop(0, 'rgba(0,0,0,1)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(cx, cy, rad, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalCompositeOperation = 'source-over'
    // 圆环 = 窗口的边
    ctx.strokeStyle = '#fff'
    ctx.globalAlpha = Math.max(0, 1 - k * 1.1)
    ctx.lineWidth = 1.5 + (1 - k) * 4
    ctx.beginPath()
    ctx.arc(cx, cy, rad, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = Math.max(0, 0.35 - k * 0.5)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(cx, cy, rad * 0.82, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = 1
    // 开头一小团光，代替整屏白闪
    if (k < 0.25) {
      const gg = ctx.createRadialGradient(cx, cy, 0, cx, cy, 120)
      gg.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - k * 4)})`)
      gg.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = gg
      ctx.fillRect(cx - 120, cy - 120, 240, 240)
    }
  }

  function still() {
    // 减少动态效果：静止的黑底 + 中心点 + 一个细圆环 + HUD
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = '#fff'
    ctx.fillStyle = '#fff'
    ctx.globalAlpha = 0.3
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(cx, cy, Math.min(W, H) * 0.18, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.arc(cx, cy, 3, 0, Math.PI * 2)
    ctx.fill()
    hud(progress, false)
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

    if (reduced) {
      if (phase === 'fade') {
        const k = clamp01(pt / d.fade)
        still()
        if (k >= 1) { go('end'); onDone?.() }
      } else if (phase !== 'end') {
        still()
      }
      if (phase !== 'end') raf = requestAnimationFrame(frame)
      return
    }

    switch (phase) {
      case 'boot': {
        const k = clamp01(pt / d.boot)
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, W, H)
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, cy - 1, W * k, 2)
        ctx.fillRect(W * k - 40, cy - 1, 40, 2)
        ctx.globalAlpha = 0.25
        ctx.fillRect(0, cy - 8, W * k, 16)
        ctx.globalAlpha = 1
        if (k >= 1) go('cruise')
        break
      }
      case 'cruise': {
        // 加载中：速度跟着进度涨；加载完：稳在巡航速度，轻轻起伏
        const target = 0.005 + progress * 0.011 + (progress >= 1 ? Math.sin(clock * 2) * 0.0015 : 0)
        speed += (target - speed) * Math.min(1, dt * 3)
        const k = clamp01(speed / 0.094)
        tunnel(dt, k)
        hud(progress, false)
        break
      }
      case 'launch': {
        const k = clamp01(pt / d.launch)
        speed = launchFrom + easeIn3(k) * (0.094 - launchFrom)
        tunnel(dt, 0.25 + k * 0.75)
        if (k > 0.7 && rnd(Math.floor(clock * 30)) > 0.55) {
          ctx.fillStyle = '#fff'
          ctx.globalAlpha = 0.85
          ctx.fillRect(0, 0, W, H)
          ctx.globalAlpha = 1
        }
        hud(1, false)
        if (k >= 1) go('type')
        break
      }
      case 'type': {
        const k = clamp01(pt / d.type)
        giantType(k, Math.floor(pt * 15))
        if (k >= 1) go('collapse')
        break
      }
      case 'collapse': {
        const k = clamp01(pt / d.collapse)
        collapse(k)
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
      raf = requestAnimationFrame(frame)
    },
    setProgress(p, s) {
      progress = clamp01(p)
      stages = s
    },
    launch(o) {
      if (phase === 'launch' || phase === 'type' || phase === 'collapse' || phase === 'iris' || phase === 'fade' || phase === 'end') return
      quick = !!o.quick || quick
      onReveal = o.onReveal
      onDone = o.onDone
      if (reduced) { go('fade'); onReveal?.(); return }
      launchFrom = speed
      go('launch')
    },
    destroy() {
      running = false
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    },
  }
}
