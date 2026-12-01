# Kero-Bridge 013: lightmap UVs + baked lighting for the web Showroom car.
# blender.exe -b --python bake.py -- <in.glb> <outDir> [res=2048] [samples=128] [stage=all|uv|bake]
#
# Output (outDir):
#   car-lm.glb                 the car with a second UV set (TEXCOORD_1) for the lightmaps
#   <group>-<state>-<pass>.npy float32 bakes; group = ext|int|wheels|floor, state = closed|open, pass = sky|key|head
#   bake.json                  layout numbers the web scene needs (floor rectangle, hinge, calibration)
#
# Passes (all with every surface overridden to a grey diffuse, so the result does not depend on the paint):
#   sky  = irradiance under a uniform white sky (AO with bounces), 1.0 = unoccluded
#   key  = the Showroom's top spot light (three.js SpotLight at (0,15,0), angle 0.3, penumbra 1, decay 0), N.L * cone * shadow
#   head = low-beam pool of the two headlamps on the floor (floor only)
import bpy, sys, os, json, math, re, time
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT = argv[0], argv[1]
RES = int(argv[2]) if len(argv) > 2 else 2048
SAMPLES = int(argv[3]) if len(argv) > 3 else 128
STAGE = argv[4] if len(argv) > 4 else "all"
MARGIN = float(os.environ.get("KB_MARGIN", "0.001"))
os.makedirs(OUT, exist_ok=True)
T0 = time.time()
def log(*a):
    print("[bake %6.1fs]" % (time.time() - T0), *a, flush=True)

# --- constants copied from components/media/carScene.js ---
CAR_SCALE = 1.58
CAR_POSITION = (-0.5, -0.18, 0.0)
CAR_BASE_YAW = math.pi / 5
GROUND_Y = -1.16
DOOR_OPEN = math.radians(62)
HEADLIGHTS = [((0.66, 0.6, 2.2), (0.06, -0.07, 1.0)), ((-0.66, 0.6, 2.2), (-0.06, -0.07, 1.0))]

SKIP = {"Window", "GlassClear", "Int_glass", "GlassRed", "GlassAmber", "light_glass_red", "Hud", "RPM_Needle"}
WHEEL = {"Rim_1", "Rim_2", "Rim_black", "AC_TREAD", "AC_TIRESIDE", "lexus_caliper", "ROTOR", "Material #49"}
INTERIOR = {"Leather", "Leather_2", "carpet", "Int_matel", "CSR2_Interior", "CSR2_InteriorA", "CSR2_InteriorTilling",
            "steer_chrome", "Material #8", "Material #12", "Material #44", "Material #25", "CSR2_Coloured"}
HIDDEN = {"CSR2_Engine", "CSR2_EngineA"}  # under the bonnet: occluder only, no lightmap
GROUP_RES = {"ext": RES, "int": RES, "wheels": RES, "floor": RES}
ALBEDO = {"ext": 0.35, "int": 0.22, "wheels": 0.3, "floor": 0.06, "skip": 0.3}
GROUP_RES["ext"] = RES * 2 if os.environ.get("KB_EXT2X") else RES
FLOOR_SIZE = 9.0      # metres (model units), square
FLOOR_FWD = 1.5       # centre shifted towards the nose

three = lambda v: Vector((v[0], -v[2], v[1]))  # three.js (x, y, z) -> Blender (x, -z, y)

# ---------------------------------------------------------------- import
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC, merge_vertices=os.environ.get("KB_MERGE") == "1")
scene = bpy.context.scene
meshes = [o for o in scene.objects if o.type == "MESH"]
log("imported", len(meshes), "meshes")

def group_of(o):
    name = o.material_slots[0].material.name if o.material_slots and o.material_slots[0].material else ""
    if name in SKIP: return "skip"
    if name in HIDDEN: return "hidden"
    if name in WHEEL: return "wheels"
    if name in INTERIOR or o.name.startswith(("Door_L_", "Door_R_")): return "int"
    return "ext"
groups = {"ext": [], "int": [], "wheels": [], "skip": [], "hidden": []}
for o in meshes:
    groups[group_of(o)].append(o)
log({k: len(v) for k, v in groups.items()})

def world_bbox(objs):
    lo = Vector((1e9, 1e9, 1e9)); hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            p = o.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, p)); hi = Vector(map(max, hi, p))
    return lo, hi
bpy.context.view_layer.update()
lo, hi = world_bbox(meshes)
# three.js box: x = bl.x, y = bl.z, z = -bl.y
box3 = {"min": (lo.x, lo.z, -hi.y), "max": (hi.x, hi.z, -lo.y)}
log("bbox(three)", box3)
floor_y = box3["min"][1]  # model-space height of the Showroom floor (car bottom sits on it)
car_pos = (-CAR_SCALE * (box3["min"][0] + box3["max"][0]) / 2, (GROUND_Y - CAR_POSITION[1]) - CAR_SCALE * box3["min"][1], -CAR_SCALE * (box3["min"][2] + box3["max"][2]) / 2)

def scene_to_model(p):
    """Showroom world position -> car model space (three.js axes)."""
    x, y, z = (p[0] - CAR_POSITION[0], p[1] - CAR_POSITION[1], p[2] - CAR_POSITION[2])
    a = -CAR_BASE_YAW
    x, z = x * math.cos(a) + z * math.sin(a), -x * math.sin(a) + z * math.cos(a)
    return ((x - car_pos[0]) / CAR_SCALE, (y - car_pos[1]) / CAR_SCALE, (z - car_pos[2]) / CAR_SCALE)

# ---------------------------------------------------------------- doors (same rule as rigDoors in carScene.js)
DOOR_PART = re.compile(r"^(L_Door|R_door|Door)")
doors = {"left": [], "right": []}
for o in meshes:
    if DOOR_PART.match(o.name):
        l, h = world_bbox([o])
        doors["left" if (l.x + h.x) / 2 >= 0 else "right"].append(o)
hinges = {}
for side, parts in doors.items():
    if not parts: continue
    l, h = world_bbox(parts)
    sign = 1 if side == "left" else -1
    outer = h.x if sign > 0 else l.x
    max_z3 = -l.y  # three z max = -(blender y min)
    hinges[side] = {"sign": sign, "pos3": (outer - sign * 0.17, 0.0, max_z3 - 0.04), "parts": len(parts)}
log("hinges", hinges)
closed_matrices = {o.name: o.matrix_world.copy() for o in meshes}
def pose_doors(t):
    for side, parts in doors.items():
        if side not in hinges: continue
        h = hinges[side]
        pivot = three(h["pos3"])
        rot = Matrix.Translation(pivot) @ Matrix.Rotation(-h["sign"] * DOOR_OPEN * t, 4, "Z") @ Matrix.Translation(-pivot)
        for o in parts:
            o.matrix_world = rot @ closed_matrices[o.name]
    bpy.context.view_layer.update()

# ---------------------------------------------------------------- lightmap UVs
def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

def make_uvs(name, objs):
    for o in objs:
        me = o.data
        if not me.uv_layers:
            me.uv_layers.new(name="UVMap")
        lm = me.uv_layers.get("LM") or me.uv_layers.new(name="LM")
        me.uv_layers.active = lm  # edit + bake target; active_render stays on the original UVs
    select_only(objs)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    # smart_project packs all selected objects into one square; a separate uv.pack_islands collapses the islands in background mode
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=2.0 / GROUP_RES[name], area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    uv_report(name, objs, "packed")

def uv_report(name, objs, tag):
    lo2, hi2 = np.array([9.0, 9.0]), np.array([-9.0, -9.0]); area = 0.0
    for o in objs:
        me = o.data
        uv = np.empty(len(me.loops) * 2, dtype=np.float32)
        me.uv_layers["LM"].data.foreach_get("uv", uv)
        uv = uv.reshape(-1, 2)
        lo2 = np.minimum(lo2, uv.min(0)); hi2 = np.maximum(hi2, uv.max(0))
        me.calc_loop_triangles()
        tri = np.empty(len(me.loop_triangles) * 3, dtype=np.int32); me.loop_triangles.foreach_get("loops", tri)
        t = uv[tri.reshape(-1, 3)]
        e1, e2 = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
        area += float(np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum() / 2)
    log("uv", name, tag, len(objs), "objects, range", lo2.round(3), hi2.round(3), "area %.3f" % area)

if STAGE in ("all", "uv"):
    for name in ("ext", "int", "wheels"):
        make_uvs(name, groups[name])

    # export: original materials, both UV sets, nothing else in the scene yet
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "car-lm.glb"), export_format="GLB", export_apply=False, export_yup=True,
                              export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
                              export_image_format="WEBP", export_image_quality=int(os.environ.get("KB_IMGQ", "82")), export_animations=False, export_cameras=False, export_lights=False,
                              export_extras=False, export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
                              export_draco_position_quantization=int(os.environ.get("KB_POSQ", "14")), export_draco_normal_quantization=10,
                              export_draco_texcoord_quantization=int(os.environ.get("KB_UVQ", "14")), export_draco_generic_quantization=12)
    log("exported car-lm.glb", os.path.getsize(os.path.join(OUT, "car-lm.glb")) // 1024, "KB")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "car-lm.blend"))

# ---------------------------------------------------------------- bake scene
half = FLOOR_SIZE / 2
floor_centre3 = ((box3["min"][0] + box3["max"][0]) / 2, floor_y, (box3["min"][2] + box3["max"][2]) / 2 + FLOOR_FWD)
key_pos3 = scene_to_model((0.0, 15.0, 0.0))
calib3 = (floor_centre3[0] + 2.3, floor_y, (box3["min"][2] + box3["max"][2]) / 2)  # bare floor beside the car
meta = {
    "res": GROUP_RES, "samples": SAMPLES, "bbox": box3, "carPosition": car_pos, "floorY": floor_y,
    "floor": {"centre": floor_centre3, "size": FLOOR_SIZE}, "keyPos": key_pos3, "calib": calib3,
    "hinges": {k: {"sign": v["sign"], "pos": v["pos3"], "parts": v["parts"]} for k, v in hinges.items()},
    "groups": {k: sorted(o.name for o in v) for k, v in groups.items()},
}
json.dump(meta, open(os.path.join(OUT, "bake.json"), "w"), indent=1)
if STAGE == "uv":
    sys.exit(0)

scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
for kind in ("OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = kind
        prefs.get_devices()
        used = []
        for d in prefs.devices:
            d.use = d.type != "CPU"
            if d.use: used.append(d.name)
        if used:
            log("cycles", kind, used); break
    except Exception as e:
        log("device", kind, e)
scene.cycles.device = "GPU"
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 4
scene.render.bake.margin = 8
scene.render.bake.margin_type = "EXTEND"
scene.render.bake.use_clear = True
scene.render.bake.use_selected_to_active = False

world = bpy.data.worlds.new("W"); scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
def set_sky(v):
    bg.inputs[0].default_value = (1, 1, 1, 1); bg.inputs[1].default_value = v

def bake_material(name, albedo):
    m = bpy.data.materials.new("BAKE_" + name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); d = nt.nodes.new("ShaderNodeBsdfDiffuse")
    d.inputs[0].default_value = (albedo, albedo, albedo, 1); nt.links.new(d.outputs[0], out.inputs[0])
    tex = nt.nodes.new("ShaderNodeTexImage"); nt.nodes.active = tex; tex.select = True
    return m, tex
mats = {g: bake_material(g, ALBEDO[g]) for g in ("ext", "int", "wheels", "floor")}
images = {}
for g in mats:
    img = bpy.data.images.new("LM_" + g, GROUP_RES[g], GROUP_RES[g], alpha=False, float_buffer=True, is_data=True)
    images[g] = img; mats[g][1].image = img

# floor: bake target (FLOOR_SIZE square) + a big plane around it so the sky is blocked from below everywhere
def plane(name, size, centre3, dz=0.0):
    me = bpy.data.meshes.new(name)
    c = three(centre3); h = size / 2
    # three.js: u along +x, v along -z (so v grows towards the tail); Blender y = -three z -> v grows with +y
    me.from_pydata([(c.x - h, c.y - h, c.z + dz), (c.x + h, c.y - h, c.z + dz), (c.x + h, c.y + h, c.z + dz), (c.x - h, c.y + h, c.z + dz)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="LM")
    for i, co in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]): uv.data[i].uv = co
    o = bpy.data.objects.new(name, me); scene.collection.objects.link(o)
    return o
floor = plane("FLOOR", FLOOR_SIZE, floor_centre3)
ground = plane("GROUND", 80.0, floor_centre3, dz=-0.002)
floor.data.materials.append(mats["floor"][0]); ground.data.materials.append(mats["floor"][0])

# lights
def light(name, pos3, dir3, spot_size, blend, radius, strength, constant):
    L = bpy.data.lights.new(name, "SPOT"); L.spot_size = spot_size; L.spot_blend = blend; L.shadow_soft_size = radius
    L.energy = strength
    if constant:
        L.use_nodes = True; nt = L.node_tree
        em = nt.nodes.get("Emission") or nt.nodes.new("ShaderNodeEmission")
        fall = nt.nodes.new("ShaderNodeLightFalloff"); fall.inputs["Strength"].default_value = strength
        nt.links.new(fall.outputs["Constant"], em.inputs["Strength"])
    o = bpy.data.objects.new(name, L); scene.collection.objects.link(o)
    o.location = three(pos3)
    o.rotation_euler = three(dir3).normalized().to_track_quat("-Z", "Y").to_euler()
    return o
key = light("KEY", key_pos3, (0, -1, 0), 0.6, 1.0, 1.2, 1000.0, True)  # big soft source: no hard mirror shadows on the doors
heads = []
for origin, direction in HEADLIGHTS:
    # low beam: aimed a little down and out, wide and flat
    d = (direction[0] * 1.5, -0.45, 1.0)  # hot spot about 1 m in front of the bumper, so the pool stays attached to the car
    h = light("HEAD", origin, d, math.radians(66), 1.0, 0.1, 1000.0, False)
    h.scale = (1.9, 1.0, 1.0)  # wider than tall
    heads.append(h)

def set_pass(name):
    set_sky(1.0 if name == "sky" else 0.0)
    key.hide_render = name != "key"
    for h in heads: h.hide_render = name != "head"

for o in groups["skip"]:
    o.hide_render = True

def build_joined():
    """One joined copy per group (a bake per object would rebuild the BVH 150 times)."""
    joined = {}
    for g in ("ext", "int", "wheels"):
        copies = []
        for o in groups[g]:
            c = o.copy(); c.data = o.data.copy(); scene.collection.objects.link(c); c.hide_render = False
            c.data.materials.clear(); c.data.materials.append(mats[g][0])
            c.data.uv_layers.active = c.data.uv_layers["LM"]
            # the copy keeps only the lightmap UVs (joined meshes need matching layer names)
            for layer in [l for l in c.data.uv_layers if l.name != "LM"]:
                c.data.uv_layers.remove(layer)
            copies.append(c)
        select_only(copies)
        bpy.ops.object.join()
        j = bpy.context.view_layer.objects.active; j.name = "JOIN_" + g
        joined[g] = j
    for g in ("ext", "int", "wheels"):
        for o in groups[g]: o.hide_render = True
    return joined

def grab(img):
    a = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)[:, :, 0].copy()  # row 0 = v 0

def bake(obj, g, state, pass_name):
    set_pass(pass_name)
    # sky pass on the car: no floor. The Showroom's environment map already contains the (dark) floor, so the floor must not
    # be counted a second time as an occluder: an open panel should read 1.0 whichever way it faces.
    no_ground = pass_name == "sky" and g != "floor"
    floor.hide_render = no_ground; ground.hide_render = no_ground
    select_only([obj])
    t = time.time()
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=8, use_clear=True)
    a = grab(images[g])
    if g != "floor":
        # game model: some faces are wound the wrong way round (the site draws everything double-sided), and a bake only lights
        # the front side. Bake the other side too and keep the brighter one = the side that faces out of the shell.
        flip(obj)
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=8, use_clear=True)
        a = np.maximum(a, grab(images[g]))
        flip(obj)
    np.save(os.path.join(OUT, f"{g}-{state}-{pass_name}.npy"), a)
    log(f"{g}-{state}-{pass_name}", "%.1fs" % (time.time() - t), "mean %.3f max %.3f" % (a.mean(), a.max()))

def flip(obj):
    select_only([obj])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.flip_normals()
    bpy.ops.object.mode_set(mode="OBJECT")

for state, t in (("closed", 0.0), ("open", 1.0)):
    pose_doors(t)
    joined = build_joined()
    for g in ("ext", "int", "wheels"):
        if state == "open" and g == "wheels": continue  # the doors are nowhere near the wheels
        for p in ("sky", "key"):
            bake(joined[g], g, state, p)
    for p in ("sky", "key"):
        bake(floor, "floor", state, p)
    if state == "closed":
        # headlamp pool: without the car in the way (the splitter would cut a hard edge into it); the floor's own AO
        # already darkens the part under the nose, so the pool simply grows out from under the bumper
        for j in joined.values(): j.hide_render = True
        bake(floor, "floor", state, "head")
        for j in joined.values(): j.hide_render = False
    for j in joined.values():
        bpy.data.objects.remove(j, do_unlink=True)
pose_doors(0.0)
log("done")
