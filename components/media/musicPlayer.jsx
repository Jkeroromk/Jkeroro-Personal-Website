/**
 * MusicPlayer Component (Refactored)
 * 音乐播放器主组件 - 重构版本
 */

'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import dynamic from 'next/dynamic'
import { Play, Pause, SkipBack, SkipForward } from 'lucide-react'
import { useTracks } from '@/hooks/useTracks'
import { useAudioPlayer } from '@/hooks/useAudioPlayer'
import { useVolume } from '@/hooks/useVolume'
import { useAlbumArt, useAlbumArts, canvasSafeImageUrl } from '@/hooks/useAlbumArt'
import { onIntroEnter, readStorage, LANG_KEY } from '@/lib/intro-signal'
import TrackInfo from './musicPlayer/TrackInfo'
import PlayerControls from './musicPlayer/PlayerControls'
import ProgressBar from './musicPlayer/ProgressBar'
import VolumeControl from './musicPlayer/VolumeControl'

// 3D 黑胶唱机（three.js）单独分包，不拖慢首屏
const VinylStage = dynamic(() => import('./musicPlayer/VinylStage'), {
  ssr: false,
  // 先占好位置，加载完不跳版
  loading: () => <div className="w-full aspect-[10/9]" />,
})

function isZh() {
  if (typeof window === 'undefined') return false
  const saved = readStorage('local', LANG_KEY)
  return saved ? saved === 'zh' : /^zh\b/i.test(navigator.languages?.[0] || navigator.language || '')
}

// 圆形迷你播放器位置：在 Muse 头像（及展开的菜单）上方 12px
// --nav-stack 由 NavigationBar 测量并写入（头像 + 已展开菜单的总高度）
const MINI_BALL_BOTTOM = 'calc(env(safe-area-inset-bottom, 0px) + 16px + var(--nav-stack, 64px) + 12px)'

export default function MusicPlayer() {
  const { tracks, loading, isFresh } = useTracks()
  const [isLooping, setIsLooping] = useState(false)
  const [isShuffled, setIsShuffled] = useState(false)
  const [showMiniPlayer, setShowMiniPlayer] = useState(false)
  const [showMiniModal, setShowMiniModal] = useState(false)
  const [showMiniCard, setShowMiniCard] = useState(false) // 桌面：圆球旁弹出的控制卡片

  const audioRef = useRef(null)
  // 一首播完时怎么切下一首（下面定义：有 3D 唱机时先换唱片再播）
  const trackEndRef = useRef(null)

  const {
    isPlaying,
    currentTrackIndex,
    setCurrentTrackIndex,
    currentTime,
    duration,
    togglePlayPause,
    skipTrack,
    playTrack,
    formatTime,
    setCurrentTimeValue,
    safePlay,
  } = useAudioPlayer({
    tracks,
    isLooping,
    isShuffled,
    audioRef,
    onTrackEnd: () => trackEndRef.current?.(),
  })

  const { volume, isMuted, changeVolume, toggleMute, initializeWebAudio, updateVolume } =
    useVolume()

  // 没有手动上传封面的曲目，按歌名+歌手自动搜索专辑封面
  // 曲目列表先用本地缓存瞬时渲染，缓存可能和数据库最新曲目不一致（比如刚增删改过曲目）
  // 等数据库/实时数据确认过一次（isFresh）再解析封面，避免先闪一下缓存里的旧封面再被替换掉
  const trackForArt = isFresh ? (tracks?.[currentTrackIndex] ?? null) : null
  const resolvedCover = useAlbumArt(trackForArt)

  // ── 3D 黑胶唱机 ──
  // 唱片架上每张封套都要封面：同样等数据确认过一次再查
  const allArts = useAlbumArts(isFresh ? tracks : null, currentTrackIndex)
  const vinylTracks = useMemo(
    () =>
      (tracks || []).map((t) => ({
        id: t.id,
        title: t.title,
        subtitle: t.subtitle,
        cover: canvasSafeImageUrl(allArts[t.id] ?? t.cover ?? null),
      })),
    [tracks, allArts]
  )
  const [vinylFailed, setVinylFailed] = useState(false)
  const [focusIndex, setFocusIndex] = useState(null)
  // 选好唱片、正在放上转盘/落针的那一首；落针之后才真正开始放歌
  const [pendingIndex, setPendingIndex] = useState(null)
  const pendingRef = useRef(null)
  const setPending = useCallback((i) => {
    pendingRef.current = i
    setPendingIndex(i)
  }, [])
  const playTrackRef = useRef(playTrack)
  useEffect(() => { playTrackRef.current = playTrack }, [playTrack])

  // 唱片落针要等动画（一两秒），那时已经不算「用户刚点过」。
  // Safari 要求 <audio> 第一次 play() 必须在点击里同步调用：所以点下去的那一刻先静音 play 一下再暂停，算是解锁
  const unlockedRef = useRef(false)
  useEffect(() => { if (isPlaying) unlockedRef.current = true }, [isPlaying])
  const unlockAudio = useCallback(() => {
    const a = audioRef.current
    if (!a || unlockedRef.current || !a.paused) return
    unlockedRef.current = true
    const wasMuted = a.muted
    a.muted = true
    const p = a.play()
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (pendingRef.current !== null) a.pause()
        a.muted = wasMuted
      }).catch(() => {
        a.muted = wasMuted
        unlockedRef.current = false
      })
    } else {
      a.pause()
      a.muted = wasMuted
    }
  }, [])

  // 选了一张唱片：先停歌，唱机做完换唱片 + 落针动画，再播
  const pickRecord = useCallback((i) => {
    if (i === currentTrackIndex && pendingRef.current === null && isPlaying) {
      togglePlayPause() // 点的就是正在放的那张：暂停
      return
    }
    unlockAudio()
    if (isPlaying) togglePlayPause()
    setPending(i)
  }, [currentTrackIndex, isPlaying, togglePlayPause, unlockAudio, setPending])

  // 播放/暂停：暂停立刻停；播放先落针再出声
  const handlePlayPause = useCallback(() => {
    if (vinylFailed) return togglePlayPause()
    if (pendingRef.current !== null) return setPending(null) // 正在换唱片时再按一下 = 取消
    if (isPlaying) return togglePlayPause()
    unlockAudio()
    setPending(currentTrackIndex)
  }, [vinylFailed, isPlaying, currentTrackIndex, togglePlayPause, unlockAudio, setPending])

  const neighborIndex = useCallback((dir) => {
    const n = tracks?.length || 0
    if (n < 2) return currentTrackIndex
    if (isShuffled) {
      let r
      do { r = Math.floor(Math.random() * n) } while (r === currentTrackIndex)
      return r
    }
    return (currentTrackIndex + dir + n) % n
  }, [tracks, currentTrackIndex, isShuffled])

  // 大播放器上的上一首/下一首：也走「换唱片」动画
  const handleSkip = useCallback((dir) => {
    if (vinylFailed) return skipTrack(dir, true)
    pickRecord(neighborIndex(dir))
  }, [vinylFailed, skipTrack, pickRecord, neighborIndex])

  // 一首播完：先换唱片、落针，再播下一首（不然歌已经放了两三秒，唱片还在半空）
  // 标签页在后台时动画不会跑，那就直接切歌
  trackEndRef.current = () => {
    const n = tracks?.length || 0
    if (vinylFailed || n < 2 || (typeof document !== 'undefined' && document.hidden)) {
      skipTrack(1, true)
      return
    }
    pickRecord(neighborIndex(1))
  }

  const handleSettled = useCallback(({ deck, armDown }) => {
    const i = pendingRef.current
    if (i === null || deck !== i || !armDown) return
    setPending(null)
    playTrackRef.current(i)
  }, [setPending])

  const vinylProgress = duration > 0 ? currentTime / duration : 0
  // 语言要等挂载后再读（服务端没有 localStorage，直接读会和客户端对不上）
  const [vinylZh, setVinylZh] = useState(false)
  useEffect(() => { setVinylZh(isZh()) }, [])

  // <audio> 要等曲目加载完才渲染出来。之前这两个 effect 只在挂载时跑一次，那时还没有 <audio>：
  // Web Audio 没初始化、音量也没设，一开始其实是浏览器默认的 100% 音量（界面却显示 10），
  // 要手动调一下音量才会变成真正的 10。所以 <audio> 出现后要再跑一次
  const hasAudio = !loading && !!tracks?.length

  // 初始化 Web Audio API
  useEffect(() => {
    if (audioRef.current) {
      initializeWebAudio(audioRef.current)
    }
  }, [initializeWebAudio, hasAudio])

  // 更新音量
  useEffect(() => {
    if (audioRef.current) {
      updateVolume(volume, audioRef.current)
    }
  }, [volume, isMuted, updateVolume, hasAudio])

  // callback ref 模式：节点就绪时才挂 IntersectionObserver
  const [playerNode, setPlayerNode] = useState(null)
  const playerRef = useCallback((node) => setPlayerNode(node), [])

  useEffect(() => {
    if (!playerNode) return
    const observer = new IntersectionObserver(
      ([entry]) => setShowMiniPlayer(!entry.isIntersecting),
      { threshold: 0.2 }
    )
    observer.observe(playerNode)
    return () => observer.disconnect()
  }, [playerNode])

  // 开场遮罩点「进入」时决定要不要放音乐（见 lib/intro-signal.ts）
  // true：用户点了「进入」，在那一下点击里同步调用 play()，浏览器认为是用户手势
  // 'armed'：同一会话再次进入、上次开着音乐。没有新的点击，先直接试着自动播放；
  //   浏览器拦了（Safari、没怎么来过这个站的 Chrome 都会拦），就等用户点页面任意处再放，并给个小提示
  const pendingPlayRef = useRef(null) // 曲目还没加载好时记下要怎么播：'gesture' | 'auto'
  const safePlayRef = useRef(safePlay)
  useEffect(() => { safePlayRef.current = safePlay }, [safePlay])
  const [needsTap, setNeedsTap] = useState(false)
  const cleanupArmedRef = useRef(null)
  const playNowRef = useRef(null)

  useEffect(() => {
    const disarm = () => {
      cleanupArmedRef.current?.()
      setNeedsTap(false)
    }

    // 浏览器拦了自动播放：等第一次点击/按键。点在播放器自己的控件上不抢，交给播放器处理
    const arm = () => {
      if (cleanupArmedRef.current) return
      const onGesture = (e) => {
        const target = e.target
        if (target instanceof Element && target.closest('[data-jk-player]')) return
        disarm()
        playNowRef.current?.('gesture')
      }
      window.addEventListener('pointerdown', onGesture, true)
      window.addEventListener('keydown', onGesture, true)
      cleanupArmedRef.current = () => {
        window.removeEventListener('pointerdown', onGesture, true)
        window.removeEventListener('keydown', onGesture, true)
        cleanupArmedRef.current = null
      }
      setNeedsTap(true)
    }

    const playNow = async (mode) => {
      const audio = audioRef.current
      if (!audio || !audio.src) {
        pendingPlayRef.current = mode
        return
      }
      audio.muted = false
      const ok = await safePlayRef.current()
      if (!ok && mode === 'auto') arm()
    }
    playNowRef.current = playNow

    const off = onIntroEnter((music) => {
      if (music === true) playNow('gesture')
      else if (music === 'armed') playNow('auto')
    })

    return () => {
      off()
      cleanupArmedRef.current?.()
    }
  }, [])

  // 用户自己按了播放键，提示就不用了
  useEffect(() => {
    if (!isPlaying || !cleanupArmedRef.current) return
    cleanupArmedRef.current()
    setNeedsTap(false)
  }, [isPlaying])

  // 进门时曲目还没好：曲目和 <audio> 就绪后补播
  useEffect(() => {
    if (!pendingPlayRef.current || loading || !tracks?.length) return
    const timer = setTimeout(() => {
      const audio = audioRef.current
      if (!audio || !audio.src) return
      const mode = pendingPlayRef.current
      pendingPlayRef.current = null
      playNowRef.current?.(mode)
    }, 0)
    return () => clearTimeout(timer)
  }, [loading, tracks, currentTrackIndex])

  const resumeHint = (() => {
    if (typeof window === 'undefined') return ''
    const saved = readStorage('local', LANG_KEY)
    const zh = saved ? saved === 'zh' : /^zh\b/i.test(navigator.languages?.[0] || navigator.language || '')
    return zh ? '点一下页面，接着放音乐' : 'Tap anywhere to resume the music'
  })()

  // 如果没有音乐数据，显示空状态
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center mt-10">
        <div className="text-center text-gray-400">
          <p className="text-sm">Loading...</p>
        </div>
      </div>
    )
  }

  if (!tracks || tracks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center mt-10">
        <div className="text-center text-gray-400 max-w-md">
          <div className="mb-4">
            <svg
              className="w-16 h-16 mx-auto text-gray-500"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1}
                d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"
              />
            </svg>
          </div>
          <h2 className="text-lg font-semibold text-white mb-2">No Music Available</h2>
          <p className="text-sm text-gray-400 mb-4">
            Your music library is empty. Upload your favorite tracks to get started!
          </p>
          <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700">
            <p className="text-xs text-gray-300 mb-2">How to add music:</p>
            <ol className="text-xs text-gray-400 space-y-1 text-left">
              <li>1. Go to Admin Panel</li>
              <li>2. Click on "Music" tab</li>
              <li>3. Upload your music files</li>
              <li>4. Add title and artist info</li>
            </ol>
          </div>
        </div>
      </div>
    )
  }

  // 确保当前轨道索引有效
  if (currentTrackIndex >= tracks.length) {
    setCurrentTrackIndex(0)
    return null
  }

  const currentTrack = tracks[currentTrackIndex]


  return (
    <div className="flex flex-col items-center justify-center py-14 w-full">
      {currentTrack?.src && (
        <audio
          ref={audioRef}
          // 走 Web Audio（音量可以放大到 150%）必须一开始就用 CORS 方式加载，
          // 否则跨域音频接进 Web Audio 会变成静音（Supabase 存储允许跨域）
          crossOrigin="anonymous"
          src={currentTrack.src}
          muted={isMuted}
          preload="auto"
          onTimeUpdate={() => {
            const audio = audioRef.current
            if (audio) {
              // 时间更新由 useAudioPlayer hook 处理
            }
          }}
          onLoadedMetadata={() => {
            const audio = audioRef.current
            if (audio) {
              // 元数据加载由 useAudioPlayer hook 处理
            }
          }}
        />
      )}

      <div ref={playerRef} data-jk-player className="relative w-full sm:w-[550px] rounded-2xl text-white overflow-hidden">

        <style>{`
          @keyframes cover-fadein {
            from { opacity: 0; }
            to   { opacity: 1; }
          }
        `}</style>

        {/* 内容层 */}
        <div className="relative z-10 p-6 flex flex-col gap-5">

          {/* 上半：标题 + 专辑封面 */}
          <div className="flex flex-col items-center w-full">
            <TrackInfo track={currentTrack} />
            {vinylFailed ? (
              <div className="w-full max-w-[300px] aspect-square mx-auto mt-2">
                {resolvedCover ? (
                  <img
                    key={resolvedCover}
                    src={resolvedCover}
                    alt="Album Cover"
                    className="w-full h-full object-cover rounded-xl shadow-lg"
                    style={{ animation: 'cover-fadein 0.6s ease forwards' }}
                    onError={(e) => { e.currentTarget.style.display = 'none' }}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-white/25 bg-white/5 rounded-xl">
                    <svg
                      className="w-10 h-10"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={1}
                        d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"
                      />
                    </svg>
                  </div>
                )}
              </div>
            ) : (
              <div className="w-full mt-1">
                <VinylStage
                  tracks={vinylTracks}
                  deckIndex={pendingIndex ?? currentTrackIndex}
                  playing={isPlaying || pendingIndex !== null}
                  progress={vinylProgress}
                  onPick={pickRecord}
                  onToggle={handlePlayPause}
                  onSettled={handleSettled}
                  onFocus={setFocusIndex}
                  onError={() => setVinylFailed(true)}
                  caption={
                    focusIndex !== null && focusIndex !== (pendingIndex ?? currentTrackIndex) && tracks[focusIndex]
                      ? `${tracks[focusIndex].title}${tracks[focusIndex].subtitle ? ' · ' + tracks[focusIndex].subtitle : ''} — ${vinylZh ? '点封套放进唱机' : 'tap the sleeve to play'}`
                      : vinylZh
                        ? '左右拖动翻唱片 · 点中间的封套放进唱机'
                        : 'Drag to browse · tap the middle sleeve to play it'
                  }
                />
              </div>
            )}
          </div>

          {/* 下半：控制栏 */}
          <div className="flex flex-col items-center gap-1">
            <div className="w-full max-w-[300px]">
              <PlayerControls
                isPlaying={isPlaying || pendingIndex !== null}
                onPlayPause={handlePlayPause}
                onSkipBack={() => handleSkip(-1)}
                onSkipForward={() => handleSkip(1)}
              />
              <ProgressBar
                currentTime={currentTime}
                duration={duration}
                onSeek={setCurrentTimeValue}
                formatTime={formatTime}
              />
            </div>
            <VolumeControl
              volume={volume}
              isMuted={isMuted}
              isLooping={isLooping}
              isShuffled={isShuffled}
              onVolumeChange={(delta) => changeVolume(delta, audioRef.current)}
              onToggleMute={() => toggleMute(audioRef.current)}
              onToggleLoop={() => setIsLooping(!isLooping)}
              onToggleShuffle={() => setIsShuffled(!isShuffled)}
            />
          </div>
        </div>
      </div>

      {/* 再次进入时浏览器拦了自动播放：底部小提示，点页面任意处（包括它自己）就接着放 */}
      {needsTap && (
        <div
          role="status"
          className="fixed left-1/2 z-50 flex items-center gap-2 px-4 py-2 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-white/80 text-sm cursor-pointer select-none"
          style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 20px)', transform: 'translateX(-50%)', animation: 'jk-hint-in 0.4s ease' }}
        >
          <span className="flex items-end gap-[2px] h-3" aria-hidden="true">
            <i className="w-[2px] h-1 bg-emerald-300/80 rounded-sm" />
            <i className="w-[2px] h-2.5 bg-emerald-300/80 rounded-sm" />
            <i className="w-[2px] h-1.5 bg-emerald-300/80 rounded-sm" />
          </span>
          {resumeHint}
          <style>{`@keyframes jk-hint-in { from { opacity: 0; transform: translate(-50%, 8px); } to { opacity: 1; transform: translate(-50%, 0); } }`}</style>
        </div>
      )}

      {/* ── Mini Player ── */}
      <style>{`
        @keyframes mini-slidein {
          from { transform: translateY(100%); opacity: 0; }
          to   { transform: translateY(0);    opacity: 1; }
        }
        @keyframes ball-popin {
          from { transform: scale(0.4); opacity: 0; }
          to   { transform: scale(1);   opacity: 1; }
        }
        @keyframes modal-slidein {
          from { transform: translateY(100%); }
          to   { transform: translateY(0); }
        }
      `}</style>

      {showMiniPlayer && (
        <>
          {/* ── 桌面：点圆球后在左侧弹出的控制卡片 ── */}
          {showMiniCard && (
          <div
            data-jk-player
            className="hidden sm:block fixed right-[calc(88px_+_var(--sa-r))] z-50 w-72 rounded-2xl overflow-hidden text-white shadow-2xl"
            style={{ bottom: MINI_BALL_BOTTOM, animation: 'mini-slidein 0.3s ease forwards', transition: 'bottom 0.3s ease' }}
          >
            {resolvedCover && (
              <div
                className="absolute inset-0 z-0"
                style={{
                  backgroundImage: `url(${resolvedCover})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                  filter: 'blur(28px)',
                  transform: 'scale(1.4)',
                }}
              />
            )}
            <div
              className="absolute inset-0 z-0"
              style={{
                background: resolvedCover ? 'rgba(0,0,0,0.55)' : 'rgba(20,20,20,0.85)',
                backdropFilter: 'blur(20px)',
                WebkitBackdropFilter: 'blur(20px)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: 'inherit',
              }}
            />
            <div className="relative z-10 flex items-center px-4 py-3 gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate leading-tight">{currentTrack?.title || 'No Track'}</p>
                {currentTrack?.subtitle && (
                  <p className="text-xs text-white/50 truncate mt-0.5">{currentTrack.subtitle}</p>
                )}
              </div>
              <div className="flex items-center gap-4 flex-shrink-0">
                <SkipBack size={18} className="cursor-pointer text-white/70 hover:text-white transition-all" onClick={() => skipTrack(-1, true)} />
                <button onClick={togglePlayPause} className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center transition-all">
                  {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <SkipForward size={18} className="cursor-pointer text-white/70 hover:text-white transition-all" onClick={() => skipTrack(1, true)} />
              </div>
            </div>
            <div className="relative z-10 h-[3px] bg-white/10 mx-4 mb-3 rounded-full overflow-hidden">
              <div className="h-full bg-white/60 rounded-full transition-all duration-300" style={{ width: duration > 0 ? `${(currentTime / duration) * 100}%` : '0%' }} />
            </div>
          </div>
          )}

          {/* ── 圆形迷你播放器：叠在右下角 Muse 头像上方（桌面/移动端统一） ── */}
          <button
            data-jk-player
            data-jk-ball
            className={`fixed z-50 w-12 h-12 sm:w-14 sm:h-14 rounded-full shadow-2xl overflow-hidden text-white border-2 transition-colors ${
              showMiniCard ? 'border-white/70' : 'border-white/30 hover:border-white/60'
            }`}
            style={{ right: 'calc(20px + var(--sa-r))', bottom: MINI_BALL_BOTTOM, animation: 'ball-popin 0.35s cubic-bezier(0.34,1.56,0.64,1) forwards', transition: 'bottom 0.3s ease' }}
            aria-label={showMiniCard ? '收起播放器' : '打开播放器'}
            onClick={() => {
              if (window.matchMedia('(min-width: 640px)').matches) {
                setShowMiniCard(!showMiniCard)
              } else {
                setShowMiniModal(true)
              }
            }}
          >
            {/* 封面或纯色背景 */}
            {resolvedCover ? (
              <img src={resolvedCover} alt="" className="absolute inset-0 w-full h-full object-cover" />
            ) : (
              <div className="absolute inset-0 bg-zinc-800" />
            )}
            {/* 暗色遮罩 */}
            <div className="absolute inset-0 bg-black/40" />
            {/* 播放/暂停图标 */}
            <div className="relative z-10 flex items-center justify-center w-full h-full">
              {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            </div>
            {/* 圆形进度环 — viewBox matches w-11=44px */}
            <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 44 44">
              <circle cx="22" cy="22" r="20" fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth="2" />
              <circle
                cx="22" cy="22" r="20" fill="none"
                stroke="rgba(255,255,255,0.8)" strokeWidth="2"
                strokeDasharray={`${2 * Math.PI * 20}`}
                strokeDashoffset={`${2 * Math.PI * 20 * (1 - (duration > 0 ? currentTime / duration : 0))}`}
                strokeLinecap="round"
                style={{ transition: 'stroke-dashoffset 0.3s linear' }}
              />
            </svg>
          </button>

          {/* ── 移动端：展开 Modal ── */}
          {showMiniModal && (
            <div data-jk-player className="sm:hidden fixed inset-0 z-50 flex flex-col justify-end">
              {/* 遮罩 */}
              <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowMiniModal(false)} />

              {/* 面板 */}
              <div
                className="relative rounded-t-3xl overflow-hidden text-white"
                style={{ animation: 'modal-slidein 0.32s cubic-bezier(0.32,0.72,0,1) forwards', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
              >
                {/* 封面模糊背景 */}
                {resolvedCover && (
                  <div
                    className="absolute inset-0 z-0"
                    style={{
                      backgroundImage: `url(${resolvedCover})`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                      filter: 'blur(40px)',
                      transform: 'scale(1.5)',
                    }}
                  />
                )}
                <div className="absolute inset-0 z-0 bg-black/65" />

                <div className="relative z-10 px-6 pt-4 pb-6">
                  {/* 拖拽把手 */}
                  <div className="w-10 h-1 bg-white/30 rounded-full mx-auto mb-5" />

                  {/* 封面大图 */}
                  {resolvedCover && (
                    <div className="w-40 h-40 mx-auto mb-5 rounded-2xl overflow-hidden shadow-2xl">
                      <img src={resolvedCover} alt="" className="w-full h-full object-cover" />
                    </div>
                  )}

                  {/* 歌名 + 歌手 */}
                  <div className="text-center mb-6">
                    <p className="text-lg font-semibold truncate">{currentTrack?.title || 'No Track'}</p>
                    {currentTrack?.subtitle && (
                      <p className="text-sm text-white/50 mt-0.5 truncate">{currentTrack.subtitle}</p>
                    )}
                  </div>

                  {/* 进度条 */}
                  <div className="mb-1">
                    <div
                      className="w-full h-1 bg-white/15 rounded-full overflow-hidden cursor-pointer"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect()
                        const pct = (e.clientX - rect.left) / rect.width
                        setCurrentTimeValue(pct * duration)
                      }}
                    >
                      <div
                        className="h-full bg-white/80 rounded-full transition-all duration-300"
                        style={{ width: duration > 0 ? `${(currentTime / duration) * 100}%` : '0%' }}
                      />
                    </div>
                    <div className="flex justify-between text-xs text-white/40 mt-1">
                      <span>{formatTime(currentTime)}</span>
                      <span>{formatTime(duration)}</span>
                    </div>
                  </div>

                  {/* 控制按钮 */}
                  <div className="flex items-center justify-center gap-8 mt-4">
                    <button onClick={() => skipTrack(-1, true)} className="w-12 h-12 flex items-center justify-center text-white/70 active:scale-90 transition-all">
                      <SkipBack size={26} />
                    </button>
                    <button
                      onClick={togglePlayPause}
                      className="w-16 h-16 rounded-full bg-white flex items-center justify-center active:scale-90 transition-all shadow-lg"
                    >
                      {isPlaying ? <Pause size={28} className="text-black" /> : <Play size={28} className="text-black" />}
                    </button>
                    <button onClick={() => skipTrack(1, true)} className="w-12 h-12 flex items-center justify-center text-white/70 active:scale-90 transition-all">
                      <SkipForward size={26} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

