'use client'

/**
 * IntroOverlay — 开场遮罩（替代原来的 / → /loading → /home 三次跳转）
 *
 * 首页直接渲染在 / 上，这个遮罩盖在最上面：
 * - 首次访问（本次会话）：等三项真实加载（音乐 / 图片 / Muse），最少 1.4 秒、最多 4 秒，
 *   然后出现「音乐开关 + 进入」。点进入时（用户手势）通知音乐播放器开始播放。
 * - 同一会话里刷新或回来：不拦人，点阵亮一小会儿自动进去；点任意处直接进。
 * - 语言：默认跟随浏览器首选语言（中文显示中文，其余英文）；手动切换后记住。
 * - 视觉：黑白点阵（画面在 dotFx.ts），和网站的鼠标（白色小圆点 + 细拖尾）是同一套语言。
 *   整屏小圆点 → 扫描线按真实加载进度点亮巨字 JKERORO → 鼠标经过的点变大、连线 →
 *   点进入：从点击处荡开波纹 → 巨字反相硬切 → 所有点被吸进点击的位置 →
 *   从那个点扩开冲击波圆环，圈里就是首页。动画期间先藏起网站鼠标，免得和点阵叠成一个黑洞。
 *   首页的入场动画等圆环开始扩时才开始（那一刻才 setIntroPhase('done')）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import DataManager from '@/lib/data-manager'
import {
  AUDIO_PERMISSION_KEY,
  INTRO_SEEN_KEY,
  LANG_KEY,
  emitIntroEnter,
  readStorage,
  setIntroPhase,
  writeStorage,
} from '@/lib/intro-signal'
import { createDotFx, type IntroFx, type Point, type StageKey } from './dotFx'
import s from './IntroOverlay.module.css'

const AVATAR = {
  idle: '/jkeroro-avatar/avatar-idle.mp4',
}
// 首页首屏会用到的图片，图片那条环等它们解码完
const HOME_IMAGES = ['/pfp.webp', '/me.webp', '/static/lexus-lc500-v3-poster.webp']

const MIN_SHOW = 1400   // 最少显示时间，免得一闪而过
const MAX_WAIT = 4000   // 最多拦这么久，没加载完的进门后继续
const QUICK_MS = 900    // 同一会话再次进入：点阵亮这么久就自动进去

type Lang = 'zh' | 'en'
type Mode = 'full' | 'quick'
type Done = Record<StageKey, boolean>
const STAGES: StageKey[] = ['bgm', 'photo', 'muse']

const T = {
  zh: {
    tag: '欢迎来到我的小窝', skip: '点任意处跳过',
    on: '音乐 开', off: '音乐 关', door: '进入小窝',
    keys: 'Enter 进入 · M 开关音乐',
    slowHint: '音乐还在路上，进来后会自己接上',
    lang: 'EN', langLabel: 'Switch to English',
  },
  en: {
    tag: 'Welcome to my Cozy Place', skip: 'tap anywhere to skip',
    on: 'Music on', off: 'Music off', door: 'Come in',
    keys: 'Enter to come in · M toggles music',
    slowHint: 'Music is still on its way. It will start once it arrives.',
    lang: '中', langLabel: '切换到中文',
  },
} as const

function detectLang(): Lang {
  const saved = readStorage('local', LANG_KEY)
  if (saved === 'zh' || saved === 'en') return saved
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language || 'en']
  return /^zh\b/i.test(prefs[0]) ? 'zh' : 'en'
}

function withTimeout(p: Promise<unknown>, ms: number) {
  return Promise.race([p.catch(() => {}), new Promise(r => setTimeout(r, ms))])
}

/** 音乐：拿到第一首歌并加载它的元数据 */
async function loadFirstTrack() {
  const dm = DataManager.getInstance()
  let src = dm.getTracks()?.[0]?.src
  if (!src) {
    const res = await fetch('/api/media/tracks')
    if (res.ok) {
      const tracks = await res.json()
      if (Array.isArray(tracks) && tracks.length) {
        dm.saveTracks(tracks)
        src = tracks[0]?.src
      }
    }
  }
  if (!src) return
  await new Promise<void>(resolve => {
    const audio = new Audio()
    audio.preload = 'metadata'
    audio.addEventListener('loadedmetadata', () => resolve(), { once: true })
    audio.addEventListener('error', () => resolve(), { once: true })
    audio.src = src!
  })
}

/** 图片：首屏图片解码完 + 字体就绪 */
function loadImages() {
  const imgs = HOME_IMAGES.map(src => {
    const img = new Image()
    img.src = src
    return img.decode().catch(() => {})
  })
  return Promise.all([...imgs, document.fonts?.ready ?? Promise.resolve()])
}

/** 用键盘进入时从哪里收点：有鼠标就用鼠标的位置，没有就用「进入」按钮的中心 */
function keyOrigin(fallback: HTMLElement | null): Point | undefined {
  const hover = !window.matchMedia?.('(hover: none)').matches
  if (hover && typeof window.lastMouseX === 'number' && typeof window.lastMouseY === 'number') {
    return { x: window.lastMouseX, y: window.lastMouseY }
  }
  if (fallback) {
    const r = fallback.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  return undefined
}

export default function IntroOverlay() {
  const [mounted, setMounted] = useState(false)
  const [mode, setMode] = useState<Mode>('full')
  const [lang, setLang] = useState<Lang>('en')
  const [soundOn, setSoundOn] = useState(true)
  const [done, setDone] = useState<Done>({ bgm: false, photo: false, muse: false })
  const [ready, setReady] = useState(false)
  const [launched, setLaunched] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const [gone, setGone] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const idleRef = useRef<HTMLVideoElement>(null)
  const doorRef = useRef<HTMLButtonElement>(null)
  const fxRef = useRef<IntroFx | null>(null)
  const enteredRef = useRef(false)
  const readyRef = useRef(false)
  const doneRef = useRef<Done>({ bgm: false, photo: false, muse: false })

  const t = T[lang]

  // ---------- 挂载：判断模式、语言、上次的音乐选择 ----------
  useEffect(() => {
    setMounted(true)
    setLang(detectLang())
    setSoundOn(readStorage('local', AUDIO_PERMISSION_KEY) !== 'declined')
    setMode(readStorage('session', INTRO_SEEN_KEY) ? 'quick' : 'full')
    setIntroPhase('loading')
  }, [])

  // 遮罩在的时候锁住页面滚动，首页也不能被 Tab 到；圆环开始扩就放开
  useEffect(() => {
    if (revealing || gone) return
    const html = document.documentElement
    const prevOverflow = html.style.overflow
    html.style.overflow = 'hidden'
    const home = document.getElementById('jk-home')
    home?.setAttribute('inert', '')
    return () => {
      html.style.overflow = prevOverflow
      home?.removeAttribute('inert')
    }
  }, [revealing, gone])

  // ---------- 画面 ----------
  useEffect(() => {
    if (!mounted || !canvasRef.current) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const quick = readStorage('session', INTRO_SEEN_KEY) != null
    const fx = createDotFx(canvasRef.current, { reduced, quick })
    fxRef.current = fx
    fx.start()
    return () => { fx.destroy(); fxRef.current = null }
  }, [mounted])

  const progress = mode === 'quick'
    ? 1
    : (() => {
        const n = STAGES.filter(k => done[k]).length
        return ready && n < 3 ? Math.max(n / 3, 0.92) : n / 3
      })()

  useEffect(() => {
    fxRef.current?.setProgress(progress, done)
  }, [progress, done, mounted])

  const becomeReady = useCallback(() => {
    if (readyRef.current) return
    readyRef.current = true
    setReady(true)
    setIntroPhase('ready')
  }, [])

  // ---------- 首次访问：真实加载 ----------
  useEffect(() => {
    if (!mounted || mode !== 'full') return
    let cancelled = false
    const start = performance.now()
    const timers: ReturnType<typeof setTimeout>[] = []

    const tryReady = () => {
      if (cancelled || readyRef.current) return
      if (!STAGES.every(k => doneRef.current[k])) return
      const wait = MIN_SHOW - (performance.now() - start)
      if (wait > 0) timers.push(setTimeout(becomeReady, wait))
      else becomeReady()
    }
    const mark = (k: StageKey) => {
      if (cancelled || doneRef.current[k]) return
      doneRef.current = { ...doneRef.current, [k]: true }
      setDone(doneRef.current)
      tryReady()
    }

    withTimeout(loadFirstTrack(), 8000).then(() => mark('bgm'))
    withTimeout(loadImages(), 6000).then(() => mark('photo'))

    // Muse：首页右下角的 Muse 待机视频能播了就算好（这里只是预加载，不显示）
    const idle = idleRef.current
    const museReady = new Promise<void>(resolve => {
      if (!idle || idle.readyState >= 3) return resolve()
      idle.addEventListener('canplay', () => resolve(), { once: true })
      idle.addEventListener('error', () => resolve(), { once: true })
    })
    withTimeout(museReady, 5000).then(() => mark('muse'))

    // 不管加载到哪，最多拦 MAX_WAIT
    timers.push(setTimeout(becomeReady, MAX_WAIT))

    return () => { cancelled = true; timers.forEach(clearTimeout) }
  }, [mounted, mode, becomeReady])

  // 准备好后把焦点放到「进入」上，键盘直接回车
  useEffect(() => {
    if (ready && mode === 'full') doorRef.current?.focus({ preventScroll: true })
  }, [ready, mode])

  // ---------- 进门 ----------
  const leave = useCallback((quick: boolean, origin?: Point) => {
    setLaunched(true)
    const home = document.getElementById('jk-home')
    const o = origin ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    // 点阵会收进点击的位置，网站鼠标先藏起来，圆环扩开时再出现在同一个位置
    document.body.classList.add('jk-intro-launch')
    const showCursor = () => document.body.classList.remove('jk-intro-launch')
    const finish = () => {
      showCursor()
      if (home) { home.style.transform = ''; home.style.transition = ''; home.style.transformOrigin = '' }
      setGone(true)
    }
    const fx = fxRef.current
    if (!fx) { setIntroPhase('done'); finish(); return }
    fx.launch({
      quick,
      origin: o,
      onReveal: () => {
        showCursor()
        setRevealing(true)
        setIntroPhase('done')
        // 镜头从首页里面「落」回来：1.14 → 1，以点击处为中心，和圆环同一条缓动
        if (home && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          home.style.transformOrigin = `${o.x}px ${window.scrollY + o.y}px`
          home.style.transition = 'none'
          home.style.transform = 'scale(1.14)'
          void home.offsetWidth
          home.style.transition = 'transform 1.1s cubic-bezier(0.165, 0.84, 0.44, 1)'
          home.style.transform = 'scale(1)'
        }
      },
      onDone: finish,
    })
  }, [])

  /** 首次访问点「进入」——一定是在点击/按键处理函数里同步调用 */
  const enter = useCallback((withMusic: boolean, origin?: Point) => {
    if (!readyRef.current || enteredRef.current) return
    enteredRef.current = true
    writeStorage('local', AUDIO_PERMISSION_KEY, withMusic ? 'allowed' : 'declined')
    writeStorage('session', INTRO_SEEN_KEY, '1')
    emitIntroEnter(withMusic, false)
    leave(false, origin ?? keyOrigin(doorRef.current))
  }, [leave])

  /** 同一会话再次进入。fromGesture：用户点了/按了键，可以直接放音乐 */
  const quickEnter = useCallback((fromGesture: boolean, origin?: Point) => {
    if (enteredRef.current) return
    enteredRef.current = true
    const allowed = readStorage('local', AUDIO_PERMISSION_KEY) === 'allowed'
    emitIntroEnter(allowed ? (fromGesture ? true : 'armed') : false, false)
    leave(true, origin ?? keyOrigin(null))
  }, [leave])

  // ---------- 同一会话再次进入：快速版 ----------
  useEffect(() => {
    if (!mounted || mode !== 'quick') return
    const all = { bgm: true, photo: true, muse: true }
    doneRef.current = all
    setDone(all)
    readyRef.current = true
    setReady(true)
    setIntroPhase('ready')
    const timer = setTimeout(() => quickEnter(false), QUICK_MS)
    return () => clearTimeout(timer)
  }, [mounted, mode, quickEnter])

  // ---------- 键盘 ----------
  useEffect(() => {
    if (!mounted || gone) return
    const onKey = (e: KeyboardEvent) => {
      if (enteredRef.current) return
      if (mode === 'quick') { quickEnter(true); return }
      if (!readyRef.current) return
      if (e.key === 'Enter' && document.activeElement?.id !== 'jk-intro-sound') {
        e.preventDefault()
        enter(soundOn)
      } else if (e.key === 'm' || e.key === 'M') {
        setSoundOn(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mounted, gone, mode, soundOn, enter, quickEnter])

  const toggleLang = () => {
    const next: Lang = lang === 'zh' ? 'en' : 'zh'
    setLang(next)
    writeStorage('local', LANG_KEY, next)
  }

  if (gone) return null

  let hint = ''
  let keysHint = false
  if (mode === 'quick') hint = t.skip
  else if (ready && !done.bgm) hint = t.slowHint
  else if (ready) { hint = t.keys; keysHint = true }

  const rootClass = [
    s.root,
    mounted && s.mounted,
    launched && s.launched,
    revealing && s.revealing,
  ].filter(Boolean).join(' ')

  return (
    <div
      className={rootClass}
      role="dialog"
      aria-modal="true"
      aria-label="Jkeroro"
      lang={lang === 'zh' ? 'zh-CN' : 'en'}
      onPointerDown={e => { if (mode === 'quick') quickEnter(true, { x: e.clientX, y: e.clientY }) }}
    >
      {/* canvas 还没开始画之前的黑底；圆环开始扩时去掉，让首页从圈里透出来 */}
      <div className={s.backdrop} aria-hidden="true" />
      <canvas ref={canvasRef} className={s.scene} aria-hidden="true" />

      {/* 只是预加载首页 Muse 的待机视频，不显示 */}
      <div className={s.preload} aria-hidden="true" inert>
        <video ref={idleRef} src={AVATAR.idle} muted playsInline preload="auto" />
      </div>

      <h1 className={s.sr}>Jkeroro</h1>
      <p className={s.sr} aria-live="polite">{mounted ? `${Math.round(progress * 100)}%` : ''}</p>

      <div className={s.ui}>
        <button type="button" className={s.lang} onClick={toggleLang} aria-label={t.langLabel}>
          {t.lang}
        </button>

        <div className={`${s.dock} ${ready && mode === 'full' ? s.show : ''}`}>
          <p className={s.tag}>{mounted ? t.tag : ''}</p>
          <div className={s.buttons}>
            <button
              id="jk-intro-sound"
              type="button"
              className={s.sound}
              aria-pressed={soundOn}
              aria-label={soundOn ? t.on : t.off}
              onClick={() => setSoundOn(v => !v)}
              tabIndex={ready ? 0 : -1}
            >
              <span className={s.eq} aria-hidden="true"><i /><i /><i /></span>
              <span>{soundOn ? t.on : t.off}</span>
            </button>
            <button
              ref={doorRef}
              type="button"
              className={s.door}
              onClick={e => enter(soundOn, e.detail > 0 ? { x: e.clientX, y: e.clientY } : undefined)}
              tabIndex={ready ? 0 : -1}
            >
              <span>{t.door}</span>
              <kbd>↵</kbd>
            </button>
          </div>
          <div className={`${s.hint} ${keysHint ? s.keysHint : ''}`}>{mounted && mode === 'full' ? hint : ''}</div>
        </div>

        {mode === 'quick' && <div className={`${s.hint} ${s.quickHint}`}>{mounted ? hint : ''}</div>}
      </div>
    </div>
  )
}
