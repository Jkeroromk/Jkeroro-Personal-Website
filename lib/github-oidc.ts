/**
 * 验证 GitHub Actions 发来的 OIDC token（不用任何共享密钥）。
 *
 * 只有本仓库 main 分支上的 .github/workflows/project-sync.yml 能拿到满足条件的 token：
 * - 签发方是 GitHub（用 GitHub 公布的 JWKS 公钥验 RS256 签名）
 * - audience 是我们约定的值
 * - repository / ref / job_workflow_ref 都对得上
 * fork 来的 PR 拿不到 id-token，别的仓库签出来的 token repository 对不上，所以不需要在 GitHub 和 Vercel 里各配一个 secret。
 */

import { createPublicKey, verify, type JsonWebKey } from 'crypto'

const ISSUER = 'https://token.actions.githubusercontent.com'
const JWKS_URL = `${ISSUER}/.well-known/jwks`

export const PROJECT_SYNC_AUDIENCE = 'jkeroro-project-sync'
const REPOSITORY = 'jkeroromk/jkeroro-personal-website'
const WORKFLOW_REF = `${REPOSITORY}/.github/workflows/project-sync.yml@refs/heads/main`

type Jwk = JsonWebKey & { kid?: string }
let jwksCache: { keys: Jwk[]; at: number } | null = null

async function getKeys(force = false): Promise<Jwk[]> {
  if (!force && jwksCache && Date.now() - jwksCache.at < 60 * 60 * 1000) return jwksCache.keys
  const res = await fetch(JWKS_URL, { cache: 'no-store' })
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`)
  const data = (await res.json()) as { keys: Jwk[] }
  jwksCache = { keys: data.keys || [], at: Date.now() }
  return jwksCache.keys
}

const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

export class OidcError extends Error {}

export interface GithubOidcClaims {
  repository: string
  ref: string
  job_workflow_ref: string
  event_name?: string
  run_id?: string
  sha?: string
}

/** 验证通过返回 claims，否则抛 OidcError */
export async function verifyGithubOidc(token: string, audience = PROJECT_SYNC_AUDIENCE): Promise<GithubOidcClaims> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new OidcError('malformed token')
  const [h, p, s] = parts
  let header: { alg?: string; kid?: string }
  let payload: Record<string, unknown>
  try {
    header = JSON.parse(b64url(h).toString('utf8'))
    payload = JSON.parse(b64url(p).toString('utf8'))
  } catch {
    throw new OidcError('malformed token')
  }
  if (header.alg !== 'RS256' || !header.kid) throw new OidcError('unsupported alg')

  let jwk = (await getKeys()).find((k) => k.kid === header.kid)
  if (!jwk) jwk = (await getKeys(true)).find((k) => k.kid === header.kid) // GitHub 轮换了公钥
  if (!jwk) throw new OidcError('unknown signing key')

  const ok = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), b64url(s))
  if (!ok) throw new OidcError('bad signature')

  const now = Math.floor(Date.now() / 1000)
  const skew = 60
  if (payload.iss !== ISSUER) throw new OidcError('bad issuer')
  const aud = payload.aud
  if (!(aud === audience || (Array.isArray(aud) && aud.includes(audience)))) throw new OidcError('bad audience')
  if (typeof payload.exp !== 'number' || payload.exp < now - skew) throw new OidcError('token expired')
  if (typeof payload.nbf === 'number' && payload.nbf > now + skew) throw new OidcError('token not yet valid')

  const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : '')
  if (lower(payload.repository) !== REPOSITORY) throw new OidcError('wrong repository')
  if (payload.ref !== 'refs/heads/main') throw new OidcError('only main branch may write')
  if (lower(payload.job_workflow_ref) !== WORKFLOW_REF) throw new OidcError('wrong workflow')

  return payload as unknown as GithubOidcClaims
}
