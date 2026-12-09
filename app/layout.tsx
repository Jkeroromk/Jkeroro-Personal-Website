import type { Metadata, Viewport } from "next";
import { Fredoka, Outfit } from "next/font/google";
import { MotionConfig } from "framer-motion";
import "./globals.css";
import { ConditionalToaster } from "@/components/ui/conditional-toaster";
import ClientScripts from "@/components/ClientScripts";
import ErrorBoundary from "@/components/ErrorBoundary";
import { DEFAULT_SOCIAL_LINKS } from "@/lib/social-platforms";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.jkeroro.com";

// 结构化数据：告诉 Google "Jkeroro" 是一个独立的品牌/人名，不是 "Keroro" 的拼错
const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: "Jkeroro",
      alternateName: ["JKeroro", "jkeroro.com"],
      publisher: { "@id": `${SITE_URL}/#person` },
      inLanguage: "en",
    },
    {
      "@type": "Person",
      "@id": `${SITE_URL}/#person`,
      name: "Jkeroro",
      url: `${SITE_URL}/`,
      image: `${SITE_URL}/pfp.webp`,
      sameAs: [
        ...DEFAULT_SOCIAL_LINKS.filter((l) => l.visible).map((l) => l.url.split("?")[0]),
        "https://studio.jkeroro.com",
      ],
    },
  ],
};

const fredoka = Fredoka({
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  display: "swap",
});

// 品牌字标字体（Jkeroro wordmark）
const outfit = Outfit({
  weight: ["700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-brand",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://www.jkeroro.com'),
  title: {
    // 标题里写清楚品牌，减少 Google 把 "jkeroro" 当成 "keroro" 的拼写错误
    default: "Jkeroro — Personal Website of Jkeroro",
    template: "%s | Jkeroro",
  },
  // 告诉 Google 正式网址是 www.jkeroro.com（不是 jkeroro.vercel.app）
  alternates: { canonical: "/" },
  description: "Jkeroro — AI, 3D creativity, and personal projects. Welcome to my cozy corner of the internet.",
  keywords: ["Jkeroro", "personal website", "AI", "3D", "portfolio", "developer", "music"],
  authors: [{ name: "Jkeroro" }],
  creator: "Jkeroro",
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: "Jkeroro",
    title: "Jkeroro — Cozy Corner",
    url: "/",
    description: "AI, 3D creativity, and personal projects. Welcome to my cozy corner.",
    images: [
      {
        url: "/pfp.webp",
        width: 800,
        height: 800,
        alt: "Jkeroro",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Jkeroro",
    description: "AI, 3D creativity, and personal projects.",
    images: ["/pfp.webp"],
  },
  icons: {
    icon: [
      { url: "/favicon.ico?v=2", sizes: "any" },
      { url: "/icon.svg?v=2", type: "image/svg+xml" },
      // Google 搜索结果的小图标要求 48 的倍数（48/96/192），给它明确的 PNG
      { url: "/icon-48.png?v=2", sizes: "48x48", type: "image/png" },
      { url: "/icon-96.png?v=2", sizes: "96x96", type: "image/png" },
      { url: "/192.png?v=2", sizes: "192x192", type: "image/png" },
    ],
    // ?v=2：vercel.json 给 png/ico/svg 设了 1 年 immutable 缓存，换过的图标必须换 URL，手机才会重新抓
    apple: [{ url: "/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        {/* 关键资源预加载 */}
        <link rel="preload" as="image" href="/pfp.webp" type="image/webp" />
        
        {/* DNS 预解析和预连接 */}
        <link rel="dns-prefetch" href="//cdnjs.cloudflare.com" />
        <link rel="dns-prefetch" href="//cdn.jsdelivr.net" />
        
        {/* 客户端脚本组件 */}
        <ClientScripts />
        
        {/* 元数据 */}
        <link rel="manifest" href="/manifest.json?v=2" />
      </head>
      <body className={`${fredoka.className} ${outfit.variable} antialiased bg-black`} suppressHydrationWarning>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <MotionConfig reducedMotion="user">
          <ErrorBoundary>
            {children}
          </ErrorBoundary>
          <ConditionalToaster/>
        </MotionConfig>
      </body>
    </html>
  );
}
