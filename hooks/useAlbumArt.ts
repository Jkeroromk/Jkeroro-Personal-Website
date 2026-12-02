/**
 * useAlbumArt Hook
 * 曲目没有手动上传封面时，按歌名 + 歌手自动搜索专辑封面，结果按曲目缓存
 *
 * useAlbumArts：一次解析整张曲目列表的封面（3D 唱片架上每个封套都要），
 * 和 useAlbumArt 共用同一份缓存和请求。
 */

import { useState, useEffect, useRef } from 'react'
import { Track } from '@/types/api'

type ArtTrack = Pick<Track, 'id' | 'title' | 'subtitle' | 'cover'>

// 模块级缓存，key = "title|||artist"，value = 封面 URL 或 null（查无结果）
const artCache = new Map<string, string | null>()
// 同一首歌同时只发一个请求（唱片架和当前曲目可能同时要同一张封面）
const inflight = new Map<string, Promise<string | null>>()
// 服务端匹配规则变更、旧缓存可能存了错误封面时递增版本号，让旧缓存整体失效
// （v1 里有早期只校验歌手、不校验曲名时存下的错图，且永不过期）
const LS_PREFIX = 'albumart_v2:'

function cacheKey(track: Pick<Track, 'title' | 'subtitle'>) {
  return `${track.title}|||${track.subtitle}`
}

// 从 localStorage 读取持久化缓存（返回 undefined 表示未命中）
function readPersisted(key: string): string | null | undefined {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key)
    if (raw === null) return undefined
    return raw === '' ? null : raw
  } catch {
    return undefined
  }
}

// 只持久化成功结果，失败不缓存（允许刷新后重试）
function writePersisted(key: string, url: string) {
  try {
    localStorage.setItem(LS_PREFIX + key, url)
  } catch {}
}

/** 同步查缓存：手动上传的封面 / 已缓存的结果；undefined 表示还没查过 */
export function peekAlbumArt(track: ArtTrack): string | null | undefined {
  if (track.cover) return track.cover
  const key = cacheKey(track)
  if (artCache.has(key)) return artCache.get(key) ?? null
  const persisted = readPersisted(key)
  if (persisted !== undefined) {
    artCache.set(key, persisted)
    return persisted
  }
  return undefined
}

/** 查封面（先查缓存，没有就请求搜索接口） */
export function resolveAlbumArt(track: ArtTrack): Promise<string | null> {
  const cached = peekAlbumArt(track)
  if (cached !== undefined) return Promise.resolve(cached)
  const key = cacheKey(track)
  const pending = inflight.get(key)
  if (pending) return pending

  const params = new URLSearchParams({ title: track.title, artist: track.subtitle || '' })
  const p = fetch(`/api/media/cover-art/search?${params}`)
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const url: string | null = data?.artwork ?? null
      // 失败不写缓存，下次页面加载时允许重试
      if (url) {
        artCache.set(key, url)
        writePersisted(key, url)
      }
      return url
    })
    // 网络错误同样不缓存，允许重试
    .catch(() => null)
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/**
 * 外站封面画进 canvas / WebGL 要能读像素，走同源中转（/api/media/cover-art/image）；
 * 本站自己的地址直接用
 */
export function canvasSafeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null
  if (url.startsWith('/') || url.startsWith('data:') || url.startsWith('blob:')) return url
  try {
    if (typeof window !== 'undefined' && new URL(url).origin === window.location.origin) return url
  } catch {
    return null
  }
  return `/api/media/cover-art/image?url=${encodeURIComponent(url)}`
}

export function useAlbumArt(track: ArtTrack | null): string | null {
  const [art, setArt] = useState<string | null>(track?.cover ?? null)
  const prevIdRef = useRef<Track['id'] | null | undefined>(null)

  useEffect(() => {
    if (!track) {
      setArt(null)
      prevIdRef.current = null
      return
    }

    const cached = peekAlbumArt(track)
    if (cached !== undefined) {
      setArt(cached)
      prevIdRef.current = track.id
      return
    }

    // 只有真正切换到不同曲目时才清空封面，避免同曲重渲染时出现闪烁
    if (prevIdRef.current !== track.id) {
      setArt(null)
    }
    prevIdRef.current = track.id

    let cancelled = false
    resolveAlbumArt(track).then((url) => {
      if (!cancelled) setArt(url)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, track?.cover])

  return art
}

/**
 * 整张列表的封面：id → URL | null（null = 没找到 / 还没查到）
 * 从 centerIndex（当前曲目）附近开始查，同时最多 3 个请求，不一下子把搜索接口打满
 */
export function useAlbumArts(tracks: ArtTrack[] | null, centerIndex = 0): Record<string, string | null> {
  const [arts, setArts] = useState<Record<string, string | null>>({})
  const centerRef = useRef(centerIndex)
  centerRef.current = centerIndex
  const signature = tracks ? tracks.map((t) => `${t.id}:${t.cover ?? ''}:${t.title}:${t.subtitle}`).join('|') : ''

  useEffect(() => {
    if (!tracks || !tracks.length) {
      setArts({})
      return
    }
    let cancelled = false
    const initial: Record<string, string | null> = {}
    const todo: { t: ArtTrack; i: number }[] = []
    tracks.forEach((t, i) => {
      const hit = peekAlbumArt(t)
      if (hit !== undefined) initial[t.id] = hit
      else todo.push({ t, i })
    })
    setArts(initial)

    const c = centerRef.current
    todo.sort((a, b) => Math.abs(a.i - c) - Math.abs(b.i - c))
    let next = 0
    const worker = async () => {
      while (!cancelled && next < todo.length) {
        const { t } = todo[next++]
        const url = await resolveAlbumArt(t)
        if (cancelled) return
        setArts((prev) => (prev[t.id] === url ? prev : { ...prev, [t.id]: url }))
      }
    }
    for (let k = 0; k < 3; k++) worker()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  return arts
}
