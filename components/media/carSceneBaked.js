/**
 * 3D Lexus LC 500（Wald Sports Line，写实渲染）—— 全屏 Showroom 用
 *
 * 场景移植自 pmndrs 的 "Building Live Env Maps" 示例（Paul Henschel / 0xca0a，codesandbox.io/s/lwo219）：
 *   - 环境贴图：夜晚用 UE 过场影棚的 HDRI（和过场视频同一套灯，见 ENV_URL）；白天用原示例的灯箱环境（一排灯带 + 两侧灯条）
 *   - 带阴影的顶部聚光灯 + 环境光，车身自阴影
 *
 * 展厅功能：OrbitControls 自由环绕、镜头预设、换车漆/轮毂、开车灯、白天/夜晚
 *
 * 模型："Lexus LC 500 WALD Sports Line | www.vecarz.com"（Sketchfab，vecarz），CC BY-NC 4.0，
 * 见 scripts/lexus-lc500/README.md。原模型所有材质都是同一组默认参数（metalness 0 / roughness 0.45），
 * 这里在运行时按材质名逐个调成车漆、镀铬、玻璃、轮胎等（见 MATERIAL_TUNING）。
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { PAINTS, RIMS, INTERIORS, DEFAULT_PAINT, DEFAULT_INTERIOR, DEFAULT_RIM, viewDistanceFactor, detachDashBitsFromDoors } from "./carScene";
import { createPostFX } from "./showroomPostFX";

// 烘焙版（宽屏用）：同一台车，多了一套光照贴图 UV（TEXCOORD_1），Draco + WebP 压缩。
// 光照贴图（每个通道一张灰度图）：sky = 天空可见度（带反弹的 AO），key = 顶灯（带阴影），head = 车灯在地面的光斑（只有地面有）。
// 关门、开门各一套。值按 sqrt 存，shader 里平方还原。生成脚本在 Kero-Bridge 的 scripts/013（bake.py / compose.py）。文件夹名带版本号
const BAKED = "/static/showroom-baked/v1";
const MODEL_URL = `${BAKED}/lexus-lc500-lm.glb`;
const DRACO_PATH = "/draco-r172/";
const LIGHTMAP_GROUPS = ["ext", "int", "wheels", "floor"];
const LIGHTMAP_GROUPS_OPEN = ["ext", "int", "floor"]; // 轮子离车门远，开门不用换
// 地面烘焙的范围（模型坐标，米）：以车为中心往车头方向偏 1.5 m 的 9 m 正方形（见 bake.py）
const FLOOR_BAKE = { size: 9, forward: 1.5 };
// 影棚环境贴图：在 UE 的过场关卡（L_ShowroomIntro）里从车的位置拍的 2K equirect，结束状态的灯光（红环关）。
// 车漆 / 玻璃的反射和过场视频里的 UE 画面是同一套灯，所以视频交接到画布时车不会"变样"。文件名带版本号
const ENV_URL = "/static/showroom-studio-v1-2k.hdr";

// 构图（原示例：car scale 1.6, position [-0.5, -0.18, 0], rotation π/5）。
// 模型单位是米，车长 4.88 m；缩放后和之前的 911 差不多大。车头朝模型的 +Z。
const CAR_SCALE = 1.58;
const CAR_POSITION = new THREE.Vector3(-0.5, -0.18, 0);
const CAR_BASE_YAW = Math.PI / 5;
const GROUND_Y = -1.16;
const CAMERA_FOV = 30;

// ---------------------------------------------------------------------------
// 资源：模型只加载一次（多次打开 Showroom 时复用，每次克隆一套材质）
// ---------------------------------------------------------------------------
let assetsPromise = null;
const loadLightmap = (name) =>
  new THREE.TextureLoader().loadAsync(`${BAKED}/${name}.webp`).then((texture) => {
    texture.flipY = false; // glTF 的 UV 约定
    texture.channel = 1; // 用第二套 UV
    texture.colorSpace = THREE.NoColorSpace;
    texture.format = THREE.RedFormat; // 灰度图，只占一个通道的显存
    // 不用 mipmap：UV 小块之间只隔两个像素，缩小采样会把隔壁小块的明暗混进来
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    return texture;
  });
/** 一组光照贴图：{ sky, key }，地面多一张 head */
const loadLightmapSet = (group, suffix = "") =>
  Promise.all([
    loadLightmap(`lm-${group}-sky${suffix}`),
    loadLightmap(`lm-${group}-key${suffix}`),
    group === "floor" && !suffix ? loadLightmap("lm-floor-head") : null,
  ]).then(([sky, key, head]) => ({ sky, key, head }));

function loadCarAssets(onProgress) {
  if (assetsPromise) return assetsPromise;
  const draco = new DRACOLoader().setDecoderPath(DRACO_PATH);
  const gltfLoader = new GLTFLoader().setDRACOLoader(draco);
  // 环境贴图加载失败不算错：退回到用代码搭的灯箱环境（见 createLightformers）
  const envPromise = new RGBELoader()
    .setDataType(THREE.HalfFloatType)
    .loadAsync(ENV_URL)
    .then((texture) => {
      texture.mapping = THREE.EquirectangularReflectionMapping;
      return texture;
    })
    .catch(() => null);
  assetsPromise = Promise.all([
    gltfLoader.loadAsync(MODEL_URL, (event) => {
      if (event.total) onProgress?.(event.loaded / event.total);
    }),
    envPromise,
    Promise.all(LIGHTMAP_GROUPS.map((group) => loadLightmapSet(group))),
  ])
    .then(([gltf, envMap, maps]) => {
      draco.dispose();
      const lightmaps = Object.fromEntries(LIGHTMAP_GROUPS.map((group, i) => [group, maps[i]]));
      return { gltf, envMap, lightmaps };
    })
    .catch((error) => {
      assetsPromise = null; // 允许重试
      throw error;
    });
  return assetsPromise;
}

// ---------------------------------------------------------------------------
// 光照贴图：挂在 aoMap 上（three 会给第二套 UV 的 varying），把 aomap 这段 shader 换成自己的
// ---------------------------------------------------------------------------
const LIGHTMAP_PARS = /* glsl */ `
uniform sampler2D uLmKey;
uniform sampler2D uLmSkyOpen;
uniform sampler2D uLmKeyOpen;
uniform sampler2D uLmHead;
uniform float uDoor;
uniform vec3 uKey;
uniform vec3 uHead;
uniform float uFloorKey;
float lmRead( sampler2D map, vec2 uv ) {
  float v = texture2D( map, uv ).r;
  return v * v;
}
`;
const LIGHTMAP_FRAGMENT = /* glsl */ `
#ifdef USE_AOMAP
  float lmSky = mix( lmRead( aoMap, vAoMapUv ), lmRead( uLmSkyOpen, vAoMapUv ), uDoor );
  float lmKey = mix( lmRead( uLmKey, vAoMapUv ), lmRead( uLmKeyOpen, vAoMapUv ), uDoor );
  float ambientOcclusion = ( lmSky - 1.0 ) * aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  vec3 lmDirect = uKey * lmKey;
  #ifdef LM_HEAD
    // 地面：顶灯的光池调亮（uFloorKey），再加上车灯的光斑
    lmDirect = lmDirect * uFloorKey + uHead * lmRead( uLmHead, vAoMapUv );
  #endif
  reflectedLight.indirectDiffuse += lmDirect * BRDF_Lambert( material.diffuseColor );
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
#endif
`;

/**
 * 全场景共用的一组 uniform：uDoor 0→1 时从"关门"贴图过渡到"开门"贴图；uKey 是顶灯颜色 × 强度；uHead 是车灯地面光斑。
 * "开门"贴图晚一点才加载，到之前先指向关门那张
 */
function createLightmapRig(lightmaps) {
  const shared = { uDoor: { value: 0 }, uKey: { value: new THREE.Color(1.5, 1.5, 1.5) }, uHead: { value: new THREE.Color(0, 0, 0) }, uFloorKey: { value: 8 } };
  // 每组贴图各自的 uniform；"开门"那套到货之前先指向关门的
  const maps = Object.fromEntries(
    Object.entries(lightmaps).map(([group, set]) => [
      group,
      { uLmKey: { value: set.key }, uLmSkyOpen: { value: set.sky }, uLmKeyOpen: { value: set.key }, uLmHead: { value: set.head ?? set.key } },
    ])
  );
  return {
    shared,
    setOpenMaps(group, set) {
      maps[group].uLmSkyOpen.value = set.sky;
      maps[group].uLmKeyOpen.value = set.key;
    },
    /** group = ext | int | wheels | floor；before = 这个材质原来的 onBeforeCompile（车漆的背面变深） */
    apply(material, group, { head = false, before = null, key = "" } = {}) {
      material.aoMap = lightmaps[group].sky;
      material.aoMapIntensity = 1;
      material.onBeforeCompile = (shader) => {
        before?.(shader);
        Object.assign(shader.uniforms, maps[group], shared);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <aomap_pars_fragment>", `#include <aomap_pars_fragment>\n${LIGHTMAP_PARS}${head ? "#define LM_HEAD\n" : ""}`)
          .replace("#include <aomap_fragment>", LIGHTMAP_FRAGMENT);
      };
      material.customProgramCacheKey = () => `lm:${group}:${head ? 1 : 0}:${key}`;
    },
  };
}

// ---------------------------------------------------------------------------
// 材质：按原模型的材质名分组调参
// ---------------------------------------------------------------------------
const GROUPS = {
  paint: ["CSR2_CarPaint"],
  gloss: ["Black", "EXT_BODYBLACK_1", "Lights_Black", "Hood", "CSR2_Base"],
  carbon: ["CSR2_Carbon1", "CSR2_OEM_Carbon1_100"],
  chrome: ["Chrome", "EXT_chrome", "steer_chrome", "Mirror"],
  rim: ["Rim_1", "Rim_2", "Rim_black"],
  tyre: ["AC_TREAD", "AC_TIRESIDE"],
  caliper: ["lexus_caliper"],
  rotor: ["ROTOR"],
  lamp: ["CSR2_Light"],
  tail: ["taillight", "light_glass_red"],
  window: ["Window"],
  lampGlass: ["GlassClear"],
  innerGlass: ["Int_glass"],
  redGlass: ["GlassRed"],
  amberGlass: ["GlassAmber"],
  grille: ["CSR2_Grille1", "CSR2_Grille5", "CSR2_Grille6", "CSR2_Grille7", "CSR2_Grille8", "CSR2_Grille9"],
  plate: ["Material #13"],
  cap: ["Material #49"], // 轮毂中心盖（JK 标）
  leather: ["Leather", "Leather_2"],
};
const GROUP_OF = new Map(Object.entries(GROUPS).flatMap(([group, names]) => names.map((n) => [n, group])));

const GLASS_ORDER = { innerGlass: 2, window: 3 }; // 车灯光锥是 10 / 11
const PHYSICAL_GROUPS = new Set(["paint", "gloss", "carbon", "window", "lampGlass", "innerGlass", "redGlass", "amberGlass"]);

/** 把 glTF 里的 MeshStandardMaterial 换成 MeshPhysicalMaterial（要 clearcoat / 玻璃效果的组） */
function toPhysical(material) {
  const m = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(m, material);
  m.name = material.name;
  return m;
}

/**
 * 车身外板是双面材质，开门后能看到门板背面（原模型的门内饰只盖住中间一块）。
 * 背面改成深色内衬色，不显示车漆颜色
 */
function darkBackFaces(m) {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "vec4 diffuseColor = vec4( diffuse, opacity );",
      "vec4 diffuseColor = vec4( gl_FrontFacing ? diffuse : vec3( 0.025 ), opacity );"
    );
  };
  m.customProgramCacheKey = () => "dark-back-faces";
}

// 下面的 envMapIntensity 是对着 UE 过场的结束帧调的（同一张影棚 HDRI，见 ENV_URL）
function tuneMaterial(m, group) {
  m.envMapIntensity = 1;
  // 原模型几乎每个材质都挂了一张 32×32 的"平"法线贴图，没有作用，去掉省一次采样
  if (m.normalMap && m.normalMap.image?.width <= 32) m.normalMap = null;
  switch (group) {
    case "paint":
      Object.assign(m, { metalness: 0.15, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.3 });
      darkBackFaces(m);
      break;
    case "gloss":
      Object.assign(m, { metalness: 0.2, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.5 });
      break;
    case "carbon":
      Object.assign(m, { metalness: 0.3, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1 });
      break;
    case "chrome":
      Object.assign(m, { metalness: 1, roughness: 0.08, envMapIntensity: 0.9 });
      break;
    case "rim":
      Object.assign(m, { metalness: 0.75, roughness: 0.32, envMapIntensity: 0.8 });
      break;
    case "tyre":
      Object.assign(m, { metalness: 0, roughness: 0.85, envMapIntensity: 1 });
      break;
    case "caliper":
      Object.assign(m, { metalness: 0.2, roughness: 0.35, envMapIntensity: 0.5 });
      break;
    case "rotor":
      Object.assign(m, { metalness: 0.9, roughness: 0.45 });
      break;
    case "lamp":
    case "lampRear":
      Object.assign(m, { metalness: 0.7, roughness: 0.18, envMapIntensity: 0.3 });
      break;
    case "tail":
      Object.assign(m, { metalness: 0.2, roughness: 0.2, envMapIntensity: 1 });
      break;
    case "window":
      // 深色玻璃（和 UE 过场一致，基本看不到车里）。原贴图自带的 alpha 会让玻璃更透，这里不用贴图
      Object.assign(m, { map: null, color: new THREE.Color("#050506"), metalness: 0, roughness: 0.02, transparent: true, opacity: 0.8, envMapIntensity: 1.5, depthWrite: false });
      break;
    case "innerGlass":
      Object.assign(m, { color: new THREE.Color("#0b0c0e"), metalness: 0, roughness: 0.02, transparent: true, opacity: 0.18, envMapIntensity: 1, depthWrite: false });
      break;
    case "lampGlass":
      Object.assign(m, { color: new THREE.Color("#ffffff"), metalness: 0, roughness: 0, transparent: true, opacity: 0.12, envMapIntensity: 1, depthWrite: false });
      break;
    case "redGlass":
      Object.assign(m, { color: new THREE.Color("#c8101a"), metalness: 0, roughness: 0.05, transparent: true, opacity: 0.75, envMapIntensity: 1, depthWrite: false });
      break;
    case "amberGlass":
      Object.assign(m, { color: new THREE.Color("#ff9a1e"), metalness: 0, roughness: 0.05, transparent: true, opacity: 0.55, envMapIntensity: 1, depthWrite: false });
      break;
    case "grille":
      Object.assign(m, { metalness: 0.4, roughness: 0.35, envMapIntensity: 0.6 });
      break;
    case "leather":
      Object.assign(m, { metalness: 0, roughness: 0.55, envMapIntensity: 1 });
      break;
    case "cap":
      Object.assign(m, { metalness: 0.5, roughness: 0.25, envMapIntensity: 1, normalMap: null });
      if (m.map) m.map.anisotropy = 8;
      break;
    case "plate":
      Object.assign(m, { metalness: 0.1, roughness: 0.4, envMapIntensity: 0.6 });
      if (m.map) m.map.anisotropy = 8;
      break;
    default:
      // 内饰等：保持贴图，偏哑光
      Object.assign(m, { metalness: 0, roughness: 0.6, envMapIntensity: 1 });
  }
  m.needsUpdate = true;
}

/**
 * 把网格的三角形按车头/车尾（模型 +Z 是车头）分成两个 group：0 = 车头，1 = 车尾。
 * 几何体是共享缓存，只处理一次。返回 "front" / "rear"（整块都在一边）或 "both"。
 */
function splitFrontRear(mesh) {
  const geometry = mesh.geometry;
  if (geometry.userData.frontRear) return geometry.userData.frontRear;
  const position = geometry.attributes.position;
  const index = geometry.index;
  const v = new THREE.Vector3();
  const zs = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) zs[i] = v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).z;

  let result = "both";
  if (index) {
    const src = index.array;
    const front = [];
    const rear = [];
    for (let t = 0; t < src.length; t += 3) {
      const a = src[t], b = src[t + 1], c = src[t + 2];
      (zs[a] + zs[b] + zs[c] >= 0 ? front : rear).push(a, b, c);
    }
    if (!rear.length) result = "front";
    else if (!front.length) result = "rear";
    else {
      const out = new src.constructor(src.length);
      out.set(front, 0);
      out.set(rear, front.length);
      geometry.setIndex(new THREE.BufferAttribute(out, 1));
      geometry.clearGroups();
      geometry.addGroup(0, front.length, 0);
      geometry.addGroup(front.length, rear.length, 1);
    }
  }
  geometry.userData.frontRear = result;
  return result;
}

/**
 * 车门：两扇门在模型里是独立零件（门板、车窗、后视镜、门内饰…），节点名以 L_Door / R_door / Door 开头，
 * 左右按位置分（模型 +X 是左边）。每边建一个铰链节点放在门的前上缘，把零件挂上去，开门就是绕 Y 轴转。
 */
// r_Door001 名字像车门零件，其实是安全带上的纽扣（挂在 B 柱旁边），不跟门走
const DOOR_PART = /^(L_Door|R_door|Door)/;
const DOOR_OPEN_ANGLE = THREE.MathUtils.degToRad(62);

function rigDoors(car) {
  detachDashBitsFromDoors(car); // 仪表台端头被切进门内饰的碎片留在车身上（见 carScene.js）
  car.updateMatrixWorld(true);
  const parts = { left: [], right: [] };
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  car.traverse((node) => {
    if (!node.isMesh || !DOOR_PART.test(node.name)) return;
    box.setFromObject(node).getCenter(center);
    parts[center.x >= 0 ? "left" : "right"].push(node);
  });

  const hinges = {};
  for (const side of ["left", "right"]) {
    if (!parts[side].length) continue;
    const doorBox = new THREE.Box3();
    parts[side].forEach((node) => doorBox.expandByObject(node));
    const sign = side === "left" ? 1 : -1;
    const hinge = new THREE.Object3D();
    hinge.name = `DoorHinge_${side}`;
    // 铰链在门的最前缘、靠外侧
    const outer = sign > 0 ? doorBox.max.x : doorBox.min.x;
    hinge.position.set(outer - sign * 0.17, 0, doorBox.max.z - 0.04);
    car.add(hinge);
    hinge.updateMatrixWorld(true);
    parts[side].forEach((node) => hinge.attach(node));
    hinges[side] = { hinge, sign };
  }
  return hinges;
}

/**
 * 把皮面贴图转成"只有明暗"的灰度图：亮度归一化到 0~1（95% 分位数当作白），这样乘上浅色也不会发暗。
 * 每张原贴图只算一次
 */
function luminanceTexture(texture) {
  if (texture.userData.luminance) return texture.userData.luminance;
  const image = texture.image;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  const lum = new Float32Array(px.length / 4);
  for (let i = 0; i < lum.length; i++) lum[i] = 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
  const sorted = Float32Array.from(lum).sort();
  const white = Math.max(sorted[Math.floor(sorted.length * 0.95)], 1);
  for (let i = 0; i < lum.length; i++) {
    const v = Math.min(255, (lum[i] / white) * 235);
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
  }
  ctx.putImageData(data, 0, 0);
  const out = new THREE.CanvasTexture(canvas);
  out.flipY = texture.flipY;
  out.colorSpace = texture.colorSpace;
  out.wrapS = texture.wrapS;
  out.wrapT = texture.wrapT;
  out.anisotropy = 4;
  texture.userData.luminance = out;
  return out;
}

/**
 * 前轮转向：轮胎、三层轮毂、中心盖、刹车盘、卡钳挂到车轮中心的转向节点上，绕 Y 轴转。
 * 车头朝 +Z、左边是 +X，所以正角度是往左打
 */
const STEER_GROUPS = new Set(["rim", "tyre", "cap", "rotor", "caliper"]);
function rigSteering(car) {
  car.updateMatrixWorld(true);
  const parts = { left: [], right: [] };
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  car.traverse((node) => {
    if (!node.isMesh) return;
    const group = GROUP_OF.get([].concat(node.material)[0].name);
    if (!STEER_GROUPS.has(group)) return;
    box.setFromObject(node).getCenter(center);
    if (center.z > 0.9 && Math.abs(center.x) > 0.5) parts[center.x >= 0 ? "left" : "right"].push(node);
  });
  const knuckles = {};
  for (const side of ["left", "right"]) {
    if (!parts[side].length) continue;
    const wheelBox = new THREE.Box3();
    parts[side].forEach((node) => wheelBox.expandByObject(node));
    const c = wheelBox.getCenter(new THREE.Vector3());
    const knuckle = new THREE.Object3D();
    knuckle.name = `Steer_${side}`;
    knuckle.position.set(c.x, 0, c.z);
    car.add(knuckle);
    knuckle.updateMatrixWorld(true);
    parts[side].forEach((node) => knuckle.attach(node));
    knuckles[side] = knuckle;
  }
  return knuckles;
}

// 和 bake.py 的分组一致：哪张光照贴图由网格决定（同一个材质可能既用在车外又用在门内饰上）
const NO_LIGHTMAP = new Set(["Window", "GlassClear", "Int_glass", "GlassRed", "GlassAmber", "light_glass_red", "Hud", "RPM_Needle", "CSR2_Engine", "CSR2_EngineA"]);
const LM_WHEEL = new Set(["Rim_1", "Rim_2", "Rim_black", "AC_TREAD", "AC_TIRESIDE", "lexus_caliper", "ROTOR", "Material #49"]);
const LM_INTERIOR = new Set(["Leather", "Leather_2", "carpet", "Int_matel", "CSR2_Interior", "CSR2_InteriorA", "CSR2_InteriorTilling", "steer_chrome", "Material #8", "Material #12", "Material #44", "Material #25", "CSR2_Coloured"]);
function lightmapOf(node, materialName) {
  if (NO_LIGHTMAP.has(materialName) || !node.geometry.attributes.uv1) return null;
  if (LM_WHEEL.has(materialName)) return "wheels";
  if (LM_INTERIOR.has(materialName) || /^Door_[LR]_/.test(node.name)) return "int";
  return "ext";
}

/** 克隆模型并调材质 */
function buildCar({ gltf }, rig) {
  const car = gltf.scene.clone(true);
  car.updateMatrixWorld(true);
  const cloned = new Map();
  const byGroup = new Map();

  car.traverse((node) => {
    if (!node.isMesh) return;
    const lm = lightmapOf(node, node.material.name);

    // 车灯材质前后共用一个，有的网格（Kit1_Light）甚至把车头灯和尾灯放在一起。
    // 开灯时前面是白光、后面是红光，所以按三角形位置拆成两组，各用一份材质
    if (GROUP_OF.get(node.material.name) === "lamp") {
      const split = splitFrontRear(node);
      const front = cloneFor(node.material, "lamp:front", "lamp", lm);
      const rear = cloneFor(node.material, "lamp:rear", "lampRear", lm);
      node.material = split === "front" ? front : split === "rear" ? rear : [front, rear];
      return;
    }
    node.material = cloneFor(node.material, `${node.material.name}|${lm}`, GROUP_OF.get(node.material.name) ?? "other", lm);
    // 内饰有不少带 alpha 贴图的"透明"材质；车窗必须排在它们后面画，深色玻璃才盖得住车里
    const glass = GLASS_ORDER[GROUP_OF.get(node.material.name)];
    if (glass) node.renderOrder = glass;
  });

  function cloneFor(source, key, group, lm) {
    if (!cloned.has(key)) {
      const m = PHYSICAL_GROUPS.has(group) ? toPhysical(source) : source.clone();
      tuneMaterial(m, group);
      if (source.name === "CSR2_Engine" || source.name === "CSR2_EngineA") m.envMapIntensity = 0.15; // 机舱里没有光照贴图，压暗
      if (lm) rig.apply(m, lm, { before: group === "paint" ? m.onBeforeCompile : null, key: group === "paint" ? "paint" : "" });
      if (!byGroup.has(group)) byGroup.set(group, []);
      byGroup.get(group).push(m);
      cloned.set(key, m);
    }
    return cloned.get(key);
  }

  const each = (group, fn) => (byGroup.get(group) ?? []).forEach(fn);
  const doors = rigDoors(car);
  const knuckles = rigSteering(car);
  const lamps = { lights: false, brake: false };

  const applyLamps = () => {
    const { lights, brake } = lamps;
    const rearOn = lights || brake;
    const rearBoost = brake ? 1.8 : 1; // 刹车比尾灯更亮
    // 灯罩贴图在灯珠位置是暗的，用贴图做发光会看不出来，所以直接整块发光
    each("lamp", (m) => {
      m.emissive.set(lights ? "#e8f0ff" : "#000000");
      m.emissiveIntensity = lights ? 3 : 1;
    });
    each("lampRear", (m) => {
      m.emissive.set(rearOn ? "#ff1a1a" : "#000000");
      m.emissiveIntensity = rearOn ? 1.4 * rearBoost : 1;
    });
    each("tail", (m) => {
      if (m.emissiveMap !== m.map) {
        m.emissiveMap = m.map;
        m.needsUpdate = true;
      }
      m.emissive.set(rearOn ? "#ff2a2a" : "#000000");
      m.emissiveIntensity = rearOn ? 2.5 * rearBoost : 1;
    });
    each("redGlass", (m) => {
      m.emissive.set(rearOn ? "#ff1010" : "#000000");
      m.emissiveIntensity = rearOn ? 1.2 * rearBoost : 1;
    });
    each("lampGlass", (m) => {
      m.opacity = lights ? 0.22 : 0.12;
    });
  };

  return {
    car,
    setPaint(key) {
      const p = PAINTS[key] ?? PAINTS[DEFAULT_PAINT];
      each("paint", (m) => {
        m.color.set(p.paint);
        m.metalness = p.metalness;
        m.roughness = p.roughness;
      });
    },
    setRim(key) {
      const r = RIMS[key] ?? RIMS[DEFAULT_RIM];
      each("rim", (m) => {
        // 原贴图是深色的；换浅色轮毂时去掉贴图里的底色，只保留明暗
        if (m.userData.map === undefined) m.userData.map = m.map;
        m.map = r.bright ? null : m.userData.map;
        m.color.set(r.bright ? r.swatch : r.color);
        m.metalness = r.metalness;
        m.roughness = r.roughness;
        m.needsUpdate = true;
      });
    },
    setLights(on) {
      lamps.lights = on;
      applyLamps();
    },
    setBrake(on) {
      lamps.brake = on;
      applyLamps();
    },
    /** 前轮转角（弧度），正数往左。带一点阿克曼：内侧轮转得多一点 */
    setSteer(angle) {
      if (knuckles.left) knuckles.left.rotation.y = angle * (angle > 0 ? 1.1 : 0.9);
      if (knuckles.right) knuckles.right.rotation.y = angle * (angle > 0 ? 0.9 : 1.1);
    },
    setInterior(key) {
      const option = INTERIORS[key] ?? INTERIORS[DEFAULT_INTERIOR];
      each("leather", (m) => {
        if (m.userData.map === undefined) m.userData.map = m.map;
        const original = m.userData.map;
        m.map = option.color && original ? luminanceTexture(original) : original;
        m.color.set(option.color ?? "#ffffff");
        m.needsUpdate = true;
      });
    },
    /** 环境贴图直接挂到每个材质上：three r163 起 envMapIntensity 只对材质自己的 envMap 生效，对 scene.environment 无效 */
    setEnvMap(texture) {
      new Set(cloned.values()).forEach((m) => {
        m.envMap = texture;
      });
    },
    /** 0 = 关，1 = 全开 */
    setDoorOpen(t) {
      for (const { hinge, sign } of Object.values(doors)) hinge.rotation.y = -sign * DOOR_OPEN_ANGLE * t;
    },
    dispose() {
      // 几何体和贴图是共享缓存，不在这里释放；只释放克隆出来的材质
      new Set(cloned.values()).forEach((m) => m.dispose());
    },
  };
}

// 环境背景色：原示例是 #444 + 蓝色渐变（偏紫），这里改成中性灰
const NIGHT_BG = { base: "#3d3d40", a: "#8e8e94", b: "#0d0d0f" };
const DAY_BG = { base: "#dcdcdc", a: "#ffffff", b: "#9a9a9a" };

// ---------------------------------------------------------------------------
// 实时环境贴图里的"灯"（对应原示例的 <Lightformers />）
// ---------------------------------------------------------------------------
function createLightformers() {
  const envScene = new THREE.Scene();
  const geometries = {
    rect: new THREE.PlaneGeometry(1, 1),
    circle: new THREE.CircleGeometry(0.5, 64),
    ring: new THREE.RingGeometry(0.25, 0.5, 64),
  };

  const lightformer = ({ form = "rect", color = "white", intensity = 1, position, rotation = [0, 0, 0], scale = 1 }) => {
    const mesh = new THREE.Mesh(
      geometries[form],
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide, toneMapped: false })
    );
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    if (Array.isArray(scale)) mesh.scale.set(...scale);
    else mesh.scale.setScalar(scale);
    return mesh;
  };

  envScene.add(lightformer({ intensity: 0.75, rotation: [Math.PI / 2, 0, 0], position: [0, 5, -9], scale: [10, 10, 1] }));

  const stripsHolder = new THREE.Group();
  stripsHolder.rotation.y = 0.5;
  const strips = new THREE.Group();
  [2, 0, 2, 0, 2, 0, 2, 0].forEach((x, i) => {
    strips.add(lightformer({ form: "circle", intensity: 2, rotation: [Math.PI / 2, 0, 0], position: [x, 4, i * 4], scale: [3, 1, 1] }));
  });
  stripsHolder.add(strips);
  envScene.add(stripsHolder);

  envScene.add(lightformer({ intensity: 4, rotation: [0, Math.PI / 2, 0], position: [-5, 1, -1], scale: [20, 0.1, 1] }));
  envScene.add(lightformer({ rotation: [0, Math.PI / 2, 0], position: [-5, -1, -1], scale: [20, 0.5, 1] }));
  envScene.add(lightformer({ rotation: [0, -Math.PI / 2, 0], position: [10, 1, 0], scale: [20, 1, 1] }));

  const floatGroup = new THREE.Group();
  const red = lightformer({ form: "ring", color: "red", intensity: 0.2, scale: 10, position: [-15, 4, -18] }); // 白车上原来的强度像一块红斑
  red.lookAt(0, 0, 0);
  floatGroup.add(red);
  envScene.add(floatGroup);

  // 背景球：底色 + 从 (100,100,100) 方向的深度渐变（对应原示例 lamina 的 LayerMaterial）
  const backgroundUniforms = {
    uBase: { value: new THREE.Color(NIGHT_BG.base) },
    uColorA: { value: new THREE.Color(NIGHT_BG.a) },
    uColorB: { value: new THREE.Color(NIGHT_BG.b) },
    uOrigin: { value: new THREE.Vector3(100, 100, 100) },
    uFar: { value: 300 },
  };
  const background = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 64),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: backgroundUniforms,
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform vec3 uBase; uniform vec3 uColorA; uniform vec3 uColorB; uniform vec3 uOrigin; uniform float uFar;
        varying vec3 vWorld;
        void main() {
          float d = clamp(distance(vWorld, uOrigin) / uFar, 0.0, 1.0);
          gl_FragColor = vec4(mix(uBase, mix(uColorA, uColorB, d), 0.5), 1.0);
        }
      `,
    })
  );
  background.scale.setScalar(100);
  envScene.add(background);

  const setDay = (day) => {
    const bg = day ? DAY_BG : NIGHT_BG;
    backgroundUniforms.uBase.value.set(bg.base);
    backgroundUniforms.uColorA.value.set(bg.a);
    backgroundUniforms.uColorB.value.set(bg.b);
  };

  const dispose = () => {
    Object.values(geometries).forEach((g) => g.dispose());
    background.geometry.dispose();
    envScene.traverse((o) => o.isMesh && o.material.dispose());
  };

  return { envScene, setDay, dispose };
}

const FLOOR_NIGHT = "#36363c";

/** Showroom 地面：大圆盘，边缘淡出到背景里；接触阴影、顶灯的光和影、车灯光斑都来自烘焙贴图 */
function createFloor() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "#fff");
  gradient.addColorStop(0.45, "#fff");
  gradient.addColorStop(1, "#000");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const alphaMap = new THREE.CanvasTexture(canvas);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(16, 96).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: FLOOR_NIGHT, roughness: 0.42, metalness: 0.25, envMapIntensity: 0.65, transparent: true, alphaMap, depthWrite: false })
  );
  floor.position.y = GROUND_Y - 0.002;
  floor.renderOrder = 0;

  return {
    floor,
    /** 车放好之后调用：按车的位置给地面算第二套 UV，挂上烘焙贴图 */
    bake(car, rig) {
      floor.updateMatrixWorld(true);
      car.updateMatrixWorld(true);
      const box = new THREE.Box3();
      const inverse = car.matrixWorld.clone().invert();
      // 车在自己坐标系里的包围盒中心（bake.py 也是按它定的地面范围）
      const local = new THREE.Box3();
      const corner = new THREE.Vector3();
      car.traverse((node) => {
        if (!node.isMesh) return;
        node.geometry.computeBoundingBox();
        box.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld).applyMatrix4(inverse);
        local.union(box);
      });
      const cx = (local.min.x + local.max.x) / 2;
      const cz = (local.min.z + local.max.z) / 2 + FLOOR_BAKE.forward;
      const half = FLOOR_BAKE.size / 2;
      const position = floor.geometry.attributes.position;
      const uv1 = new Float32Array(position.count * 2);
      for (let i = 0; i < position.count; i++) {
        corner.fromBufferAttribute(position, i).applyMatrix4(floor.matrixWorld).applyMatrix4(inverse);
        uv1[i * 2] = (corner.x - (cx - half)) / FLOOR_BAKE.size;
        uv1[i * 2 + 1] = 1 - (cz + half - corner.z) / FLOOR_BAKE.size;
      }
      floor.geometry.setAttribute("uv1", new THREE.BufferAttribute(uv1, 2));
      rig.apply(floor.material, "floor", { head: true });
      floor.material.needsUpdate = true;
    },
    setDay(day) {
      floor.material.color.set(day ? "#d6d6d6" : FLOOR_NIGHT);
      floor.material.roughness = day ? 0.6 : 0.42;
      floor.material.metalness = day ? 0.05 : 0.25;
    },
    dispose() {
      floor.geometry.dispose();
      floor.material.dispose();
      alphaMap.dispose();
    },
  };
}

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{
 *   onReady?: () => void,
 *   onProgress?: (p: number) => void,
 *   onError?: (e: unknown) => void,
 *   onUserInteract?: () => void,
 * }} options
 */
export function createCarScene(canvas, { onReady, onProgress, onError, onUserInteract, ...options } = {}) {
  let disposed = false;
  let autoRotate = false; // 默认不自动旋转（Showroom 右下角可以打开）
  const container = canvas.parentElement;

  const getSizes = () => {
    const rect = container.getBoundingClientRect();
    return { width: rect.width, height: rect.height, pixelRatio: Math.min(window.devicePixelRatio, 2) };
  };
  let sizes = getSizes();

  // 透明画布：背景色和水印标题由页面（CSS）负责，车压在水印上面
  // 抗锯齿在后处理里做（HDR 多重采样），画布本身不用开
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(sizes.pixelRatio);
  renderer.setSize(sizes.width, sizes.height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (options.toneMapping === "agx") renderer.toneMapping = THREE.AgXToneMapping;
  const post = createPostFX(renderer, sizes, { bloom: options.bloom !== false });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, sizes.width / sizes.height, 0.05, 300);

  // ---- 灯光：只有环境光是实时的。顶灯（原来带阴影的聚光灯）烘焙在光照贴图的 G 通道里，强度由 uKey 控制；
  // 车身的反射和大部分漫反射来自影棚 HDRI，再乘上烘焙的 AO ----
  const LIGHTS = { night: { spot: 1.5, ambient: 0.8 }, day: { spot: 1.5, ambient: 0.8 * Math.PI } };
  const ambient = new THREE.AmbientLight(0xffffff, LIGHTS.night.ambient);
  scene.add(ambient);

  // ---- 环境贴图 ----
  // 夜晚：UE 影棚的 HDRI（和模型一起加载，见 loadCarAssets），经 PMREM 预过滤。
  // 白天 / HDRI 还没到或加载失败：用代码搭的灯箱环境（只在切换时渲染一次，不再每帧刷新）
  const lightformers = createLightformers();
  const cubeTarget = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
  const cubeCamera = new THREE.CubeCamera(1, 1000, cubeTarget);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let boxTarget = null;
  let studioTarget = null;
  let dayMode = false;
  let applyEnvMap = () => {}; // 地面和车建好之后才有东西可挂
  const refreshEnvironment = () => {
    let target = studioTarget;
    if (dayMode || !target) {
      cubeCamera.update(renderer, lightformers.envScene);
      boxTarget = pmrem.fromCubemap(cubeTarget.texture, boxTarget);
      target = boxTarget;
    }
    scene.environment = target.texture;
    applyEnvMap();
  };
  refreshEnvironment();
  const useStudioEnvironment = (envMap) => {
    if (!envMap) return;
    studioTarget = pmrem.fromEquirectangular(envMap);
    refreshEnvironment();
  };

  const floor = createFloor();
  scene.add(floor.floor);

  // ---- 车 ----
  const pivot = new THREE.Group();
  pivot.position.copy(CAR_POSITION);
  pivot.rotation.y = CAR_BASE_YAW;
  scene.add(pivot);

  let carHandle = null;
  applyEnvMap = () => {
    floor.floor.material.envMap = scene.environment;
    carHandle?.setEnvMap(scene.environment);
  };
  applyEnvMap();
  let rig = null; // 光照贴图的共用 uniform（见 createLightmapRig）
  // 地面光池的亮度。过场视频的最后一帧是原来 Showroom 的样子（地面很暗，= 1），所以有过场时从 1 开始，
  // 交接完再慢慢亮到 FLOOR_KEY（像影棚的灯慢慢推上来），交接那一下看不出变化
  // 白天地面是浅色的，不用再提亮
  const FLOOR_KEY = { night: 8, day: 1.3 };
  let introHold = !!options.intro;
  const floorKeyGoal = () => (introHold ? 1 : dayMode ? FLOOR_KEY.day : FLOOR_KEY.night);
  let floorKey = introHold ? 1 : FLOOR_KEY.night;
  let views = null; // showroom 镜头预设（加载后根据车的尺寸计算）
  let pendingView = "overview";
  const pending = { paint: DEFAULT_PAINT, rim: DEFAULT_RIM, interior: DEFAULT_INTERIOR, lights: false };
  let doorGoal = 0;
  let doorT = 0;
  // 键盘驾驶：A/D 打方向（松手回正），S 刹车（刹车灯 + 车头微沉）
  const MAX_STEER = THREE.MathUtils.degToRad(30);
  let steerInput = 0;
  let steer = 0;
  let brakeOn = false;
  let pitch = 0;
  // 车灯照在地面的光斑（烘焙贴图的 B 通道）
  const HEAD_COLOR = new THREE.Color("#dfe8ff");
  const applyHead = () => rig?.shared.uHead.value.copy(HEAD_COLOR).multiplyScalar(pending.lights ? (dayMode ? 4 : 14) : 0);

  // =========================================================================
  // OrbitControls + 镜头飞行
  // =========================================================================
  let controls = null;
  let flight = null;
  // Specs 分区：用 viewOffset 把车挪到画面一侧，给参数面板留位置（桌面往左，手机往上）
  let shift = 0;
  let shiftGoal = 0;
  const applyShift = () => {
    if (shift < 0.001) {
      camera.clearViewOffset();
      return;
    }
    const { width, height } = sizes;
    const narrow = width < 768;
    camera.setViewOffset(width, height, narrow ? 0 : width * 0.12 * shift, narrow ? height * 0.16 * shift : 0, width, height);
  };

  const computeViews = () => {
    // 量车的包围盒
    const box = new THREE.Box3();
    carHandle.car.traverse((o) => {
      if (o.isMesh) box.expandByObject(o);
    });
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const H = size.y;
    const L = Math.max(size.x, size.z);

    // 车头方向：模型的 +Z
    const f = new THREE.Vector3(0, 0, 1).transformDirection(carHandle.car.matrixWorld).setY(0).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(up, f).normalize(); // 车的一侧

    const comb = (...parts) => parts.reduce((acc, [dir, k]) => acc.addScaledVector(dir, k), new THREE.Vector3());
    const v = (pos, target) => ({ position: c.clone().add(pos), target: c.clone().add(target) });

    views = {
      overview: v(comb([f, 0.78 * L], [s, 1.18 * L], [up, 0.16 * L]), comb([f, 0.04 * L], [up, -0.1 * H])),
      specs: v(comb([f, 1.3 * L], [s, -1.55 * L], [up, 0.2 * L]), comb([up, -0.08 * H])),
      wheels: v(comb([f, 0.42 * L], [s, 0.62 * L], [up, -0.12 * H]), comb([f, 0.3 * L], [s, 0.18 * L], [up, -0.28 * H])),
      lights: v(comb([f, 1.05 * L], [s, 0.22 * L], [up, 0.02 * L]), comb([f, 0.35 * L], [up, -0.08 * H])),
      rear: v(comb([f, -0.95 * L], [s, 0.45 * L], [up, 0.1 * L]), comb([f, -0.25 * L], [up, -0.1 * H])),
    };
    return { L };
  };

  // 视角距离随画面比例调整：宽屏稍微拉远一点留出两侧 UI，竖屏（手机）拉得更远让整台车放得下
  let carLength = 1;
  const fitPosition = (view) => {
    const aspect = sizes.width / Math.max(sizes.height, 1);
    const k = viewDistanceFactor(aspect);
    const position = view.target.clone().add(view.position.clone().sub(view.target).multiplyScalar(k));
    if (controls) controls.maxDistance = Math.max(2.4 * carLength, position.distanceTo(view.target) * 1.4);
    return position;
  };

  const jumpTo = (name) => {
    const view = views?.[name];
    if (!view || !controls) return;
    camera.position.copy(fitPosition(view));
    controls.target.copy(view.target);
    controls.update();
  };

  const flyTo = (name, duration = 1.4) => {
    pendingView = name;
    shiftGoal = name === "specs" ? 1 : 0;
    const view = views?.[name];
    if (!view || !controls) return;
    flight = {
      start: performance.now(),
      duration: duration * 1000,
      fromPos: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toPos: fitPosition(view),
      toTarget: view.target,
    };
  };

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.maxPolarAngle = Math.PI / 2 - 0.04; // 不钻到地面下面
  controls.autoRotateSpeed = 0.5;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.7;
  controls.addEventListener("start", () => {
    flight = null; // 用户一拖动就取消正在进行的镜头飞行
    onUserInteract?.();
  });
  camera.position.set(6, 1.2, 9);
  controls.target.set(-0.5, -0.4, 0);

  // 第一次把车画出来要编译几十个 shader、上传全部贴图，一口气做完会卡住主线程一秒多，
  // 正在播的过场视频也跟着掉帧。所以先预热：shader 并行编译（不阻塞），贴图每帧只传一点，都好了才开始画。
  // 预热期间整个场景暂停渲染（画布这时还是透明的）；不能只把车藏起来，车灯的光源挂在车上，
  // 藏起来编译出的 shader 少算这几盏灯，显示时又得全部重编
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  let warming = false;
  const openMaps = [];
  const warmUp = async (car, assets) => {
    await nextFrame();
    await post.compile(scene, camera);
    const textures = new Set();
    car.traverse((node) => {
      if (!node.isMesh) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        for (const value of Object.values(material)) if (value?.isTexture && value !== scene.environment) textures.add(value);
      }
    });
    for (const set of Object.values(assets.lightmaps)) for (const texture of Object.values(set)) if (texture) textures.add(texture);
    let frameStart = performance.now();
    for (const texture of textures) {
      if (disposed) return;
      renderer.initTexture(texture);
      if (performance.now() - frameStart > 4) {
        await nextFrame();
        frameStart = performance.now();
      }
    }
    await nextFrame();
  };

  loadCarAssets(onProgress)
    .then(async (assets) => {
      if (disposed) return;
      warming = true;
      useStudioEnvironment(assets.envMap);
      await nextFrame(); // 分几帧做，每一段都短
      if (disposed) return;
      rig = createLightmapRig(assets.lightmaps);
      carHandle = buildCar(assets, rig);
      applyEnvMap();
      carHandle.setPaint(pending.paint);
      carHandle.setRim(pending.rim);
      carHandle.setLights(pending.lights);
      carHandle.setInterior(pending.interior);
      carHandle.car.scale.setScalar(CAR_SCALE);
      // 车底贴地、前后左右居中（在挂到 pivot 之前量，量出来就是 pivot 坐标系里的尺寸）
      carHandle.car.updateMatrixWorld(true);
      const local = new THREE.Box3().setFromObject(carHandle.car);
      carHandle.car.position.set(
        -(local.min.x + local.max.x) / 2,
        GROUND_Y - CAR_POSITION.y - local.min.y,
        -(local.min.z + local.max.z) / 2
      );
      pivot.add(carHandle.car);
      // 车灯光锥在量完包围盒之后再挂上去（不然光锥会算进车的尺寸）
      scene.updateMatrixWorld(true);
      floor.bake(carHandle.car, rig);
      applyHead();
      await nextFrame();
      if (disposed) return;

      scene.updateMatrixWorld(true);
      const { L } = computeViews();
      carLength = L;
      controls.minDistance = 0.32 * L;
      jumpTo(pendingView);
      return warmUp(carHandle.car, assets);
    })
    .then(() => {
      if (disposed || !carHandle) return;
      warming = false;
      onReady?.();
      // "开门"那套光照贴图不急：车显示出来之后再在后台加载，到了就换上（之前开门先用关门那套）
      for (const group of LIGHTMAP_GROUPS_OPEN) {
        loadLightmapSet(group, "-open")
          .then((set) => {
            const textures = [set.sky, set.key];
            if (disposed) return textures.forEach((texture) => texture.dispose());
            openMaps.push(...textures);
            textures.forEach((texture) => renderer.initTexture(texture));
            rig.setOpenMaps(group, set);
          })
          .catch(() => {});
      }
    })
    .catch((error) => onError?.(error));

  // =========================================================================
  // 渲染循环（不在视口内时停止）
  // =========================================================================
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const clock = new THREE.Clock();
  let rafId = null;
  let visible = true;

  const tick = () => {
    rafId = null;
    if (!visible || disposed) return;
    const delta = Math.min(clock.getDelta(), 0.1);

    if (flight) {
      // 按真实时间推进，掉帧时飞行时长也不变
      const t = Math.min((performance.now() - flight.start) / flight.duration, 1);
      const k = easeInOutCubic(t);
      camera.position.lerpVectors(flight.fromPos, flight.toPos, k);
      controls.target.lerpVectors(flight.fromTarget, flight.toTarget, k);
      if (t >= 1) flight = null;
    }
    if (carHandle && doorT !== doorGoal) {
      // 开关门约 1.1 秒，先快后慢；停下后重新烘焙地面阴影
      doorT = doorGoal > doorT ? Math.min(doorT + delta / 1.1, 1) : Math.max(doorT - delta / 1.1, 0);
      carHandle.setDoorOpen(easeInOutCubic(doorT));
      rig.shared.uDoor.value = easeInOutCubic(doorT);
    }
    if (carHandle) {
      // 方向盘：打方向约 0.35 秒到底，回正稍快
      const goal = steerInput * MAX_STEER;
      const rate = (goal === 0 ? 2.4 : 1.6) * MAX_STEER * delta;
      if (steer !== goal) {
        steer = steer < goal ? Math.min(steer + rate, goal) : Math.max(steer - rate, goal);
        carHandle.setSteer(steer);
      }
      // 刹车点头：车身绕横轴往前倾约 0.7°，松开后回弹
      const pitchGoal = brakeOn ? 0.012 : 0;
      if (Math.abs(pitch - pitchGoal) > 1e-5) {
        pitch += (pitchGoal - pitch) * Math.min(delta * 8, 1);
        carHandle.car.rotation.x = pitch;
      }
    }
    if (rig) {
      const goal = floorKeyGoal();
      if (Math.abs(goal - floorKey) > 0.01) floorKey += (goal - floorKey) * Math.min(delta * (introHold || dayMode ? 6 : 2.2), 1);
      else floorKey = goal;
      rig.shared.uFloorKey.value = floorKey;
    }
    shift += (shiftGoal - shift) * Math.min(delta * 3, 1);
    applyShift();
    controls.autoRotate = autoRotate && !flight && !reduceMotion && shiftGoal === 0; // 看参数时不转，免得车跑到面板下面
    controls.update(delta);

    if (!warming) post.render(scene, camera, delta);
    rafId = requestAnimationFrame(tick);
  };

  const start = () => {
    if (rafId === null && !disposed && visible) {
      clock.getDelta();
      rafId = requestAnimationFrame(tick);
    }
  };

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    start();
  });
  observer.observe(canvas);
  start();

  const resizeObserver = new ResizeObserver(() => {
    sizes = getSizes();
    if (!sizes.width || !sizes.height) return;
    camera.aspect = sizes.width / sizes.height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(sizes.pixelRatio);
    renderer.setSize(sizes.width, sizes.height, false);
    post.setSize(sizes);
  });
  resizeObserver.observe(container);

  return {
    setPaint(key) {
      pending.paint = key;
      carHandle?.setPaint(key);
    },
    setRim(key) {
      pending.rim = key;
      carHandle?.setRim(key);
    },
    setLights(on) {
      pending.lights = on;
      carHandle?.setLights(on);
      applyHead();
    },
    setDay(day) {
      dayMode = day;
      applyHead();
      lightformers.setDay(day);
      refreshEnvironment();
      floor.setDay(day);
      const lights = LIGHTS[day ? "day" : "night"];
      ambient.intensity = lights.ambient;
      rig?.shared.uKey.value.setScalar(lights.spot);
    },
    setInterior(key) {
      pending.interior = key;
      carHandle?.setInterior(key);
    },
    /** -1 = 右打，0 = 回正，1 = 左打 */
    setSteerInput(value) {
      steerInput = Math.max(-1, Math.min(1, value));
    },
    setBrake(on) {
      brakeOn = on;
      carHandle?.setBrake(on);
    },
    setDoors(open) {
      doorGoal = open ? 1 : 0;
      if (reduceMotion && carHandle) {
        doorT = doorGoal;
        carHandle.setDoorOpen(doorT);
        rig.shared.uDoor.value = doorT;
      }
    },
    setAutoRotate(value) {
      autoRotate = value;
    },
    goTo(name) {
      flyTo(name);
    },
    /** 过场视频交接完成：地面光池亮起来 */
    introDone() {
      introHold = false;
      if (reduceMotion) floorKey = floorKeyGoal();
    },
    /** 测试用：帧时间统计、当前渲染分辨率 */
    stats: () => post.stats(),
    debug: {
      renderer,
      scene,
      camera,
      controls,
      post,
      car: () => carHandle,
      rig: () => rig,
    },
    dispose() {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
      resizeObserver.disconnect();
      controls.dispose();
      post.dispose();
      openMaps.forEach((texture) => texture.dispose());
      floor.dispose();
      lightformers.dispose();
      cubeTarget.dispose();
      boxTarget?.dispose();
      studioTarget?.dispose();
      pmrem.dispose();
      carHandle?.dispose();
      renderer.dispose();
    },
  };
}
