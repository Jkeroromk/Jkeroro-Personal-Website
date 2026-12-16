'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import DataManager from '@/lib/data-manager'
import {
  AUDIO_PERMISSION_KEY, LANG_KEY, emitIntroEnter, readStorage, setIntroPhase, writeStorage,
} from '@/lib/intro-signal'
import { createSoundscape } from './soundscape'
import { letters } from './chromeMark'
import s from './IntroOverlay.module.css'

const HOME_IMAGES = ['/pfp.webp', '/me.webp', '/static/lexus-lc500-v3-poster.webp']
const MIN_SHOW = 1650
const MAX_WAIT = 4000
type Lang = 'zh' | 'en'
const T = {
  en: {
    music: 'Enter with music', muted: 'Enter muted',
    enter: 'Enter', choose: 'Switch sound', loading: 'Loading', lang: '切换到中文',
    late: 'Music may start a little later.',
  },
  zh: {
    music: '开启音乐进入', muted: '静音进入',
    enter: '进入', choose: '切换声音', loading: '加载中', lang: 'Switch to English',
    late: '音乐还在加载，进入后会自动接上。',
  },
}

function detectLang(): Lang {
  const saved = readStorage('local', LANG_KEY)
  if (saved === 'zh' || saved === 'en') return saved
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language || 'en']
  return /^zh\b/i.test(prefs[0]) ? 'zh' : 'en'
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

/** Use a real task count for accessibility. The displayed number eases
 * toward the loaded fraction over the entrance, never finishing early. */
function Counter({ count, ready, label }: { count: number; ready: boolean; label: string }) {
  const digits = useRef<HTMLSpanElement>(null)
  const dial = useRef<SVGCircleElement>(null)
  const origin = useRef<number | null>(null)
  const current = useRef(0)
  useEffect(() => {
    const number = digits.current, arc = dial.current
    if (!number || !arc) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const start = performance.now()
    if (origin.current === null) origin.current = start
    const from = current.current
    let frame = 0
    function update(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / 260))
      const duration = Math.min(1, Math.max(0, (now - origin.current!) / (MIN_SHOW - 40)))
      const target = count / 3 * 100
      const eased = from + (target - from) * (1 - (1 - t) ** 3)
      const value = ready ? 100 : reduced ? target : Math.min(99, eased, 100 * (1 - (1-duration)**1.65))
      current.current = value
      number!.textContent = String(Math.floor(value)).padStart(2,'0')
      arc!.style.strokeDashoffset = String(100 - value)
      if (!ready && !reduced && (t < 1 || duration < 1)) frame = requestAnimationFrame(update)
    }
    update(start)
    return () => cancelAnimationFrame(frame)
  }, [count, ready])
  return (
    <div className={s.counter} role="progressbar" aria-hidden={ready} aria-label={label}
      aria-valuemin={0} aria-valuemax={3} aria-valuenow={count}>
      <svg className={s.dial} viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="97" pathLength="180" strokeDasharray=".24 .76" />
        <circle ref={dial} cx="100" cy="100" r="97" pathLength="100" strokeDasharray="100" strokeDashoffset="100" />
      </svg>
      <div className={s.digits}><span ref={digits}>00</span><sup>%</sup></div>
      <span className={s.loadLabel}>{label}</span>
    </div>
  )
}

function Signature() {
  return (
    <h1 id="jk-intro-title" className={s.name}>
      <span className={s.sr}>Jkeroro</span>
      {letters.map(({x,path},i) => (
        <span key={x} data-glyph="" className={s.glyph} aria-hidden="true"
          style={{ left: (100*x/880)+'%', '--i': i } as React.CSSProperties}>
          <span className={s.roll}>
            <svg viewBox="0 0 116 88" preserveAspectRatio="none">
              <defs>
                <linearGradient id={`jk-foil-${i}`} x1=".1" y1="0" x2=".19" y2="1">
                  <stop stopColor="#fff" />
                  <stop offset=".48" stopColor="#f7f7f7" />
                  <stop offset=".82" stopColor="#bcbcbc" />
                  <stop offset="1" stopColor="#fff" />
                </linearGradient>
              </defs>
              <path className={s.echo} d={path} fill="none" stroke="white" strokeWidth=".75" />
              <path className={s.face} d={path} fillRule="evenodd" fill={`url(#jk-foil-${i})`}
                stroke="white" strokeWidth=".75" />
            </svg>
          </span>
        </span>
      ))}
    </h1>
  )
}

function Label({ text }: { text: string }) {
  return (
    <span className={s.label}>
      <span>{text}</span><span aria-hidden="true">{text}</span>
    </span>
  )
}

/** Keep the entrance on every mount. Only the preferred action is remembered. */
export default function IntroOverlay() {
  const [lang, setLang] = useState<Lang>('en')
  const [sound, setSound] = useState(true)
  const [loaded, setLoaded] = useState(0)
  const [slowTrack, setSlowTrack] = useState(false)
  const [ready, setReady] = useState(false)
  const [launched, setLaunched] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const [gone, setGone] = useState(false)
  const scene = useRef<HTMLCanvasElement>(null)
  const disc = useRef<HTMLDivElement>(null)
  const idle = useRef<HTMLVideoElement>(null)
  const music = useRef<HTMLButtonElement>(null)
  const muted = useRef<HTMLButtonElement>(null)
  const fx = useRef<ReturnType<typeof createSoundscape> | null>(null)
  const entered = useRef(false)
  const t = T[lang]

  useEffect(() => {
    setLang(detectLang())
    setSound(readStorage('local', AUDIO_PERMISSION_KEY) !== 'declined')
    setIntroPhase('loading')
  }, [])

  useEffect(() => {
    if (gone) return
    const home = document.getElementById('jk-home')
    const html = document.documentElement
    const prevOverflow = html.style.overflow
    const wasInert = home?.inert
    html.style.overflow = 'hidden'
    home?.setAttribute('inert','')
    return () => {
      html.style.overflow = prevOverflow
      if (!wasInert) home?.removeAttribute('inert')
    }
  }, [gone])

  // Reveal the home underneath the transition, but keep focus and scrolling
  // locked until the iris has cleared the viewport.
  useEffect(() => {
    if (revealing || gone) return
    const home = document.getElementById('jk-home')
    home?.classList.add(s.covered)
    return () => { home?.classList.remove(s.covered) }
  }, [revealing, gone])

  useEffect(() => {
    if (gone || !scene.current || !disc.current) return
    fx.current = createSoundscape(scene.current, disc.current)
    return () => { fx.current?.destroy(); fx.current = null }
  }, [gone])

  useEffect(() => { fx.current?.progress(ready ? 1 : loaded/3) }, [loaded,ready])

  // Music metadata, image/font decoding and the silent Muse video settle independently.
  useEffect(() => {
    let cancelled = false, activated = false, trackDone = false, count = 0
    const video = idle.current
    const started = performance.now()
    const minimum = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : MIN_SHOW
    let timer: ReturnType<typeof setTimeout>
    function activate() {
      if (cancelled || activated) return
      activated = true
      setSlowTrack(!trackDone)
      setReady(true)
      setIntroPhase('ready')
    }
    function mark() {
      if (cancelled) return
      count++
      setLoaded(count)
      if (count === 3 && !activated) {
        clearTimeout(timer)
        timer = setTimeout(activate, Math.max(0,minimum-(performance.now()-started)))
      }
    }
    function track() {
      if (cancelled) return
      trackDone = true
      setSlowTrack(false)
      mark()
    }
    function muse() {
      video?.removeEventListener('canplay',muse)
      video?.removeEventListener('error',muse)
      mark()
    }
    timer = setTimeout(activate,MAX_WAIT)
    loadFirstTrack().then(track,track)
    loadImages().then(mark,mark)
    if (!video || video.readyState >= 3 || video.error) muse()
    else {
      video.addEventListener('canplay',muse)
      video.addEventListener('error',muse)
    }
    return () => {
      cancelled = true
      clearTimeout(timer)
      video?.removeEventListener('canplay',muse)
      video?.removeEventListener('error',muse)
    }
  }, [])

  const enter = useCallback((play: boolean) => {
    if (!ready || entered.current) return
    entered.current = true
    writeStorage('local', AUDIO_PERMISSION_KEY, play ? 'allowed' : 'declined')
    // Keep play() in the user gesture. The home choreography starts at the burst.
    emitIntroEnter(play,false)
    fx.current?.launch()
    setLaunched(true)
  }, [ready])

  useEffect(() => {
    if (!launched) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const reveal = setTimeout(() => {
      setRevealing(true)
      setIntroPhase('done')
    },reduced ? 0 : 800)
    const finish = setTimeout(() => setGone(true),reduced ? 200 : 1640)
    return () => { clearTimeout(reveal); clearTimeout(finish) }
  }, [launched])

  useEffect(() => {
    if (!ready || launched) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      if (e.key.toLowerCase() === 'm') {
        e.preventDefault()
        setSound(!sound)
        const next = sound ? muted : music
        next.current?.focus({preventScroll:true})
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        enter(sound)
      }
    }
    window.addEventListener('keydown',onKey)
    return () => window.removeEventListener('keydown',onKey)
  },[ready, sound, launched, enter])

  if (gone) return null
  const toggleLang = (event: React.MouseEvent<HTMLButtonElement>) => {
    const next = lang === 'en' ? 'zh' : 'en'
    setLang(next)
    writeStorage('local',LANG_KEY,next)
    // A pointer click on the language switch shouldn't consume the next Enter.
    if (event.detail > 0) event.currentTarget.blur()
  }
  const preview = (value: number) => fx.current?.preview(value)
  const root = [s.root,ready && s.ready,launched && s.launched,revealing && s.revealing].filter(Boolean).join(' ')
  return (
    <div className={root} role="dialog" aria-modal="true" aria-labelledby="jk-intro-title"
      lang={lang === 'zh' ? 'zh-CN' : 'en'} inert={launched}>
      <div className={s.preload} aria-hidden="true" inert>
        <video ref={idle} src="/jkeroro-avatar/avatar-idle.mp4" muted playsInline preload="auto" />
      </div>
      <div className={s.disc} ref={disc} aria-hidden="true" />
      <canvas className={s.smoke} ref={scene} aria-hidden="true" />
      <div className={s.top}>
        <span className={s.monogram} aria-hidden="true" />
        <button className={s.lang} type="button" aria-label={t.lang} onClick={toggleLang}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55">
            <circle cx="12" cy="12" r="9.5" /><ellipse cx="12" cy="12" rx="4.4" ry="9.5" /><path d="M2 12H22" />
          </svg>
          <span className={lang==='en' ? s.active : ''}>EN</span><i /><span className={lang==='zh' ? s.active : ''}>中</span>
        </button>
      </div>
      <Counter count={loaded} ready={ready} label={t.loading} />
      <Signature />
      <div className={s.route}>
        <span>CN</span><i aria-hidden="true" /><span>HK</span><i aria-hidden="true" /><span>US</span>
      </div>
      <div className={s.copy}>
        {ready && (
          <div className={s.buttons}>
            <button ref={music} type="button" className={sound ? s.primary : ''}
              onPointerEnter={() => preview(1)} onPointerLeave={() => preview(0)}
              onFocus={() => preview(1)} onBlur={() => preview(0)}
              onClick={() => enter(true)}>
              <span className={s.icon} aria-hidden="true"><span className={s.eq}><i /><i /><i /><i /><i /></span></span>
              <Label text={t.music} />
            </button>
            <button ref={muted} type="button" className={!sound ? s.primary : ''}
              onPointerEnter={() => preview(-1)} onPointerLeave={() => preview(0)}
              onFocus={() => preview(-1)} onBlur={() => preview(0)}
              onClick={() => enter(false)}>
              <span className={s.icon} aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
                  <path d="M11 4 5.5 9H2.7v6h2.8l5.5 5V4ZM16 9.5l5 5m0-5-5 5" />
                </svg>
              </span>
              <Label text={t.muted} />
            </button>
          </div>
        )}
        {ready && slowTrack && sound && <p className={s.late} role="status">{t.late}</p>}
      </div>
      {ready && <div className={s.keys}><kbd>↵</kbd>{t.enter}<kbd>M</kbd>{t.choose}</div>}
      <div className={s.veil} aria-hidden="true" />
    </div>
  )
}
