"use client";

import React, { useCallback, useEffect, useRef, useState, memo } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence } from "framer-motion";

// Showroom 只在点开时才加载；首页卡片放的是同一台 Lexus 在 Blender（Cycles）里渲染的 60 秒雨夜短片
// 宽屏（宽高比 ≥ 1.25）：Showroom 的画面是 UE5 预渲染的图片 / 视频（Showroom.jsx）。
// 手机 / 竖屏：保持原来的 three.js 实时版（ShowroomThree.jsx）和原来的过场视频，不下载任何预渲染素材。
// 宽屏上 three.js 版只留作后备：图片加载失败时才换上去（把开关关掉就只显示 "Failed to load"）；
// 网址带 ?showroom=three 可以直接看旧版，方便对比
const THREE_FALLBACK = true;
const loadPrerendered = () => import("./Showroom");
const loadThree = () => import("./ShowroomThree");
const Showroom = dynamic(loadPrerendered, { ssr: false });
const ShowroomThree = dynamic(loadThree, { ssr: false });
const forceThree = () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("showroom") === "three";
// 和 configurator.js 的 isWideScreen 同一条线（这里不 import，免得把播放器打进首页的包）
const wantsThree = () => forceThree() || window.innerWidth / Math.max(window.innerHeight, 1) < 1.25;
const loadShowroom = () => (wantsThree() ? loadThree() : loadPrerendered());

const MODEL_PAGE =
  "https://sketchfab.com/3d-models/lexus-lc-500-wald-sports-line-wwwvecarzcom-120879ad2666438b86d080dcf26621fa";

// 视频文件名带版本号：vercel.json 给 .mp4 / .webp 设了一年的 immutable 缓存，换片子必须换文件名
const POSTER = "/static/lexus-lc500-poster-v4.webp";
const SOURCES = {
  // 2048×1024：卡片实际像素（CSS 宽 × devicePixelRatio）够大时用，比如 Retina 屏
  hi: [
    { src: "/static/lexus-lc500-2k.av1.mp4", type: 'video/mp4; codecs="av01.0.08M.08"' },
    { src: "/static/lexus-lc500-2k.h264.mp4", type: 'video/mp4; codecs="avc1.640033"' },
  ],
  // 1200×600：手机、普通屏、省流量模式、慢网络
  lo: [
    { src: "/static/lexus-lc500-1200.av1.mp4", type: 'video/mp4; codecs="av01.0.05M.08"' },
    { src: "/static/lexus-lc500-1200.h264.mp4", type: 'video/mp4; codecs="avc1.640032"' },
  ],
};

// Enter Showroom 的过场视频（UE 渲染，4 秒 60 fps）。文件名同样带版本号
// 横屏 v4：最后一帧就是预渲染 Showroom 转盘的第 0 帧；竖屏 v3：原来的版本，最后一帧和 three.js 版的 Overview 机位对齐
const INTROS = {
  // 横屏（宽高比 ≥ 1.5）：1920×1080
  wide: {
    aspect: 1920 / 1080,
    poster: "/static/showroom-intro-v4-16x9-poster.webp",
    sources: [
      { src: "/static/showroom-intro-v4-16x9.av1.mp4", type: 'video/mp4; codecs="av01.0.09M.08"' },
      { src: "/static/showroom-intro-v4-16x9.h264.mp4", type: 'video/mp4; codecs="avc1.640032"' },
    ],
  },
  // 手机竖屏（宽高比 < 0.75）：1080×2340
  tall: {
    aspect: 1080 / 2340,
    poster: "/static/showroom-intro-v3-9x19-poster.webp",
    sources: [
      { src: "/static/showroom-intro-v3-9x19.av1.mp4", type: 'video/mp4; codecs="av01.0.12M.08"' },
      { src: "/static/showroom-intro-v3-9x19.h264.mp4", type: 'video/mp4; codecs="avc1.640033"' },
    ],
  },
};

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// 选清晰度和编码：AV1 体积小一半左右，浏览器不支持时退回 H.264
function pickSource(video) {
  const conn = navigator.connection;
  const slow = conn?.saveData || /(^|-)(2g|3g)$/.test(conn?.effectiveType || "");
  const physicalWidth = video.clientWidth * (window.devicePixelRatio || 1);
  const tier = !slow && physicalWidth >= 1100 ? "hi" : "lo";
  const list = SOURCES[tier];
  return list.find((s) => video.canPlayType(s.type)) ?? list[list.length - 1];
}

// 按视口比例选过场视频；中间比例（平板）、"减少动态效果"、省流量 / 慢网络都不放，直接进 Showroom
function pickIntro() {
  if (prefersReducedMotion()) return null;
  const conn = navigator.connection;
  if (conn?.saveData || /(^|-)(2g|3g)$/.test(conn?.effectiveType || "")) return null;
  const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
  // 横屏视频是接预渲染版的；强制看 three.js 旧版（?showroom=three）时不放
  return aspect < 0.75 ? INTROS.tall : aspect >= 1.5 && !forceThree() ? INTROS.wide : null;
}

// 鼠标移到按钮上时先把过场视频拉进缓存，点下去就能立刻播
let warmedIntro = null;
function warmIntro() {
  const intro = pickIntro();
  if (!intro || warmedIntro?.intro === intro) return;
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  const source = intro.sources.find((s) => video.canPlayType(s.type)) ?? intro.sources[intro.sources.length - 1];
  video.src = source.src;
  video.load();
  warmedIntro = { intro, video };
}

const preloadShowroom = () => {
  loadShowroom();
  warmIntro();
};

// 等页面主要资源加载完再开始拉视频，不和首屏的脚本、图片抢带宽
const afterPageLoad = (cb) => {
  if (document.readyState === "complete") {
    const id = window.requestIdleCallback ? window.requestIdleCallback(cb, { timeout: 1500 }) : setTimeout(cb, 200);
    return () => (window.cancelIdleCallback ? window.cancelIdleCallback(id) : clearTimeout(id));
  }
  window.addEventListener("load", cb, { once: true });
  return () => window.removeEventListener("load", cb);
};

const Car = memo(function Car() {
  const videoRef = useRef(null);
  const [videoReady, setVideoReady] = useState(false);
  const [showroomOpen, setShowroomOpen] = useState(false);
  const [intro, setIntro] = useState(null);
  const [legacy, setLegacy] = useState(false); // 用旧的 three.js 版 Showroom
  const [inView, setInView] = useState(false);
  const loadedRef = useRef(false);

  // 卡片进入（或接近）视口才开始加载；离开视口就暂停，省电省 CPU
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: "300px 0px" });
    io.observe(video);
    return () => io.disconnect();
  }, []);

  // 第一次进入视口时挑一个源并开始加载；系统设置了"减少动态效果"时只显示封面图，不下载视频
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !inView || loadedRef.current || prefersReducedMotion()) return;
    return afterPageLoad(() => {
      if (loadedRef.current) return;
      loadedRef.current = true;
      video.src = pickSource(video).src;
      video.preload = "auto";
      video.load();
    });
  }, [inView]);

  // 播放 / 暂停：Showroom 打开、不在视口、减少动态效果时都暂停
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !loadedRef.current) return;
    if (showroomOpen || !inView || prefersReducedMotion()) video.pause();
    else video.play().catch(() => {});
  }, [showroomOpen, inView, videoReady]);

  const closeShowroom = useCallback(() => setShowroomOpen(false), []);
  const fallBack = useCallback(() => setLegacy(true), []);

  return (
    <>
      <div className="relative w-full max-w-[600px] aspect-[2/1] rounded-lg overflow-hidden bg-[#0b0b0c]">
        {/* 封面图一直垫在下面：视频还没加载好时显示它，视频加载好后淡入盖住 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={POSTER}
          alt=""
          aria-hidden="true"
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <video
          ref={videoRef}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${videoReady ? "opacity-100" : "opacity-0"}`}
          muted
          loop
          playsInline
          preload="none"
          disablePictureInPicture
          aria-label="Lexus LC 500 with JKERORO plates driving through a rainy neon city"
          onLoadedData={() => setVideoReady(true)}
        />
        <button
          type="button"
          onClick={() => {
            setIntro(pickIntro());
            setLegacy(wantsThree());
            setShowroomOpen(true);
          }}
          onPointerEnter={preloadShowroom}
          onFocus={preloadShowroom}
          className="group absolute top-2.5 right-2.5 flex items-center gap-1.5 rounded-full border border-white/25 bg-black/25 pl-3 pr-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/90 backdrop-blur-md transition-colors hover:bg-white/20 hover:text-white"
        >
          Enter Showroom
          <span className="transition-transform group-hover:translate-x-0.5" aria-hidden="true">
            →
          </span>
        </button>
        <a
          href={MODEL_PAGE}
          target="_blank"
          rel="noopener noreferrer"
          title='Car: "Lexus LC 500 WALD Sports Line" by VeCarz (Sketchfab), CC BY-NC 4.0, modified (black paint, custom plates). Surveillance camera model by Marcel Schanz, CC BY 4.0. City: KitBash3D Neo City.'
          className="absolute bottom-1.5 right-2 text-[9px] leading-none text-white/30 hover:text-white/70 transition-colors"
        >
          Model: Lexus LC 500 WALD by VeCarz · CC BY-NC · CCTV: Marcel Schanz · CC BY
        </a>
      </div>

      <AnimatePresence>
        {showroomOpen &&
          (legacy ? (
            <ShowroomThree key="showroom-three" intro={intro === INTROS.tall ? intro : null} onClose={closeShowroom} />
          ) : (
            <Showroom key="showroom" intro={intro} onClose={closeShowroom} onFallback={THREE_FALLBACK ? fallBack : null} />
          ))}
      </AnimatePresence>
    </>
  );
});

export default Car;
