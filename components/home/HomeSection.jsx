'use client'

import React, { useEffect, useRef, useState } from 'react'
import { motion, useInView } from 'framer-motion'
import useIntroDone from '@/components/motion/useIntroDone'

// 首页每一块的入场。
// - 等开场遮罩拉开以后才开始（以前在遮罩后面就放完了，首屏的错开等于白做）。
// - delay 只给首屏用：遮罩拉开 1 秒内就在视野里的块按顺序错开。
//   往下滑才进入视野的块不再等 delay，一进来就动（以前最底部的 Buy me a coffee 要空等 0.65 秒）。
// variant: 'rise' 上浮淡入（默认）/ 'fade' 只淡入（小块用）/ 'none' 不动（块自己有入场动画）
const FIRST_SCREEN_MS = 1000

const VARIANTS = {
  rise: { hidden: { opacity: 0, y: 28 }, shown: { opacity: 1, y: 0 }, duration: 0.55 },
  fade: { hidden: { opacity: 0 }, shown: { opacity: 1 }, duration: 0.45 },
}

const HomeSection = ({ children, delay = 0.1, variant = 'rise', className = "" }) => {
  const ref = useRef(null)
  const introDone = useIntroDone()
  const inView = useInView(ref, { once: true, margin: "-80px 0px" })
  const [enterDelay, setEnterDelay] = useState(null)

  useEffect(() => {
    if (inView && introDone !== null && enterDelay === null) {
      setEnterDelay(performance.now() - introDone < FIRST_SCREEN_MS ? delay : 0)
    }
  }, [inView, introDone, enterDelay, delay])

  if (variant === 'none') {
    return <div className={className} style={{ overflow: 'visible' }}>{children}</div>
  }

  const v = VARIANTS[variant] || VARIANTS.rise
  const shown = enterDelay !== null

  return (
    <motion.div
      ref={ref}
      initial={v.hidden}
      animate={shown ? v.shown : v.hidden}
      transition={{ duration: v.duration, delay: enterDelay ?? 0, ease: [0.22, 1, 0.36, 1] }}
      className={className}
      style={{ overflow: 'visible' }}
    >
      {children}
    </motion.div>
  )
}

export default HomeSection
