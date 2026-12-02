/**
 * VinylStage — 3D 黑胶唱机（React 外壳）
 * 场景本体在 ../vinylScene.js（纯 three.js）；这里负责挂载、把播放状态同步进去、左右翻页按钮
 *
 * props:
 *   tracks      [{ id, title, subtitle, cover }]（cover 已经是能画进 canvas 的地址）
 *   deckIndex   转盘上应该放哪张
 *   playing     唱臂是否该落在唱片上
 *   progress    0..1，唱臂跟着走
 *   onPick(i)   点了正中间的封套
 *   onToggle()  点了转盘 / 唱机
 *   onSettled({ deck, armDown })  动画做完
 *   onFocus(i)  正中间换了一张
 *   onError()   WebGL 不可用等，外面退回普通封面
 */
'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { createVinylScene } from '../vinylScene'

export default function VinylStage({ tracks, deckIndex, playing, progress, onPick, onToggle, onSettled, onFocus, onError, labels }) {
  const hostRef = useRef(null)
  const sceneRef = useRef(null)
  const [ready, setReady] = useState(false)
  const placedRef = useRef(false)

  // 回调放 ref 里，场景只创建一次
  const cbRef = useRef({})
  cbRef.current = { onPick, onToggle, onSettled, onFocus, onError }

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let scene = null
    try {
      scene = createVinylScene(host, {
        onPick: (i) => cbRef.current.onPick?.(i),
        onToggle: () => cbRef.current.onToggle?.(),
        onSettled: (e) => cbRef.current.onSettled?.(e),
        onFocus: (i) => cbRef.current.onFocus?.(i),
      })
    } catch (err) {
      console.warn('Vinyl scene unavailable:', err)
      cbRef.current.onError?.(err)
      return
    }
    sceneRef.current = scene
    setReady(true)
    return () => {
      scene.dispose()
      sceneRef.current = null
      placedRef.current = false
      setReady(false)
    }
  }, [])

  // 曲目列表 / 封面
  useEffect(() => {
    if (!ready) return
    sceneRef.current?.setTracks(tracks)
  }, [ready, tracks])

  // 转盘上放哪张、要不要落针（第一次直接摆好，不播动画）
  useEffect(() => {
    const scene = sceneRef.current
    if (!ready || !scene || !tracks.length) return
    if (!placedRef.current) {
      placedRef.current = true
      scene.placeInstant(deckIndex)
    }
    scene.setDeck(deckIndex)
    scene.setPlaying(playing)
  }, [ready, tracks.length, deckIndex, playing])

  useEffect(() => {
    sceneRef.current?.setProgress(progress)
  }, [progress])

  const btn =
    'absolute top-[30%] -translate-y-1/2 z-10 w-9 h-9 rounded-full flex items-center justify-center ' +
    'bg-black/35 hover:bg-black/60 border border-white/15 text-white/80 hover:text-white backdrop-blur-sm transition-colors'

  return (
    <div className="relative w-full h-full">
      <div ref={hostRef} className="absolute inset-0" />
      {ready && tracks.length > 1 && (
        <>
          <button type="button" aria-label={labels?.prev || 'Previous record'} className={`${btn} left-1`} onClick={() => sceneRef.current?.step(-1)}>
            <ChevronLeft size={18} />
          </button>
          <button type="button" aria-label={labels?.next || 'Next record'} className={`${btn} right-1`} onClick={() => sceneRef.current?.step(1)}>
            <ChevronRight size={18} />
          </button>
        </>
      )}
    </div>
  )
}
