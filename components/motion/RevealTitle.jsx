'use client'

// 全站标题的「签名动作」：一条细线从中间往两边划开，接着文字从中间往两边露出来，最后文字下面留一小段短线。
// 每个标题滑进视野时各自触发一次。align="left" 时从左边划开（左对齐的标题用）。

import { useRef } from 'react'
import { motion, useInView } from 'framer-motion'
import useIntroDone from './useIntroDone'

const EASE = [0.65, 0, 0.35, 1]

export default function RevealTitle({ as: Tag = 'h2', className = '', align = 'center', children }) {
  const ref = useRef(null)
  const introDone = useIntroDone()
  const inView = useInView(ref, { once: true, margin: '0px 0px -60px 0px' })
  const go = inView && introDone !== null
  const left = align === 'left'
  const MotionTag = motion[Tag] || motion.h2

  return (
    <span ref={ref} className={`relative inline-block ${left ? '' : 'mx-auto'}`}>
      <MotionTag
        className={className}
        initial={{ clipPath: left ? 'inset(0 100% 0 0)' : 'inset(0 50% 0 50%)' }}
        animate={go ? { clipPath: 'inset(0 0% 0 0%)' } : undefined}
        transition={{ duration: 0.6, delay: 0.32, ease: EASE }}
      >
        {children}
      </MotionTag>
      {/* 中线：划开后淡掉 */}
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 top-1/2 h-px bg-white/70"
        style={{ transformOrigin: left ? 'left center' : 'center' }}
        initial={{ scaleX: 0, opacity: 1 }}
        animate={go ? { scaleX: 1, opacity: 0 } : undefined}
        transition={{ scaleX: { duration: 0.4, ease: EASE }, opacity: { duration: 0.35, delay: 0.45 } }}
      />
      {/* 落在文字下面的一小段 */}
      <motion.span
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-1.5 h-px w-6 bg-white/45 ${left ? 'left-0' : 'left-1/2 -ml-3'}`}
        initial={{ scaleX: 0 }}
        animate={go ? { scaleX: 1 } : undefined}
        transition={{ duration: 0.45, delay: 0.7, ease: EASE }}
      />
    </span>
  )
}
