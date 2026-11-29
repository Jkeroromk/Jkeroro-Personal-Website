#!/usr/bin/env node
/**
 * 项目自动同步：给 jkeroro.com 首页 Projects 里的每个项目
 *   1. 找到对应的 GitHub 仓库（config.json 里写的，或者从链接认出来的）
 *   2. 名字跟仓库名走（config 里 title: "repo" 的项目）
 *   3. 链接跟仓库 About 里的 Website 走
 *   4. 打开网站重新截图，和现在的截图比，明显变了才换
 * 然后调网站的 /api/project-sync 写回去（GitHub OIDC 鉴权，不需要 secret）。
 *
 * 环境变量：
 *   SITE_URL      默认 https://www.jkeroro.com（jkeroro.com 会 308 跳到 www，POST 会丢）
 *   DRY_RUN=1     只截图、出报告，不写网站
 *   ONLY=id1,id2  只处理这些项目
 *   OUT_DIR       截图和报告输出目录，默认 ./project-sync-out
 *   GITHUB_TOKEN  读仓库信息用（Actions 自带）
 *   FULL=1        全部重新截图；不设时只截「仓库 36 小时内有更新」的项目（每天的定时任务用这个，
 *                 每周一和手动运行是 FULL）。名字每次都会检查。
 */

import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'

const here = path.dirname(fileURLToPath(import.meta.url))
const SITE = (process.env.SITE_URL || 'https://www.jkeroro.com').replace(/\/$/, '')
const DRY = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true'
const ONLY = (process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean)
const OUT = path.resolve(process.env.OUT_DIR || 'project-sync-out')
const FULL = process.env.FULL === '1' || process.env.FULL === 'true'
const RECENT_MS = 36 * 60 * 60 * 1000
const OWNER = 'Jkeroromk'
const AUDIENCE = 'jkeroro-project-sync'
const OUT_W = 1600
const OUT_H = 1000
const CHANGE_BITS = 8 // dHash 64 位里差多少位算「截图变了」

const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'))
const defaults = config.defaults || {}

function log(...a) {
  console.log('[project-sync]', ...a)
}

async function gh(url) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'jkeroro-project-sync' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const api = process.env.GITHUB_API || 'https://api.github.com'
  const res = await fetch(url.startsWith('http') ? url : `${api}/${url}`, { headers })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`GitHub ${res.status} ${url}`)
  return res.json()
}

const hostOf = (u) => {
  try {
    return new URL(u).host.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** 仓库名 → 展示用名字：KeroLock → Kero Lock，3D-portfolio → 3D portfolio */
const prettyRepoName = (name) => name.replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()

const isGithubRepoUrl = (u) => /^https?:\/\/(www\.)?github\.com\/[^/]+\/[^/#?]+/i.test(u || '')

/** 项目 → 仓库：config 里写死的 > 链接本身是 GitHub 仓库 > 链接域名等于某个仓库的 Website */
function resolveRepoName(project, override, repos) {
  if (override.repo === null) return null
  if (override.repo) return override.repo
  const link = project.link || ''
  const m = link.match(/github\.com\/([^/]+)\/([^/#?]+)/i)
  if (m) return `${m[1]}/${m[2].replace(/\.git$/, '')}`
  const host = hostOf(link)
  if (!host) return null
  const hit = repos.find((r) => r.homepage && hostOf(r.homepage) === host)
  return hit ? hit.full_name : null
}

/** dHash：缩成 9×8 灰度，比较相邻像素，得到 64 位指纹 */
async function dhash(buf) {
  const px = await sharp(buf).resize(9, 8, { fit: 'fill' }).grayscale().raw().toBuffer()
  const bits = []
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(px[y * 9 + x] < px[y * 9 + x + 1] ? 1 : 0)
  return bits
}
const hamming = (a, b) => a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0)

const BAD_TITLE = /(log ?in|sign ?in).*vercel|vercel.*(log ?in|authentication)|404|not found|deployment_not_found|this page could not be found|application error|502 bad gateway|503 service/i

/** 打开网站截图；失败返回 { error } */
async function capture(browser, url, opts) {
  const viewport = opts.viewport || defaults.viewport || { width: 1440, height: 900 }
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    colorScheme: opts.colorScheme || 'dark',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 jkeroro-project-sync',
  })
  const page = await ctx.newPage()
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    const status = res ? res.status() : 0
    if (status >= 400) return { error: `网站返回 HTTP ${status}` }
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
    await page.waitForTimeout(opts.waitMs ?? defaults.waitMs ?? 4000)
    for (const sel of opts.clicks || []) {
      await page.click(sel, { timeout: 5_000 }).catch(() => log('  点不到', sel))
      await page.waitForTimeout(1500)
    }
    const finalHost = hostOf(page.url())
    if (finalHost === 'vercel.com' || finalHost.endsWith('.vercel.com')) return { error: '跳到了 Vercel 登录页（这个链接有访问保护）' }
    const title = await page.title().catch(() => '')
    if (BAD_TITLE.test(title)) return { error: `页面标题像是错误页：「${title}」` }

    const png = await page.screenshot({ type: 'png' })
    const webp = await sharp(png).resize(OUT_W, OUT_H, { fit: 'cover', position: 'top' }).webp({ quality: 82 }).toBuffer()
    const { channels } = await sharp(webp).stats()
    const spread = Math.max(...channels.slice(0, 3).map((c) => c.stdev))
    if (spread < 4) return { error: '截出来几乎是纯色（页面可能没加载出来）' }
    return { webp, title, finalUrl: page.url() }
  } catch (err) {
    return { error: `打开失败：${err.message.split('\n')[0]}` }
  } finally {
    await ctx.close()
  }
}

async function oidcToken() {
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL
  const tok = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  if (!url || !tok) throw new Error('拿不到 GitHub OIDC token（workflow 需要 permissions: id-token: write）')
  const res = await fetch(`${url}&audience=${AUDIENCE}`, { headers: { Authorization: `bearer ${tok}` } })
  if (!res.ok) throw new Error(`OIDC token 请求失败 ${res.status}`)
  return (await res.json()).value
}

async function push(project, changes) {
  const form = new FormData()
  form.set('id', project.id)
  if (changes.title) form.set('title', changes.title)
  if (changes.link) form.set('link', changes.link)
  if (changes.webp) {
    form.set('hash', changes.hash)
    form.set('file', new Blob([changes.webp], { type: 'image/webp' }), `${changes.hash}.webp`)
  }
  const res = await fetch(`${SITE}/api/project-sync`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await oidcToken()}` },
    body: form,
    redirect: 'manual',
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`网站返回 ${res.status}：${body.error || res.statusText}`)
  return body.changed || []
}

// ---------- main ----------

await mkdir(OUT, { recursive: true })
log(DRY ? 'DRY RUN（不写网站）' : '正式运行', FULL ? '全部截图' : '只截最近有更新的', '站点', SITE)

const projRes = await fetch(`${SITE}/api/media/projects`, { cache: 'no-store' })
if (!projRes.ok) throw new Error(`读项目列表失败：${projRes.status}`)
let projects = await projRes.json()
if (!Array.isArray(projects) || projects.length === 0) throw new Error('项目列表是空的（数据库连不上？），本次不处理')
if (ONLY.length) projects = projects.filter((p) => ONLY.includes(p.id))

const repos = (await gh(`users/${OWNER}/repos?per_page=100&type=owner`)) || []

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const rows = []
let pushErrors = 0

for (const project of projects) {
  const override = (config.projects || {})[project.id] || {}
  const row = { name: project.title.trim(), id: project.id, notes: [], changed: [] }
  rows.push(row)
  if (override.skip) {
    row.notes.push('config 里设了 skip，跳过')
    continue
  }
  log('→', row.name)

  // 1) 仓库信息（仓库改过名，API 会自动跳到新名字）
  const repoName = resolveRepoName(project, override, repos)
  let repo = null
  if (repoName) {
    repo = await gh(`repos/${repoName}`).catch((e) => {
      row.notes.push(`读仓库失败：${e.message}`)
      return null
    })
    if (!repo) row.notes.push(`找不到仓库 ${repoName}（私有仓库读不到）`)
  }
  row.repo = repo ? repo.full_name : '—'

  const changes = {}
  if (repo && override.title === 'repo' && prettyRepoName(repo.name) !== project.title.trim()) changes.title = prettyRepoName(repo.name)
  if (typeof override.title === 'string' && override.title !== 'repo' && override.title !== project.title.trim()) changes.title = override.title

  // 2) 截哪个网址：config.url > 仓库 Website > 现在的链接（链接是 GitHub 仓库页就不截）
  const homepage = repo && /^https:\/\//.test(repo.homepage || '') ? repo.homepage : null
  const shotUrl = override.url || homepage || (isGithubRepoUrl(project.link) ? null : project.link)
  const recentlyPushed = repo && Date.now() - new Date(repo.pushed_at).getTime() < RECENT_MS
  if (override.image) {
    // 固定配图（比如要登录才能看的 app）：不截图，用仓库里的图片文件，内容变了才换
    const webp = await sharp(await readFile(path.join(here, override.image)))
      .resize(OUT_W, OUT_H, { fit: 'cover' })
      .webp({ quality: 85 })
      .toBuffer()
    const hash = createHash('sha256').update(webp).digest('hex').slice(0, 24)
    await writeFile(path.join(OUT, `${project.id}.webp`), webp)
    if (!(project.image || '').endsWith(`/projects/${hash}.webp`)) Object.assign(changes, { webp, hash })
    else row.notes.push('固定配图，没变化')
  } else if (!FULL && !recentlyPushed) {
    row.notes.push('仓库最近没更新，今天只检查名字（每周一全部重截）')
  } else if (!shotUrl) {
    row.notes.push('没有可以截图的网站（链接是 GitHub 页面，仓库也没填 Website）')
  } else {
    const shot = await capture(browser, shotUrl, { ...defaults, ...override })
    if (shot.error) {
      row.notes.push(`${shotUrl} 截图失败：${shot.error}，截图和链接保持原样`)
    } else {
      // 链接只在新网址确实能打开时才换
      if (homepage && homepage !== project.link && !override.keepLink) changes.link = homepage
      const file = path.join(OUT, `${project.id}.webp`)
      await writeFile(file, shot.webp)
      let distance = 64
      if (project.image) {
        try {
          const old = Buffer.from(await (await fetch(project.image)).arrayBuffer())
          await writeFile(path.join(OUT, `${project.id}.before${path.extname(new URL(project.image).pathname) || '.img'}`), old)
          distance = hamming(await dhash(old), await dhash(shot.webp))
        } catch {
          row.notes.push('旧截图下载失败，当作已变化')
        }
      }
      row.distance = distance
      if (distance >= CHANGE_BITS) {
        changes.webp = shot.webp
        changes.hash = createHash('sha256').update(shot.webp).digest('hex').slice(0, 24)
      } else {
        row.notes.push(`截图和现在的差不多（差异 ${distance}/64），不换`)
      }
    }
  }

  const plan = [changes.title && `名字 → ${changes.title}`, changes.link && `链接 → ${changes.link}`, changes.webp && '换截图']
    .filter(Boolean)
  if (plan.length === 0) {
    row.result = '无变化'
    continue
  }
  if (DRY) {
    row.result = `（预演）会改：${plan.join('；')}`
    continue
  }
  try {
    row.changed = await push(project, changes)
    row.result = row.changed.length ? `已更新：${plan.join('；')}` : '网站端判断无变化'
  } catch (err) {
    pushErrors++
    row.result = `❌ 写入失败：${err.message}`
  }
}

await browser.close()

// ---------- 报告 ----------
const md = [
  `## 项目自动同步${DRY ? '（预演，没有写网站）' : ''}`,
  '',
  '| 项目 | 仓库 | 结果 | 备注 |',
  '|---|---|---|---|',
  ...rows.map((r) => `| ${r.name} | ${r.repo || '—'} | ${r.result || '跳过'} | ${r.notes.join('；') || ''} |`),
  '',
  DRY ? '截图在本次运行的 Artifacts「project-screenshots」里，可以下载看看。' : '',
].join('\n')
console.log('\n' + md)
await writeFile(path.join(OUT, 'report.md'), md)
await writeFile(path.join(OUT, 'report.json'), JSON.stringify(rows, null, 2))
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, md + '\n')
if (pushErrors) process.exit(1)
