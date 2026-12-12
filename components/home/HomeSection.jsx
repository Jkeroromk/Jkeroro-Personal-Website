'use client'

import React, { useEffect, useRef, useState } from 'react'
import { motion, useInView } from 'framer-motion'

// 首页每一块的淡入。
// delay 只给首屏用：页面刚打开时几块按顺序错开出现。
// 往下滑才进入视野的块（比如最底部的 Buy me a coffee）不再等这个 delay，
// 否则越靠下的块 delay 越大，滑到底要先空等 0.6 秒多才开始出来。
const FIRST_SCREEN_MS = 1000

const HomeSection = ({ children, delay = 0.1, className = "" }) => {
  const ref = useRef(null)
  const mountedAt = useRef(0)
  const inView = useInView(ref, { once: true, margin: "-80px 0px" })
  const [enterDelay, setEnterDelay] = useState(null)

  useEffect(() => {
    mountedAt.current = performance.now()
  }, [])

  useEffect(() => {
    if (inView && enterDelay === null) {
      setEnterDelay(performance.now() - mountedAt.current < FIRST_SCREEN_MS ? delay : 0)
    }
  }, [inView, enterDelay, delay])

  const shown = enterDelay !== null

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 28 }}
      animate={shown ? { opacity: 1, y: 0 } : { opacity: 0, y: 28 }}
      transition={{ duration: 0.55, delay: enterDelay ?? 0, ease: [0.22, 1, 0.36, 1] }}
      className={className}
      style={{ overflow: 'visible' }}
    >
      {children}
    </motion.div>
  )
}

export default HomeSection
