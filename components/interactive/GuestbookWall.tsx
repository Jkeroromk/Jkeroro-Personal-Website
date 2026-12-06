'use client'

import { useState, useEffect, memo } from 'react'
import { useCommentReactions } from '@/hooks/useCommentReactions'
import ReactionButtons from './comments/ReactionButtons'
import { Comment } from '@/types/api'
import { useLocale, type Translations } from './guestbookI18n'

// ── Types ─────────────────────────────────────────────────────────────────────

interface GuestbookEntry {
  id: string
  name: string | null
  message: string
  emoji: string | null
  createdAt: string
  updatedAt?: string
  pinned: boolean
  likes: number
  fires: number
  hearts: number
  laughs: number
  wows: number
}

const ALLOWED_EMOJIS = ['👋', '❤️', '🔥', '✨', '😊', '🎵', '🌟', '💬', '🚀', '🎉']

// ── EntryCard ─────────────────────────────────────────────────────────────────

const EntryCard = memo(function EntryCard({
  entry,
  t,
  onReaction,
  hasUserReaction,
}: {
  entry: GuestbookEntry
  t: Translations
  onReaction: (id: string, type: string) => void | Promise<boolean>
  hasUserReaction: (id: string, type: string) => boolean
}) {
  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })

  const displayEmoji = entry.emoji ?? '💬'
  const displayName = entry.name ?? t.anonymous

  return (
    <div className="bg-white/5 border border-white/10 rounded-xl px-4 py-3 hover:bg-white/[0.08] transition-colors">
      <div className="flex items-center gap-2 mb-1">
        {entry.pinned && (
          <span className="text-[10px] text-amber-300 font-semibold uppercase tracking-wider">📌</span>
        )}
        <span className="text-lg leading-none">{displayEmoji}</span>
        <span className="text-white font-semibold text-xs">{displayName}</span>
        <span className="text-white/60 text-xs ml-auto flex-shrink-0">
          {formatDate(entry.createdAt)}
        </span>
      </div>
      <p className="text-white text-sm leading-relaxed pl-7">{entry.message}</p>
      <div className="mt-2 pl-7">
        <ReactionButtons
          comment={{
            id: entry.id,
            text: entry.message,
            likes: entry.likes,
            fires: entry.fires,
            hearts: entry.hearts,
            laughs: entry.laughs,
            wows: entry.wows,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt ?? entry.createdAt,
          }}
          onReaction={onReaction}
          hasUserReaction={hasUserReaction}
        />
      </div>
    </div>
  )
})

// ── GuestbookWall ─────────────────────────────────────────────────────────────

export default function GuestbookWall() {
  const t = useLocale()

  const [entries, setEntries] = useState<GuestbookEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [emoji, setEmoji] = useState('👋')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [pendingNotice, setPendingNotice] = useState(false)

  const { handleReaction, hasUserReaction } = useCommentReactions()

  const fetchEntries = async () => {
    try {
      const res = await fetch('/api/comments')
      const data = res.ok ? await res.json() : []
      const mapped: GuestbookEntry[] = Array.isArray(data)
        ? data.map((c: Comment) => ({
            id: c.id,
            name: c.name ?? null,
            message: c.text,
            emoji: c.emoji ?? null,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            pinned: c.pinned ?? false,
            likes: c.likes ?? 0,
            fires: c.fires ?? 0,
            hearts: c.hearts ?? 0,
            laughs: c.laughs ?? 0,
            wows: c.wows ?? 0,
          }))
        : []
      setEntries(mapped)
    } catch {
      setEntries([])
    } finally {
      setLoading(false)
    }
  }

  const handleEntryReaction = (id: string, type: string) => handleReaction(id, type, fetchEntries)

  useEffect(() => { fetchEntries() }, [])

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
      // 被自动过滤暂时隐藏的留言：提示等审核，不加进列表
      if (data.pending) {
        setName(''); setMessage(''); setEmoji('👋')
        setPendingNotice(true); setSuccess(true); setShowForm(false)
        setTimeout(() => { setSuccess(false); setPendingNotice(false) }, 4000)
        return
      }
      const newEntry: GuestbookEntry = {
        id: data.id,
        name: data.name,
        message: data.message ?? data.text,
        emoji: data.emoji,
        createdAt: data.createdAt,
        pinned: false,
        likes: 0, fires: 0, hearts: 0, laughs: 0, wows: 0,
      }
      setEntries((prev) => {
        const list = [newEntry, ...prev]
        return list.sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        })
      })
      setName(''); setMessage(''); setEmoji('👋')
      setSuccess(true); setShowForm(false)
      setTimeout(() => setSuccess(false), 3000)
    } catch {
      setError(t.networkError)
    } finally {
      setSubmitting(false)
    }
  }

  const previewEntries = entries.slice(0, 3)
  const hasMore = entries.length > 3

  return (
    <div className="flex flex-col items-center mt-6 px-4 sm:px-6">
      <div className="w-full sm:w-[550px]">
        {/* 标题行 */}
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-white font-semibold text-base">{t.title}</h2>
            <p className="text-white/40 text-xs mt-0.5">{t.subtitle}</p>
          </div>
          <button
            onClick={() => { setShowForm((v) => !v); setError('') }}
            className="text-xs bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-full border border-white/20 transition-colors"
          >
            {showForm ? t.cancel : t.addEntry}
          </button>
        </div>

        {/* 成功提示 */}
        {success && (
          <div className="mb-3 text-xs text-green-400 bg-green-400/10 border border-green-400/20 rounded-lg px-3 py-2">
            {pendingNotice ? t.pending : t.success}
          </div>
        )}

        {/* 留言表单 */}
        {showForm && (
          <form onSubmit={handleSubmit} className="mb-4 bg-white/5 border border-white/10 rounded-xl p-4 space-y-3">
            <input
              type="text"
              placeholder={t.namePlaceholder}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={20}
              className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white placeholder-white/40 text-xs focus:outline-none focus:border-white/40"
            />
            <div className="flex gap-1.5 flex-wrap">
              {ALLOWED_EMOJIS.map((em) => (
                <button key={em} type="button" onClick={() => setEmoji(em)}
                  className={`text-lg leading-none p-1 rounded transition-all ${emoji === em ? 'bg-white/20 scale-110' : 'opacity-40 hover:opacity-100'}`}>
                  {em}
                </button>
              ))}
            </div>
            <textarea
              placeholder={t.messagePlaceholder}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={150}
              rows={3}
              className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white placeholder-white/40 text-xs focus:outline-none focus:border-white/40 resize-none"
            />
            {error && <p className="text-red-400 text-xs">{error}</p>}
            <div className="flex justify-between items-center">
              <span className="text-white/30 text-xs">{message.length}/150</span>
              <button type="submit" disabled={submitting}
                className="bg-white/15 hover:bg-white/25 disabled:opacity-50 disabled:cursor-not-allowed text-white px-4 py-1.5 rounded-lg text-xs transition-colors">
                {submitting ? t.submitting : t.submit}
              </button>
            </div>
          </form>
        )}

        {/* 留言列表 */}
        {loading ? (
          <div className="text-center text-white/30 text-xs py-6">{t.loading}</div>
        ) : entries.length === 0 ? (
          <div className="text-center text-white/30 text-xs py-6">{t.empty}</div>
        ) : (
          <div className="space-y-2">
            {previewEntries.map((entry) => (
              <EntryCard
                key={entry.id}
                entry={entry}
                t={t}
                onReaction={handleEntryReaction}
                hasUserReaction={hasUserReaction}
              />
            ))}
            {hasMore && (
              <button
                onClick={() => setShowModal(true)}
                className="w-full mt-1 text-xs text-white hover:text-white/90 py-2 border border-white/10 hover:border-white/25 rounded-xl transition-all"
              >
                {t.viewAll(entries.length)}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          style={{ padding: 'var(--sa-t) calc(1rem + var(--sa-r)) var(--sa-b) calc(1rem + var(--sa-l))' }}
          onClick={(e) => { if (e.target === e.currentTarget) setShowModal(false) }}
        >
          <div className="w-full max-w-md max-h-[80vh] bg-black/90 border border-white/20 rounded-2xl flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
              <div>
                <h3 className="text-white font-semibold text-sm">{t.allEntries}</h3>
                <p className="text-white/40 text-xs mt-0.5">{t.entriesCount(entries.length)}</p>
              </div>
              <button
                onClick={() => setShowModal(false)}
                className="text-white/40 hover:text-white transition-colors p-1 hover:bg-white/10 rounded-lg"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
              {entries.map((entry) => (
                <EntryCard
                  key={entry.id}
                  entry={entry}
                  t={t}
                  onReaction={handleEntryReaction}
                  hasUserReaction={hasUserReaction}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
