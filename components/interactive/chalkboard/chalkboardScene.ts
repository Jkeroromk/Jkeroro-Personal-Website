/**
 * 3D 黑板留言墙（纯 three.js，不依赖 React）
 *
 * 画面：一块挂着的教室黑板，木框，下面有粉笔槽，槽里三根粉笔和一个板擦。
 * - 留言用粉笔字写在黑板上，一页放得下几条就放几条
 * - 翻页：板擦飞上去来回擦一遍，再把下一页一条条写出来
 * - 新留言：粉笔从槽里飞上去，一个字一个字写出来
 * - 鼠标拖动 = 在黑板上画画（手机要先打开"画画"）；点板擦 = 把画的擦掉
 * - 点一条留言 → onEntryClick（外面弹出回应面板）；点粉笔 → onChalkClick（外面打开写留言）
 *
 * 黑板正对镜头、不跟鼠标晃；只在看得见、并且有东西在动的时候才渲染。
 */
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { createBoard, type BoardEntry, type PlacedEntry } from './chalkTexture'

export interface ChalkboardOptions {
  title: string
  subtitle: string
  locale: string
  onEntryClick?: (id: string, clientX: number, clientY: number) => void
  onChalkClick?: () => void
  onPage?: (page: number, pages: number) => void
}

export interface ChalkboardScene {
  setEntries(entries: BoardEntry[], opts?: { writeId?: string }): void
  goTo(page: number): void
  setDrawMode(on: boolean): void
  wipeDoodles(): void
  dispose(): void
}

const BOARD_W = 4
const BOARD_ASPECT = 0.95 // 宽 / 高
const BOARD_H = BOARD_W / BOARD_ASPECT
const FRAME_T = 0.13
const TRAY_Y = -BOARD_H / 2 - FRAME_T - 0.03

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export function createChalkboardScene(container: HTMLElement, opts: ChalkboardOptions): ChalkboardScene {
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

  // ── 渲染器（创建失败会抛错，外面接住后退回旧版列表） ──
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  renderer.setPixelRatio(dpr)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y;outline:none'
  canvas.tabIndex = -1
  container.appendChild(canvas)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50)

  // ── 灯 ──
  scene.add(new THREE.AmbientLight(0xffffff, 0.22))
  const spot = new THREE.SpotLight(0xfff4e6, 70, 22, 0.62, 0.65, 1.5)
  spot.position.set(0, 4.6, 5.2)
  spot.target.position.set(0, -0.2, 0)
  spot.castShadow = true
  spot.shadow.mapSize.set(512, 512)
  spot.shadow.bias = -0.0004
  scene.add(spot, spot.target)
  const fill = new THREE.PointLight(0xaabbff, 4, 14)
  fill.position.set(-4, 0.5, 3.5)
  scene.add(fill)

  // ── 黑板 ──
  // 贴图 1152 宽：黑板在页面上最宽 550px，这已经是 2 倍清晰度，再大只是白白多传显卡
  const board = createBoard({ aspect: BOARD_ASPECT, title: opts.title, subtitle: opts.subtitle, locale: opts.locale, scale: 0.75 })
  const tex = new THREE.CanvasTexture(board.out)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const rig = new THREE.Group()
  scene.add(rig)
  const surface = new THREE.Mesh(
    new THREE.PlaneGeometry(BOARD_W, BOARD_H),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.93, metalness: 0 }),
  )
  surface.receiveShadow = true
  rig.add(surface)

  const wood = new THREE.MeshStandardMaterial({ color: 0x2b2723, roughness: 0.72 })
  const geos: THREE.BufferGeometry[] = []
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
    const g = new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.25)
    geos.push(g)
    const m = new THREE.Mesh(g, mat)
    m.position.set(x, y, z)
    m.castShadow = true
    m.receiveShadow = true
    rig.add(m)
    return m
  }
  const ft = FRAME_T
  box(BOARD_W + ft * 2, ft, 0.12, wood, 0, BOARD_H / 2 + ft / 2, 0.04)
  box(BOARD_W + ft * 2, ft, 0.12, wood, 0, -BOARD_H / 2 - ft / 2, 0.04)
  box(ft, BOARD_H, 0.12, wood, -BOARD_W / 2 - ft / 2, 0, 0.04)
  box(ft, BOARD_H, 0.12, wood, BOARD_W / 2 + ft / 2, 0, 0.04)
  box(BOARD_W * 0.94, 0.05, 0.3, wood, 0, TRAY_Y, 0.17) // 粉笔槽
  box(BOARD_W * 0.94, 0.08, 0.03, wood, 0, TRAY_Y + 0.03, 0.31)

  // 粉笔
  const chalkMat = new THREE.MeshStandardMaterial({ color: 0xf3f1ea, roughness: 1 })
  const chalkGeo = new THREE.CylinderGeometry(0.03, 0.032, 0.3, 12)
  geos.push(chalkGeo)
  const chalks: THREE.Mesh[] = []
  const chalkRest: { p: THREE.Vector3; r: THREE.Euler }[] = []
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Mesh(chalkGeo, chalkMat)
    c.position.set(BOARD_W * 0.16 + i * 0.36, TRAY_Y + 0.055, 0.16 + (i % 2) * 0.05)
    c.rotation.set(0, 0, Math.PI / 2 + (i - 1) * 0.18)
    c.castShadow = true
    chalkRest.push({ p: c.position.clone(), r: c.rotation.clone() })
    rig.add(c)
    chalks.push(c)
  }
  // 板擦：深色木背 + 浅灰毡
  const eraser = new THREE.Group()
  const eb = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.1, 0.2, 2, 0.03), new THREE.MeshStandardMaterial({ color: 0x3b3a38, roughness: 0.55 }))
  const ef = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.05, 0.19), new THREE.MeshStandardMaterial({ color: 0xc9c8c2, roughness: 1 }))
  geos.push(eb.geometry, ef.geometry)
  ef.position.y = -0.07
  eb.castShadow = ef.castShadow = true
  eraser.add(eb, ef)
  const eraserRest = { p: new THREE.Vector3(-BOARD_W * 0.27, TRAY_Y + 0.1, 0.17), r: new THREE.Euler(0, 0, 0) }
  eraser.position.copy(eraserRest.p)
  rig.add(eraser)

  // ── 贴图坐标 ↔ 黑板局部坐标 ──
  const toLocal = (x: number, y: number, z = 0.02) =>
    new THREE.Vector3((x / board.width - 0.5) * BOARD_W, (0.5 - y / board.height) * BOARD_H, z)

  // ── 状态 ──
  let entries: BoardEntry[] = []
  let pages: BoardEntry[][] = [[]]
  let page = 0
  let placed: PlacedEntry[] = []
  let progress: Map<string, number> | null = null
  let busy = false
  let queued: (() => void) | null = null
  let disposed = false
  let drawMode = false
  let firstShown = false
  let dirtyTex = true
  let needsFrame = true
  let visible = false
  let raf = 0
  let inFrame = false

  const pageLabel = () => (pages.length > 1 ? `${page + 1} / ${pages.length}` : '')
  function redrawText() {
    board.drawText(placed, progress, pageLabel())
    dirtyTex = true
    kick()
  }

  // ── 小补间 ──
  type Tween = { t0: number; dur: number; fn: (k: number) => void; done: () => void }
  const tweens = new Set<Tween>()
  const tween = (dur: number, fn: (k: number) => void) =>
    new Promise<void>(done => {
      if (reduceMotion || document.hidden) { fn(1); done(); return }
      tweens.add({ t0: performance.now(), dur: dur * 1000, fn, done })
      kick()
    })

  async function moveTo(obj: THREE.Object3D, p: THREE.Vector3, r: THREE.Euler, dur: number) {
    const p0 = obj.position.clone(), r0 = obj.rotation.clone()
    await tween(dur, k => {
      const e = easeInOut(k)
      obj.position.lerpVectors(p0, p, e)
      obj.position.z += Math.sin(Math.PI * e) * 0.25
      obj.rotation.set(lerp(r0.x, r.x, e), lerp(r0.y, r.y, e), lerp(r0.z, r.z, e))
    })
  }

  // 板擦横着来回擦 rows 趟（节奏和黑胶翻唱片差不多，整次换页一秒内）
  async function wipe(rows: number, y0: number, y1: number, textToo: boolean) {
    const facing = new THREE.Euler(Math.PI / 2, 0, 0) // 毡面贴着黑板
    const r = (y1 - y0) / rows / 2 + 30
    const pts: [number, number][] = []
    for (let i = 0; i < rows; i++) {
      const y = y0 + (i + 0.5) * ((y1 - y0) / rows)
      const xs = i % 2 ? [board.width - 120, 120] : [120, board.width - 120]
      pts.push([xs[0], y], [xs[1], y])
    }
    await moveTo(eraser, toLocal(pts[0][0], pts[0][1], 0.08), facing, 0.2)
    let last = pts[0]
    const seg = pts.length - 1
    await tween(0.075 * seg, k => {
      const f = k * seg
      const i = Math.min(seg - 1, Math.floor(f))
      const t = f - i
      const a = pts[i], b = pts[i + 1]
      const x = lerp(a[0], b[0], t), y = lerp(a[1], b[1], t)
      if (textToo) board.erase(last[0], last[1], x, y, r)
      else board.eraseDoodles(last[0], last[1], x, y, r)
      last = [x, y]
      eraser.position.copy(toLocal(x, y, 0.08 + Math.sin(f * Math.PI) * 0.01))
      dirtyTex = true
    })
    if (!textToo) board.clearDoodles()
    dirtyTex = true
    kick()
  }
  const eraserHome = () => moveTo(eraser, eraserRest.p, eraserRest.r, 0.25)

  // 写字：只把新出现的字补画上去，不整张重画
  // pen = 有粉笔跟着一个字一个字写（新留言）；'intro' = 黑板第一次滑进视野，粉笔把这一页一条条写出来；
  // 否则整页几条一起快速写出来（翻页）
  async function write(items: PlacedEntry[], pen: boolean | 'intro') {
    progress = new Map(placed.map(it => [it.id, items.includes(it) ? 0 : 1]))
    redrawText()
    const shown = new Map(items.map(it => [it.id, 0]))
    const step = (it: PlacedEntry, k: number) => {
      const total = it.glyphs.length + it.sign.length
      const n = Math.floor(k * total + 1e-6)
      const prev = shown.get(it.id) ?? 0
      if (n > prev) {
        board.drawGlyphs(it, prev, n)
        shown.set(it.id, n)
        if (n >= total) board.drawMeta(it)
        dirtyTex = true
      }
    }
    if (pen === 'intro' && items.length) {
      // 整页最多大约 3.5 秒写完，条数多就每条写快一点
      const chalk = chalks[1]
      const per = Math.min(1.1, 3.2 / items.length)
      for (const it of items) {
        const p0 = board.penAt(it, 0)
        await moveTo(chalk, toLocal(p0.x, p0.y, 0.16), new THREE.Euler(-0.5, 0, -0.5), 0.16)
        const n = it.glyphs.length + it.sign.length
        await tween(clamp(n * 0.025, 0.3, per), k => {
          step(it, k)
          const p = board.penAt(it, k)
          const v = toLocal(p.x, p.y, 0.16)
          chalk.position.set(v.x + Math.sin(k * 90) * 0.01, v.y + Math.cos(k * 70) * 0.012, v.z)
        })
        step(it, 1)
      }
      progress = null
      await moveTo(chalk, chalkRest[1].p, chalkRest[1].r, 0.35)
      return
    }
    if (pen === true) {
      const chalk = chalks[1]
      const it = items[0]
      const p0 = board.penAt(it, 0)
      await moveTo(chalk, toLocal(p0.x, p0.y, 0.16), new THREE.Euler(-0.5, 0, -0.5), 0.35)
      const n = it.glyphs.length + it.sign.length
      await tween(clamp(n * 0.05, 0.6, 3), k => {
        step(it, k)
        const p = board.penAt(it, k)
        const v = toLocal(p.x, p.y, 0.16)
        chalk.position.set(v.x + Math.sin(k * 90) * 0.01, v.y + Math.cos(k * 70) * 0.012, v.z)
      })
      step(it, 1)
      progress = null
      await moveTo(chalk, chalkRest[1].p, chalkRest[1].r, 0.35)
      return
    }
    await tween(0.45, k => { for (const it of items) step(it, k) })
    for (const it of items) step(it, 1)
    progress = null
  }

  function lay() {
    placed = board.layout(pages[page] ?? [])
    opts.onPage?.(page, pages.length)
  }

  async function run(job: () => Promise<void>) {
    if (busy) { queued = () => run(job); return }
    busy = true
    try { await job() } finally {
      busy = false
      const q = queued
      queued = null
      q?.()
    }
  }

  // ── 对外 ──
  function setEntries(next: BoardEntry[], o: { writeId?: string } = {}) {
    const hadEntries = entries.length > 0
    entries = next
    pages = board.paginate(entries)
    if (o.writeId) {
      run(async () => {
        const wasOther = page !== 0
        if (wasOther) { await wipe(3, board.top - 20, board.bottom, true); eraserHome() }
        page = 0
        lay()
        const target = placed.find(p => p.id === o.writeId)
        if (target) {
          await write([target], true)
        } else redrawText()
      })
      return
    }
    page = Math.min(page, pages.length - 1)
    lay()
    // 第一次有数据且已经在视口里：把第一页写出来
    if (!hadEntries && firstShown && !reduceMotion) run(() => write(placed, 'intro'))
    else if (!busy) redrawText()
  }

  function goTo(p: number) {
    const target = clamp(p, 0, pages.length - 1)
    if (target === page) return
    run(async () => {
      await wipe(3, board.top - 20, board.bottom, true)
      page = target
      lay()
      await Promise.all([eraserHome(), write(placed, false)])
    })
  }

  function wipeDoodles() {
    if (!board.hasDoodles()) return
    run(async () => { await wipe(4, 40, board.height - 40, false); await eraserHome() })
  }

  // ── 指针：点击 / 画画 / 视差 ──
  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  function pick(e: PointerEvent) {
    const r = canvas.getBoundingClientRect()
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const hits = ray.intersectObjects([surface, eraser, ...chalks], true)
    const h = hits[0]
    if (!h) return null
    if (chalks.includes(h.object as THREE.Mesh)) return { kind: 'chalk' as const }
    if (h.object.parent === eraser) return { kind: 'eraser' as const }
    if (h.object === surface && h.uv) return { kind: 'board' as const, x: h.uv.x * board.width, y: (1 - h.uv.y) * board.height }
    return null
  }

  let down: { x: number; y: number; t: number; id: number; drawing: boolean; last: [number, number] | null } | null = null
  const canDraw = (e: PointerEvent) => drawMode || e.pointerType === 'mouse'
  const onDown = (e: PointerEvent) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, drawing: false, last: null }
    if (drawMode) canvas.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent) => {
    if (down && down.id === e.pointerId && canDraw(e)) {
      if (!down.drawing && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) {
        down.drawing = true
        if (!drawMode) canvas.setPointerCapture(e.pointerId)
      }
      if (down.drawing) {
        const p = pick(e)
        if (p?.kind === 'board') {
          if (down.last) board.doodle(down.last[0], down.last[1], p.x, p.y)
          down.last = [p.x, p.y]
          dirtyTex = true
          kick()
        } else down.last = null
      }
      return
    }
    if (e.pointerType === 'mouse' && !down) {
      const p = pick(e)
      const clickable = p && (p.kind !== 'board' || board.hit(placed, p.x, p.y))
      canvas.style.cursor = clickable ? 'pointer' : p ? 'crosshair' : 'default'
    }
  }
  const onUp = (e: PointerEvent) => {
    const d = down
    down = null
    if (!d || d.id !== e.pointerId || d.drawing) return
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.t > 600) return
    const p = pick(e)
    if (!p) return
    if (p.kind === 'chalk') opts.onChalkClick?.()
    else if (p.kind === 'eraser') wipeDoodles()
    else if (!drawMode) {
      const it = board.hit(placed, p.x, p.y)
      if (it) opts.onEntryClick?.(it.id, e.clientX, e.clientY)
    }
  }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', () => { down = null })

  function setDrawMode(on: boolean) {
    drawMode = on
    canvas.style.touchAction = on ? 'none' : 'pan-y'
    canvas.style.cursor = on ? 'crosshair' : 'default'
  }

  // ── 尺寸：让整块黑板（含粉笔槽）刚好装进容器 ──
  function resize() {
    const w = container.clientWidth, h = container.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    const needH = BOARD_H + FRAME_T * 2 + 0.38
    const needW = BOARD_W + FRAME_T * 2 + 0.35
    const fovV = THREE.MathUtils.degToRad(camera.fov)
    const distH = needH / 2 / Math.tan(fovV / 2)
    const distW = needW / 2 / (Math.tan(fovV / 2) * camera.aspect)
    const dist = Math.max(distH, distW)
    // 正对黑板，不歪不晃
    camera.position.set(0, -0.12, dist)
    camera.lookAt(0, -0.12, 0)
    camera.updateProjectionMatrix()
    kick()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(container)
  resize()

  // ── 循环（看不见时停） ──
  const io = new IntersectionObserver(([en]) => {
    visible = en.isIntersecting
    if (visible && !firstShown) {
      firstShown = true
      if (entries.length && !reduceMotion) run(() => write(placed, 'intro'))
    }
    if (visible) kick()
  }, { threshold: 0.2 })
  io.observe(container)
  const onVis = () => {
    if (document.hidden) {
      for (const tw of [...tweens]) { tweens.delete(tw); tw.fn(1); tw.done() }
    } else kick()
  }
  document.addEventListener('visibilitychange', onVis)

  function kick() {
    needsFrame = true
    if (!raf && !inFrame && !disposed) raf = requestAnimationFrame(frame)
  }
  let slow = 0
  let lastUpload = 0
  let last = performance.now()
  function frame() {
    raf = 0
    if (disposed || document.hidden || !visible) return
    inFrame = true
    const now = performance.now()
    const dt = now - last
    last = now
    for (const tw of [...tweens]) {
      const k = clamp((now - tw.t0) / tw.dur, 0, 1)
      tw.fn(k)
      if (k >= 1) { tweens.delete(tw); tw.done() }
    }
    // 贴图最多每秒 30 次重新合成 + 上传显卡（写字 / 擦黑板时最吃的就是这一步）
    let pendingTex = false
    if (dirtyTex) {
      if (now - lastUpload >= 33) { board.compose(); tex.needsUpdate = true; dirtyTex = false; lastUpload = now }
      else pendingTex = true
    }
    renderer.render(scene, camera)
    needsFrame = false
    // 掉帧就降分辨率
    if (dt > 40 && tweens.size) { if (++slow > 12) { spot.castShadow = false; if (dpr > 1) { dpr = 1; renderer.setPixelRatio(1); resize() } slow = 0 } } else slow = 0
    inFrame = false
    if (tweens.size || needsFrame || pendingTex) raf = requestAnimationFrame(frame)
  }

  board.drawText([], null)

  return {
    setEntries,
    goTo,
    setDrawMode,
    wipeDoodles,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      geos.forEach(g => g.dispose())
      tex.dispose()
      ;[surface.material, wood, chalkMat, eb.material, ef.material].forEach(m => (m as THREE.Material).dispose())
      surface.geometry.dispose()
      renderer.dispose()
      canvas.remove()
    },
  }
}
