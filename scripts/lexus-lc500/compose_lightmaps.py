# Kero-Bridge 013: float bakes (.npy from bake.py) -> web lightmaps.
# python compose.py <bakeDir> <outDir> [quality=88]
# One greyscale WebP per channel: sky = sky visibility (AO with bounces), key = top key light, head = headlamp pool (floor only).
# Values are stored as sqrt(x) (more precision in the dark end); the shader squares them.
# Top image row = Blender v 1 (glTF convention, flipY = false).
import sys, os, json, math, numpy as np
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
q = int(sys.argv[3]) if len(sys.argv) > 3 else 88
os.makedirs(out, exist_ok=True)
meta = json.load(open(os.path.join(src, "bake.json")))
load = lambda n: np.load(os.path.join(src, n + ".npy"))

# calibrate the key pass on a bare patch of floor:
# expected = N.L * cone (three.js SpotLight, angle 0.3, penumbra 1, decay 0)
fk = load("floor-closed-key")
res = fk.shape[0]
c, size = meta["floor"]["centre"], meta["floor"]["size"]
kx, ky, kz = meta["keyPos"]
px, _, pz = meta["calib"]
u = (px - (c[0] - size / 2)) / size
v = (c[2] + size / 2 - pz) / size
patch = fk[int(v * res) - 4:int(v * res) + 5, int(u * res) - 4:int(u * res) + 5]
r = math.hypot(px - kx, pz - kz)
h = ky - meta["floorY"]
cos = h / math.hypot(h, r)
t = min(max((cos - math.cos(0.3)) / (1 - math.cos(0.3)), 0), 1)
expected = cos * t * t * (3 - 2 * t)
k = expected / float(np.median(patch))
print("key calibration: uv (%.3f, %.3f) measured %.2f expected %.4f -> k %.6g" % (u, v, float(np.median(patch)), expected, k))
head = load("floor-closed-head")
head_scale = 1.0 / float(np.percentile(head, 99.9))


def fill(data, valid):
    """Push-pull: fill the empty space between UV islands with a smooth blend of the nearest baked texels.
    No black gaps to bleed into the islands when filtering, and the file compresses much better."""
    levels = [(data * valid, valid.astype(np.float32))]
    while levels[-1][0].shape[0] > 1:
        v, w = levels[-1]
        n = v.shape[0] // 2
        v = v.reshape(n, 2, n, 2).sum((1, 3)); w = w.reshape(n, 2, n, 2).sum((1, 3))
        levels.append((v, w))
    up_v, up_w = levels[-1]
    cur = up_v / np.maximum(up_w, 1e-6)
    for v, w in reversed(levels[:-1]):
        big = np.repeat(np.repeat(cur, 2, 0), 2, 1)
        # soften the upsampled level a little so the fill has no blocks
        big = (big + np.roll(big, 1, 0) + np.roll(big, -1, 0) + np.roll(big, 1, 1) + np.roll(big, -1, 1)) / 5
        has = w > 0
        cur = np.where(has, v / np.maximum(w, 1e-6), big)
    return cur


def enc(a):
    return (np.sqrt(np.clip(a, 0, 1)) * 255 + 0.5).astype(np.uint8)


sizes = {}
for g in ("ext", "int", "wheels", "floor"):
    for state in ("closed", "open"):
        if not os.path.exists(os.path.join(src, f"{g}-{state}-sky.npy")):
            continue
        sky = load(f"{g}-{state}-sky")
        key = load(f"{g}-{state}-key") * k
        blue = head * head_scale if (g == "floor" and state == "closed") else np.zeros_like(sky)
        if g == "floor":
            # the web floor is bigger than the baked square and samples its edge texels outside: fade everything to
            # "no occlusion, no light" over the last 7 % so nothing streaks outwards
            n = sky.shape[0]
            d = np.minimum(np.arange(n), np.arange(n)[::-1]) / (0.07 * n)
            w = np.clip(d, 0, 1); w = w * w * (3 - 2 * w)
            w = np.minimum.outer(w, w)
            sky = 1 - (1 - sky) * w; key = key * w; blue = blue * w
        if g != "floor":
            valid = (sky > 1e-4) | (key > 1e-4)
            sky = fill(sky, valid); key = fill(key, valid)
        # one greyscale file per channel: lossy WebP halves the chroma resolution, which smears R/G/B into each other
        suffix = "-open" if state == "open" else ""
        layers = [("sky", sky), ("key", key)] + ([("head", blue)] if (g == "floor" and state == "closed") else [])
        for channel, data in layers:
            name = f"lm-{g}-{channel}{suffix}.webp"
            img = Image.fromarray(enc(data)[::-1], "L")
            if channel == "key" and img.width > 2048:
                img = img.resize((2048, 2048), Image.LANCZOS)  # the key light is smooth: half the resolution is plenty
            img.save(os.path.join(out, name), quality=q, method=6)
            sizes[name] = os.path.getsize(os.path.join(out, name))
            print(name, data.shape, sizes[name] // 1024, "KB")

keep = {name: meta[name] for name in ("bbox", "carPosition", "floorY", "floor", "keyPos", "hinges")}
keep["keyScale"] = k
keep["headScale"] = head_scale
keep["files"] = sizes
json.dump(keep, open(os.path.join(out, "layout.json"), "w"), indent=1)
