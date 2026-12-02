import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'zzou2000@gmail.com').toLowerCase()

/**
 * 后台接口专用：验证 Authorization 里的 Bearer token，并且必须是管理员本人。
 *
 * 以前只检查「token 是否有效」，任何在 Supabase 注册过的账号都能调用后台接口。
 * 现在还要求邮箱等于 ADMIN_EMAIL（Vercel 环境变量，没设置时用下面的默认值）且邮箱已验证。
 *
 * Returns null if the caller is the admin, otherwise a 401/403 NextResponse.
 *
 * Usage in API route:
 *   const authError = await requireAuth(request)
 *   if (authError) return authError
 */
export async function requireAuth(request: NextRequest): Promise<NextResponse | null> {
  const authHeader = request.headers.get('authorization')
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null

  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  // service role key 优先，没有则降级用 anon key（验证 token 身份两者都可以）
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!supabaseUrl || !supabaseKey) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: { user }, error } = await supabase.auth.getUser(token)
    if (error || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    // 只有管理员本人（且邮箱已验证）才能通过
    if (user.email?.toLowerCase() !== ADMIN_EMAIL || !user.email_confirmed_at) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    return null // admin
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
}
