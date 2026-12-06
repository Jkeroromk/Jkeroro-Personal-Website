/**
 * 黑板贴图（纯 2D canvas，不依赖 three.js）
 *
 * 一块黑板 = 四层叠起来：
 *   base   黑板底色 + 板擦留下的灰印子（擦黑板时会越擦越"脏"，像真的黑板）
 *   doodle 访客自己画的粉笔线（只在本地，不存）
 *   text   留言的粉笔字（每次换页 / 数据变了重画）
 *   grain  粉笔颗粒：把字和线随机抠掉一些小点，看起来是粉笔不是打印字
 * compose() 把它们合到 out 上，three.js 拿 out 当贴图。
 */

export const TEX_W = 1536

export const HAND_FONT = '"Caveat", "ZCOOL KuaiLe", "Kaiti SC", "STKaiti", cursive'

export interface BoardEntry {
  id: string
  name: string | null
  message: string
  emoji: string | null
  createdAt: string
  pinned: boolean
  likes: number
  fires: number
  hearts: number
  laughs: number
  wows: number
}

export interface Glyph { ch: string; x: number; y: number; w: number }

/** 一条留言在黑板上的排版结果（贴图像素坐标） */
export interface PlacedEntry {
  id: string
  /** 可点击范围 */
  box: { x: number; y: number; w: number; h: number }
  rot: number
  ox: number
  oy: number
  size: number
  glyphs: Glyph[] // 留言正文，逐字（写字动画按字数推进）
  sign: Glyph[] // "— 名字"
  meta: string // 日期 + 回应数
  metaPos: { x: number; y: number }
  pinned: boolean
}

// ── 小工具 ───────────────────────────────────────────────────

function hash(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}
function seeded(seed: number) {
  let a = seed || 1
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

// 中日韩字一个一个断行，拉丁字母按单词断
const TOKEN = /[⺀-鿿가-힯＀-￯]|\s+|[^\s⺀-鿿가-힯＀-￯]+/g

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const tokens = text.replace(/\s+/g, ' ').match(TOKEN) ?? []
  const lines: string[] = []
  let line = ''
  for (const tk of tokens) {
    if (ctx.measureText(line + tk).width > maxW && line.trim()) {
      lines.push(line.trimEnd())
      line = tk.trimStart()
      // 一个单词比整行还长：硬切
      while (ctx.measureText(line).width > maxW && line.length > 1) {
        let cut = line.length - 1
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--
        lines.push(line.slice(0, cut))
        line = line.slice(cut)
      }
    } else line += tk
  }
  if (line.trim()) lines.push(line.trimEnd())
  return lines
}

function glyphsOf(ctx: CanvasRenderingContext2D, lines: string[], lineH: number, x0 = 0, y0 = 0): Glyph[] {
  const out: Glyph[] = []
  lines.forEach((l, i) => {
    let x = x0
    for (const ch of Array.from(l)) {
      const w = ctx.measureText(ch).width
      out.push({ ch, x, y: y0 + i * lineH, w })
      x += w
    }
  })
  return out
}

// ── 黑板 ─────────────────────────────────────────────────────

export interface Board {
  out: HTMLCanvasElement
  width: number
  height: number
  /** 留言区的上下边界（贴图像素） */
  top: number
  bottom: number
  paginate(entries: BoardEntry[]): BoardEntry[][]
  layout(entries: BoardEntry[]): PlacedEntry[]
  /** 重画字：progress 为 null = 全写完；否则 Map<id, 已写出的比例 0..1> */
  drawText(items: PlacedEntry[], progress?: Map<string, number> | null, pageLabel?: string): void
  /** 增量写字：只画第 from..to 个字（写字动画用，不整张重画） */
  drawGlyphs(item: PlacedEntry, from: number, to: number): void
  /** 一条写完后补上日期 / 回应数 / 置顶星 */
  drawMeta(item: PlacedEntry): void
  /** 某条留言当前最后一个字的位置（粉笔头跟着它走） */
  penAt(item: PlacedEntry, p: number): { x: number; y: number }
  /** 板擦擦过一段：抠掉字 + 在底板留下灰印 */
  erase(x0: number, y0: number, x1: number, y1: number, r: number): void
  /** 访客画的线 */
  doodle(x0: number, y0: number, x1: number, y1: number): void
  eraseDoodles(x0: number, y0: number, x1: number, y1: number, r: number): void
  clearDoodles(): void
  hasDoodles(): boolean
  compose(): void
  hit(items: PlacedEntry[], x: number, y: number): PlacedEntry | null
}

export function createBoard(opts: { aspect: number; title: string; subtitle: string; locale: string; scale?: number }): Board {
  // 排版一律用 1536 宽的"逻辑像素"；实际画布按 scale 缩小（省内存、省每帧上传到显卡的量）
  const W = TEX_W
  const H = Math.round(TEX_W / opts.aspect)
  const k = opts.scale ?? 1
  const PW = Math.round(W * k), PH = Math.round(H * k)
  const out = canvas(PW, PH)
  const base = canvas(PW, PH)
  const doodleC = canvas(PW, PH)
  const text = canvas(PW, PH)
  const octx = out.getContext('2d')!
  const bctx = base.getContext('2d')!
  const dctx = doodleC.getContext('2d')!
  const tctx = text.getContext('2d')!
  for (const c of [bctx, dctx, tctx]) c.setTransform(k, 0, 0, k, 0, 0)
  let doodled = false

  // 底板：深灰黑 + 一层层擦过的灰印 + 细噪点
  {
    const rnd = seeded(7)
    bctx.fillStyle = '#1c1e1d'
    bctx.fillRect(0, 0, W, H)
    for (let i = 0; i < 46; i++) {
      const x = rnd() * W, y = rnd() * H, rw = 140 + rnd() * 360, rh = 40 + rnd() * 90
      const g = bctx.createRadialGradient(0, 0, 0, 0, 0, rw)
      g.addColorStop(0, `rgba(255,255,255,${0.012 + rnd() * 0.035})`)
      g.addColorStop(1, 'rgba(255,255,255,0)')
      bctx.save()
      bctx.translate(x, y)
      bctx.rotate((rnd() - 0.5) * 0.5)
      bctx.scale(1, rh / rw)
      bctx.fillStyle = g
      bctx.fillRect(-rw, -rw, rw * 2, rw * 2)
      bctx.restore()
    }
    // 细噪点：一块 256 的小图平铺，不逐像素算整张
    const tile = canvas(256, 256)
    const tc = tile.getContext('2d')!
    const id = tc.createImageData(256, 256)
    const d = id.data
    for (let i = 0; i < d.length; i += 4) {
      const n = rnd() < 0.5 ? 255 : 0
      d[i] = d[i + 1] = d[i + 2] = n
      d[i + 3] = Math.round(rnd() * 9)
    }
    tc.putImageData(id, 0, 0)
    bctx.fillStyle = bctx.createPattern(tile, 'repeat')!
    bctx.fillRect(0, 0, W, H)
  }
  // 粉笔颗粒遮罩：一块 512 的小图平铺，destination-out 用
  const grainPat = (() => {
    const rnd = seeded(11)
    const g = canvas(512, 512)
    const gc = g.getContext('2d')!
    for (let i = 0; i < (512 * 512) / 70; i++) {
      gc.fillStyle = `rgba(0,0,0,${0.35 + rnd() * 0.6})`
      gc.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 2.2, 1 + rnd() * 2.2)
    }
    return tctx.createPattern(g, 'repeat')!
  })()
  function grainRect(x: number, y: number, w: number, h: number) {
    tctx.globalCompositeOperation = 'destination-out'
    tctx.fillStyle = grainPat
    tctx.fillRect(x, y, w, h)
    tctx.globalCompositeOperation = 'source-over'
  }

  const PAD = 92
  const top = 385
  const bottom = H - 120
  const SIZE = 76
  const font = (px: number) => `${px}px ${HAND_FONT}`

  function layoutOne(ctx: CanvasRenderingContext2D, e: BoardEntry, y: number) {
    const rnd = seeded(hash(e.id))
    const size = e.message.length > 70 ? SIZE * 0.86 : SIZE
    const lineH = size * 1.12
    const ox = PAD + 6 + rnd() * 34
    const maxW = W - ox - PAD - 40
    ctx.font = font(size)
    const lines = wrap(ctx, e.message, maxW)
    const glyphs = glyphsOf(ctx, lines, lineH)
    const bodyH = lines.length * lineH
    ctx.font = font(size * 0.78)
    const signText = `— ${e.name ?? 'anon'}`
    const signW = ctx.measureText(signText).width
    const lastW = (() => { ctx.font = font(size); return ctx.measureText(lines[lines.length - 1] ?? '').width })()
    ctx.font = font(size * 0.78)
    // 名字接在最后一行后面放得下就放后面，否则另起一行靠右
    const inline = lastW + signW + 70 < maxW
    const sx = inline ? lastW + 44 : Math.max(60, Math.min(maxW - signW, 120 + rnd() * 200))
    const sy = inline ? bodyH - lineH + size * 0.16 : bodyH + 6
    const sign = glyphsOf(ctx, [signText], 0, sx, sy)
    const counts = [
      ['👍', e.likes], ['🔥', e.fires], ['❤️', e.hearts], ['😂', e.laughs], ['😮', e.wows],
    ].filter(([, n]) => (n as number) > 0).map(([em, n]) => `${em}${n}`).join('  ')
    const date = new Date(e.createdAt).toLocaleDateString(opts.locale, { month: 'short', day: 'numeric' })
    const meta = [e.emoji ?? '', date, counts].filter(Boolean).join('   ')
    const metaY = (inline ? bodyH : bodyH + size * 0.86) + 8
    const h = metaY + size * 0.62
    const rot = (rnd() - 0.5) * 0.045
    return {
      id: e.id, rot, ox, oy: y, size, glyphs, sign, meta,
      metaPos: { x: 4, y: metaY },
      pinned: e.pinned,
      box: { x: ox - 30, y: y - 20, w: maxW + 60, h: h + 30 },
      height: h,
    }
  }

  function paginate(entries: BoardEntry[]) {
    const pages: BoardEntry[][] = []
    let cur: BoardEntry[] = []
    let y = top
    for (const e of entries) {
      const h = layoutOne(tctx, e, y).height + 40 + (hash(e.id) % 20)
      if (cur.length && y + h > bottom) {
        pages.push(cur)
        cur = []
        y = top
      }
      cur.push(e)
      y += h
    }
    if (cur.length) pages.push(cur)
    return pages.length ? pages : [[]]
  }

  function layout(entries: BoardEntry[]): PlacedEntry[] {
    let y = top
    return entries.map(e => {
      const p = layoutOne(tctx, e, y)
      // 留言之间的空隙随机一点，不要排得像表格
      y += p.height + 40 + (hash(e.id) % 20)
      return p
    })
  }

  function setChalk(ctx: CanvasRenderingContext2D, a: number) {
    ctx.fillStyle = `rgba(238,238,230,${a})`
    ctx.strokeStyle = `rgba(238,238,230,${a})`
  }

  function header(pageLabel?: string) {
    tctx.save()
    tctx.translate(PAD - 6, 60)
    tctx.rotate(-0.02)
    setChalk(tctx, 0.94)
    tctx.textBaseline = 'top'
    tctx.font = font(150)
    tctx.fillText(opts.title, 0, 0)
    tctx.font = font(64)
    setChalk(tctx, 0.68)
    tctx.fillText(opts.subtitle, 8, 158)
    tctx.lineWidth = 5
    tctx.lineCap = 'round'
    tctx.beginPath()
    tctx.moveTo(0, 246)
    tctx.quadraticCurveTo(380, 238, 760, 230)
    tctx.stroke()
    tctx.restore()
    // 右上角 JK 圈
    tctx.save()
    setChalk(tctx, 0.6)
    tctx.lineWidth = 5
    tctx.beginPath()
    tctx.ellipse(W - 190, 150, 78, 74, -0.1, 0.2, Math.PI * 2.08)
    tctx.stroke()
    tctx.font = font(92)
    tctx.textAlign = 'center'
    tctx.textBaseline = 'middle'
    tctx.fillText('JK', W - 192, 152)
    tctx.restore()
    if (pageLabel) {
      tctx.save()
      setChalk(tctx, 0.5)
      tctx.font = font(52)
      tctx.textAlign = 'right'
      tctx.textBaseline = 'bottom'
      tctx.fillText(pageLabel, W - PAD, H - 40)
      tctx.restore()
    }
  }

  function drawText(items: PlacedEntry[], progress?: Map<string, number> | null, pageLabel?: string) {
    tctx.globalCompositeOperation = 'source-over'
    tctx.clearRect(0, 0, W, H)
    header(pageLabel)
    tctx.textBaseline = 'top'
    for (const it of items) {
      const p = progress ? progress.get(it.id) ?? 1 : 1
      if (p <= 0) continue
      const total = it.glyphs.length + it.sign.length
      const shown = Math.floor(p * total + 1e-6)
      tctx.save()
      tctx.translate(it.ox, it.oy)
      tctx.rotate(it.rot)
      setChalk(tctx, 0.93)
      tctx.font = font(it.size)
      for (let i = 0; i < Math.min(shown, it.glyphs.length); i++) {
        const g = it.glyphs[i]
        tctx.fillText(g.ch, g.x, g.y)
      }
      if (shown > it.glyphs.length) {
        setChalk(tctx, 0.62)
        tctx.font = font(it.size * 0.78)
        for (let i = 0; i < shown - it.glyphs.length; i++) {
          const g = it.sign[i]
          tctx.fillText(g.ch, g.x, g.y)
        }
      }
      if (p >= 1) metaOf(it)
      tctx.restore()
    }
    grainRect(0, 0, W, H)
  }

  function metaOf(it: PlacedEntry) {
    tctx.globalAlpha = 0.5
    tctx.font = `${Math.round(it.size * 0.5)}px "Outfit", system-ui, sans-serif`
    tctx.fillStyle = 'rgb(238,238,230)'
    tctx.fillText(it.meta, it.metaPos.x, it.metaPos.y)
    tctx.globalAlpha = 1
    if (!it.pinned) return
    // 置顶：左边画一颗粉笔星
    setChalk(tctx, 0.75)
    tctx.lineWidth = 4
    tctx.beginPath()
    for (let j = 0; j < 5; j++) {
      const a = -Math.PI / 2 + (j * 4 * Math.PI) / 5
      const x = -40 + Math.cos(a) * 18, y = it.size * 0.45 + Math.sin(a) * 18
      if (j) tctx.lineTo(x, y)
      else tctx.moveTo(x, y)
    }
    tctx.closePath()
    tctx.stroke()
  }

  function drawGlyphs(it: PlacedEntry, from: number, to: number) {
    if (to <= from) return
    tctx.save()
    tctx.translate(it.ox, it.oy)
    tctx.rotate(it.rot)
    tctx.textBaseline = 'top'
    for (let i = from; i < to; i++) {
      const body = i < it.glyphs.length
      const g = body ? it.glyphs[i] : it.sign[i - it.glyphs.length]
      if (!g) continue
      const size = body ? it.size : it.size * 0.78
      setChalk(tctx, body ? 0.93 : 0.62)
      tctx.font = font(size)
      tctx.fillText(g.ch, g.x, g.y)
      // 只在这个字的格子里加颗粒（格子互不重叠，不会重复抠）
      grainRect(g.x, g.y - size * 0.06, g.w, size * 1.12)
    }
    tctx.restore()
  }

  function drawMeta(it: PlacedEntry) {
    tctx.save()
    tctx.translate(it.ox, it.oy)
    tctx.rotate(it.rot)
    tctx.textBaseline = 'top'
    metaOf(it)
    tctx.restore()
  }

  function penAt(it: PlacedEntry, p: number) {
    const total = it.glyphs.length + it.sign.length
    const i = Math.min(total - 1, Math.max(0, Math.floor(p * total)))
    const g = i < it.glyphs.length ? it.glyphs[i] : it.sign[i - it.glyphs.length]
    const lx = (g?.x ?? 0) + it.size * 0.25, ly = (g?.y ?? 0) + it.size * 0.6
    const c = Math.cos(it.rot), s = Math.sin(it.rot)
    return { x: it.ox + lx * c - ly * s, y: it.oy + lx * s + ly * c }
  }

  function softStroke(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, r: number) {
    ctx.lineCap = 'round'
    ctx.lineWidth = r * 2
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.stroke()
  }

  function erase(x0: number, y0: number, x1: number, y1: number, r: number) {
    tctx.globalCompositeOperation = 'destination-out'
    tctx.strokeStyle = 'rgba(0,0,0,0.85)'
    softStroke(tctx, x0, y0, x1, y1, r)
    tctx.globalCompositeOperation = 'source-over'
    eraseDoodles(x0, y0, x1, y1, r)
  }

  function eraseDoodles(x0: number, y0: number, x1: number, y1: number, r: number) {
    if (!doodled) return
    dctx.globalCompositeOperation = 'destination-out'
    dctx.strokeStyle = 'rgba(0,0,0,0.9)'
    softStroke(dctx, x0, y0, x1, y1, r)
    dctx.globalCompositeOperation = 'source-over'
  }

  function doodle(x0: number, y0: number, x1: number, y1: number) {
    doodled = true
    dctx.lineCap = 'round'
    // 粉笔线：几条细线叠起来，边缘毛一点
    for (let k = 0; k < 3; k++) {
      const j = () => (Math.random() - 0.5) * 3
      dctx.strokeStyle = `rgba(238,238,230,${0.32 + Math.random() * 0.25})`
      dctx.lineWidth = 2.5 + Math.random() * 3
      dctx.beginPath()
      dctx.moveTo(x0 + j(), y0 + j())
      dctx.lineTo(x1 + j(), y1 + j())
      dctx.stroke()
    }
    // 颗粒：沿线随机抠几点
    dctx.globalCompositeOperation = 'destination-out'
    const len = Math.hypot(x1 - x0, y1 - y0)
    for (let i = 0; i < len / 2; i++) {
      const t = Math.random()
      dctx.fillStyle = 'rgba(0,0,0,0.8)'
      dctx.fillRect(x0 + (x1 - x0) * t + (Math.random() - 0.5) * 8, y0 + (y1 - y0) * t + (Math.random() - 0.5) * 8, 2, 2)
    }
    dctx.globalCompositeOperation = 'source-over'
  }

  function compose() {
    octx.drawImage(base, 0, 0)
    if (doodled) octx.drawImage(doodleC, 0, 0)
    octx.drawImage(text, 0, 0)
  }

  function hit(items: PlacedEntry[], x: number, y: number) {
    for (const it of items) {
      const b = it.box
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return it
    }
    return null
  }

  return {
    out, width: W, height: H, top, bottom,
    paginate, layout, drawText, drawGlyphs, drawMeta, penAt, erase, doodle, eraseDoodles,
    clearDoodles() { dctx.clearRect(0, 0, W, H); doodled = false },
    hasDoodles: () => doodled,
    compose, hit,
  }
}
