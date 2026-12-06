/**
 * 3D 黑胶唱机场景（纯 three.js，不依赖 React）
 *
 * 画面：前面桌上一台白色唱机，后面唱片架上立着一排唱片封套（coverflow）。
 * - 左右拖动 / 触控板横滑 / 方向键 翻唱片；点侧面的封套 = 翻到它
 * - 点正中间的封套 = 选它：唱臂抬起 → 旧唱片飞回自己的封套 → 新唱片从封套里抽出来 → 落到转盘上 → 唱臂落针
 * - 点转盘上的唱片 / 唱臂 = 播放 / 暂停
 *
 * 和外面（VinylStage.jsx）的约定：
 *   setTracks([{ id, title, subtitle, cover }])  cover 是能跨域读像素的地址（同源或经代理）
 *   setDeck(index)        转盘上应该放哪张（不同就播动画换）
 *   setPlaying(bool)      唱臂要不要落在唱片上、转盘转不转
 *   setProgress(0..1)     歌曲进度，唱臂随之从外圈走到内圈
 *   step(±1) / focusTo(i) 翻唱片
 *   callbacks: onPick(i) 点了中间的封套；onToggle() 点了转盘；onFocus(i) 正中间换了一张；
 *              onSettled({ deck, armDown }) 动画都做完、唱机静止下来时
 */
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

// ── 尺寸（1 单位 ≈ 10 cm） ──────────────────────────────
const R_RECORD = 1.5 // 12 寸唱片半径
const T_RECORD = 0.03
const LABEL_RATIO = 0.34 // 中心贴纸半径 / 唱片半径
const GROOVE_OUT = 0.965 // 音轨区外圈（相对半径）
const GROOVE_IN = 0.4 // 音轨区内圈
const SLEEVE_W = 3.15
const SLEEVE_T = 0.06
const SLEEVE_TILT = -0.26 // 封套往后靠的角度
const SLEEVE_SCALE = 1.3 // 唱片架整体放大（封面看得清）；唱片放上转盘时缩回原尺寸
const SHELF_Z = -2.75
const OUT_Y = SLEEVE_W + R_RECORD + 0.08 // 唱片完全抽出封套时（封套局部坐标）的中心高度

const TT_Z = 0.95 // 唱机在桌面上的位置
const FOOT_H = 0.1
const PLINTH = { w: 4.8, h: 0.42, d: 3.7 }
const TOP_Y = FOOT_H + PLINTH.h + 0.012 // 顶板上表面
const PLATTER_C = new THREE.Vector3(-0.5, 0, 0) // 转盘中心（唱机局部）
const PLATTER_R = 1.65
const PLATTER_H = 0.14
const MAT_H = 0.015
const REC_LOCAL_Y = 0.02 + PLATTER_H + MAT_H + T_RECORD / 2 // 唱片在转盘组里的中心高度（转盘组原点 = 顶板上表面）
const REC_TOP_Y = TOP_Y + REC_LOCAL_Y + T_RECORD / 2 // 唱片上表面世界高度
const PIVOT = new THREE.Vector3(1.72, TOP_Y + 0.4, -0.95) // 唱臂转轴（唱机局部）
const ARM_L = 2.6 // 转轴到唱针的水平距离
const STYLUS_Y = REC_TOP_Y - PIVOT.y // 唱针尖在唱臂局部的高度
const LIFT_UP = -0.075 // 抬臂角度
const LIFT_REST = -0.03 // 搁在臂架上
const RPM = (33.333 / 60) * Math.PI * 2

const GOLD = 0xc9a45c

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOut = (t) => 1 - Math.pow(1 - t, 3)
const easeIn = (t) => t * t * t
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const lerp = (a, b, t) => a + (b - a) * t

function hashStr(s) {
  let h = 2166136261
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function seeded(seed) {
  let s = seed || 1
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function makeCanvas(w, h = w) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

// 把一行字缩到放得下
function fitText(ctx, text, maxW, size, weight = 700, family = '"Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif') {
  let s = size
  do {
    ctx.font = `${weight} ${s}px ${family}`
    if (ctx.measureText(text).width <= maxW) break
    s -= 2
  } while (s > 10)
  return s
}

function ellipsize(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text
  let t = text
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1)
  return t + '…'
}

// 没封面时用的配色：按歌名定一个色相，暗色调，配金色字
function palette(track) {
  const h = hashStr(`${track.title}|${track.subtitle}`) % 360
  return {
    a: `hsl(${h}, 38%, 26%)`,
    b: `hsl(${(h + 40) % 360}, 30%, 11%)`,
    accent: `hsl(${(h + 180) % 360}, 45%, 62%)`,
  }
}

// ── 贴图 ──────────────────────────────────────────────
function drawCoverFallback(ctx, size, track) {
  const p = palette(track)
  const g = ctx.createLinearGradient(0, 0, size, size)
  g.addColorStop(0, p.a)
  g.addColorStop(1, p.b)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  // 一组同心圆当装饰（黑胶感）
  ctx.save()
  ctx.globalAlpha = 0.16
  ctx.strokeStyle = p.accent
  for (let i = 1; i <= 7; i++) {
    ctx.lineWidth = size * 0.004
    ctx.beginPath()
    ctx.arc(size * 0.78, size * 0.3, size * 0.06 * i, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
  const pad = size * 0.09
  ctx.fillStyle = '#f3ead8'
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  const title = track.title || 'Untitled'
  const ts = fitText(ctx, title, size - pad * 2, size * 0.13, 800)
  ctx.font = `800 ${ts}px "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(title, pad, size - pad - size * 0.09)
  if (track.subtitle) {
    ctx.fillStyle = 'rgba(243,234,216,0.65)'
    ctx.font = `500 ${size * 0.055}px "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(ellipsize(ctx, track.subtitle, size - pad * 2), pad, size - pad)
  }
  ctx.fillStyle = '#c9a45c'
  ctx.font = `700 ${size * 0.04}px "Helvetica Neue", Arial, sans-serif`
  ctx.fillText('JKERORO RECORDS', pad, pad + size * 0.03)
}

function drawImageCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height
  const r = w / h
  let sw = img.width
  let sh = img.height
  let sx = 0
  let sy = 0
  if (ir > r) {
    sw = img.height * r
    sx = (img.width - sw) / 2
  } else {
    sh = img.width / r
    sy = (img.height - sh) / 2
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h)
}

function paintSleeve(canvas, track, img) {
  const ctx = canvas.getContext('2d')
  const s = canvas.width
  if (img) {
    drawImageCover(ctx, img, 0, 0, s, s)
  } else {
    drawCoverFallback(ctx, s, track)
  }
  // 纸质封套的一点边缘磨损暗角
  const v = ctx.createRadialGradient(s / 2, s / 2, s * 0.45, s / 2, s / 2, s * 0.75)
  v.addColorStop(0, 'rgba(0,0,0,0)')
  v.addColorStop(1, 'rgba(0,0,0,0.28)')
  ctx.fillStyle = v
  ctx.fillRect(0, 0, s, s)
}

// 唱片面：音槽 + 中心贴纸（贴纸用封面裁成圆）
function paintRecord(canvas, track, img) {
  const ctx = canvas.getContext('2d')
  const S = canvas.width
  const c = S / 2
  const R = c
  const rand = seeded(hashStr(track.id || track.title))
  ctx.clearRect(0, 0, S, S)
  ctx.fillStyle = '#0b0b0c'
  ctx.beginPath()
  ctx.arc(c, c, R, 0, Math.PI * 2)
  ctx.fill()

  // 音槽：一圈圈亮度略有起伏；曲目之间的空白带更平更亮
  const gaps = []
  const nGaps = 3 + Math.floor(rand() * 4)
  for (let i = 0; i < nGaps; i++) gaps.push(lerp(GROOVE_IN + 0.06, GROOVE_OUT - 0.04, rand()))
  ctx.lineWidth = 1
  for (let r = GROOVE_IN * R; r < GROOVE_OUT * R; r += 1.15) {
    const rr = r / R
    const inGap = gaps.some((g) => Math.abs(g - rr) < 0.0045)
    const l = inGap ? 34 : 12 + rand() * 11
    ctx.strokeStyle = `rgb(${l},${l},${l + 1})`
    ctx.beginPath()
    ctx.arc(c, c, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  // 外圈导入槽、内圈导出区
  ctx.strokeStyle = '#1c1c1e'
  ctx.lineWidth = R * (1 - GROOVE_OUT) * 0.9
  ctx.beginPath()
  ctx.arc(c, c, R * (GROOVE_OUT + (1 - GROOVE_OUT) / 2), 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = '#101011'
  ctx.beginPath()
  ctx.arc(c, c, GROOVE_IN * R, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#1a1a1b'
  ctx.lineWidth = 1.5
  for (const k of [0.37, 0.355]) {
    ctx.beginPath()
    ctx.arc(c, c, k * R, 0, Math.PI * 2)
    ctx.stroke()
  }

  // 贴纸
  const LR = LABEL_RATIO * R
  ctx.save()
  ctx.beginPath()
  ctx.arc(c, c, LR, 0, Math.PI * 2)
  ctx.clip()
  if (img) {
    drawImageCover(ctx, img, c - LR, c - LR, LR * 2, LR * 2)
  } else {
    const p = palette(track)
    const g = ctx.createRadialGradient(c, c, 0, c, c, LR)
    g.addColorStop(0, p.a)
    g.addColorStop(1, p.b)
    ctx.fillStyle = g
    ctx.fillRect(c - LR, c - LR, LR * 2, LR * 2)
    ctx.textAlign = 'center'
    ctx.fillStyle = '#f3ead8'
    const title = track.title || 'Untitled'
    const ts = fitText(ctx, title, LR * 1.45, LR * 0.2, 800)
    ctx.font = `800 ${ts}px "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(title, c, c - LR * 0.22)
    if (track.subtitle) {
      ctx.fillStyle = 'rgba(243,234,216,0.7)'
      ctx.font = `500 ${LR * 0.11}px "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif`
      ctx.fillText(ellipsize(ctx, track.subtitle, LR * 1.4), c, c + LR * 0.38)
    }
    ctx.fillStyle = '#c9a45c'
    ctx.font = `700 ${LR * 0.085}px "Helvetica Neue", Arial, sans-serif`
    ctx.fillText('JKERORO · 33⅓', c, c + LR * 0.62)
  }
  // 贴纸边缘压暗一圈，像纸贴在胶上
  const v = ctx.createRadialGradient(c, c, LR * 0.82, c, c, LR)
  v.addColorStop(0, 'rgba(0,0,0,0)')
  v.addColorStop(1, 'rgba(0,0,0,0.35)')
  ctx.fillStyle = v
  ctx.fillRect(c - LR, c - LR, LR * 2, LR * 2)
  ctx.restore()
  ctx.strokeStyle = 'rgba(201,164,92,0.85)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(c, c, LR - 5, 0, Math.PI * 2)
  ctx.stroke()
  // 中心孔
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.arc(c, c, R * 0.024, 0, Math.PI * 2)
  ctx.fill()
}

// 所有唱片共用：各向异性方向（沿音槽切线）+ 粗糙度（贴纸是纸，比胶面粗）
function makeGrooveMaps() {
  const S = 512
  const c = S / 2
  const an = makeCanvas(S)
  const ro = makeCanvas(S)
  const actx = an.getContext('2d')
  const rctx = ro.getContext('2d')
  const ad = actx.createImageData(S, S)
  const rd = rctx.createImageData(S, S)
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x + 0.5 - c
      const dy = y + 0.5 - c
      const r = Math.hypot(dx, dy) / c
      const i = (y * S + x) * 4
      const grooves = r > LABEL_RATIO * 1.02 && r < 0.995
      // 方向编码在 RG（[-1,1] → [0,255]），B 是强度
      const len = Math.hypot(dx, dy) || 1
      ad.data[i] = Math.round(((-dy / len) * 0.5 + 0.5) * 255)
      ad.data[i + 1] = Math.round(((dx / len) * 0.5 + 0.5) * 255)
      ad.data[i + 2] = grooves ? 255 : 0
      ad.data[i + 3] = 255
      const rough = r <= LABEL_RATIO ? 0.78 : r < GROOVE_IN ? 0.22 : 0.34
      const g = Math.round(rough * 255)
      rd.data[i] = g
      rd.data[i + 1] = g
      rd.data[i + 2] = g
      rd.data[i + 3] = 255
    }
  }
  actx.putImageData(ad, 0, 0)
  rctx.putImageData(rd, 0, 0)
  const anisotropyMap = new THREE.CanvasTexture(an)
  anisotropyMap.colorSpace = THREE.NoColorSpace
  const roughnessMap = new THREE.CanvasTexture(ro)
  roughnessMap.colorSpace = THREE.NoColorSpace
  return { anisotropyMap, roughnessMap }
}

// 转盘侧面的频闪点（老 Technics 的样子）
function makeStrobeTexture() {
  const W = 2048
  const H = 64
  const cv = makeCanvas(W, H)
  const ctx = cv.getContext('2d')
  ctx.fillStyle = '#b9bbbe'
  ctx.fillRect(0, 0, W, H)
  const rows = [12, 26, 40, 54]
  rows.forEach((y, k) => {
    const n = [180, 167, 150, 136][k]
    ctx.fillStyle = '#3a3b3e'
    for (let i = 0; i < n; i++) {
      ctx.fillRect((i / n) * W, y - 3, W / n / 2, 6)
    }
  })
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

// ── 场景 ──────────────────────────────────────────────
export function createVinylScene(container, callbacks = {}) {
  const cb = callbacks
  const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const SPEED = reducedMotion ? 0.55 : 1

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  // 2 倍屏按 1.5 倍画：像素少将近一半，肉眼看不出差别
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  // 阴影贴图（2048²）只在场景真的动了的时候重画。唱片转动时转盘、唱片都是圆的，
  // 阴影不变，不用每帧重算——放歌时这是最大的一笔开销。
  renderer.shadowMap.autoUpdate = false
  renderer.setClearColor(0x000000, 0)
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  canvas.style.touchAction = 'pan-y' // 竖向留给页面滚动，横向拖动归我们
  canvas.style.outline = 'none'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Vinyl turntable')
  container.appendChild(canvas)
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy())

  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environment = envTex
  scene.environmentIntensity = 0.55

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100)
  const CAM_POS = new THREE.Vector3(0, 7.3, 10.4)
  const CAM_TARGET = new THREE.Vector3(0, 1.3, -1.15)

  // 灯光
  const key = new THREE.DirectionalLight(0xfff0dc, 2.3)
  key.position.set(-5, 10, 6)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -8
  key.shadow.camera.right = 8
  key.shadow.camera.top = 8
  key.shadow.camera.bottom = -8
  key.shadow.camera.near = 1
  key.shadow.camera.far = 30
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.02
  key.shadow.radius = 4
  scene.add(key)
  const rim = new THREE.DirectionalLight(0xb9cdf5, 0.9)
  rim.position.set(5, 5, -8)
  scene.add(rim)
  scene.add(new THREE.HemisphereLight(0xfff6ea, 0x20150e, 0.35))

  // 地面只接影子（画布透明，透出网页背景）
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.42 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const disposables = [envTex, pmrem, floor.geometry, floor.material]
  const track = (o) => {
    disposables.push(o)
    return o
  }

  // ── 唱机 ──
  const deck = new THREE.Group()
  deck.position.set(0, 0, TT_Z)
  scene.add(deck)

  // 白色钢琴漆机身（不要木纹），顶面一块浅灰哑光面板
  const bodyMat = track(new THREE.MeshPhysicalMaterial({ color: 0xf4f4f2, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.12 }))
  const plateMat = track(new THREE.MeshStandardMaterial({ color: 0xe6e6e4, metalness: 0.05, roughness: 0.55 }))
  const lightMetal = track(new THREE.MeshStandardMaterial({ color: 0xd8d9dc, metalness: 0.85, roughness: 0.3 }))
  const chrome = track(new THREE.MeshStandardMaterial({ color: 0xe8e8ea, metalness: 1, roughness: 0.16 }))
  const brushed = track(new THREE.MeshStandardMaterial({ color: 0xbfc1c4, metalness: 1, roughness: 0.34 }))
  const blackMat = track(new THREE.MeshStandardMaterial({ color: 0x0d0d0e, metalness: 0.2, roughness: 0.5 }))
  const goldMat = track(new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.28 }))
  const rubberMat = track(new THREE.MeshStandardMaterial({ color: 0x131313, roughness: 0.92 }))

  const plinth = new THREE.Mesh(track(new RoundedBoxGeometry(PLINTH.w, PLINTH.h, PLINTH.d, 4, 0.07)), bodyMat)
  plinth.position.y = FOOT_H + PLINTH.h / 2
  plinth.castShadow = true
  plinth.receiveShadow = true
  deck.add(plinth)
  const plate = new THREE.Mesh(track(new RoundedBoxGeometry(PLINTH.w - 0.18, 0.024, PLINTH.d - 0.18, 2, 0.01)), plateMat)
  plate.position.y = TOP_Y - 0.012
  plate.receiveShadow = true
  deck.add(plate)
  const footGeo = track(new THREE.CylinderGeometry(0.28, 0.32, FOOT_H, 32))
  for (const [x, z] of [[-1.95, -1.4], [1.95, -1.4], [-1.95, 1.4], [1.95, 1.4]]) {
    const f = new THREE.Mesh(footGeo, lightMetal)
    f.position.set(x, FOOT_H / 2, z)
    f.castShadow = true
    deck.add(f)
  }

  // 转盘（这个组整体旋转，唱片放上来就挂在它下面）
  const platter = new THREE.Group()
  platter.position.set(PLATTER_C.x, TOP_Y, PLATTER_C.z)
  deck.add(platter)
  const strobe = track(makeStrobeTexture())
  const platterMats = [
    track(new THREE.MeshStandardMaterial({ map: strobe, metalness: 0.9, roughness: 0.3 })),
    brushed,
    brushed,
  ]
  const platterMesh = new THREE.Mesh(track(new THREE.CylinderGeometry(PLATTER_R, PLATTER_R, PLATTER_H, 128)), platterMats)
  platterMesh.position.y = 0.02 + PLATTER_H / 2
  platterMesh.castShadow = true
  platterMesh.receiveShadow = true
  platter.add(platterMesh)
  const mat = new THREE.Mesh(track(new THREE.CylinderGeometry(PLATTER_R - 0.06, PLATTER_R - 0.06, MAT_H, 128)), rubberMat)
  mat.position.y = 0.02 + PLATTER_H + MAT_H / 2
  mat.receiveShadow = true
  platter.add(mat)
  const spindle = new THREE.Mesh(track(new THREE.CylinderGeometry(0.028, 0.028, 0.12, 16)), chrome)
  spindle.position.y = 0.02 + PLATTER_H + MAT_H + 0.06
  platter.add(spindle)

  // 开始/停止键、转速键、指示灯、调速滑杆（装饰为主，开始键能点）
  const startBtn = new THREE.Mesh(track(new RoundedBoxGeometry(0.62, 0.07, 0.36, 2, 0.03)), brushed)
  startBtn.position.set(-1.92, TOP_Y + 0.035, 1.5)
  startBtn.castShadow = true
  deck.add(startBtn)
  const speedGeo = track(new RoundedBoxGeometry(0.26, 0.05, 0.18, 2, 0.02))
  for (const x of [-1.32, -0.98]) {
    const b = new THREE.Mesh(speedGeo, blackMat)
    b.position.set(x, TOP_Y + 0.025, 1.55)
    deck.add(b)
  }
  const ledMat = track(new THREE.MeshStandardMaterial({ color: 0x2a2116, emissive: GOLD, emissiveIntensity: 0, roughness: 0.4 }))
  const led = new THREE.Mesh(track(new THREE.SphereGeometry(0.045, 16, 8)), ledMat)
  led.position.set(-1.32, TOP_Y + 0.01, 1.32)
  deck.add(led)
  const slot = new THREE.Mesh(track(new THREE.BoxGeometry(0.07, 0.01, 1.05)), blackMat)
  slot.position.set(2.05, TOP_Y + 0.002, 0.95)
  deck.add(slot)
  const knob = new THREE.Mesh(track(new RoundedBoxGeometry(0.26, 0.08, 0.14, 2, 0.02)), brushed)
  knob.position.set(2.05, TOP_Y + 0.04, 0.95)
  knob.castShadow = true
  deck.add(knob)

  // 唱臂：底座固定，arm 绕 Y 转（水平摆动），lift 绕 X 转（抬落）
  const armBase = new THREE.Group()
  armBase.position.set(PIVOT.x, TOP_Y, PIVOT.z)
  deck.add(armBase)
  const baseDisc = new THREE.Mesh(track(new THREE.CylinderGeometry(0.42, 0.46, 0.08, 48)), lightMetal)
  baseDisc.position.y = 0.04
  baseDisc.castShadow = true
  armBase.add(baseDisc)
  const collar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.13, 0.15, PIVOT.y - TOP_Y, 32)), brushed)
  collar.position.y = (PIVOT.y - TOP_Y) / 2
  collar.castShadow = true
  armBase.add(collar)

  const arm = new THREE.Group()
  arm.position.set(PIVOT.x, PIVOT.y, PIVOT.z)
  deck.add(arm)
  const lift = new THREE.Group()
  arm.add(lift)
  const gimbal = new THREE.Mesh(track(new THREE.TorusGeometry(0.16, 0.03, 12, 32)), brushed)
  gimbal.rotation.y = Math.PI / 2
  lift.add(gimbal)
  const tubeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, -0.62),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.05, 0, 0.85),
    new THREE.Vector3(-0.02, 0, 1.7),
    new THREE.Vector3(-0.1, -0.02, 2.28),
  ])
  const tube = new THREE.Mesh(track(new THREE.TubeGeometry(tubeCurve, 64, 0.042, 16, false)), chrome)
  tube.castShadow = true
  lift.add(tube)
  // 配重
  const cw = new THREE.Mesh(track(new THREE.CylinderGeometry(0.17, 0.17, 0.3, 40)), brushed)
  cw.rotation.x = Math.PI / 2
  cw.position.z = -0.72
  cw.castShadow = true
  lift.add(cw)
  const cwRing = new THREE.Mesh(track(new THREE.CylinderGeometry(0.175, 0.175, 0.04, 40)), goldMat)
  cwRing.rotation.x = Math.PI / 2
  cwRing.position.z = -0.6
  lift.add(cwRing)
  // 唱头壳 + 唱头，唱针尖正好在 (0, STYLUS_Y, ARM_L)
  const headshell = new THREE.Group()
  headshell.position.set(0, 0, 2.3)
  lift.add(headshell)
  const hs = new THREE.Mesh(track(new RoundedBoxGeometry(0.24, 0.035, 0.46, 2, 0.012)), blackMat)
  hs.position.set(-0.05, -0.03, 0.2)
  hs.rotation.y = 0.32
  hs.castShadow = true
  headshell.add(hs)
  const fingerLift = new THREE.Mesh(track(new THREE.BoxGeometry(0.16, 0.012, 0.04)), chrome)
  fingerLift.position.set(0.15, -0.02, 0.32)
  headshell.add(fingerLift)
  const cartH = -STYLUS_Y - 0.05 - 0.02
  const cart = new THREE.Mesh(track(new RoundedBoxGeometry(0.15, cartH, 0.22, 2, 0.015)), goldMat)
  cart.position.set(0, -0.05 - cartH / 2, ARM_L - 2.3)
  cart.castShadow = true
  headshell.add(cart)
  const stylus = new THREE.Mesh(track(new THREE.ConeGeometry(0.012, 0.02, 8)), chrome)
  stylus.rotation.x = Math.PI
  stylus.position.set(0, STYLUS_Y + 0.01, ARM_L - 2.3)
  headshell.add(stylus)
  // 臂架
  const rest = new THREE.Group()
  rest.position.set(PIVOT.x + 0.04, TOP_Y, PIVOT.z + 1.45)
  deck.add(rest)
  const restH = PIVOT.y - TOP_Y - 0.042 + Math.sin(-LIFT_REST) * 1.45
  const restPost = new THREE.Mesh(track(new THREE.CylinderGeometry(0.035, 0.05, restH, 16)), brushed)
  restPost.position.y = restH / 2
  restPost.castShadow = true
  rest.add(restPost)
  const restCup = new THREE.Mesh(track(new THREE.BoxGeometry(0.16, 0.04, 0.08)), rubberMat)
  restCup.position.y = restH - 0.02
  rest.add(restCup)

  // 唱针走到半径 r 时唱臂的角度（数值求解，唱针轨迹是圆弧）
  const stylusDist = (theta) => Math.hypot(PIVOT.x + ARM_L * Math.sin(theta) - PLATTER_C.x, PIVOT.z + ARM_L * Math.cos(theta) - PLATTER_C.z)
  let thetaMin = 0
  {
    let best = Infinity
    for (let t = 0; t > -1.6; t -= 0.002) {
      const d = stylusDist(t)
      if (d < best) {
        best = d
        thetaMin = t
      }
    }
  }
  const thetaForRadius = (r) => {
    let lo = thetaMin
    let hi = 0
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (stylusDist(mid) > r) hi = mid
      else lo = mid
    }
    return (lo + hi) / 2
  }
  const R_START = R_RECORD * (GROOVE_OUT - 0.008)
  const R_END = R_RECORD * (GROOVE_IN + 0.02)
  const thetaForProgress = (p) => thetaForRadius(lerp(R_START, R_END, clamp(p, 0, 1)))

  // ── 唱片 & 封套 ──
  const { anisotropyMap, roughnessMap } = makeGrooveMaps()
  track(anisotropyMap)
  track(roughnessMap)
  const recordGeo = track(new THREE.CylinderGeometry(R_RECORD, R_RECORD, T_RECORD, 160, 1))
  const recordEdgeMat = track(new THREE.MeshPhysicalMaterial({ color: 0x080808, roughness: 0.25, clearcoat: 0.6 }))
  const sleeveGeo = track(new THREE.BoxGeometry(SLEEVE_W, SLEEVE_W, SLEEVE_T))
  sleeveGeo.translate(0, SLEEVE_W / 2, 0)
  const sleeveEdgeMat = track(new THREE.MeshStandardMaterial({ color: 0xd9d2c3, roughness: 0.85 }))
  const sleeveBackMat = track(new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.8 }))

  const imageCache = new Map() // url → Promise<HTMLImageElement|null>
  function loadImage(url) {
    if (!url) return Promise.resolve(null)
    if (!imageCache.has(url)) {
      imageCache.set(
        url,
        new Promise((resolve) => {
          const img = new Image()
          img.crossOrigin = 'anonymous'
          img.decoding = 'async'
          img.onload = () => resolve(img)
          img.onerror = () => resolve(null)
          img.src = url
        })
      )
    }
    return imageCache.get(url)
  }

  let items = [] // { track, group, sleeve, record, sleeveCanvas, recordCanvas, sleeveTex, recordTex, hover, coverUrl }

  function buildItem(t, index) {
    const group = new THREE.Group()
    group.rotation.order = 'YXZ'
    group.scale.setScalar(SLEEVE_SCALE)
    scene.add(group)

    const sleeveCanvas = makeCanvas(512)
    paintSleeve(sleeveCanvas, t, null)
    const sleeveTex = new THREE.CanvasTexture(sleeveCanvas)
    sleeveTex.colorSpace = THREE.SRGBColorSpace
    sleeveTex.anisotropy = maxAniso
    const frontMat = new THREE.MeshStandardMaterial({ map: sleeveTex, roughness: 0.55 })
    const sleeve = new THREE.Mesh(sleeveGeo, [sleeveEdgeMat, sleeveEdgeMat, sleeveEdgeMat, sleeveEdgeMat, frontMat, sleeveBackMat])
    sleeve.castShadow = true
    sleeve.userData.index = index
    group.add(sleeve)

    const recordCanvas = makeCanvas(1024)
    paintRecord(recordCanvas, t, null)
    const recordTex = new THREE.CanvasTexture(recordCanvas)
    recordTex.colorSpace = THREE.SRGBColorSpace
    recordTex.anisotropy = maxAniso
    const faceMat = new THREE.MeshPhysicalMaterial({
      map: recordTex,
      roughness: 1,
      roughnessMap,
      metalness: 0,
      clearcoat: 0.5,
      clearcoatRoughness: 0.2,
      anisotropy: 0.9,
      anisotropyMap,
    })
    const record = new THREE.Mesh(recordGeo, [recordEdgeMat, faceMat, faceMat])
    record.castShadow = true
    record.receiveShadow = true
    record.userData.index = index
    record.userData.isRecord = true
    putRecordInSleeve(record, group)

    const item = { track: t, group, sleeve, record, sleeveCanvas, recordCanvas, sleeveTex, recordTex, frontMat, faceMat, hover: 0, coverUrl: null }
    applyCover(item, t.cover)
    return item
  }

  function putRecordInSleeve(record, group) {
    group.add(record)
    record.position.set(0, SLEEVE_W / 2, 0)
    record.rotation.set(Math.PI / 2, 0, 0)
    record.scale.set(1, 1, 1)
  }

  function applyCover(item, url) {
    if (item.coverUrl === (url || null)) return
    item.coverUrl = url || null
    const t = item.track
    paintSleeve(item.sleeveCanvas, t, null)
    paintRecord(item.recordCanvas, t, null)
    item.sleeveTex.needsUpdate = true
    item.recordTex.needsUpdate = true
    if (!url) return
    loadImage(url).then((img) => {
      if (!img || item.coverUrl !== url || disposed) return
      try {
        paintSleeve(item.sleeveCanvas, t, img)
        paintRecord(item.recordCanvas, t, img)
        item.sleeveTex.needsUpdate = true
        item.recordTex.needsUpdate = true
        dirty = true
      } catch {
        // 画布被跨域图片污染之类：保留默认封面
      }
    })
  }

  function disposeItem(item) {
    item.group.removeFromParent()
    item.record.removeFromParent()
    item.sleeveTex.dispose()
    item.recordTex.dispose()
    item.frontMat.dispose()
    item.faceMat.dispose()
  }

  // ── 状态 ──
  let disposed = false
  let dirty = true
  let focus = 0
  let focusTarget = 0
  let lastFocusEmit = -1
  let deckIndex = -1 // 转盘上实际放着的
  let desiredDeck = -1
  let desiredPlaying = false
  let progress = 0
  let armMode = 'rest' // rest | play | busy
  let armTheta = 0
  let armLift = LIFT_REST
  let platterSpeed = 0
  let busy = false
  const tweens = new Set()
  let now = performance.now() / 1000

  function tween(duration, onUpdate, ease = easeInOut) {
    return new Promise((resolve) => {
      // 标签页在后台时浏览器不跑动画帧：直接跳到终点，免得换唱片卡住、歌一直不开始
      if (document.hidden) {
        onUpdate(ease(1))
        dirty = true
        resolve()
        return
      }
      now = performance.now() / 1000
      tweens.add({ start: now, duration: Math.max(0.001, duration * SPEED), onUpdate, ease, resolve })
      dirty = true
      start()
    })
  }
  // 唱片当前在哪：'deck' | 'sleeve' | 'air'
  const recordOnDeck = () => (deckIndex >= 0 ? items[deckIndex]?.record : null)

  function placeOnDeckInstant(index) {
    const prev = recordOnDeck()
    if (prev && items[deckIndex]) putRecordInSleeve(prev, items[deckIndex].group)
    deckIndex = -1
    const it = items[index]
    if (!it) return
    platter.add(it.record)
    it.record.position.set(0, REC_LOCAL_Y, 0)
    it.record.rotation.set(0, 0, 0)
    deckIndex = index
    dirty = true
  }

  // 封套里唱片「抽出来」时的世界姿态
  const _m = new THREE.Matrix4()
  const _local = new THREE.Matrix4()
  const _s = new THREE.Vector3()
  const OUT_LOCAL_Q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0))
  function sleeveOutPose(item, pos, quat, scale = _s) {
    item.group.updateMatrixWorld()
    _local.compose(new THREE.Vector3(0, OUT_Y, 0), OUT_LOCAL_Q, new THREE.Vector3(1, 1, 1))
    _m.multiplyMatrices(item.group.matrixWorld, _local)
    _m.decompose(pos, quat, scale)
  }

  function platterWorldCenter(out) {
    platter.updateMatrixWorld()
    return platter.localToWorld(out.set(0, REC_LOCAL_Y, 0))
  }

  // 两点之间走一条往上拱的弧线，姿态同步插值；终点可以是会动的（每帧重新算）
  // 唱片架是放大过的，飞行途中顺便把唱片缩放到目标大小
  function fly(obj, getEnd, duration, arc) {
    const p0 = obj.getWorldPosition(new THREE.Vector3())
    const q0 = obj.getWorldQuaternion(new THREE.Quaternion())
    const s0 = obj.getWorldScale(new THREE.Vector3())
    scene.attach(obj)
    const p1 = new THREE.Vector3()
    const q1 = new THREE.Quaternion()
    const s1 = new THREE.Vector3()
    const mid = new THREE.Vector3()
    return tween(duration, (t) => {
      s1.set(1, 1, 1)
      getEnd(p1, q1, s1)
      obj.scale.lerpVectors(s0, s1, t)
      mid.lerpVectors(p0, p1, 0.5)
      mid.y = Math.max(p0.y, p1.y) + arc
      // 二次贝塞尔
      const a = (1 - t) * (1 - t)
      const b = 2 * (1 - t) * t
      const c = t * t
      obj.position.set(a * p0.x + b * mid.x + c * p1.x, a * p0.y + b * mid.y + c * p1.y, a * p0.z + b * mid.z + c * p1.z)
      obj.quaternion.slerpQuaternions(q0, q1, t)
    })
  }

  // 一次换唱片（抬臂 → 换片 → 落针）总共约 2 秒，曲间不留太长空白
  // swap=true：换唱片前让开，抬着悬在臂架上方不落下（马上还要回来）
  async function armToRest({ swap = false } = {}) {
    if (armMode === 'rest') return
    armMode = 'busy'
    const l0 = armLift
    await tween(swap ? 0.1 : 0.2, (t) => (armLift = lerp(l0, LIFT_UP, t)))
    const a0 = armTheta
    await tween(swap ? 0.26 : 0.5, (t) => (armTheta = lerp(a0, 0, t)))
    if (!swap) await tween(0.18, (t) => (armLift = lerp(LIFT_UP, LIFT_REST, t)), easeOut)
    armMode = 'rest'
  }

  async function armToRecord() {
    if (armMode === 'play' || !recordOnDeck()) return
    armMode = 'busy'
    const l0 = armLift
    if (l0 > LIFT_UP + 0.001) await tween(0.14, (t) => (armLift = lerp(l0, LIFT_UP, t)))
    const a0 = armTheta
    const a1 = thetaForProgress(progress)
    await tween(0.34, (t) => (armTheta = lerp(a0, a1, t)))
    await tween(0.2, (t) => (armLift = lerp(LIFT_UP, 0, t)), easeOut)
    armMode = 'play'
  }

  async function swapTo(target) {
    const oldIndex = deckIndex
    const oldItem = oldIndex >= 0 ? items[oldIndex] : null
    const newItem = items[target]
    focusTarget = target

    // 旧唱片：垂直抬离转盘，再飞回自己的封套、插进去（不挡后面的流程）
    let oldLifted = Promise.resolve()
    let oldDone = Promise.resolve()
    if (oldItem) {
      const rec = oldItem.record
      scene.attach(rec)
      const y0 = rec.position.y
      oldLifted = tween(0.18, (t) => (rec.position.y = y0 + t * 0.7), easeOut).then(() => {
        deckIndex = -1
      })
      oldDone = oldLifted.then(async () => {
        await fly(rec, (p, q, sc) => sleeveOutPose(oldItem, p, q, sc), 0.5, 0.5)
        oldItem.group.attach(rec)
        const y1 = rec.position.y
        const x1 = rec.position.x
        const z1 = rec.position.z
        await tween(0.22, (t) => {
          rec.position.set(lerp(x1, 0, t), lerp(y1, SLEEVE_W / 2, t), lerp(z1, 0, t))
        })
        putRecordInSleeve(rec, oldItem.group)
      })
    }

    // 新唱片：和旧唱片抬起同时从封套顶上抽出来 → 飞到转盘正上方放平 → 落下
    if (newItem) {
      const rec = newItem.record
      await Promise.all([oldLifted, tween(0.24, (t) => (rec.position.y = lerp(SLEEVE_W / 2, OUT_Y, t)))])
      const flatQ = new THREE.Quaternion()
      await fly(
        rec,
        (p, q) => {
          platterWorldCenter(p)
          p.y += 0.9
          q.copy(flatQ)
        },
        0.42,
        0.4
      )
      platter.attach(rec)
      const y0 = rec.position.y
      await tween(0.18, (t) => (rec.position.y = lerp(y0, REC_LOCAL_Y, t)), easeIn)
      rec.position.set(0, REC_LOCAL_Y, 0)
      // 落地小回弹
      await tween(0.08, (t) => (rec.position.y = REC_LOCAL_Y + Math.sin(t * Math.PI) * 0.03), (t) => t)
      rec.position.y = REC_LOCAL_Y
      deckIndex = target
    }
    await oldDone
  }

  // 让唱机慢慢变成 desiredDeck / desiredPlaying 描述的样子（串行，不会两个动画打架）
  // 同一时刻连着调 setDeck / setPlaying 时，等它们都设完再开始（不然会先按旧唱片落针）
  let reconcileQueued = false
  function scheduleReconcile() {
    if (reconcileQueued) return
    reconcileQueued = true
    queueMicrotask(() => {
      reconcileQueued = false
      reconcile()
    })
  }

  async function reconcile() {
    if (busy || disposed) return
    busy = true
    try {
      for (let guard = 0; guard < 8 && !disposed; guard++) {
        if (desiredDeck !== deckIndex && desiredDeck >= 0 && desiredDeck < items.length) {
          await armToRest({ swap: true })
          await swapTo(desiredDeck)
          continue
        }
        if (desiredPlaying && armMode !== 'play' && recordOnDeck()) {
          await armToRecord()
          continue
        }
        if (!desiredPlaying && armMode === 'play') {
          await armToRest()
          continue
        }
        // 换完唱片但不播：悬着的唱臂落回臂架
        if (!desiredPlaying && armMode === 'rest' && armLift < LIFT_REST - 0.001) {
          const l0 = armLift
          await tween(0.18, (t) => (armLift = lerp(l0, LIFT_REST, t)), easeOut)
          continue
        }
        break
      }
    } finally {
      busy = false
    }
    if (disposed) return
    // 动画期间外面又改了目标：接着做
    const settled =
      (desiredDeck < 0 || desiredDeck >= items.length || desiredDeck === deckIndex) &&
      (desiredPlaying ? armMode === 'play' || !recordOnDeck() : armMode !== 'play')
    if (!settled) return scheduleReconcile()
    cb.onSettled?.({ deck: deckIndex, armDown: armMode === 'play' })
  }

  // ── 布局 ──
  function layoutSleeves(dt) {
    const n = items.length
    for (let i = 0; i < n; i++) {
      const it = items[i]
      const d = i - focus
      const ad = Math.abs(d)
      const s = Math.sign(d)
      const near = Math.min(ad, 1)
      const far = Math.max(0, ad - 1)
      const visible = ad < 7
      it.group.visible = visible
      if (!visible) continue
      const hoverTarget = hovered === it.sleeve ? 1 : 0
      it.hover += (hoverTarget - it.hover) * (1 - Math.exp(-dt * 14))
      it.group.position.set(s * (near * 2.85 + far * 0.72), it.hover * 0.16, SHELF_Z - near * 1.05 - far * 0.06)
      it.group.rotation.set(SLEEVE_TILT, -s * near * 1.0, 0)
    }
  }

  // ── 尺寸适配 ──
  let width = 1
  let height = 1
  function resize() {
    const r = container.getBoundingClientRect()
    width = Math.max(1, Math.round(r.width))
    height = Math.max(1, Math.round(r.height))
    renderer.setSize(width, height, false)
    const aspect = width / height
    camera.aspect = aspect
    // 窄屏时把相机往后拉，保证唱机整台都在画面里
    const k = aspect < 1.12 ? 1.12 / aspect : 1
    const dir = CAM_POS.clone().sub(CAM_TARGET)
    camera.position.copy(CAM_TARGET).addScaledVector(dir, Math.pow(k, 0.92))
    camera.lookAt(CAM_TARGET)
    camera.updateProjectionMatrix()
    dirty = true
  }
  const ro = new ResizeObserver(resize)
  ro.observe(container)
  resize()

  // ── 交互 ──
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  let hovered = null
  let pointerPos = null
  let drag = null
  const DRAG_PX = 105 // 拖多少像素翻一张

  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect()
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    raycaster.setFromCamera(ndc, camera)
    const targets = [deck]
    for (const it of items) if (it.group.visible) targets.push(it.group)
    const hits = raycaster.intersectObjects(targets, true)
    for (const h of hits) {
      let o = h.object
      // 转盘上的唱片 / 唱机任何部件 → deck
      let p = o
      let onDeck = false
      while (p) {
        if (p === deck) {
          onDeck = true
          break
        }
        p = p.parent
      }
      if (onDeck) return { type: 'deck', object: o }
      if (o.userData.isRecord) continue // 飞在空中的唱片不响应
      if (o.userData.index !== undefined) return { type: 'sleeve', index: o.userData.index, object: o }
    }
    return null
  }

  function updateHover() {
    if (!pointerPos || drag?.moved) {
      if (hovered) {
        hovered = null
        dirty = true
      }
      canvas.style.cursor = drag?.moved ? 'grabbing' : ''
      return
    }
    const hit = pick(pointerPos.x, pointerPos.y)
    const next = hit?.type === 'sleeve' ? hit.object : null
    if (next !== hovered) {
      hovered = next
      dirty = true
    }
    const deckClickable = hit?.type === 'deck' && deckIndex >= 0
    canvas.style.cursor = hit?.type === 'sleeve' || deckClickable ? 'pointer' : ''
  }

  function setFocusTarget(i, { snap = false } = {}) {
    if (!items.length) return
    focusTarget = clamp(Math.round(i), 0, items.length - 1)
    if (snap) focus = focusTarget
    dirty = true
  }

  const onPointerDown = (e) => {
    if (e.button !== 0) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: focusTarget, moved: false, lastX: e.clientX, lastT: performance.now(), v: 0 }
  }
  const onPointerMove = (e) => {
    pointerPos = { x: e.clientX, y: e.clientY }
    if (drag && drag.id === e.pointerId) {
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (!drag.moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        drag.moved = true
        try {
          canvas.setPointerCapture(e.pointerId)
        } catch {}
      }
      if (drag.moved) {
        const t = performance.now()
        drag.v = (e.clientX - drag.lastX) / Math.max(1, t - drag.lastT)
        drag.lastX = e.clientX
        drag.lastT = t
        focus = clamp(drag.start - dx / DRAG_PX, -0.45, items.length - 1 + 0.45)
        focusTarget = focus
        dirty = true
      }
    }
  }
  const onPointerUp = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const d = drag
    drag = null
    if (d.moved) {
      // 松手带一点惯性
      setFocusTarget(focus - clamp(d.v * 2.2, -3, 3))
      return
    }
    const hit = pick(e.clientX, e.clientY)
    if (!hit) return
    if (hit.type === 'sleeve') {
      if (hit.index !== Math.round(focus)) setFocusTarget(hit.index)
      else cb.onPick?.(hit.index)
    } else if (hit.type === 'deck' && deckIndex >= 0) {
      cb.onToggle?.()
    }
  }
  const onPointerLeave = () => {
    pointerPos = null
    if (hovered) {
      hovered = null
      dirty = true
    }
  }
  const onPointerCancel = () => {
    if (drag?.moved) setFocusTarget(focus)
    drag = null
  }
  let wheelAcc = 0
  const onWheel = (e) => {
    // 只接管横向滚动（触控板左右滑），竖向照常滚页面
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    e.preventDefault()
    wheelAcc += e.deltaX
    if (Math.abs(wheelAcc) > 60) {
      setFocusTarget(focusTarget + Math.sign(wheelAcc))
      wheelAcc = 0
    }
  }
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') {
      setFocusTarget(focusTarget - 1)
      e.preventDefault()
    } else if (e.key === 'ArrowRight') {
      setFocusTarget(focusTarget + 1)
      e.preventDefault()
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const i = Math.round(focus)
      if (i === deckIndex) cb.onToggle?.()
      else cb.onPick?.(i)
    }
  }
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointerleave', onPointerLeave)
  canvas.addEventListener('pointercancel', onPointerCancel)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  canvas.addEventListener('keydown', onKey)

  // ── 循环（看不见时停） ──
  let visible = true
  let raf = 0
  const io = new IntersectionObserver(([en]) => {
    visible = en.isIntersecting
    if (visible) start()
  })
  io.observe(container)
  const onVis = () => {
    if (!document.hidden) return start()
    // 切到后台：做到一半的动画直接做完
    for (const tw of [...tweens]) {
      tweens.delete(tw)
      tw.onUpdate(tw.ease(1))
      tw.resolve()
    }
  }
  document.addEventListener('visibilitychange', onVis)

  let last = performance.now() / 1000
  let hoverTick = 0
  let lastShadow = -1
  function frame() {
    raf = 0
    // 滚出视口就停；但换唱片的动画做到一半时继续跑完（外面在等它落针才开始放歌）
    if (disposed || document.hidden || (!visible && !busy && !tweens.size)) return
    now = performance.now() / 1000
    const dt = Math.min(0.05, now - last)
    last = now

    // 补间
    if (tweens.size) {
      for (const tw of [...tweens]) {
        const t = clamp((now - tw.start) / tw.duration, 0, 1)
        tw.onUpdate(tw.ease(t))
        if (t >= 1) {
          tweens.delete(tw)
          tw.resolve()
        }
      }
      dirty = true
    }

    // 翻唱片
    if (!drag?.moved) {
      const prev = focus
      focus += (focusTarget - focus) * (1 - Math.exp(-dt * 9))
      if (Math.abs(focusTarget - focus) < 0.0005) focus = focusTarget
      if (focus !== prev) dirty = true
    }
    const fi = clamp(Math.round(focus), 0, Math.max(0, items.length - 1))
    if (items.length && fi !== lastFocusEmit) {
      lastFocusEmit = fi
      cb.onFocus?.(fi)
    }

    // 下面三样（唱臂随进度慢慢移、转盘转、LED 渐变）每帧都在动，但对阴影几乎没影响：
    // 转盘和唱片是圆的，转起来阴影不变；唱臂一首歌才挪几度。它们只重画画面，阴影半秒补一次。
    const dirtyBeforeSpin = dirty
    // 唱臂跟着进度走
    if (armMode === 'play') {
      const target = thetaForProgress(progress)
      const prev = armTheta
      armTheta += (target - armTheta) * (1 - Math.exp(-dt * 4))
      if (Math.abs(prev - armTheta) > 1e-6) dirty = true
    }
    arm.rotation.y = armTheta
    lift.rotation.x = armLift

    // 转盘：落针才转，起落有惯性
    const wantSpin = armMode === 'play' && desiredPlaying ? RPM : 0
    platterSpeed += (wantSpin - platterSpeed) * (1 - Math.exp(-dt * (wantSpin ? 2.2 : 1.4)))
    if (Math.abs(platterSpeed) < 0.002 && !wantSpin) platterSpeed = 0
    if (platterSpeed) {
      platter.rotation.y -= platterSpeed * dt
      dirty = true
    }
    const ledTarget = armMode === 'play' && desiredPlaying ? 2.2 : 0
    if (Math.abs(ledMat.emissiveIntensity - ledTarget) > 0.01) {
      ledMat.emissiveIntensity += (ledTarget - ledMat.emissiveIntensity) * (1 - Math.exp(-dt * 6))
      dirty = true
    }

    const spinDirty = dirty && !dirtyBeforeSpin
    dirty = dirtyBeforeSpin

    if (pointerPos && ++hoverTick % 3 === 0) updateHover()
    layoutSleeves(dt)
    if (items.some((it) => Math.abs(it.hover - (hovered === it.sleeve ? 1 : 0)) > 0.002)) dirty = true

    if ((dirty || spinDirty) && visible) {
      if (dirty || now - lastShadow > 0.5) {
        renderer.shadowMap.needsUpdate = true
        lastShadow = now
      }
      renderer.render(scene, camera)
      dirty = false
    }
    raf = requestAnimationFrame(frame)
  }
  function start() {
    if (!raf && !disposed) {
      last = performance.now() / 1000
      raf = requestAnimationFrame(frame)
    }
  }
  start()

  // ── 对外 API ──
  return {
    setTracks(list) {
      const sameIds = list.length === items.length && list.every((t, i) => t.id === items[i].track.id)
      if (sameIds) {
        list.forEach((t, i) => {
          const it = items[i]
          const textChanged = t.title !== it.track.title || t.subtitle !== it.track.subtitle
          it.track = t
          if (textChanged) it.coverUrl = undefined
          applyCover(it, t.cover)
        })
        dirty = true
        return
      }
      // 曲目增删：整体重建（不播动画）
      const keepDeckId = deckIndex >= 0 ? items[deckIndex]?.track.id : null
      items.forEach(disposeItem)
      items = list.map((t, i) => buildItem(t, i))
      deckIndex = -1
      armMode = 'rest'
      armTheta = 0
      armLift = LIFT_REST
      const ni = keepDeckId ? items.findIndex((it) => it.track.id === keepDeckId) : -1
      if (ni >= 0) placeOnDeckInstant(ni)
      if (desiredDeck >= items.length) desiredDeck = items.length ? 0 : -1
      setFocusTarget(ni >= 0 ? ni : focusTarget, { snap: true })
      dirty = true
      scheduleReconcile()
    },
    // 首次挂载用：直接摆好，不播动画
    placeInstant(index) {
      desiredDeck = index
      placeOnDeckInstant(index)
      setFocusTarget(index, { snap: true })
    },
    setDeck(index) {
      desiredDeck = index
      scheduleReconcile()
    },
    setPlaying(on) {
      desiredPlaying = !!on
      dirty = true
      scheduleReconcile()
    },
    setProgress(p) {
      progress = Number.isFinite(p) ? clamp(p, 0, 1) : 0
    },
    step(dir) {
      setFocusTarget(focusTarget + dir)
    },
    focusTo(i) {
      setFocusTarget(i)
    },
    get deckIndex() {
      return deckIndex
    },
    get busy() {
      return busy
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('pointercancel', onPointerCancel)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('keydown', onKey)
      tweens.forEach((t) => t.resolve())
      tweens.clear()
      items.forEach(disposeItem)
      items = []
      disposables.forEach((d) => d.dispose?.())
      renderer.dispose()
      renderer.forceContextLoss?.()
      canvas.remove()
    },
  }
}
