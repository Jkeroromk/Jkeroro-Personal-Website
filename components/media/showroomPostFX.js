/**
 * Showroom（烘焙版）的后处理：HDR 多重采样渲染 → bloom → tone mapping → 画布。
 *
 * - 场景先画到半浮点、4× MSAA 的 render target（线性 HDR），所以车灯这些很亮的地方能溢出光晕
 * - bloom：半分辨率起步的 5 级降采样 / 升采样（dual kawase），很便宜
 * - 最后一步做 tone mapping + sRGB，并保留 alpha：画布是透明的，背景和水印标题由页面（CSS）负责
 * - 流畅优先：持续统计帧时间，连续偏慢就降低渲染分辨率（只降不升），先保证拖动不卡
 */
import * as THREE from "three";

const LEVELS = 5;
const FULLSCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// 降采样：中心 ×4 + 四个斜角；第一级顺带做亮度阈值（只让比 uThreshold 亮的部分进 bloom）
const DOWN_FRAGMENT = /* glsl */ `
  uniform sampler2D tMap;
  uniform vec2 uTexel;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;
  vec3 pick(vec2 uv) {
    vec3 c = min(texture2D(tMap, uv).rgb, vec3(64.0));
    #ifdef PREFILTER
      float l = max(c.r, max(c.g, c.b));
      float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
      soft = soft * soft / (4.0 * uKnee + 1e-4);
      c *= max(soft, l - uThreshold) / max(l, 1e-4);
    #endif
    return c;
  }
  void main() {
    vec3 sum = pick(vUv) * 4.0;
    sum += pick(vUv + uTexel * vec2(-1.0, -1.0));
    sum += pick(vUv + uTexel * vec2(1.0, -1.0));
    sum += pick(vUv + uTexel * vec2(-1.0, 1.0));
    sum += pick(vUv + uTexel * vec2(1.0, 1.0));
    gl_FragColor = vec4(sum / 8.0, 1.0);
  }
`;

// 升采样：8 个点的 tent，叠加（additive）到上一级
const UP_FRAGMENT = /* glsl */ `
  uniform sampler2D tMap;
  uniform vec2 uTexel;
  uniform float uWeight;
  varying vec2 vUv;
  void main() {
    vec3 sum = texture2D(tMap, vUv + uTexel * vec2(-2.0, 0.0)).rgb;
    sum += texture2D(tMap, vUv + uTexel * vec2(2.0, 0.0)).rgb;
    sum += texture2D(tMap, vUv + uTexel * vec2(0.0, -2.0)).rgb;
    sum += texture2D(tMap, vUv + uTexel * vec2(0.0, 2.0)).rgb;
    sum += texture2D(tMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb * 2.0;
    sum += texture2D(tMap, vUv + uTexel * vec2(1.0, 1.0)).rgb * 2.0;
    sum += texture2D(tMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb * 2.0;
    sum += texture2D(tMap, vUv + uTexel * vec2(1.0, -1.0)).rgb * 2.0;
    gl_FragColor = vec4(sum / 12.0 * uWeight, 1.0);
  }
`;

// 合成：render target 里的颜色是预乘 alpha 的（地面边缘是半透明淡出），先除回去再做 tone mapping，
// 这样和直接画到画布（每个像素先 tone mapping 再混合）的结果一致。光晕溢出到车外面的部分也写进 alpha
const FINAL_FRAGMENT = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform float uBloom;
  varying vec2 vUv;
  vec3 mapTone(vec3 c) {
    #ifdef TONE_MAPPING
      c = toneMapping(c);
    #endif
    return linearToOutputTexel(vec4(c, 1.0)).rgb;
  }
  void main() {
    vec4 s = texture2D(tScene, vUv);
    vec3 glow = texture2D(tBloom, vUv).rgb * uBloom;
    float a = clamp(s.a, 0.0, 1.0);
    vec3 base = a > 1e-4 ? s.rgb / a : vec3(0.0);
    vec3 lit = mapTone(base + glow);
    vec3 halo = mapTone(glow);
    vec3 rgb = lit * a + halo * (1.0 - a);
    float alpha = a + (1.0 - a) * clamp(max(halo.r, max(halo.g, halo.b)), 0.0, 1.0);
    // 一点点抖动，暗部的渐变不出色带
    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor = vec4(rgb + n / 255.0, alpha);
  }
`;

export function createPostFX(renderer, sizes, { bloom = true, strength = 0.32, threshold = 1.0 } = {}) {
  let scale = 1; // 渲染分辨率系数（流畅优先，自动往下调）
  let width = 1;
  let height = 1;

  const hdr = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true });
  hdr.texture.generateMipmaps = false;
  const mips = Array.from({ length: LEVELS }, () => {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    target.texture.generateMipmaps = false;
    return target;
  });

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new THREE.Mesh(geometry);
  quad.frustumCulled = false;

  const pass = (fragmentShader, extra = {}) =>
    new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VERTEX, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
  const prefilter = pass(DOWN_FRAGMENT, {
    defines: { PREFILTER: 1 },
    uniforms: { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: threshold }, uKnee: { value: 0.5 } },
  });
  const down = pass(DOWN_FRAGMENT, {
    uniforms: { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0 }, uKnee: { value: 0 } },
  });
  const up = pass(UP_FRAGMENT, {
    uniforms: { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } },
    blending: THREE.AdditiveBlending,
    transparent: true,
  });
  const final = pass(FINAL_FRAGMENT, {
    uniforms: { tScene: { value: hdr.texture }, tBloom: { value: mips[0].texture }, uBloom: { value: bloom ? strength : 0 } },
    toneMapped: true,
    blending: THREE.NoBlending,
  });

  const draw = (material, target) => {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quad, camera);
  };

  const resize = () => {
    width = Math.max(2, Math.round(sizes.width * sizes.pixelRatio * scale));
    height = Math.max(2, Math.round(sizes.height * sizes.pixelRatio * scale));
    hdr.setSize(width, height);
    let w = width;
    let h = height;
    for (const target of mips) {
      w = Math.max(2, Math.round(w / 2));
      h = Math.max(2, Math.round(h / 2));
      target.setSize(w, h);
    }
  };
  resize();

  // ---- 帧时间统计 ----
  const RING = 600;
  const ring = new Float32Array(RING);
  let count = 0;
  let slowWindow = 0;
  let windowSum = 0;
  let windowFrames = 0;

  const track = (delta) => {
    const ms = delta * 1000;
    ring[count % RING] = ms;
    count++;
    if (count < 90 || ms > 100) return; // 开头几帧和偶发的长卡顿不算
    windowSum += ms;
    windowFrames++;
    if (windowFrames < 45) return;
    const average = windowSum / windowFrames;
    windowSum = 0;
    windowFrames = 0;
    // 连续两个窗口（约 1.5 秒）平均帧时间超过 19 ms（不到 ~52 fps）就把分辨率降一档
    slowWindow = average > 19 ? slowWindow + 1 : 0;
    if (slowWindow >= 2 && scale > 0.55) {
      scale = Math.max(0.55, scale * 0.85);
      slowWindow = 0;
      resize();
    }
  };

  return {
    setSize(next) {
      sizes = next;
      resize();
    },
    /** 提前编译：材质的 shader 和输出目标有关，所以要对着 HDR target 编译 */
    compile(scene, sceneCamera) {
      renderer.setRenderTarget(hdr);
      const done = renderer.compileAsync(scene, sceneCamera);
      renderer.setRenderTarget(null);
      return done;
    },
    render(scene, sceneCamera, delta = 0) {
      track(delta);
      renderer.setRenderTarget(hdr);
      renderer.render(scene, sceneCamera);

      if (final.uniforms.uBloom.value > 0) {
        prefilter.uniforms.tMap.value = hdr.texture;
        prefilter.uniforms.uTexel.value.set(1 / width, 1 / height);
        draw(prefilter, mips[0]);
        for (let i = 1; i < LEVELS; i++) {
          down.uniforms.tMap.value = mips[i - 1].texture;
          down.uniforms.uTexel.value.set(1 / mips[i - 1].width, 1 / mips[i - 1].height);
          draw(down, mips[i]);
        }
        const autoClear = renderer.autoClear;
        renderer.autoClear = false;
        for (let i = LEVELS - 1; i > 0; i--) {
          up.uniforms.tMap.value = mips[i].texture;
          up.uniforms.uTexel.value.set(0.5 / mips[i].width, 0.5 / mips[i].height);
          draw(up, mips[i - 1]);
        }
        renderer.autoClear = autoClear;
      }
      draw(final, null);
    },
    setBloom(value) {
      final.uniforms.uBloom.value = value;
    },
    /** 最近约 600 帧的帧时间（毫秒） */
    stats() {
      const n = Math.min(count, RING);
      const sorted = Array.from(ring.subarray(0, n)).sort((a, b) => a - b);
      const at = (p) => (n ? +sorted[Math.min(n - 1, Math.floor(n * p))].toFixed(2) : 0);
      return {
        frames: count,
        average: n ? +(sorted.reduce((a, b) => a + b, 0) / n).toFixed(2) : 0,
        p50: at(0.5),
        p95: at(0.95),
        p99: at(0.99),
        max: at(1),
        over20ms: sorted.filter((ms) => ms > 20).length,
        scale: +scale.toFixed(2),
        size: [width, height],
      };
    },
    resetStats() {
      count = 0;
      windowSum = 0;
      windowFrames = 0;
      slowWindow = 0;
    },
    dispose() {
      hdr.dispose();
      mips.forEach((target) => target.dispose());
      geometry.dispose();
      [prefilter, down, up, final].forEach((material) => material.dispose());
    },
  };
}
