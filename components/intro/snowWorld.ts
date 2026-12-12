/**
 * 开场 3D：单色雪原
 *
 * 灰白雾气里的一片雪原，中间是用冰块砌成的 JK 标志。
 * 每完成一项加载（音乐 / 图片 / Muse），就有一层冰块从雪里升起归位；冰块缝里透出白光，
 * 加载越多光越亮。进门时镜头推进冰雕、雾气变白。
 *
 * 接口和以前的 introFx 一样：start / lock / warp / destroy，IntroOverlay 不用改加载逻辑。
 * three 通过动态 import 加载，不拖慢首屏；WebGL 不可用时什么都不画（CSS 底色兜底）。
 */

import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

export type RingKey = 'bgm' | 'photo' | 'muse'
export interface IntroFx {
  start(): void
  lock(key: RingKey, offset?: number): void
  warp(): void
  destroy(): void
}

const WORD = 'Jkeroro'
const ROWS = 17           // 整个字高多少块冰
const BLOCK = 0.24        // 一块冰的边长（世界坐标）
const FOG = new THREE.Color('#aeb3bb')
// 退场时天黑下来，压到和首页背景差不多的黑灰色，遮罩再淡掉就看不出接缝
const NIGHT = new THREE.Color('#0b0c0e')
const STAGE_ORDER: RingKey[] = ['bgm', 'photo', 'muse']

// ---------- 小工具 ----------
function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y)
  const xf = x - xi, yf = y - yi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
function fbm(x: number, y: number, oct = 5) {
  let f = 0, amp = 0.5, fr = 1
  for (let i = 0; i < oct; i++) { f += amp * vnoise(x * fr, y * fr); fr *= 2.03; amp *= 0.5 }
  return f
}
const easeOutBack = (t: number) => { const c = 1.4; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2 }
const clamp01 = (t: number) => Math.min(1, Math.max(0, t))

/** 雪地高度：中间一块平台，往外起伏，远处是山 */
function groundH(x: number, z: number) {
  const r = Math.hypot(x, z * 1.2)
  const flat = clamp01((r - 4.5) / 9)
  let h = (fbm(x * 0.09 + 3, z * 0.09) - 0.42) * 2.6 * flat
  const far = clamp01((r - 16) / 26)
  const ridge = 1 - Math.abs(fbm(x * 0.045 + 9, z * 0.045 + 4, 5) * 2 - 1)
  h += far * far * (ridge * ridge * 30 + fbm(x * 0.2, z * 0.2, 3) * 3 - 3)
  return h - 0.05
}

/** 用品牌字体（Outfit Bold）把 Jkeroro 写在画布上，再切成砌块格子：每格被字盖住一半以上就放一块冰 */
function buildCells() {
  const cells: { x: number; y: number }[] = []
  const SS = 12 // 每格超采样
  const fam = getComputedStyle(document.body).getPropertyValue('--font-brand').trim() || 'system-ui, sans-serif'
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return { cells, cols: 0 }
  const fontPx = ROWS * SS * 1.18
  ctx.font = `700 ${fontPx}px ${fam}`
  const m = ctx.measureText(WORD)
  const asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent
  const cols = Math.ceil((m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / SS) + 1
  const rows = Math.ceil((asc + desc) / SS) + 1
  c.width = cols * SS
  c.height = rows * SS
  ctx.font = `700 ${fontPx}px ${fam}`
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(WORD, m.actualBoundingBoxLeft + SS * 0.5, asc + SS * 0.5)
  const data = ctx.getImageData(0, 0, c.width, c.height).data
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let sum = 0
      for (let y = 0; y < SS; y += 2) for (let x = 0; x < SS; x += 2) sum += data[((gy * SS + y) * c.width + gx * SS + x) * 4 + 3]
      if (sum / ((SS / 2) * (SS / 2) * 255) > 0.5) cells.push({ x: gx + 0.5, y: gy + 0.5 })
    }
  }
  return { cells, cols }
}

export function createIntroFx(canvas: HTMLCanvasElement): IntroFx {
  let renderer: THREE.WebGLRenderer
  try {
    // 高分屏像素够密，不用再开 MSAA（抗锯齿在弱显卡上很贵）
    renderer = new THREE.WebGLRenderer({ canvas, antialias: (window.devicePixelRatio || 1) < 1.5, alpha: false, powerPreference: 'high-performance' })
  } catch {
    return { start() {}, lock() {}, warp() {}, destroy() {} }
  }
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // 1.75 倍时像素是 1 倍的三倍多；1.5 倍肉眼看不出差别
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  renderer.setPixelRatio(dpr)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()
  scene.background = FOG.clone()
  scene.fog = new THREE.FogExp2(FOG.clone(), 0.016)

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400)
  const target = new THREE.Vector3(0, ROWS * BLOCK * 0.48, 0)

  // ---------- 灯光：冷白天光 + 冰块里的暖白光 ----------
  const hemi = new THREE.HemisphereLight('#e8edf4', '#5d636d', 0.9)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight('#ffffff', 2.6)
  sun.position.set(-7, 12, 8)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 9, bottom: -4, near: 1, far: 45 })
  sun.shadow.bias = -0.0008
  sun.shadow.radius = 6
  scene.add(sun)
  const inner = new THREE.PointLight('#fff6ea', 0, 9, 1.6)
  inner.position.set(0, 2.6, 0.6)
  scene.add(inner)

  // ---------- 雪地 + 远山 ----------
  const groundGeo = new THREE.PlaneGeometry(220, 220, 128, 128)
  groundGeo.rotateX(-Math.PI / 2)
  const gp = groundGeo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < gp.count; i++) gp.setY(i, groundH(gp.getX(i), gp.getZ(i)))
  groundGeo.computeVertexNormals()
  // 陡坡露出灰色的岩石，平地是雪
  const gn = groundGeo.attributes.normal as THREE.BufferAttribute
  const gcols = new Float32Array(gp.count * 3)
  const snowC = new THREE.Color('#e4e8ed'), rockC = new THREE.Color('#6e747d'), tmp = new THREE.Color()
  for (let i = 0; i < gp.count; i++) {
    const steep = clamp01((0.86 - gn.getY(i)) / 0.22)
    const n = fbm(gp.getX(i) * 0.4, gp.getZ(i) * 0.4, 3)
    tmp.copy(snowC).lerp(rockC, clamp01(steep * (0.6 + n * 0.8)))
    gcols.set([tmp.r, tmp.g, tmp.b], i * 3)
  }
  groundGeo.setAttribute('color', new THREE.BufferAttribute(gcols, 3))
  const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }))
  ground.receiveShadow = true
  scene.add(ground)

  // ---------- JK 冰雕 ----------
  const m4 = new THREE.Matrix4()
  const { cells, cols } = buildCells()
  const blockSize = BLOCK
  const SCALE = BLOCK
  const W = cols * BLOCK
  const midX = cols / 2
  const depthLayers = 2
  const blockGeo = new RoundedBoxGeometry(blockSize * 0.95, blockSize * 0.93, blockSize * 0.95, 3, blockSize * 0.16)
  const blockMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, metalness: 0.05 })
  // 冰块微微自发光，加载越多越亮
  blockMat.emissive = new THREE.Color('#ffffff')
  blockMat.emissiveIntensity = 0.02
  const count = cells.length * depthLayers
  const blocks = new THREE.InstancedMesh(blockGeo, blockMat, Math.max(count, 1))
  blocks.castShadow = true
  blocks.receiveShadow = true
  blocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  scene.add(blocks)

  const iceA = new THREE.Color('#b9c3cf'), iceB = new THREE.Color('#eef2f6')

  type Block = { home: THREE.Vector3; from: THREE.Vector3; rot: THREE.Euler; rot0: THREE.Euler; s: number; stage: number; delay: number }
  const list: Block[] = []
  const rowsMax = Math.max(1, ...cells.map(c => c.y))
  const baseY = rowsMax
  cells.forEach(c => {
    for (let l = 0; l < depthLayers; l++) {
      const hx = (c.x - midX) * SCALE
      const hy = (baseY - c.y) * SCALE + blockSize * 0.43
      const hz = (l - (depthLayers - 1) / 2) * blockSize * 0.96
      // 从下往上分三层：底部先到
      // 从左往右三段：Jk / er / oro，像一个字一个字砌出来
      const frac = c.x / cols
      const stage = frac < 0.3 ? 0 : frac < 0.58 ? 1 : 2
      const r = hash(c.x + l * 17, c.y)
      list.push({
        home: new THREE.Vector3(hx, hy, hz),
        from: new THREE.Vector3(hx * 1.25 + (r - 0.5) * 3, -blockSize * 2 - r * 1.5, hz + (r - 0.5) * 4),
        rot: new THREE.Euler((r - 0.5) * 0.05, (hash(c.y, c.x) - 0.5) * 0.06, (r - 0.5) * 0.04),
        rot0: new THREE.Euler(r * 2.4, r * 3.1, r * 1.7),
        s: 0.93 + r * 0.12,
        stage,
        delay: (frac * 3 % 1) * 0.5 + (1 - c.y / rowsMax) * 0.25 + r * 0.15,
      })
      blocks.setColorAt(list.length - 1, new THREE.Color().copy(iceA).lerp(iceB, hash(c.y * 3 + l, c.x * 7)))
    }
  })

  // 冰块中间夹着一层发光的芯：每格一块和格子一样大的面片，光只从冰块的缝里透出来
  const coreMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, fog: false, depthWrite: false })
  const core = new THREE.InstancedMesh(new THREE.PlaneGeometry(blockSize * 0.96, blockSize * 0.96), coreMat, Math.max(cells.length, 1))
  const coreOn: number[] = new Array(cells.length).fill(0)
  cells.forEach((c, i) => {
    m4.makeTranslation((c.x - midX) * SCALE, (baseY - c.y) * SCALE + blockSize * 0.43, 0)
    core.setMatrixAt(i, m4)
  })
  scene.add(core)

  // 地面上的光晕（冰雕亮起来时照在雪上）
  const haloTex = (() => {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const g = c.getContext('2d')!
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    gr.addColorStop(0, 'rgba(255,255,255,1)')
    gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr
    g.fillRect(0, 0, 128, 128)
    return new THREE.CanvasTexture(c)
  })()
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(W * 2.4, W * 1.6),
    new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
  )
  halo.rotation.x = -Math.PI / 2
  halo.position.y = 0.02
  scene.add(halo)

  // ---------- 飘雪 ----------
  const SNOW = window.innerWidth < 600 ? 700 : 1400
  const snowGeo = new THREE.BufferGeometry()
  const sp = new Float32Array(SNOW * 3)
  const sv = new Float32Array(SNOW)
  for (let i = 0; i < SNOW; i++) {
    sp[i * 3] = (Math.random() - 0.5) * 40
    sp[i * 3 + 1] = Math.random() * 14
    sp[i * 3 + 2] = (Math.random() - 0.5) * 30 + 2
    sv[i] = 0.3 + Math.random() * 0.7
  }
  snowGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3))
  const flake = (() => {
    const c = document.createElement('canvas')
    c.width = c.height = 32
    const g = c.getContext('2d')!
    const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16)
    gr.addColorStop(0, 'rgba(255,255,255,1)')
    gr.addColorStop(0.5, 'rgba(255,255,255,.5)')
    gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr
    g.fillRect(0, 0, 32, 32)
    return new THREE.CanvasTexture(c)
  })()
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.07, map: flake, transparent: true, opacity: 0.9, depthWrite: false, sizeAttenuation: true }))
  scene.add(snow)

  // ---------- 状态 ----------
  const stageAt: (number | null)[] = [null, null, null]   // 每层开始升起的时间（秒）
  let warpAt: number | null = null
  let t0 = performance.now()
  let raf = 0
  let running = false
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
  const q = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const RISE = 1.15

  let camDist = 24
  let fogBase = 0.016
  function resize() {
    const w = canvas.clientWidth || window.innerWidth
    const h = canvas.clientHeight || window.innerHeight
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    // 让整个字占屏宽的一定比例：宽屏 60%，竖屏 90%（竖屏拉远 + 加大视角）
    const narrow = camera.aspect < 0.8
    const d = narrow ? 34 : 24
    const fill = narrow ? 0.9 : 0.68
    const tanHalf = Math.max(Math.tan(THREE.MathUtils.degToRad(16)), (W * 1.04) / (fill * 2 * d * camera.aspect))
    camera.fov = THREE.MathUtils.radToDeg(Math.atan(tanHalf)) * 2
    camDist = d
    fogBase = narrow ? 0.0085 : 0.016
    ;(scene.fog as THREE.FogExp2).density = fogBase
    camera.updateProjectionMatrix()
  }

  function now() { return (performance.now() - t0) / 1000 }

  function frame(time: number) {
    // 冰块
    let lit = 0
    list.forEach((b, i) => {
      const st = stageAt[b.stage]
      let k = 0
      if (st !== null) k = clamp01((time - st - b.delay) / RISE)
      lit += k
      const e = easeOutBack(k)
      pos.lerpVectors(b.from, b.home, e)
      const rx = b.rot0.x * (1 - k) + b.rot.x
      const ry = b.rot0.y * (1 - k) + b.rot.y
      const rz = b.rot0.z * (1 - k) + b.rot.z
      q.setFromEuler(new THREE.Euler(rx, ry, rz))
      const sz = b.s * (k === 0 ? 0.0001 : 0.6 + 0.4 * Math.min(1, k * 1.6))
      scl.setScalar(sz)
      m4.compose(pos, q, scl)
      blocks.setMatrixAt(i, m4)
    })
    blocks.instanceMatrix.needsUpdate = true
    // 芯跟着冰块：这一格的冰块落位了，后面的光才出现
    cells.forEach((c, ci) => {
      const b = list[ci * depthLayers]
      const st = stageAt[b.stage]
      const k = st === null ? 0 : clamp01((time - st - b.delay - RISE * 0.6) / 0.4)
      if (k === coreOn[ci]) return
      coreOn[ci] = k
      m4.makeScale(k || 0.0001, k || 0.0001, 1).setPosition((c.x - midX) * SCALE, (baseY - c.y) * SCALE + blockSize * 0.43, 0)
      core.setMatrixAt(ci, m4)
      core.instanceMatrix.needsUpdate = true
    })
    const p = list.length ? lit / list.length : 0

    // 光：随进度变亮，全亮后轻轻呼吸
    const breathe = p > 0.98 ? 0.12 * Math.sin(time * 2.2) : 0
    coreMat.opacity = Math.min(1, p * 1.1) * (0.85 + breathe)
    blockMat.emissiveIntensity = 0.0 + p * 0.07 + breathe * 0.2
    inner.intensity = p * 6 * (1 + breathe)
    ;(halo.material as THREE.MeshBasicMaterial).opacity = p * 0.22 * (1 + breathe)

    // 雪
    const arr = snowGeo.attributes.position.array as Float32Array
    for (let i = 0; i < SNOW; i++) {
      arr[i * 3 + 1] -= 0.012 * sv[i] * (warpAt !== null ? 3 : 1)
      arr[i * 3] += Math.sin(time * 0.6 + i) * 0.003
      if (arr[i * 3 + 1] < -0.2) arr[i * 3 + 1] = 14
    }
    snowGeo.attributes.position.needsUpdate = true

    // 镜头：缓慢环绕 + 鼠标视差；窄屏往后退一点把标志放全
    pointer.x += (pointer.tx - pointer.x) * 0.04
    pointer.y += (pointer.ty - pointer.y) * 0.04
    const narrow = camera.aspect < 0.8
    let dist = camDist
    const orbit = Math.sin(time * 0.12) * 0.16 + pointer.x * 0.12
    let lift = 0.7 + pointer.y * 0.4
    if (warpAt !== null) {
      // 进门：天黑下来。天空、雾、灯光一起压暗到首页的黑灰色，镜头慢慢往冰字推近，
      // 冰字里的光留到最后，雪继续下（白雪落在暗处）。暗到和首页一样了遮罩才淡掉。
      const w = clamp01((time - warpAt) / 1.15)
      const ew = w * w * (3 - 2 * w)
      dist *= 1 - ew * 0.38
      lift *= 1 - ew * 0.6
      ;(scene.fog as THREE.FogExp2).density = fogBase + ew * 0.05
      ;(scene.background as THREE.Color).copy(FOG).lerp(NIGHT, ew)
      ;(scene.fog as THREE.FogExp2).color.copy(scene.background as THREE.Color)
      hemi.intensity = 0.9 * (1 - ew * 0.92)
      sun.intensity = 2.6 * (1 - ew)
      renderer.toneMappingExposure = 1.05 - ew * 0.35
    }
    // 入场：从高处缓缓降下
    const intro = clamp01(time / 2.4)
    const ei = 1 - (1 - intro) ** 3
    lift += (1 - ei) * 3.5
    dist += (1 - ei) * 4
    camera.position.set(Math.sin(orbit) * dist, target.y + lift, Math.cos(orbit) * dist)
    camera.lookAt(target.x, target.y - (narrow ? 3.6 : 0), target.z)

    renderer.render(scene, camera)
  }

  // 弱显卡自动降画质：攒够一段时间看平均帧时间，低于约 36fps 就降一档，最多降四档
  //   1. 分辨率降到 1 倍
  //   2. 关掉阴影（最吃显卡的一项）
  //   3. 分辨率再降到 0.75 倍（雪地和雾本来就是软的，看不太出来）
  //   4. 实在带不动：0.5 倍，总比卡成幻灯片好
  let tier = 0
  let last = 0
  let acc = 0
  let n = 0
  let skip = 6 // 头几帧有着色器编译、纹理上传，不算
  function degrade() {
    tier++
    if (tier === 1 && dpr > 1) {
      dpr = 1
    } else if (tier <= 2 && renderer.shadowMap.enabled) {
      tier = 2
      renderer.shadowMap.enabled = false
      sun.castShadow = false
      scene.traverse(o => {
        const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach(x => { x.needsUpdate = true })
        else if (mat) mat.needsUpdate = true
      })
      return
    } else {
      tier = Math.max(tier, 3)
      dpr = Math.min(dpr, tier === 3 ? 0.75 : 0.5)
    }
    renderer.setPixelRatio(dpr)
    resize()
  }
  function loop() {
    raf = requestAnimationFrame(loop)
    const t = performance.now()
    if (last && !document.hidden && tier < 4) {
      const dt = t - last
      if (skip > 0) skip--
      else if (dt < 2000) {
        // 每 40 帧或累计 1.5 秒判断一次（很慢的机器上 40 帧要等太久）
        acc += dt
        if (++n === 40 || acc > 1500) {
          if (acc / n > 28) degrade()
          acc = 0
          n = 0
        }
      }
    }
    last = t
    frame(now())
  }

  const onMove = (e: PointerEvent) => {
    pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2
    pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2
  }

  return {
    start() {
      resize()
      window.addEventListener('resize', resize)
      window.addEventListener('pointermove', onMove, { passive: true })
      t0 = performance.now()
      if (reduced) {
        // 不动：直接画全部归位的一帧
        stageAt[0] = stageAt[1] = stageAt[2] = -99
        frame(99)
        return
      }
      running = true
      loop()
    },
    lock(key, offset = 0) {
      const i = STAGE_ORDER.indexOf(key)
      if (i < 0 || stageAt[i] !== null) return
      // offset 为负：当作已经开始了一段时间（快速模式一进来就几乎砌好）
      stageAt[i] = now() + offset / 1000
      if (reduced) frame(99)
    },
    warp() {
      if (warpAt !== null) return
      warpAt = now()
      if (reduced) frame(99)
    },
    destroy() {
      running = false
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onMove)
      scene.traverse(o => {
        const m = o as THREE.Mesh
        m.geometry?.dispose?.()
        const mat = m.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach(x => x.dispose())
        else mat?.dispose?.()
      })
      haloTex.dispose()
      flake.dispose()
      renderer.dispose()
      void running
    },
  }
}
