'use client'

// Tech Stack 上面的 Jkeroro Studio 入口（原来是 Personal CV）
import LinkCard from './LinkCard'

const STUDIO_URL = 'https://studio.jkeroro.com/'

export default function StudioCard() {
  return <LinkCard title="Jkeroro Studio" sub="studio.jkeroro.com" href={STUDIO_URL} className="mt-12" />
}
