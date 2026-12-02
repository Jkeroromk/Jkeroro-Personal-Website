import { NextRequest, NextResponse } from 'next/server'

/**
 * 封面图片中转
 *
 * 首页的 3D 黑胶唱机要把专辑封面画进 canvas / WebGL 贴图，
 * 外站图床（iTunes、Deezer、网易云、QQ 音乐）大多不给 CORS 头，浏览器就读不到像素。
 * 这里在服务端转一道，变成同源图片。
 *
 * 只放行封面搜索会用到的几个图床 + 自己的 Supabase 存储，不当任意代理用（防 SSRF）；
 * 只转位图（不转 SVG，免得同源 SVG 里塞脚本）。
 */

const ALLOWED_HOSTS = [
  /(^|\.)mzstatic\.com$/, // iTunes
  /(^|\.)dzcdn\.net$/, // Deezer
  /(^|\.)deezer\.com$/,
  /(^|\.)music\.126\.net$/, // 网易云
  /(^|\.)gtimg\.cn$/, // QQ 音乐
  /\.supabase\.(co|in)$/,
]
// 按文件头认图片格式：网易云图床返回的 Content-Type 是不标准的 "image/jpg"，不能只看响应头
function sniffImageType(b: Uint8Array): string | null {
  if (b.length < 12) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to))
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(4, 8) === 'ftyp' && /avi[fs]/.test(ascii(8, 12))) return 'image/avif'
  return null
}

// 国内图床有防盗链，带上各自站点的 Referer
function refererFor(host: string): string | undefined {
  if (host.endsWith('music.126.net')) return 'https://music.163.com/'
  if (host.endsWith('gtimg.cn')) return 'https://y.qq.com/'
  return undefined
}
const MAX_BYTES = 5 * 1024 * 1024
const MAX_REDIRECTS = 2

function isAllowed(url: URL) {
  return url.protocol === 'https:' && ALLOWED_HOSTS.some((re) => re.test(url.hostname))
}

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get('url')
  if (!raw) return fail(400, 'url is required')

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return fail(400, 'invalid url')
  }
  // 网易云接口给的是 http 地址，统一升到 https
  if (url.protocol === 'http:') url.protocol = 'https:'

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isAllowed(url)) return fail(403, 'host not allowed')

      const referer = refererFor(url.hostname)
      const res = await fetch(url, {
        redirect: 'manual', // 自己跟跳转，每一跳都重新检查域名
        signal: AbortSignal.timeout(8000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
          ...(referer ? { Referer: referer } : {}),
        },
        cache: 'no-store',
      })

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        if (!location) return fail(502, 'bad redirect')
        url = new URL(location, url)
        if (url.protocol === 'http:') url.protocol = 'https:'
        continue
      }
      if (!res.ok) return fail(502, `upstream ${res.status}`)

      const declared = Number(res.headers.get('content-length') || 0)
      if (declared > MAX_BYTES) return fail(413, 'image too large')
      const body = await res.arrayBuffer()
      if (body.byteLength > MAX_BYTES) return fail(413, 'image too large')
      // 只认真正的位图（不转 SVG / HTML）
      const type = sniffImageType(new Uint8Array(body, 0, Math.min(16, body.byteLength)))
      if (!type) return fail(415, `not an image (${res.headers.get('content-type') || 'unknown'})`)

      return new NextResponse(body, {
        headers: {
          'Content-Type': type,
          // 封面基本不会变：浏览器缓存 1 天，Vercel CDN 缓存 30 天
          'Cache-Control': 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
        },
      })
    }
    return fail(508, 'too many redirects')
  } catch {
    return fail(502, 'fetch failed')
  }
}
