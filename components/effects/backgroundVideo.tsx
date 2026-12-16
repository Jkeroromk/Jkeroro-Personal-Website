"use client";

import React, { useRef, useEffect, useState } from "react";
import { onIntroPhase } from "@/lib/intro-signal";

export default function BackgroundVideo() {
  const videoRef = useRef<HTMLVideoElement>(null);
  // 背景视频压成 720p（约 2.4MB，烟雾本来就是糊的，放大后看不出差别；原来 1080p 22.7MB）。
  // 用 H.264 而不是 AV1：老显卡没有 AV1 硬解，软解反而更卡。
  // 等首屏资源就绪再开始加载。开场和主页共用这个视频，揭幕时不重播。
  const [canLoad, setCanLoad] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => onIntroPhase((phase) => {
    if (phase === "ready" || phase === "done") setCanLoad(true);
  }), []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !canLoad) return;
    video.load();

    // 系统开启了"减弱动态效果"：背景视频会一直循环播放，属于持续性动效，停在当前帧不播放
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      video.pause();
      return;
    }

    // 降低播放速率减少 GPU 负担，烟雾效果慢放更自然
    video.playbackRate = 0.75;

    // 确保视频播放（某些浏览器需要手动触发）
    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        // 自动播放被阻止，静默处理
      });
    }

    // 仅在主页可见、视频已播放后测速，避免把开场的 WebGL 负载算进去。
    // 等 2 秒后量 3 秒帧率，中位数低于约 40fps 就让烟雾定格在当前这一帧
    // （画面还在，只是不动），把显卡让给页面动画。正常电脑上不会触发。
    let raf = 0;
    let timer = 0;
    const samples: number[] = [];
    const measure = () => {
      let last = 0;
      const t0 = performance.now();
      const tick = (t: number) => {
        if (document.hidden) return; // 切到后台的数据不准，这次不量了
        if (last) samples.push(t - last);
        last = t;
        if (t - t0 < 3000) { raf = requestAnimationFrame(tick); return; }
        const sorted = samples.sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
        if (median > 25) video.pause();
      };
      raf = requestAnimationFrame(tick);
    };
    const onPlaying = () => {
      video.removeEventListener("playing", onPlaying);
      timer = window.setTimeout(measure, 2000);
    };
    const unsubscribe = onIntroPhase((phase) => {
      if (phase !== "done" || timer) return;
      if (!video.paused && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) onPlaying();
      else video.addEventListener("playing", onPlaying);
    });
    return () => {
      unsubscribe();
      video.removeEventListener("playing", onPlaying);
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [canLoad]);

  return (
    <div className="fixed -z-50 overflow-hidden will-change-transform" style={{ top: '-50px', left: '-50px', right: '-50px', bottom: '-50px' }}>
      <video
        data-jk-smoke=""
        aria-hidden="true"
        ref={videoRef}
        loop
        muted
        playsInline
        preload={canLoad ? "auto" : "none"}
        onLoadedData={() => setVisible(true)}
        className="absolute inset-0 w-full h-full object-cover gpu-accelerated"
        style={{
          minWidth: '100vw',
          minHeight: '100dvh',
          width: 'auto',
          height: 'auto',
          objectFit: 'cover',
          transform: 'scale(1.3) translateZ(0)',
          transformOrigin: 'center center',
          opacity: visible ? 1 : 0,
          transition: 'opacity 1.2s ease',
        }}
      >
        {canLoad && <source src="/background-v2-720.mp4" type="video/mp4" />}
      </video>
    </div>
  );
}
