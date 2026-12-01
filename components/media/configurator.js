/**
 * Showroom 的预渲染播放器：画面全部是 UE5 渲染好的图片 / 视频，浏览器只负责播放（和车厂官网的配置器一个思路）。
 *
 * 素材（public/static/showroom/v1/<wide|tall>/，由 Kero-Bridge scripts/011/encode.py 生成）：
 *   tt-<车漆>-<lo|hi>-NN.webp   转盘 72 帧（每 5°）。第 0 帧 = Overview 机位 = 过场视频的最后一帧
 *   tt-lights-<lo|hi>-NN.webp   只有车灯的一层（黑底），开灯时用 screen 混合叠上去，所以不用每种车漆再渲染一遍
 *   tt-matte-NN.webp            车的轮廓（alpha），用来把背景的大号水印标题挡在车后面
 *   <片段>-<车漆>[-rev].<av1|h264>.mp4   1.4 秒的 UE 片段：Overview → 各视角 / 开门；-rev 是倒放。
 *                                         每一帧里打包了两层：画面 + 车灯层（横屏上下叠，竖屏左右并排）
 *   <片段>-<车漆>.webp、<片段>-lights.webp、<片段>-matte.webp   片段的最后一帧（停在这张静帧上）
 *
 * 状态机：转盘只在 Overview 用；去别的视角 / 开门都先转回第 0 帧再播片段；离开时倒放回来。
 */

export const PAINTS = {
  white: { label: "Wald White", swatch: "#eeeeea" },
  black: { label: "Gloss Black", swatch: "#0b0b0c" },
  red: { label: "Infrared", swatch: "#b3121b" },
  silver: { label: "Atomic Silver", swatch: "#a9acaf" },
  blue: { label: "Structural Blue", swatch: "#1f4fb4" },
};
export const DEFAULT_PAINT = "black";
export const VIEWS = ["overview", "specs", "wheels", "lights", "rear"];

const BASE = "/static/showroom/v1";
const FRAMES = 72;
const CLIP_FPS = 60;
const CLIP_FRAMES = 84;

// w/h：hi 图的像素；safe：画面中间必须完整露出来的宽度比例（车转到侧面时的长度，留一点边）
const SETS = {
  wide: { w: 2560, h: 1080, pack: "v", safe: 0.6 },
};

/** 预渲染版只给宽屏用（宽高比 ≥ 1.25）；更窄的屏幕（手机、竖着的平板）由 car.jsx 继续用原来的 three.js 版 */
export const isWideScreen = (width, height) => width / Math.max(height, 1) >= 1.25;
/** 目前只有横屏素材（没有渲染竖屏那一套）；打开后把窗口拖窄，仍用横屏素材按宽度放进去 */
export const pickSet = () => "wide";

/**
 * 图片在视口里的位置（CSS 像素）：铺满（cover）、居中。
 * 视口太窄、铺满会把车切掉时改成按宽度放进去（covers = false，上下露出页面背景，边缘做渐隐）。
 */
export function fitRect(setName, width, height) {
  const set = SETS[setName];
  let scale = Math.max(width / set.w, height / set.h);
  let covers = true;
  if (set.w * set.safe * scale > width) {
    scale = width / (set.w * set.safe);
    covers = set.h * scale >= height - 1;
  }
  const w = set.w * scale;
  const h = set.h * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h, covers };
}

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const mod = (v, n) => ((v % n) + n) % n;
const smooth = (t) => t * t * (3 - 2 * t);
const pad2 = (i) => String(i).padStart(2, "0");

export function createConfigurator(canvas, overlay, { setName, onReady, onProgress, onError, onChange, onTitle } = {}) {
  const set = SETS[setName];
  const dir = `${BASE}/${setName}`;
  const ctx = canvas.getContext("2d");
  const octx = overlay ? overlay.getContext("2d") : null;
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let disposed = false;

  // =========================================================================
  // 图片加载：带优先级的队列（数字小的先下），同一时间最多 6 个
  // =========================================================================
  const images = new Map(); // url -> { img, ok, failed, waiters }
  const queue = [];
  let active = 0;

  const pumpQueue = () => {
    while (active < 6 && queue.length) {
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].prio < queue[best].prio) best = i;
      const { url } = queue.splice(best, 1)[0];
      const entry = images.get(url);
      active++;
      const img = new Image();
      img.decoding = "async";
      const done = (ok) => {
        active--;
        if (disposed) return;
        if (!ok && !entry.retried) {
          // 失败重试一次
          entry.retried = true;
          queue.push({ url, prio: 0 });
        } else {
          entry.ok = ok;
          entry.failed = !ok;
          entry.img = ok ? img : null;
          entry.waiters.splice(0).forEach((fn) => fn(ok));
        }
        pumpQueue();
      };
      img.onload = () => (img.decode ? img.decode().then(() => done(true), () => done(true)) : done(true));
      img.onerror = () => done(false);
      img.src = url;
    }
  };

  /** 开始加载（已经在加载就只登记回调）；返回已经加载好的图，没好返回 null */
  const load = (url, prio = 5, then) => {
    let entry = images.get(url);
    if (!entry) {
      entry = { img: null, ok: false, failed: false, waiters: [] };
      images.set(url, entry);
      queue.push({ url, prio });
      pumpQueue();
    }
    if (then) {
      if (entry.ok || entry.failed) then(entry.ok);
      else entry.waiters.push(then);
    }
    return entry.img;
  };
  const got = (url) => images.get(url)?.img ?? null;

  const ttUrl = (kind, res, i) => `${dir}/tt-${kind}-${res}-${pad2(i)}.webp`;
  const matteUrl = (i) => `${dir}/tt-matte-${pad2(i)}.webp`;

  // =========================================================================
  // 状态
  // =========================================================================
  let paint = DEFAULT_PAINT; // 画面上的车漆
  let wantPaint = DEFAULT_PAINT;
  let lights = false;
  let lightsT = 0;
  let autoRotate = false;
  let frame = 0; // 转盘位置（可以是小数，0…72 循环）
  let velocity = 0; // 帧 / 秒
  let dragging = false;
  // cur：画面现在停在哪；want：用户想去哪。pump() 每次走一步把 cur 推向 want
  const cur = { at: "overview", doors: false };
  const want = { view: "overview", doors: false };
  let busy = null; // { type: "clip", video, started } | { type: "scrub", from, to, start, duration }
  let fade = null; // { snap, start, duration }：把旧画面盖在新画面上淡出
  let ready = false;
  let titleOk = false;
  let hiShown = null; // 静止时已经换成高清图的那一帧（url）

  const size = { width: 1, height: 1, dpr: 1, rect: { x: 0, y: 0, w: 1, h: 1, covers: true } };

  const idle = () => !busy;
  const onTurntable = () => cur.at === "overview" && !cur.doors;
  const frameIndex = () => mod(Math.round(frame), FRAMES);
  const moving = () => dragging || Math.abs(velocity) > 0.01 || busy?.type === "scrub" || (autoRotate && canAutoRotate());
  const canAutoRotate = () => !reduceMotion && idle() && onTurntable() && want.view === "overview" && !want.doors && !dragging;

  // 当前车漆的转盘图：先下离当前位置近的
  const loadTurntable = (kind, res, basePrio) => {
    const here = frameIndex();
    for (let i = 0; i < FRAMES; i++) {
      const d = Math.min(mod(i - here, FRAMES), mod(here - i, FRAMES));
      load(ttUrl(kind, res, i), basePrio + d / FRAMES, kind === paint || kind === wantPaint ? invalidate : undefined);
    }
  };

  /** 这种车漆离 index 最近的、已经加载好的 lo 帧 */
  const nearestLoaded = (kind, index) => {
    for (let d = 0; d <= FRAMES / 2; d++) {
      const a = got(ttUrl(kind, "lo", mod(index + d, FRAMES)));
      if (a) return a;
      const b = got(ttUrl(kind, "lo", mod(index - d, FRAMES)));
      if (b) return b;
    }
    return null;
  };

  // =========================================================================
  // 画
  // =========================================================================
  const resize = () => {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    size.width = width;
    size.height = height;
    size.dpr = dpr;
    size.rect = fitRect(setName, width, height);
    for (const c of [canvas, overlay]) {
      if (!c) continue;
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    }
    fade = null;
    invalidate();
  };

  const drawFit = (context, source, sx, sy, sw, sh) => {
    const { rect, dpr } = size;
    if (sw === undefined) context.drawImage(source, rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
    else context.drawImage(source, sx, sy, sw, sh, rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
  };

  // 一层车灯：screen 混合，亮的地方叠上去、黑的地方不变
  const drawLights = (source, sx, sy, sw, sh) => {
    if (lightsT <= 0.001 || !source) return;
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = smooth(lightsT);
    drawFit(ctx, source, sx, sy, sw, sh);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  };

  /** 静帧（某个视角 / 开着门）用的三张图 */
  const stillUrls = () => {
    const name = cur.doors ? "doors" : cur.at;
    return { base: `${dir}/${name}-${paint}.webp`, lights: `${dir}/${name}-lights.webp`, matte: `${dir}/${name}-matte.webp` };
  };

  const snapshot = (duration = 150) => {
    if (!ready || canvas.width < 2) return;
    const snap = fade?.snap ?? document.createElement("canvas");
    snap.width = canvas.width;
    snap.height = canvas.height;
    snap.getContext("2d").drawImage(canvas, 0, 0);
    fade = { snap, start: performance.now(), duration };
  };

  const setTitleOk = (ok) => {
    if (ok === titleOk) return;
    titleOk = ok;
    onTitle?.(ok);
  };

  const draw = (now) => {
    const { dpr, rect } = size;
    const inClip = busy?.type === "clip" && busy.started && busy.video.readyState >= 2;
    const index = frameIndex();
    const still = !moving();

    // 转盘停下来才换高清图（拖动时用小图：解码快，不掉帧）。换之前先把旧画面存下来做淡化，所以要在清画布之前做
    let hi = null;
    if (!inClip && onTurntable()) {
      if (still) {
        const hiUrl = ttUrl(paint, "hi", index);
        hi = got(hiUrl) ?? (load(hiUrl, -1, invalidate), null);
        if (hi && hiShown !== hiUrl) {
          snapshot(120);
          hiShown = hiUrl;
        }
      } else {
        hiShown = null;
      }
    }

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let matte = null;
    let drawn = false;

    if (inClip) {
      // 片段：一帧里有两层，画面在上半（竖屏素材是左半），车灯层在下半（右半）
      const video = busy.video;
      const [w, h] = set.pack === "v" ? [video.videoWidth, video.videoHeight / 2] : [video.videoWidth / 2, video.videoHeight];
      drawFit(ctx, video, 0, 0, w, h);
      drawLights(video, set.pack === "v" ? 0 : w, set.pack === "v" ? h : 0, w, h);
      drawn = true;
    } else if (onTurntable()) {
      const base = hi ?? got(ttUrl(paint, "lo", index)) ?? nearestLoaded(paint, index);
      if (base) {
        drawFit(ctx, base);
        drawn = true;
        if (lightsT > 0.001) {
          const lo = ttUrl("lights", "lo", index);
          const hiL = ttUrl("lights", "hi", index);
          drawLights((still ? got(hiL) ?? (load(hiL, -1, invalidate), null) : null) ?? got(lo) ?? (load(lo, -1, invalidate), null));
        }
        matte = got(matteUrl(index));
      }
    } else {
      const urls = stillUrls();
      const base = got(urls.base) ?? (load(urls.base, -2, invalidate), null);
      if (base) {
        drawFit(ctx, base);
        drawn = true;
        if (lightsT > 0.001) drawLights(got(urls.lights) ?? (load(urls.lights, -2, invalidate), null));
        matte = got(urls.matte) ?? (load(urls.matte, -1, invalidate), null);
      }
    }

    // 旧画面盖在上面淡出（换车漆、小图换大图、片段落到静帧）
    if (fade) {
      const t = (now - fade.start) / fade.duration;
      if (!drawn) {
        // 新画面还没下载好：先留着旧画面，等它来了再开始淡
        ctx.drawImage(fade.snap, 0, 0);
        fade.start = now;
        drawn = true;
      } else if (t >= 1) {
        fade = null;
      } else {
        ctx.globalAlpha = 1 - smooth(t);
        ctx.drawImage(fade.snap, 0, 0);
        ctx.globalAlpha = 1;
      }
    }

    // 图片没铺满视口时（很窄的窗口），上下边缘渐隐到页面背景
    if (!rect.covers && drawn) {
      const top = rect.y * dpr;
      const height = rect.h * dpr;
      const g = ctx.createLinearGradient(0, top, 0, top + height);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.12, "rgba(0,0,0,1)");
      g.addColorStop(0.88, "rgba(0,0,0,1)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalCompositeOperation = "destination-in";
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
    }

    // 上层画布：只留车的像素，盖在水印标题上面（标题就像在车后面）
    if (octx) {
      octx.globalCompositeOperation = "source-over";
      octx.clearRect(0, 0, overlay.width, overlay.height);
      const ok = Boolean(matte) && busy?.type !== "clip";
      if (ok) {
        octx.drawImage(canvas, 0, 0);
        octx.globalCompositeOperation = "destination-in";
        drawFit(octx, matte);
      }
      setTitleOk(ok);
    }
  };

  // =========================================================================
  // 片段
  // =========================================================================
  // AV1 文件小一半以上；解码不流畅（或不支持）的设备用 H.264
  let codec = "h264";
  const clipSize = () => (setName === "wide" ? { width: 1920, height: 1620 } : { width: 1800, height: 1756 });
  const av1Type = 'video/mp4; codecs="av01.0.12M.08"';
  if (navigator.mediaCapabilities?.decodingInfo) {
    navigator.mediaCapabilities
      .decodingInfo({ type: "file", video: { contentType: av1Type, ...clipSize(), bitrate: 2_000_000, framerate: CLIP_FPS } })
      .then((info) => {
        if (info.supported && info.smooth) codec = "av1";
      })
      .catch(() => {});
  }
  const clipUrl = (name, reverse) => `${dir}/${name}-${paint}${reverse ? "-rev" : ""}.${codec}.mp4`;

  const warmed = new Set();
  /** 把片段拉进浏览器缓存（文件是 immutable 缓存的，之后 <video> 直接命中） */
  const warmClip = (url) => {
    if (warmed.has(url) || reduceMotion) return;
    warmed.add(url);
    fetch(url).then((r) => r.blob()).catch(() => warmed.delete(url));
  };
  const warmClips = () => {
    if (disposed || !ready) return;
    for (const name of ["doors", ...VIEWS.slice(1)]) warmClip(clipUrl(name, false));
  };

  /** 播一个片段，播完（或播不了）后调用 done。画面由 draw() 从 video 里取 */
  const playClip = (name, reverse, done) => {
    if (reduceMotion) {
      // 减少动态效果：不播镜头运动，直接淡到结果
      busy = { type: "wait" };
      setTimeout(() => finish(), 0);
    }
    let finished = false;
    let timer = null;
    const video = reduceMotion ? null : document.createElement("video");
    function finish() {
      if (finished || disposed) return;
      finished = true;
      clearTimeout(timer);
      snapshot(reduceMotion ? 300 : 140);
      busy = null;
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      done();
      invalidate();
      pump();
    }
    if (!video) return;
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.disablePictureInPicture = true;
    const state = { type: "clip", video, started: false };
    busy = state;
    // 3 秒还没开始播（网络太慢、不让播）就跳过片段，直接淡到结果
    timer = setTimeout(() => {
      if (!state.started) finish();
    }, 3000);
    video.addEventListener("ended", finish);
    video.addEventListener("error", finish);
    video.addEventListener(
      "canplay",
      () => {
        if (finished || state.started) return;
        video
          .play()
          .then(() => {
            state.started = true;
            clearTimeout(timer);
            timer = setTimeout(finish, (CLIP_FRAMES / CLIP_FPS) * 1000 + 1500);
            invalidate();
          })
          .catch(finish);
      },
      { once: true }
    );
    video.src = clipUrl(name, reverse);
    video.load();
    // 倒放的片段和落脚的静帧，趁现在先拉
    if (!reverse) warmClip(clipUrl(name, true));
  };

  // =========================================================================
  // 状态机：每次走一步
  // =========================================================================
  const emit = () => onChange?.({ view: want.view, doors: want.doors });

  const preloadStill = (name) => {
    load(`${dir}/${name}-${paint}.webp`, -2);
    load(`${dir}/${name}-lights.webp`, 0);
    load(`${dir}/${name}-matte.webp`, 0);
  };

  function pump() {
    if (disposed || !ready || busy) return;
    if (paint !== wantPaint) applyPaint();
    if (cur.doors && (!want.doors || want.view !== "overview")) {
      playClip("doors", true, () => {
        cur.doors = false;
        frame = 0;
      });
    } else if (cur.at !== "overview" && want.view !== cur.at) {
      const from = cur.at;
      playClip(from, true, () => {
        cur.at = "overview";
        frame = 0;
      });
    } else if (onTurntable() && (want.view !== "overview" || want.doors)) {
      const index = mod(frame, FRAMES);
      if (index > 0.01 && index < FRAMES - 0.01) {
        // 先转回第 0 帧（走近的那一边）
        const to = index > FRAMES / 2 ? FRAMES : 0;
        const distance = Math.abs(to - index);
        velocity = 0;
        frame = index;
        busy = { type: "scrub", from: index, to, start: performance.now(), duration: reduceMotion ? 1 : clamp(distance * 22, 180, 700) };
      } else {
        frame = 0;
        velocity = 0;
        const name = want.view !== "overview" ? want.view : "doors";
        preloadStill(name);
        playClip(name, false, () => {
          if (name === "doors") cur.doors = true;
          else cur.at = name;
        });
      }
    }
    invalidate();
  }

  const applyPaint = () => {
    if (paint === wantPaint) return;
    snapshot(150);
    paint = wantPaint;
    hiShown = null;
    loadTurntable(paint, "lo", 1);
    if (!onTurntable()) preloadStill(cur.doors ? "doors" : cur.at);
    setTimeout(warmClips, 400);
    invalidate();
  };

  // =========================================================================
  // 循环：只有画面在变时才跑
  // =========================================================================
  let rafId = null;
  let last = 0;
  function invalidate() {
    if (rafId === null && !disposed) rafId = requestAnimationFrame(tick);
  }
  function tick(now) {
    rafId = null;
    if (disposed) return;
    const dt = Math.min((now - (last || now)) / 1000, 0.1);
    last = now;
    let again = false;

    const goal = lights ? 1 : 0;
    if (lightsT !== goal) {
      lightsT = clamp(lightsT + (goal > lightsT ? 1 : -1) * (dt / 0.25), 0, 1);
      again = true;
    }

    if (busy?.type === "scrub") {
      const t = clamp((now - busy.start) / busy.duration, 0, 1);
      frame = busy.from + (busy.to - busy.from) * smooth(t);
      again = true;
      if (t >= 1) {
        frame = 0;
        busy = null;
        pump();
      }
    } else if (busy?.type === "clip") {
      again = true;
    } else if (onTurntable() && !dragging) {
      if (Math.abs(velocity) > 0.01) {
        // 松手后的惯性
        frame = mod(frame + velocity * dt, FRAMES);
        velocity *= Math.exp(-dt * 3.2);
        if (Math.abs(velocity) < 1.2) {
          velocity = 0;
          frame = frameIndex();
        }
        again = true;
      } else if (autoRotate && canAutoRotate()) {
        // 只有 72 帧（每 5°）：转得太慢会看出一格一格，相邻帧混合又会重影，所以按每秒 10 帧（50°/秒）整帧播放
        frame = mod(frame + dt * 10, FRAMES);
        again = true;
      }
    }

    draw(now);
    if (again || fade) invalidate();
    else last = 0;
  }

  // =========================================================================
  // 拖动：左右拖 = 转车
  // =========================================================================
  let pointer = null; // { id, x, time, armed }
  const framesPerPixel = () => FRAMES / clamp(size.width * 0.8, 520, 1500);

  const onPointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, time: performance.now(), startX: event.clientX, armed: false };
    canvas.setPointerCapture?.(event.pointerId);
    if (onTurntable() && idle()) velocity = 0;
  };
  const onPointerMove = (event) => {
    if (!pointer || event.pointerId !== pointer.id) return;
    if (!pointer.armed) {
      if (Math.abs(event.clientX - pointer.startX) < 5) return;
      pointer.armed = true;
      // 在别的视角或者开着门时拖：先回到 Overview，回去以后才开始跟手
      if (want.view !== "overview" || want.doors) {
        want.view = "overview";
        want.doors = false;
        emit();
        pump();
      }
    }
    const now = performance.now();
    const dx = event.clientX - pointer.x;
    const dtMove = Math.max(now - pointer.time, 1) / 1000;
    pointer.x = event.clientX;
    pointer.time = now;
    if (!onTurntable() || !idle() || want.view !== "overview") return;
    dragging = true;
    const df = dx * framesPerPixel();
    frame = mod(frame + df, FRAMES);
    velocity = clamp(velocity * 0.6 + (df / dtMove) * 0.4, -220, 220);
    invalidate();
  };
  const onPointerUp = (event) => {
    if (!pointer || event.pointerId !== pointer.id) return;
    // 松手前停了一下就不要惯性
    if (performance.now() - pointer.time > 90) velocity = 0;
    pointer = null;
    dragging = false;
    invalidate();
  };
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  resize();

  // =========================================================================
  // 首次加载：默认车漆的 72 张小图 + 第 0 帧大图（约 1.4 MB），好了就可以拖了
  // =========================================================================
  {
    let loaded = 0;
    let failed = false;
    const total = FRAMES + 1;
    const one = (ok) => {
      if (disposed || failed) return;
      if (!ok) {
        failed = true;
        onError?.(new Error("Showroom frames failed to load"));
        return;
      }
      loaded++;
      onProgress?.(loaded / total);
      if (loaded === total) {
        ready = true;
        hiShown = ttUrl(paint, "hi", 0);
        invalidate();
        onReady?.();
        // 之后再慢慢拉：轮廓、车灯层、片段
        for (let i = 0; i < FRAMES; i++) load(matteUrl(i), 6 + i / FRAMES, i === 0 ? invalidate : undefined);
        loadTurntable("lights", "lo", 8);
        setTimeout(warmClips, 1200);
        pump();
      }
    };
    load(ttUrl(paint, "hi", 0), -5, one);
    load(ttUrl(paint, "lo", 0), -4, one);
    for (let i = 1; i < FRAMES; i++) load(ttUrl(paint, "lo", i), Math.min(i, FRAMES - i) / FRAMES, one);
  }

  return {
    setPaint(key) {
      if (!PAINTS[key] || key === wantPaint) return;
      wantPaint = key;
      if (!ready) {
        paint = key;
        return;
      }
      // 先拿到当前这一帧的新车漆再换（换的时候交叉淡化 150 ms）；正在播片段就等播完
      const index = frameIndex();
      const first = onTurntable() ? ttUrl(key, moving() ? "lo" : "hi", index) : `${dir}/${cur.doors ? "doors" : cur.at}-${key}.webp`;
      load(first, -3, () => {
        if (disposed || wantPaint !== key) return;
        if (idle()) applyPaint();
      });
    },
    setLights(on) {
      lights = Boolean(on);
      if (lights && ready) loadTurntable("lights", "lo", 2);
      invalidate();
    },
    setDoors(open) {
      if (want.doors === Boolean(open)) return;
      want.doors = Boolean(open);
      if (want.doors && want.view !== "overview") {
        want.view = "overview"; // 车门只在 Overview 机位开
        emit();
      }
      pump();
    },
    goTo(name) {
      if (!VIEWS.includes(name) || want.view === name) return;
      want.view = name;
      if (name !== "overview" && want.doors) {
        want.doors = false;
        emit();
      }
      pump();
    },
    setAutoRotate(value) {
      autoRotate = Boolean(value);
      if (!autoRotate) frame = frameIndex();
      invalidate();
    },
    /** 测试用：当前状态 */
    getState: () => ({ ready, paint, frame, lights, busy: busy?.type ?? null, at: cur.at, doors: cur.doors, codec, titleOk }),
    /** 测试用：直接跳到某一帧 */
    setFrame(value) {
      frame = mod(value, FRAMES);
      velocity = 0;
      invalidate();
    },
    dispose() {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      if (busy?.video) {
        busy.video.pause();
        busy.video.removeAttribute("src");
        busy.video.load();
      }
      queue.length = 0;
      images.clear();
    },
  };
}
