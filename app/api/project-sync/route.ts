import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { uploadToSupabase } from '@/lib/upload-to-supabase'
import { verifyGithubOidc, OidcError } from '@/lib/github-oidc'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * 项目自动同步：GitHub Actions（.github/workflows/project-sync.yml）每周跑一次，
 * 给每个项目重新截图、读对应仓库的名字和主页，有变化才调这个接口改 projects 表。
 *
 * 鉴权：Authorization: Bearer <GitHub OIDC token>，见 lib/github-oidc.ts。
 * 只能改 title / link / image 三样，其他字段（简介、分类、置顶、顺序）不碰。
 *
 * multipart 字段：id（必填）、title、link、file（image/webp）、hash（截图内容 hash）
 * 截图存到 images 桶的 projects/<hash>.webp；换下来的旧图由每周的存储清理回收。
 */

const MAX_BYTES = 3 * 1024 * 1024

class SyncError extends Error {}

export async function POST(request: NextRequest) {
  const header = request.headers.get('authorization') || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let claims
  try {
    claims = await verifyGithubOidc(token)
  } catch (err) {
    const msg = err instanceof OidcError ? err.message : 'verification failed'
    return NextResponse.json({ error: `Unauthorized: ${msg}` }, { status: 401 })
  }

  try {
    const form = await request.formData()
    const id = String(form.get('id') || '')
    const project = await prisma.project.findUnique({ where: { id } }).catch(() => null)
    if (!project) throw new SyncError('project not found')

    const data: { title?: string; link?: string; image?: string; cropX?: number; cropY?: number } = {}

    const title = form.get('title')
    if (typeof title === 'string') {
      const t = title.trim()
      if (!t || t.length > 80) throw new SyncError('invalid title')
      if (t !== project.title.trim()) data.title = t
    }

    const link = form.get('link')
    if (typeof link === 'string') {
      let u: URL
      try {
        u = new URL(link)
      } catch {
        throw new SyncError('invalid link')
      }
      if (u.protocol !== 'https:') throw new SyncError('link must be https')
      if (link !== project.link) data.link = link
    }

    const file = form.get('file')
    if (file instanceof File) {
      const hash = String(form.get('hash') || '')
      if (!/^[a-f0-9]{16,64}$/.test(hash)) throw new SyncError('invalid hash')
      if (file.type !== 'image/webp') throw new SyncError('only image/webp')
      if (file.size > MAX_BYTES) throw new SyncError('file too large (max 3MB)')
      const buffer = Buffer.from(await file.arrayBuffer())
      const { publicUrl } = await uploadToSupabase(buffer, `projects/${hash}.webp`, 'image/webp', 'images', { upsert: true })
      if (publicUrl !== project.image) {
        data.image = publicUrl
        // 截图本身就是 16:10，和首页卡片一样，取景回到正中偏上
        data.cropX = 50
        data.cropY = 0
      }
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ ok: true, id, changed: [] })
    }

    await prisma.project.update({ where: { id }, data })
    console.log('[project-sync]', id, Object.keys(data).join(','), 'run', claims.run_id)
    return NextResponse.json({ ok: true, id, changed: Object.keys(data) })
  } catch (err) {
    if (err instanceof SyncError) return NextResponse.json({ error: err.message }, { status: 400 })
    console.error('[project-sync]', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Internal error' }, { status: 500 })
  }
}
