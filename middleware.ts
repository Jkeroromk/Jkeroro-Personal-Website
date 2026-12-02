import { NextRequest, NextResponse } from 'next/server'

// IP-based rate limiter running on Edge (more persistent than serverless)
const rateLimitMap = new Map<string, { count: number; resetAt: number }>()

function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const entry = rateLimitMap.get(key)
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  if (entry.count >= limit) return false
  entry.count++
  return true
}

// Per-route rate limit rules
// { limit: max requests, windowMs: time window in ms }
const RATE_LIMITS: Array<{
  pattern: RegExp
  methods?: string[]
  limit: number
  windowMs: number
}> = [
  // AI/external API — most expensive, tightest limit
  { pattern: /^\/api\/chat/,  methods: ['POST'],   limit: 10, windowMs: 60_000 },

  // Public write endpoints — spam prevention
  { pattern: /^\/api\/guestbook/,       methods: ['POST'], limit: 3, windowMs: 300_000 },
  // 注意顺序：规则按顺序匹配、命中第一条就停。reactions 必须放在 /api/comments 前面，
  // 否则点表情会被「发评论」的 5 次/分钟限制拦住
  { pattern: /^\/api\/comments\/.*\/reactions/, methods: ['POST'], limit: 30, windowMs: 60_000 },
  { pattern: /^\/api\/comments/,        methods: ['POST'], limit: 5, windowMs: 60_000  },

  // File uploads — prevent storage abuse
  // 上传本身要后台登录；放宽到 60 次/分钟，后台一次批量传十几二十张照片才不会被拦（原来 5 次/分钟，传到第 6 张就 429）
  { pattern: /^\/api\/upload/,          methods: ['POST'], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/music\/upload-audio/, methods: ['POST'], limit: 3, windowMs: 60_000 },

  // Stats — prevent fake inflation
  { pattern: /^\/api\/stats/,           methods: ['POST'], limit: 20, windowMs: 60_000 },

  // NAS 推照片：要 NAS 专用 token；限流防止有人暴力猜 token（NAS 那边每次推送之间会自己隔一下）
  { pattern: /^\/api\/nas\//,           limit: 120, windowMs: 60_000 },

  // 封面图片中转（3D 唱机用）：结果有 CDN 缓存，正常一屏也就十几张；防止被拿去刷流量
  { pattern: /^\/api\/media\/cover-art\/image/, limit: 120, windowMs: 60_000 },

  // 项目自动同步（GitHub Actions，每周一次，每个项目一次请求）
  { pattern: /^\/api\/project-sync/,    limit: 30, windowMs: 60_000 },

]

function getClientIp(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  )
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const method = request.method
  const ip = getClientIp(request)

  for (const rule of RATE_LIMITS) {
    if (!rule.pattern.test(pathname)) continue
    if (rule.methods && !rule.methods.includes(method)) continue

    const key = `${pathname}:${ip}`
    if (!checkRateLimit(key, rule.limit, rule.windowMs)) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil(rule.windowMs / 1000)) },
        }
      )
    }
    break
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/api/:path*'],
}
