'use client'

import React from 'react'
import dynamic from 'next/dynamic'
import LinkforBio from "@/components/interactive/linkforbio"
import HomeSection from './HomeSection'

// 首屏组件直接导入
import Stack from "@/components/media/stack"
import MusicPlayer from "@/components/media/musicPlayer"
import StudioCard from "@/components/interactive/StudioCard"
// Support 卡片很小（弹窗本身仍是点开才加载），直接导入，滑到底不用再等一个 JS 分包
import SupportRow from "@/components/interactive/SupportRow"

// 折叠下方组件延迟加载，减少首屏 JS 体积
const Tabs = dynamic(() => import("@/components/media/tabs"), { ssr: false })
const ChalkboardGuestbook = dynamic(() => import("@/components/interactive/chalkboard/ChalkboardGuestbook"), { ssr: false })
const Album = dynamic(() => import("@/components/media/album"), { ssr: false })
const AnniversaryCounter = dynamic(() => import("@/components/interactive/AnniversaryCounter"), { ssr: false })
import Footer from "@/components/layout/footer"


const HomeContent = () => {
  return (
    <>
      {/* 首屏自己有入场动画（等开场遮罩拉开） */}
      <HomeSection variant="none">
        <LinkforBio/>
      </HomeSection>
      
      <HomeSection delay={0.15}>
        <StudioCard />
      </HomeSection>

      <HomeSection delay={0.2}>
        <Stack/>
      </HomeSection>

      <HomeSection delay={0.3}>
        <MusicPlayer />
      </HomeSection>

      <HomeSection delay={0.35}>
        <ChalkboardGuestbook />
      </HomeSection>

      <HomeSection delay={0.4}>
        <Tabs />
      </HomeSection>
      
      <HomeSection delay={0.55}>
        <AnniversaryCounter />
      </HomeSection>
      
      <HomeSection delay={0.6}>
        <Album />
      </HomeSection>

      {/* 小块只淡入，不再上浮 */}
      <HomeSection variant="fade">
        <SupportRow />
      </HomeSection>

      <HomeSection variant="fade">
        <Footer />
      </HomeSection>
    </>
  )
}

export default HomeContent
