"use client";

/**
 * 全屏 3D Showroom（参考 3DVista 的汽车展示页）
 * - 左侧：分区导航（镜头飞到预设机位，背景有大号水印标题）
 * - 右侧：车漆 / 轮毂 / 内饰 / 车灯 / 车门
 * - 键盘：A / D 打方向，S 刹车（W 暂时不用）
 * - 左下：白天/夜晚、隐藏界面、自动旋转
 * - 鼠标拖拽环绕、滚轮缩放（有距离和角度限制）；Esc 或右上角关闭
 * - 进场：可选的过场视频盖在最上面播放（模型在下面照常加载），播完且场景就绪后淡出交接给画布
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Armchair, Disc3, DoorClosed, DoorOpen, Eye, EyeOff, Lightbulb, Moon, Paintbrush, RotateCw, Sun, X } from "lucide-react";
import { createCarScene, DEFAULT_INTERIOR, DEFAULT_PAINT, DEFAULT_RIM, INTERIORS, PAINTS, RIMS, VIEWS, viewDistanceFactor } from "./carScene";
import { createCarScene as createBakedCarScene } from "./carSceneBaked";

// 宽屏用烘焙版场景（光照烘焙进贴图 + bloom，carSceneBaked.js）；手机 / 竖屏保持原来的场景（carScene.js）。
// 对比用：网址加 ?showroom=live 强制原版，?showroom=baked 强制烘焙版
function pickScene() {
  const params = new URLSearchParams(window.location.search);
  const forced = params.get("showroom");
  const wide = window.innerWidth >= 900 && window.innerWidth / Math.max(window.innerHeight, 1) >= 1.25;
  const baked = forced === "baked" || (forced !== "live" && wide);
  return { create: baked ? createBakedCarScene : createCarScene, params };
}

const SECTION_LABELS = {
  overview: "Overview",
  specs: "Specifications",
  wheels: "Wheels",
  lights: "Lights",
  rear: "Rear",
};

const SECTION_CAPTIONS = {
  overview: "Drag to orbit · scroll to zoom",
  wheels: "Pick a wheel finish on the right",
  lights: "Headlights on",
  rear: "JKERORO",
};

// Lexus LC 500 Coupé 原厂数据（Wald Sports Line 只是外观套件，动力没改）。
// 来源：Lexus UK 技术参数表（0–100、极速、自重、10AT）、Parkers（477 PS / 540 Nm）、KBB/cars.com（471 hp）
const SPECS = [
  ["Engine", "5.0 L V8 (2UR-GSE)"],
  ["Power", "477 PS / 351 kW"],
  ["Torque", "540 Nm"],
  ["0–100 km/h", "4.7 s"],
  ["Top speed", "270 km/h"],
  ["Drive", "Rear-wheel drive"],
  ["Gearbox", "10-speed automatic"],
  ["Weight", "1,935 kg"],
];

const BACKGROUNDS = {
  night: "radial-gradient(120% 100% at 30% 15%, #8d8d92 0%, #5f5f64 45%, #2c2c30 100%)",
  day: "radial-gradient(120% 100% at 50% 20%, #ffffff 0%, #ececee 45%, #c9c9ce 100%)",
};

function ToolButton({ active, label, onClick, children, dark }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`flex items-center justify-center w-10 h-10 rounded-full border backdrop-blur-md transition-colors ${
        dark
          ? active
            ? "bg-white/25 border-white/50 text-white"
            : "bg-black/20 border-white/20 text-white/85 hover:bg-white/15"
          : active
            ? "bg-black/80 border-black/80 text-white"
            : "bg-white/60 border-black/10 text-black/75 hover:bg-white/90"
      }`}
    >
      {children}
    </button>
  );
}

function Swatches({ options, value, onChange, dark }) {
  return (
    <div
      className={`flex items-center gap-2 rounded-full px-3 py-2 border backdrop-blur-md ${
        dark ? "bg-black/30 border-white/15" : "bg-white/70 border-black/10"
      }`}
    >
      {Object.entries(options).map(([key, option]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-label={option.label}
          title={option.label}
          aria-pressed={value === key}
          className={`w-6 h-6 rounded-full border transition-transform hover:scale-110 ${
            value === key ? (dark ? "ring-2 ring-white ring-offset-2 ring-offset-black/40" : "ring-2 ring-black ring-offset-2") : ""
          } ${dark ? "border-white/40" : "border-black/20"}`}
          style={{ background: option.swatch }}
        />
      ))}
      <span className={`ml-1 text-xs whitespace-nowrap ${dark ? "text-white/80" : "text-black/70"}`}>{options[value]?.label}</span>
    </div>
  );
}

// ---- 过场视频 ----
const INTRO_FPS = 24; // 时间轴的单位：下面的"帧"都按 24 fps 算（视频本身是 60 fps）
const HANDOFF_MS = 200; // 视频 → 画布的交叉淡化
const CANVAS_SETTLE_MS = 550; // 场景就绪后画布在视频下面淡入（500 ms），淡完才交接
const INTRO_STALL_MS = 4000; // 这么久还没开始播（网络太慢 / 不让自动播放）就放弃视频

// 视频的高度对应视口高度（three.js 的垂直 FOV 固定），再按镜头距离系数修正，让车和 Showroom 里一样大；居中摆放。
// 没盖住的部分（超宽屏的两侧、比视频更瘦长的手机的上下）露出下面的 Showroom，视频边缘用渐隐遮罩过渡
function introBox(aspect) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const height = (H * viewDistanceFactor(aspect)) / viewDistanceFactor(W / Math.max(H, 1));
  const width = height * aspect;
  const masks = [];
  if (W - width > 2) masks.push("linear-gradient(to right, transparent, #000 10%, #000 90%, transparent)");
  if (H - height > 2) masks.push("linear-gradient(to bottom, transparent, #000 10%, #000 90%, transparent)");
  const mask = masks.length ? masks.join(", ") : undefined;
  return {
    width,
    height,
    left: (W - width) / 2,
    top: (H - height) / 2,
    maskImage: mask,
    WebkitMaskImage: mask,
    maskComposite: mask ? "intersect" : undefined,
    WebkitMaskComposite: mask ? "source-in" : undefined,
  };
}

function IntroVideo({ intro, ready, fading, onHandoff, onAbort, onSkip }) {
  const videoRef = useRef(null);
  const coverRef = useRef(null);
  const readyAtRef = useRef(null);
  const [box, setBox] = useState(() => introBox(intro.aspect));

  useEffect(() => {
    const measure = () => setBox(introBox(intro.aspect));
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [intro.aspect]);

  useEffect(() => {
    if (ready && readyAtRef.current === null) readyAtRef.current = performance.now();
  }, [ready]);

  useEffect(() => {
    const video = videoRef.current;
    const cover = coverRef.current;
    if (!video || !cover) return;
    let rafId = null;
    let started = false;
    let stopped = false;
    const onPlaying = () => {
      started = true;
    };
    video.addEventListener("playing", onPlaying);
    const stall = setTimeout(() => {
      if (!started && !stopped) onAbort();
    }, INTRO_STALL_MS);
    video.play().catch(() => {
      if (!stopped) onAbort();
    });

    const tick = () => {
      // 视频开头是全黑的影棚，第 22–62 帧背景才亮到 Showroom 的灰度：视频没盖住的地方用一层黑幕跟着它一起亮
      const frame = video.ended ? Infinity : video.currentTime * INTRO_FPS;
      const u = Math.min(Math.max((frame - 22) / 40, 0), 1);
      cover.style.opacity = (1 - u * u * (3 - 2 * u)).toFixed(3);
      // 交接：视频播完（停在最后一帧）并且场景已经就绪、画布淡入完成
      if (video.ended && readyAtRef.current !== null && performance.now() - readyAtRef.current >= CANVAS_SETTLE_MS) {
        onHandoff();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      stopped = true;
      clearTimeout(stall);
      video.removeEventListener("playing", onPlaying);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [onAbort, onHandoff]);

  return (
    <div
      className={`absolute inset-0 z-20 ${fading ? "pointer-events-none" : ""}`}
      style={{ opacity: fading ? 0 : 1, transition: `opacity ${HANDOFF_MS}ms linear` }}
    >
      <div ref={coverRef} className="absolute inset-0 bg-black" />
      <video
        ref={videoRef}
        className="absolute max-w-none object-fill"
        style={box}
        muted
        playsInline
        preload="auto"
        poster={intro.poster}
        disablePictureInPicture
        aria-hidden="true"
        onError={onAbort}
      >
        {intro.sources.map((source) => (
          <source key={source.src} src={source.src} type={source.type} />
        ))}
      </video>
      <button
        type="button"
        onClick={onSkip}
        className="absolute bottom-[calc(1.25rem_+_var(--sa-b))] right-[calc(1.25rem_+_var(--sa-r))] sm:bottom-[calc(2rem_+_var(--sa-b))] sm:right-[calc(2rem_+_var(--sa-r))] rounded-full border border-white/25 bg-black/30 px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.25em] text-white/80 backdrop-blur-md transition-colors hover:bg-white/15 hover:text-white"
      >
        Skip
      </button>
    </div>
  );
}

export default function Showroom({ onClose, intro = null }) {
  const canvasRef = useRef(null);
  const sceneRef = useRef(null);
  const closeRef = useRef(null);

  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState("overview");
  const [paint, setPaint] = useState(DEFAULT_PAINT);
  const [rim, setRim] = useState(DEFAULT_RIM);
  const [lights, setLights] = useState(false);
  const [doors, setDoors] = useState(false);
  const [interior, setInterior] = useState(DEFAULT_INTERIOR);
  const [day, setDay] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false); // 默认不自动旋转
  const [uiHidden, setUiHidden] = useState(false);
  const [panel, setPanel] = useState(null); // "paint" | "rim" | null
  // 过场视频："playing" 盖在最上面播放 → "fading" 淡出交接 → "done"（没有视频时一开始就是 done）
  const [introPhase, setIntroPhase] = useState(intro ? "playing" : "done");

  const dark = !day;
  const introDone = introPhase === "done";

  const handoffIntro = useCallback(() => setIntroPhase((phase) => (phase === "playing" ? "fading" : phase)), []);
  const abortIntro = useCallback(() => setIntroPhase("done"), []);
  // Skip：场景已经就绪就直接淡到画布，否则回到原来的加载界面
  const skipIntro = useCallback(() => setIntroPhase(ready ? "fading" : "done"), [ready]);
  useEffect(() => {
    if (introPhase !== "fading") return;
    const id = setTimeout(() => setIntroPhase("done"), HANDOFF_MS + 30);
    return () => clearTimeout(id);
  }, [introPhase]);
  // 模型加载失败：收起视频，露出 "Failed to load"
  useEffect(() => {
    if (failed) setIntroPhase("done");
  }, [failed]);

  // ---- 场景 ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { create, params } = pickScene();
    const controller = create(canvas, {
      mode: "showroom",
      onReady: () => setReady(true),
      onProgress: (p) => setProgress(p),
      onError: () => setFailed(true),
      intro: !!intro,
      toneMapping: params.get("tm"),
      bloom: params.get("bloom") !== "0",
    });
    sceneRef.current = controller;
    // 测试脚本用（量帧时间、截图前摆镜头）
    if (params.has("showroomDebug")) window.__showroomDebug = controller;
    return () => {
      controller.dispose();
      sceneRef.current = null;
      if (window.__showroomDebug === controller) delete window.__showroomDebug;
    };
  }, []);

  // 过场视频交接完（或被跳过）：告诉场景可以把地面的灯推上来了（只有烘焙版有这个方法）
  useEffect(() => {
    if (introDone) sceneRef.current?.introDone?.();
  }, [introDone]);

  useEffect(() => sceneRef.current?.setPaint(paint), [paint]);
  useEffect(() => sceneRef.current?.setRim(rim), [rim]);
  useEffect(() => sceneRef.current?.setLights(lights), [lights]);
  useEffect(() => sceneRef.current?.setDoors(doors), [doors]);
  useEffect(() => sceneRef.current?.setInterior(interior), [interior]);

  // ---- 键盘：A / D 打方向，S 刹车；W 先不做（以后可以加前进） ----
  useEffect(() => {
    const held = new Set();
    const apply = () => {
      sceneRef.current?.setSteerInput((held.has("a") ? 1 : 0) - (held.has("d") ? 1 : 0));
      sceneRef.current?.setBrake(held.has("s"));
    };
    const isTyping = (event) => /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName ?? "") || event.target?.isContentEditable;
    const onDown = (event) => {
      const key = event.key.toLowerCase();
      if (!["a", "d", "s"].includes(key) || event.metaKey || event.ctrlKey || event.altKey || isTyping(event)) return;
      event.preventDefault();
      held.add(key);
      apply();
    };
    const onUp = (event) => {
      const key = event.key.toLowerCase();
      if (!held.delete(key)) return;
      apply();
    };
    // 窗口失焦时松开所有键，避免方向一直打着
    const onBlur = () => {
      held.clear();
      apply();
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  useEffect(() => sceneRef.current?.setDay(day), [day]);
  useEffect(() => sceneRef.current?.setAutoRotate(autoRotate), [autoRotate]);

  const goTo = useCallback((name) => {
    setView(name);
    setPanel(name === "wheels" ? "rim" : null);
    if (name === "lights") setLights(true);
    sceneRef.current?.goTo(name);
  }, []);

  // ---- Esc 关闭、锁定页面滚动 ----
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const textMain = dark ? "text-white" : "text-black";
  const textSub = dark ? "text-white/70" : "text-black/60";
  // 界面等过场视频交接完再出现（最后一帧是没有界面的 Showroom）
  const live = ready && introDone;
  const showUi = live && !uiHidden;

  const content = (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Lexus LC 500 Showroom"
      className="fixed inset-0 z-[200] overflow-hidden select-none"
      style={{ background: BACKGROUNDS[day ? "day" : "night"], transition: "background 0.6s ease" }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: intro ? 0.2 : 0.45 }}
    >
      {/* 大号水印标题（在车后面） */}
      <AnimatePresence mode="wait">
        {live && (
          <motion.div
            key={view}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-[14%] sm:top-[10%] text-center font-black uppercase leading-none tracking-tight whitespace-nowrap ${
              dark ? "text-white/[0.09]" : "text-black/[0.06]"
            }`}
            style={{ fontSize: "clamp(56px, 13vw, 220px)" }}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -24 }}
            transition={{ duration: 0.6 }}
          >
            {SECTION_LABELS[view]}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3D 画布 */}
      <div className="absolute inset-0">
        <canvas
          ref={canvasRef}
          className={`block w-full h-full transition-opacity ${introDone ? "duration-1000" : "duration-500"} cursor-grab active:cursor-grabbing ${ready ? "opacity-100" : "opacity-0"}`}
          style={{ touchAction: "none" }}
        />
      </div>

      {/* 加载 */}
      <AnimatePresence>
        {!ready && introDone && (
          <motion.div
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white"
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
          >
            <p className="text-[11px] tracking-[0.4em] uppercase text-white/70">{failed ? "Failed to load" : "Entering showroom"}</p>
            {!failed && (
              <div className="w-48 h-px bg-white/20 overflow-hidden">
                <div className="h-full bg-white transition-[width] duration-300" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 过场视频（盖住下面的画布和界面，只留 Skip 和右上角的关闭按钮；Esc 照常关闭） */}
      {intro && !introDone && (
        <IntroVideo
          intro={intro}
          ready={ready}
          fading={introPhase === "fading"}
          onHandoff={handoffIntro}
          onAbort={abortIntro}
          onSkip={skipIntro}
        />
      )}

      {/* 右上角：关闭（始终显示，过场视频播放时也在视频上面） */}
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="Close showroom"
        className={`absolute top-[calc(1rem_+_var(--sa-t))] right-[calc(1rem_+_var(--sa-r))] sm:top-[calc(1.5rem_+_var(--sa-t))] sm:right-[calc(1.5rem_+_var(--sa-r))] z-30 flex items-center justify-center w-10 h-10 rounded-full border backdrop-blur-md transition-colors ${
          dark ? "bg-black/20 border-white/25 text-white hover:bg-white/15" : "bg-white/60 border-black/10 text-black hover:bg-white"
        }`}
      >
        <X className="w-5 h-5" />
      </button>

      <AnimatePresence>
        {showUi && (
          <motion.div
            className="pointer-events-none absolute"
            // 整个界面层缩进到安全区里，里面贴边的标题、按钮都不会被摄像头 / 状态栏挡住
            style={{ top: "var(--sa-t)", right: "var(--sa-r)", bottom: "var(--sa-b)", left: "var(--sa-l)" }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
          >
            {/* 左上：标题 */}
            <motion.div
              className="absolute top-5 left-5 sm:top-8 sm:left-10"
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.7, delay: 0.1 }}
            >
              <h2 className={`font-black uppercase tracking-tight leading-none text-2xl sm:text-4xl ${textMain}`}>Lexus LC 500</h2>
              <p className={`mt-1 font-semibold uppercase tracking-wide text-[11px] sm:text-sm ${textMain}`}>
                WALD Sports Line · {PAINTS[paint].label}
              </p>
            </motion.div>

            {/* 左侧：分区导航（桌面） */}
            <nav className="pointer-events-auto absolute left-6 sm:left-10 top-1/2 -translate-y-1/2 hidden md:flex flex-col gap-3">
              {VIEWS.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => goTo(name)}
                  className={`group flex items-center gap-3 text-xs font-semibold uppercase tracking-wider transition-colors ${
                    view === name ? textMain : dark ? "text-white/60 hover:text-white" : "text-black/50 hover:text-black"
                  }`}
                >
                  <span
                    className={`w-3 h-3 rounded-full border flex items-center justify-center ${dark ? "border-white/70" : "border-black/50"}`}
                  >
                    {view === name && <span className={`w-1.5 h-1.5 rounded-full ${dark ? "bg-white" : "bg-black"}`} />}
                  </span>
                  {SECTION_LABELS[name]}
                </button>
              ))}
            </nav>

            {/* 右侧：工具栏 */}
            <div className="pointer-events-auto absolute right-4 sm:right-6 top-1/2 -translate-y-1/2 flex flex-col items-end gap-3">
              {[
                { key: "paint", label: "Paint", icon: <Paintbrush className="w-[18px] h-[18px]" /> },
                { key: "rim", label: "Wheels", icon: <Disc3 className="w-[18px] h-[18px]" /> },
                { key: "interior", label: "Interior", icon: <Armchair className="w-[18px] h-[18px]" /> },
              ].map((tool) => (
                <div key={tool.key} className="flex items-center gap-2">
                  <AnimatePresence>
                    {panel === tool.key && (
                      <motion.div initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 8 }}>
                        <Swatches
                          dark={dark}
                          options={{ paint: PAINTS, rim: RIMS, interior: INTERIORS }[tool.key]}
                          value={{ paint, rim, interior }[tool.key]}
                          onChange={{ paint: setPaint, rim: setRim, interior: setInterior }[tool.key]}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <ToolButton dark={dark} label={tool.label} active={panel === tool.key} onClick={() => setPanel(panel === tool.key ? null : tool.key)}>
                    {tool.icon}
                  </ToolButton>
                </div>
              ))}
              <ToolButton dark={dark} label={lights ? "Lights off" : "Lights on"} active={lights} onClick={() => setLights(!lights)}>
                <Lightbulb className="w-[18px] h-[18px]" />
              </ToolButton>
              <ToolButton dark={dark} label={doors ? "Close doors" : "Open doors"} active={doors} onClick={() => setDoors(!doors)}>
                {doors ? <DoorOpen className="w-[18px] h-[18px]" /> : <DoorClosed className="w-[18px] h-[18px]" />}
              </ToolButton>
            </div>

            {/* 参数面板 */}
            <AnimatePresence>
              {view === "specs" && (
                <motion.div
                  className={`absolute right-16 sm:right-24 top-1/2 -translate-y-1/2 hidden md:block w-[340px] ${textMain}`}
                  initial={{ opacity: 0, x: 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 24 }}
                  transition={{ duration: 0.5 }}
                >
                  <h3 className="text-xl font-black uppercase tracking-tight mb-4">Specifications</h3>
                  <dl className="grid grid-cols-2 gap-x-8 gap-y-3">
                    {SPECS.map(([k, v]) => (
                      <div key={k}>
                        <dt className={`text-[10px] uppercase tracking-wider ${textSub}`}>{k}</dt>
                        <dd className="text-base font-bold leading-tight">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className={`mt-4 text-[10px] ${textSub}`}>LC 500 Coupé, factory figures (WALD body kit is cosmetic)</p>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 手机：参数面板放在底部 */}
            <AnimatePresence>
              {view === "specs" && (
                <motion.div
                  className={`md:hidden absolute inset-x-4 bottom-28 rounded-2xl p-4 border backdrop-blur-md ${
                    dark ? "bg-black/35 border-white/15 text-white" : "bg-white/75 border-black/10 text-black"
                  }`}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 16 }}
                >
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                    {SPECS.map(([k, v]) => (
                      <div key={k}>
                        <dt className={`text-[9px] uppercase tracking-wider ${textSub}`}>{k}</dt>
                        <dd className="text-sm font-bold leading-tight">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 键盘提示（桌面） */}
            <p className={`hidden md:block absolute bottom-3 sm:bottom-4 inset-x-0 text-center text-[10px] uppercase tracking-[0.25em] ${textSub}`}>
              A / D steer · S brake
            </p>

            {/* 底部提示 */}
            <AnimatePresence mode="wait">
              {SECTION_CAPTIONS[view] && (
                <motion.p
                  key={view}
                  className={`absolute bottom-24 md:bottom-8 inset-x-0 text-center text-[11px] uppercase tracking-[0.3em] ${textSub}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  {SECTION_CAPTIONS[view]}
                </motion.p>
              )}
            </AnimatePresence>

            {/* 手机：分区导航放在底部横排 */}
            <nav className="pointer-events-auto md:hidden absolute inset-x-0 bottom-14 flex gap-2 overflow-x-auto px-4" style={{ scrollbarWidth: "none" }}>
              {VIEWS.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => goTo(name)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider border backdrop-blur-md ${
                    view === name
                      ? dark
                        ? "bg-white text-black border-white"
                        : "bg-black text-white border-black"
                      : dark
                        ? "bg-black/20 text-white/85 border-white/20"
                        : "bg-white/60 text-black/75 border-black/10"
                  }`}
                >
                  {SECTION_LABELS[name]}
                </button>
              ))}
            </nav>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 左下：白天/夜晚、隐藏界面、自动旋转（隐藏界面时也保留这一组） */}
      {live && (
        <div className="absolute left-[calc(1rem_+_var(--sa-l))] bottom-[calc(0.75rem_+_var(--sa-b))] sm:left-[calc(2.5rem_+_var(--sa-l))] sm:bottom-[calc(2rem_+_var(--sa-b))] z-10 flex items-center gap-2">
          <ToolButton dark={dark} label={day ? "Night mode" : "Day mode"} active={false} onClick={() => setDay(!day)}>
            {day ? <Moon className="w-[18px] h-[18px]" /> : <Sun className="w-[18px] h-[18px]" />}
          </ToolButton>
          <ToolButton dark={dark} label={uiHidden ? "Show interface" : "Hide interface"} active={uiHidden} onClick={() => setUiHidden(!uiHidden)}>
            {uiHidden ? <EyeOff className="w-[18px] h-[18px]" /> : <Eye className="w-[18px] h-[18px]" />}
          </ToolButton>
          <ToolButton dark={dark} label={autoRotate ? "Stop rotation" : "Auto rotate"} active={autoRotate} onClick={() => setAutoRotate(!autoRotate)}>
            <RotateCw className="w-[18px] h-[18px]" />
          </ToolButton>
        </div>
      )}

      {/* 出处 */}
      <a
        href="https://sketchfab.com/3d-models/lexus-lc-500-wald-sports-line-wwwvecarzcom-120879ad2666438b86d080dcf26621fa"
        target="_blank"
        rel="noopener noreferrer"
        className={`absolute right-4 bottom-3 sm:right-6 sm:bottom-4 z-10 text-[10px] ${dark ? "text-white/40 hover:text-white/80" : "text-black/40 hover:text-black/80"}`}
      >
        Model: Lexus LC 500 WALD by VeCarz (vecarz.com) · CC BY-NC
      </a>
    </motion.div>
  );

  return createPortal(content, document.body);
}
