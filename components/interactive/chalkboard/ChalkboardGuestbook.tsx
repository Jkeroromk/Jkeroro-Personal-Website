'use client'

/**
 * 首页留言墙：3D 黑板版
 *
 * 数据和旧版 GuestbookWall 一样：读 /api/comments，写 /api/guestbook（自动过滤、审核、表情回应都照旧）。
 * 场景本体在 ./chalkboardScene.ts；这里负责拉数据、写留言的表单、点留言弹出的回应面板。
 * 浏览器不支持 WebGL 时退回旧版列表。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useCommentReactions } from '@/hooks/useCommentReactions'
import ReactionButtons from '../comments/ReactionButtons'
import { Comment } from '@/types/api'
import { useLocale, translations } from '../guestbookI18n'
import { HAND_FONT, type BoardEntry } from './chalkTexture'
import type { ChalkboardScene } from './chalkboardScene'

const GuestbookWall = dynamic(() => import('../GuestbookWall'), { ssr: false })

const ALLOWED_EMOJIS = ['👋', '❤️', '🔥', '✨', '😊', '🎵', '🌟', '💬', '🚀', '🎉']
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Caveat:wght@500;700&family=ZCOOL+KuaiLe&display=swap'

// 手写字体只在黑板出现时才加载；中文字体按用到的字分片下载
async function loadFonts(sample: string) {
  if (!document.querySelector(`link[href="${FONT_CSS}"]`)) {
    const l = document.createElement('link')
    l.rel = 'stylesheet'
    l.href = FONT_CSS
    document.head.appendChild(l)
    await new Promise(r => { l.onload = r; l.onerror = r; setTimeout(r, 2500) })
  }
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load('64px "Caveat"', sample),
        document.fonts.load('64px "ZCOOL KuaiLe"', sample),
      ]),
      new Promise(r => setTimeout(r, 3000)),
    ])
  } catch { /* 字体没加载到就用系统字体 */ }
}

function toEntry(c: Comment): BoardEntry {
  return {
    id: c.id,
    name: c.name ?? null,
    message: c.text,
    emoji: c.emoji ?? null,
    createdAt: c.createdAt,
    pinned: c.pinned ?? false,
    likes: c.likes ?? 0, fires: c.fires ?? 0, hearts: c.hearts ?? 0, laughs: c.laughs ?? 0, wows: c.wows ?? 0,
  }
}

const pill = 'text-xs px-3.5 py-1.5 rounded-full border transition-colors select-none'
const pillGhost = `${pill} bg-white/5 hover:bg-white/15 text-white border-white/20`
const pillSolid = `${pill} bg-[#f2f1ec] hover:bg-white text-black border-[#f2f1ec]`

export default function ChalkboardGuestbook() {
  const t = useLocale()
  const hostRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<ChalkboardScene | null>(null)
  const [noGL, setNoGL] = useState(false)
  const [ready, setReady] = useState(false)
  const [entries, setEntries] = useState<BoardEntry[]>([])
  const [pageInfo, setPageInfo] = useState({ page: 0, pages: 1 })
  const [drawMode, setDrawMode] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [popover, setPopover] = useState<{ id: string; x: number; y: number } | null>(null)
  const [notice, setNotice] = useState('')

  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [emoji, setEmoji] = useState('👋')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const { handleReaction, hasUserReaction } = useCommentReactions()
  const entriesRef = useRef(entries)
  entriesRef.current = entries

  const fetchEntries = useCallback(async () => {
    try {
      const res = await fetch('/api/comments')
      const data = res.ok ? await res.json() : []
      return Array.isArray(data) ? (data as Comment[]).map(toEntry) : []
    } catch {
      return []
    }
  }, [])

  // ── 挂载场景 ──
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let scene: ChalkboardScene | null = null
    let cancelled = false
    ;(async () => {
      const [list, mod] = await Promise.all([fetchEntries(), import('./chalkboardScene')])
      if (cancelled) return
      const lang = navigator.language.split('-')[0].toLowerCase()
      const tl = translations[lang] ?? translations.en
      await loadFonts(tl.subtitle + 'GUESTBOOK' + list.map(e => e.message + (e.name ?? '')).join(''))
      if (cancelled) return
      try {
        scene = mod.createChalkboardScene(host, {
          title: 'GUESTBOOK',
          subtitle: tl.subtitle.replace(/\s*✨/, '') + ' →',
          locale: lang,
          onEntryClick: (id, x, y) => {
            const r = host.getBoundingClientRect()
            setPopover({ id, x: x - r.left, y: y - r.top })
          },
          onChalkClick: () => { setPopover(null); setFormOpen(true) },
          onPage: (page, pages) => setPageInfo({ page, pages }),
        })
      } catch {
        setNoGL(true)
        return
      }
      sceneRef.current = scene
      scene.setEntries(list)
      setEntries(list)
      setReady(true)
    })()
    return () => {
      cancelled = true
      scene?.dispose()
      sceneRef.current = null
    }
  }, [fetchEntries])

  const refresh = useCallback(async () => {
    const list = await fetchEntries()
    setEntries(list)
    sceneRef.current?.setEntries(list)
  }, [fetchEntries])

  const onReaction = useCallback((id: string, type: string) => handleReaction(id, type, refresh), [handleReaction, refresh])

  useEffect(() => { sceneRef.current?.setDrawMode(drawMode) }, [drawMode])

  const flash = (s: string, ms = 3500) => {
    setNotice(s)
    setTimeout(() => setNotice(''), ms)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!name.trim() || !message.trim()) { setError(t.emptyError); return }
    setSubmitting(true)
    try {
      const res = await fetch('/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), message: message.trim(), emoji }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || t.submitError); return }
      setName(''); setMessage(''); setEmoji('👋')
      setFormOpen(false)
      if (data.pending) { flash(t.pending, 4500); return }
      // 先在字体里把新字的分片拿到，再让粉笔写出来
      await loadFonts(data.text + data.name)
      const entry: BoardEntry = {
        id: data.id, name: data.name, message: data.message ?? data.text, emoji: data.emoji,
        createdAt: data.createdAt, pinned: false, likes: 0, fires: 0, hearts: 0, laughs: 0, wows: 0,
      }
      const list = [...entriesRef.current.filter(x => x.pinned), entry, ...entriesRef.current.filter(x => !x.pinned)]
      setEntries(list)
      sceneRef.current?.setEntries(list, { writeId: entry.id })
      hostRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      flash(t.success)
    } catch {
      setError(t.networkError)
    } finally {
      setSubmitting(false)
    }
  }

  const popEntry = useMemo(() => entries.find(e => e.id === popover?.id) ?? null, [entries, popover])

  if (noGL) return <GuestbookWall />

  return (
    <div className="flex flex-col items-center mt-6 -mb-10 sm:-mb-12 px-4 sm:px-6">
      <div className="relative w-full sm:w-[550px]">
        <div ref={hostRef} className="relative w-full aspect-[1/0.97]" aria-label={t.title}>
          {!ready && (
            <div className="absolute inset-[6%] rounded-md bg-[#1c1e1d] border-[6px] border-[#2b2723] flex items-center justify-center text-white/30 text-xs">
              {t.loading}
            </div>
          )}

          {/* 写留言：盖在黑板上的一块小黑板 */}
          {formOpen && (
            <div
              className="absolute inset-0 z-10 flex items-center justify-center p-[7%]"
              onClick={(e) => { if (e.target === e.currentTarget) setFormOpen(false) }}
            >
              <form
                onSubmit={handleSubmit}
                className="w-full max-w-[420px] rounded-lg bg-[#1c1e1d]/95 border-[5px] border-[#2b2723] shadow-2xl p-4 space-y-3 backdrop-blur"
                style={{ fontFamily: HAND_FONT }}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-[#eeeee6] text-2xl leading-none">{t.writeTitle}</h3>
                  <button type="button" onClick={() => setFormOpen(false)} aria-label={t.close}
                    className="text-white/40 hover:text-white text-sm px-1">✕</button>
                </div>
                <input
                  type="text" placeholder={t.namePlaceholder} value={name} maxLength={20}
                  onChange={(e) => setName(e.target.value)} autoFocus
                  className="w-full bg-transparent border-b border-white/25 px-1 py-1.5 text-[#eeeee6] placeholder-white/30 text-lg focus:outline-none focus:border-white/60"
                />
                <div className="flex gap-1 flex-wrap">
                  {ALLOWED_EMOJIS.map((em) => (
                    <button key={em} type="button" onClick={() => setEmoji(em)}
                      className={`text-base leading-none p-1 rounded transition-all ${emoji === em ? 'bg-white/20 scale-110' : 'opacity-40 hover:opacity-100'}`}>
                      {em}
                    </button>
                  ))}
                </div>
                <textarea
                  placeholder={t.messagePlaceholder} value={message} maxLength={150} rows={3}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full bg-white/[0.04] border border-white/15 rounded px-2 py-1.5 text-[#eeeee6] placeholder-white/30 text-lg leading-snug focus:outline-none focus:border-white/40 resize-none"
                />
                {error && <p className="text-red-300 text-sm">{error}</p>}
                <div className="flex justify-between items-center" style={{ fontFamily: 'inherit' }}>
                  <span className="text-white/30 text-sm">{message.length}/150</span>
                  <button type="submit" disabled={submitting}
                    className="bg-[#f2f1ec] hover:bg-white disabled:opacity-50 text-black px-4 py-1 rounded-full text-base">
                    {submitting ? t.submitting : t.submit}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* 点一条留言：回应面板 */}
          {popover && popEntry && (
            <>
              <div className="absolute inset-0 z-10" onClick={() => setPopover(null)} />
              <div
                className="absolute z-20 w-[min(300px,86%)] rounded-xl bg-black/85 border border-white/15 backdrop-blur px-4 py-3 shadow-2xl"
                style={{
                  left: `clamp(8px, ${popover.x - 150}px, calc(100% - min(300px, 86%) - 8px))`,
                  top: `clamp(8px, ${popover.y + 14}px, calc(100% - 150px))`,
                }}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-base leading-none">{popEntry.emoji ?? '💬'}</span>
                  <span className="text-white font-semibold text-xs">{popEntry.name ?? t.anonymous}</span>
                  <span className="text-white/50 text-xs ml-auto">
                    {new Date(popEntry.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
                  </span>
                </div>
                <p className="text-white/90 text-sm leading-relaxed">{popEntry.message}</p>
                <div className="mt-2">
                  <ReactionButtons
                    comment={{
                      id: popEntry.id, text: popEntry.message,
                      likes: popEntry.likes, fires: popEntry.fires, hearts: popEntry.hearts,
                      laughs: popEntry.laughs, wows: popEntry.wows,
                      createdAt: popEntry.createdAt, updatedAt: popEntry.createdAt,
                    }}
                    onReaction={onReaction}
                    hasUserReaction={hasUserReaction}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {/* 下面一排按钮 */}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          <button className={pillSolid} onClick={() => { setPopover(null); setDrawMode(false); setFormOpen(true) }}>
            {t.addEntry}
          </button>
          <button className={drawMode ? pillSolid : pillGhost} onClick={() => setDrawMode(v => !v)} aria-pressed={drawMode}>
            {drawMode ? t.drawDone : t.draw}
          </button>
          <button className={pillGhost} onClick={() => sceneRef.current?.wipeDoodles()}>{t.wipe}</button>
          {pageInfo.pages > 1 && (
            <span className="flex items-center gap-1 ml-1">
              <button className={pillGhost} disabled={pageInfo.page === 0} aria-label={t.prevPage}
                onClick={() => sceneRef.current?.goTo(pageInfo.page - 1)}>‹</button>
              <span className="text-white/50 text-xs tabular-nums w-10 text-center">{pageInfo.page + 1} / {pageInfo.pages}</span>
              <button className={pillGhost} disabled={pageInfo.page >= pageInfo.pages - 1} aria-label={t.nextPage}
                onClick={() => sceneRef.current?.goTo(pageInfo.page + 1)}>›</button>
            </span>
          )}
        </div>
        <p className="absolute left-0 right-0 -bottom-5 text-center text-[11px] text-white/45 pointer-events-none">
          {notice || (drawMode ? t.drawHint : '')}
        </p>

        {/* 给读屏和搜索引擎的文字版 */}
        <ul className="sr-only">
          {entries.map(e => <li key={e.id}>{e.name ?? t.anonymous}: {e.message}</li>)}
        </ul>
      </div>
    </div>
  )
}
