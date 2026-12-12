'use client'

// 开场雪原进门后，首页上还会飘几秒雪，然后慢慢停掉。
// 跟开场是同一场雪，接得上；只是一层 2D canvas、几十片雪，停了就卸掉，不占性能。
// 系统开了「减少动态效果」就不下。

import { useEffect, useRef, useState } from 'react'
import { onIntroPhase } from '@/lib/intro-signal'

const COUNT = 70
const SPAWN_MS = 4500   // 这段时间里还会有新的雪落下
const LIFE_MS = 9000    // 最多下这么久就卸掉

export default function LingeringSnow() {
  const [on, setOn] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let fired = false
    return onIntroPhase((phase) => {
      if (phase === 'done' && !fired) { fired = true; setOn(true) }
    })
  }, [])

  useEffect(() => {
    if (!on) return
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    let w = 0, h = 0
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight
      canvas.width = w * dpr; canvas.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const t0 = performance.now()
    // 一开始就铺满整屏（接住开场里正在下的雪），之后从顶上补
    const flakes = Array.from({ length: COUNT }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.8 + Math.random() * 2.2,
      vy: 28 + Math.random() * 46,
      drift: Math.random() * Math.PI * 2,
      a: 0.35 + Math.random() * 0.5,
    }))

    let raf = 0
    let last = t0
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const age = now - t0
      const fade = age < LIFE_MS - 2500 ? 1 : Math.max(0, (LIFE_MS - age) / 2500)
      ctx.clearRect(0, 0, w, h)
      let alive = 0
      for (const f of flakes) {
        if (f.dead) continue
        f.y += f.vy * dt
        f.x += Math.sin(now / 1000 * 0.8 + f.drift) * 12 * dt
        if (f.y > h + 6) {
          if (age < SPAWN_MS && Math.random() < 1 - age / SPAWN_MS) { f.y = -6; f.x = Math.random() * w }
          else { f.dead = true; continue }
        }
        alive++
        ctx.globalAlpha = f.a * fade
        ctx.beginPath()
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
        ctx.fill()
      }
      if (alive === 0 || age > LIFE_MS) { setOn(false); return }
      raf = requestAnimationFrame(tick)
    }
    ctx.fillStyle = '#f4f6f8'
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize) }
  }, [on])

  if (!on) return null
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60]" />
}
