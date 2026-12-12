'use client'

import { useEffect, useState } from 'react'
import { onIntroPhase } from '@/lib/intro-signal'

// 开场遮罩什么时候拉开（phase 变成 done）。
// 首页一直画在遮罩下面，入场动画要等遮罩拉开才开始，不然在遮罩后面就放完了。
// 返回拉开那一刻的 performance.now()，还没拉开是 null。
let doneAt = null

export function introDoneAt() {
  return doneAt
}

export default function useIntroDone() {
  const [at, setAt] = useState(doneAt)

  useEffect(() => {
    if (doneAt !== null) { setAt(doneAt); return }
    return onIntroPhase((phase) => {
      if (phase !== 'done') return
      if (doneAt === null) doneAt = performance.now()
      setAt(doneAt)
    })
  }, [])

  return at
}
