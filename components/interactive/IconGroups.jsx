'use client'

/**
 * 首页 Tech Stack 的分组图标网格。
 * 每组：分类标题（两侧渐变细线）+ 图标网格，每行 5 个，不满一行时居中。
 * 图标沿用原来 Tech Stack 的悬停效果：GSAP 翻转一圈并放大 2 倍、变成品牌色，名字在下面淡入。
 * 后台的预览也直接用这个组件，和首页显示完全一样（包括悬停效果）。
 *
 * groups: [{ title, items: [{ key, name, Icon, hover, href? }] }]
 */

import { useEffect, useRef } from 'react'
import { motion, useInView } from 'framer-motion'
import { gsap } from 'gsap/dist/gsap'

const PER_ROW = 5

const chunk = (list, size) => {
  const rows = []
  for (let i = 0; i < list.length; i += size) rows.push(list.slice(i, i + size))
  return rows
}

// 原来 Tech Stack 的效果：鼠标移到图标上，翻转 360° 并放大 2 倍；移开还原
const FlipIcon = ({ Icon, hover }) => {
  const ref = useRef(null)

  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    gsap.set(el, { transformOrigin: 'center' })
    const enter = () => gsap.to(el, { scale: 2, rotationY: 360, duration: 0.3, ease: 'power2.inOut', overwrite: 'auto' })
    const leave = () => gsap.to(el, { scale: 1, rotationY: 0, duration: 0.3, ease: 'power2.inOut', overwrite: 'auto' })
    el.addEventListener('mouseenter', enter)
    el.addEventListener('mouseleave', leave)
    return () => {
      el.removeEventListener('mouseenter', enter)
      el.removeEventListener('mouseleave', leave)
      gsap.killTweensOf(el)
    }
  }, [])

  return (
    <span ref={ref} className="inline-flex will-change-transform">
      <Icon size={25} aria-hidden="true" className={`text-white transition-colors duration-300 ${hover}`} />
    </span>
  )
}

// lightUp：整组滑进视野时，图标按顺序一个个「点亮」（像开机），标题两侧的线从中间往外划开
const Tile = ({ item, lit, order }) => {
  const { Icon, name, hover, href } = item
  const content = (
    <div className="relative flex flex-col items-center">
      <FlipIcon Icon={Icon} hover={hover} />
      <span className="absolute top-full mt-4 font-bold text-sm whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition duration-300 pointer-events-none text-white">
        {name}
      </span>
    </div>
  )
  const litClass = lit === undefined ? '' : lit ? ' jk-lit' : ' jk-dim'
  const style = lit ? { animationDelay: `${order * 0.05}s` } : undefined
  const className =
    'group flex flex-col items-center justify-center w-[60px] rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-4' + litClass

  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={name} className={className} style={style}>
      {content}
    </a>
  ) : (
    <div className={className} title={name} style={style}>
      {content}
    </div>
  )
}

const LINE_EASE = [0.65, 0, 0.35, 1]

const GroupTitle = ({ title, lit }) => {
  const line = (origin) =>
    lit === undefined
      ? {}
      : {
          initial: { scaleX: 0 },
          animate: lit ? { scaleX: 1 } : undefined,
          transition: { duration: 0.7, ease: LINE_EASE },
          style: { transformOrigin: origin },
        }
  return (
    <div className="flex items-center gap-4 px-4 w-full mb-2">
      <motion.span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-transparent to-white/30" {...line('right center')} />
      <motion.h3
        className="text-sm sm:text-base font-bold text-white/90 tracking-wide whitespace-nowrap"
        initial={lit === undefined ? false : { opacity: 0 }}
        animate={lit ? { opacity: 1 } : undefined}
        transition={{ duration: 0.4, delay: 0.15 }}
      >
        {title}
      </motion.h3>
      <motion.span aria-hidden="true" className="h-px flex-1 bg-gradient-to-l from-transparent to-white/30" {...line('left center')} />
    </div>
  )
}

const Group = ({ group, lightUp }) => {
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, margin: '0px 0px -60px 0px' })
  const lit = lightUp ? inView : undefined
  let order = 0

  return (
    <section
      ref={ref}
      aria-label={group.title || undefined}
      className="flex flex-col items-center w-full max-w-[600px]"
    >
      {group.title && <GroupTitle title={group.title} lit={lit} />}
      {/* 和原来一样：每行 5 个，行距留够放大 2 倍 + 名字的空间 */}
      <div className="flex flex-col items-center gap-y-14 mt-6">
        {chunk(group.items, PER_ROW).map((row, r) => (
          <div
            key={r}
            className={`${row.length === PER_ROW ? 'grid grid-cols-5' : 'flex justify-center'} gap-6 max-w-[600px] mx-4 sm:mx-0`}
          >
            {row.map((item) => <Tile key={item.key} item={item} lit={lit} order={order++} />)}
          </div>
        ))}
      </div>
    </section>
  )
}

const IconGroups = ({ groups, className = '', lightUp = false }) => {
  const visibleGroups = groups.filter((g) => g.items.length > 0)
  if (visibleGroups.length === 0) return null

  return (
    <div className={`flex flex-col items-center w-full gap-14 ${className}`}>
      {visibleGroups.map((group, i) => (
        <Group key={`${group.title}-${i}`} group={group} lightUp={lightUp} />
      ))}
    </div>
  )
}

export default IconGroups
