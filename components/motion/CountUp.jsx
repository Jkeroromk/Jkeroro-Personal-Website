'use client'

// 数字滑进视野时从 0 滚到真实值（纪念日天数用）。系统开了「减少动态效果」就直接显示。
import { useEffect, useRef } from 'react'
import { animate, useInView, useReducedMotion } from 'framer-motion'

export default function CountUp({ value, duration = 1.8, className = '' }) {
  const ref = useRef(null)
  const started = useRef(false)
  const inView = useInView(ref, { once: true, margin: '0px 0px -60px 0px' })
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (started.current || reduceMotion) { el.textContent = String(value); return }
    if (!inView || !value) return
    started.current = true
    const controls = animate(0, value, {
      duration,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => { el.textContent = String(Math.round(v)) },
    })
    return () => { controls.stop(); el.textContent = String(value) }
  }, [inView, value, duration, reduceMotion])

  return <span ref={ref} className={`tabular-nums ${className}`}>0</span>
}
