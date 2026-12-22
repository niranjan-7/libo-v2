"""Builds the model library and renders the landing page's scroll film.

blender --background --factory-startup --python scene/library.py -- \
    --shape wide|tall --out DIR [--frames N] [--only 0,10,20] [--scale 50] [--samples 64] [--still]

The floor comes from src/layout.json, which the page's own map also draws.
"""
import argparse, json, math, os, random, sys
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "assets")
L = json.load(open(os.path.join(HERE, "..", "src", "layout.json")))

p = argparse.ArgumentParser()
p.add_argument("--shape", choices=["wide", "tall"], default="wide")
p.add_argument("--out", required=True)
p.add_argument("--frames", type=int, default=120)
p.add_argument("--only", default="")
p.add_argument("--part", default="0/1", help="render every Nth frame: index/count")
p.add_argument("--scale", type=int, default=100)
p.add_argument("--samples", type=int, default=64)
p.add_argument("--still", action="store_true", help="render the closing picture instead of the film")
args = p.parse_args(sys.argv[sys.argv.index("--") + 1:])
random.seed(7)


def rgb(h, a=1.0):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (a,)


GROUND, FLOOR, WALL, WOOD, PALE = "#1a523a", "#236147", "#c9ddd0", "#86b399", "#d3e5da"
INK, MARIGOLD = "#0e3224", "#f7b924"
BOOKS = ["#174534", "#1f5a41", "#2f7a5a", "#3f8d6b", "#5fa584", "#86bfa1", "#b5d9c4", "#d6eadd", "#123a2b", "#2b6c4f"]

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
scene = bpy.context.scene
col = scene.collection


def material(name, color, rough=0.75, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = rgb(color)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Specular IOR Level"].default_value = 0.1
    if emit:
        b.inputs["Emission Color"].default_value = rgb(color)
        b.inputs["Emission Strength"].default_value = emit
    return m


M = {n: material(n, c) for n, c in dict(ground=GROUND, floor=FLOOR, wall=WALL, wood=WOOD, pale=PALE, ink=INK).items()}
M["line"] = material("line", MARIGOLD, 0.6, 0.55)
M["pages"] = material("pages", "#f4f8f0", 0.9)


def cloth():
    """Book cloth: the object's own colour, with a lighter band on some spines."""
    m = bpy.data.materials.new("cloth")
    m.use_nodes = True
    t = m.node_tree
    n, k = t.nodes, t.links
    info, tc = n.new("ShaderNodeObjectInfo"), n.new("ShaderNodeTexCoord")
    sep = n.new("ShaderNodeSeparateXYZ")
    k.new(tc.outputs["Generated"], sep.inputs[0])

    def math_node(op, a, b):
        x = n.new("ShaderNodeMath")
        x.operation = op
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)):
                x.inputs[i].default_value = v
            else:
                k.new(v, x.inputs[i])
        return x.outputs[0]

    z = sep.outputs["Z"]
    band = math_node("MULTIPLY", math_node("GREATER_THAN", z, 0.76), math_node("LESS_THAN", z, 0.82))
    low = math_node("MULTIPLY", math_node("GREATER_THAN", z, 0.12), math_node("LESS_THAN", z, 0.15))
    has = math_node("GREATER_THAN", info.outputs["Random"], 0.45)
    fac = math_node("MULTIPLY", math_node("MULTIPLY", math_node("ADD", band, low), has), 0.55)
    mix = n.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    k.new(fac, mix.inputs[0])
    k.new(info.outputs["Color"], mix.inputs[6])
    mix.inputs[7].default_value = rgb("#e9f4ed")
    b = n["Principled BSDF"]
    k.new(mix.outputs[2], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.7
    return m


M["cloth"] = cloth()


def add(name, mesh, loc=(0, 0, 0), scale=(1, 1, 1), rot=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, mesh)
    o.location, o.scale, o.rotation_euler, o.parent = loc, scale, rot, parent
    col.objects.link(o)
    return o


def box_mesh(name, mat, bevel=0.0):
    import bmesh
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect="EDGES")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    return me


def cyl_mesh(name, mat, r=0.5, h=1, seg=40, r2=None):
    import bmesh
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    return me


BOX = {k: box_mesh("box-" + k, M[k]) for k in ("floor", "wall", "wood", "pale", "ink")}


def box(kind, x, y, z, w, d, h):
    """A box standing on z."""
    return add(kind, BOX[kind], (x, y, z + h / 2), (w, d, h))


# --- room -----------------------------------------------------------------
W, D = L["room"]["width"], L["room"]["depth"]
g = bpy.data.meshes.new("ground")
g.from_pydata([(-300, -300, 0), (300, -300, 0), (300, 300, 0), (-300, 300, 0)], [], [(0, 1, 2, 3)])
g.materials.append(M["ground"])
add("ground", g, (0, 0, -0.06))
box("floor", 0, 0, -0.06, W, D, 0.06)
T, H = 0.16, 0.8
box("wall", 0, D / 2, -0.06, W + T, T, H)
box("wall", -W / 2, 0, -0.06, T, D, H)
box("wall", W / 2, 0, -0.06, T, D, H)
dx, dw = L["door"]["x"], L["door"]["width"]
a0, a1 = -W / 2, dx - dw / 2
box("wall", (a0 + a1) / 2, -D / 2, -0.06, a1 - a0 + T, T, H)
b0, b1 = dx + dw / 2, W / 2
box("wall", (b0 + b1) / 2, -D / 2, -0.06, b1 - b0 + T, T, H)

# desk, tables, chairs, plants
k = L["desk"]
box("wood", k["x"], k["y"], 0, k["width"], k["depth"], 0.95)
box("pale", k["x"], k["y"], 0.95, k["width"] + 0.12, k["depth"] + 0.12, 0.05)
box("ink", k["x"] - 0.5, k["y"] + 0.1, 1.0, 0.55, 0.05, 0.36)
for i in range(4):
    box("wood" if i % 2 else "ink", k["x"] + 0.75, k["y"] - 0.05, 1.0 + i * 0.045, 0.2, 0.28, 0.04)
top = cyl_mesh("table-top", M["pale"], 0.5, 1)
leg = cyl_mesh("leg", M["wood"], 0.5, 1)
seat = cyl_mesh("seat", M["wood"], 0.5, 1)
for t in L["tables"]:
    add("table", top, (t["x"], t["y"], 0.73), (2 * t["r"], 2 * t["r"], 0.05))
    add("leg", leg, (t["x"], t["y"], 0.35), (0.12, 0.12, 0.7))
    for q in range(4):
        a = q * math.pi / 2 + 0.6
        add("stool", seat, (t["x"] + 1.1 * math.cos(a), t["y"] + 1.1 * math.sin(a), 0.22), (0.44, 0.44, 0.44))
    box("ink", t["x"] + 0.2, t["y"] + 0.1, 0.755, 0.2, 0.28, 0.03)
leaf = cyl_mesh("leaf", M["ground"], 0.5, 1, 7, 0.0)
pot = cyl_mesh("pot", M["pale"], 0.4, 1, 24, 0.5)
for x, y in ((-7.4, 4.4), (-7.4, -4.3), (-1.0 - 1.35, 4.4), (7.55, -4.4)):
    add("pot", pot, (x, y, 0.2), (0.5, 0.5, 0.4))
    for q in range(9):
        a = q * 2.4
        add("leaf", leaf, (x + 0.16 * math.cos(a), y + 0.16 * math.sin(a), 0.75), (0.22, 0.22, 0.8),
            (0.5 * math.sin(a), -0.5 * math.cos(a) * -1, 0))


# --- books ----------------------------------------------------------------
def book_mesh(name, seg=6, mats=None):
    """Unit book: x is thickness, spine at y=0 and pages run back to y=1, z is height."""
    b, round_ = 0.07, 0.06
    outer = [(0.5, 1.0), (0.5, round_)]
    outer += [(0.5 * math.cos(a), round_ - round_ * math.sin(a)) for a in (math.pi * i / seg for i in range(1, seg))]
    outer += [(-0.5, round_), (-0.5, 1.0)]
    inner = [(-0.5 + b, 1.0), (-0.5 + b, round_ + 0.03), (0.5 - b, round_ + 0.03), (0.5 - b, 1.0)]
    v, f, mi = [], [], []
    prof = outer + inner
    n = len(prof)
    v += [(x, y, 0) for x, y in prof] + [(x, y, 1) for x, y in prof]
    for i in range(n):
        j = (i + 1) % n
        f.append((i, i + n, j + n, j))
        mi.append(0)
    cap = list(range(n))
    f += [tuple(cap), tuple(i + n for i in reversed(cap))]
    mi += [0, 0]
    s = len(v)
    x0, x1, y0, y1, z0, z1 = -0.5 + b, 0.5 - b, round_ + 0.03, 0.965, 0.025, 0.975
    v += [(x, y, z) for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    for q in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
        f.append(tuple(s + i for i in q))
        mi.append(1)
    me = bpy.data.meshes.new(name)
    me.from_pydata(v, [], f)
    for m in mats or (M["cloth"], M["pages"]):
        me.materials.append(m)
    me.polygons.foreach_set("material_index", mi)
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(me)
    bm.free()
    return me


BOOK = book_mesh("book")
R = L["rack"]
SH = (R["height"] - 0.12) / R["shelves"]
HERO = dict(code="H", shelf=2, x=0.42)  # shelf index from the bottom; x from the rack's centre
HB = dict(w=0.034, d=0.155, h=0.232)


def shelf_z(i):
    return 0.1 + i * SH


def fill(rack, side, i):
    """One shelf on one side; side is -1 for the south face."""
    z, face = shelf_z(i), rack["y"] + side * R["depth"] / 2
    hero = rack["code"] == HERO["code"] and side == -1 and i == HERO["shelf"]
    bays = int(R["length"])
    for b in range(bays):
        x = rack["x"] - R["length"] / 2 + b + 0.03
        end = x + 0.94
        stop = end - (0 if hero else random.choice([0, 0, 0.05, 0.12, 0.25, 0.4]))
        tone = random.choice(BOOKS)
        while True:
            w = random.uniform(0.018, 0.05)
            if x + w > stop:
                break
            hx = rack["x"] + HERO["x"]
            if hero and x < hx + HB["w"] / 2 and x + w > hx - HB["w"] / 2 - 0.002:
                if x + 0.012 < hx - HB["w"] / 2:  # a thin one to close the gap before the hero's slot
                    w = hx - HB["w"] / 2 - x - 0.002
                else:
                    x = hx + HB["w"] / 2 + 0.002
                    continue
            if random.random() < 0.6:
                tone = random.choice(BOOKS)
            h, d = random.uniform(0.19, min(0.31, SH - 0.05)), random.uniform(0.13, 0.2)
            o = add("b", BOOK, (x + w / 2, face - side * random.uniform(0.012, 0.035), z), (w - 0.001, d, h),
                    (0, 0, 0 if side == -1 else math.pi))
            o.color = rgb(tone)
            x += w


font = bpy.data.fonts.load(os.path.join(ASSETS, "anek-bold.ttf"))
for r in L["racks"]:
    x, y, ln, dp, ht = r["x"], r["y"], R["length"], R["depth"], R["height"]
    box("wood", x, y, 0, ln, dp, 0.08)
    box("wood", x, y, 0.08, ln, 0.02, ht - 0.12)
    for b in range(int(ln) + 1):
        box("wood", x - ln / 2 + b, y, 0, 0.03, dp, ht - 0.04)
    for i in range(R["shelves"]):
        box("pale", x, y, shelf_z(i) - 0.02, ln, dp, 0.02)
    box("pale", x, y, ht - 0.04, ln + 0.06, dp + 0.06, 0.04)
    c = bpy.data.curves.new("letter", "FONT")
    c.body, c.font, c.size, c.align_x, c.align_y, c.extrude = r["code"], font, 0.62, "CENTER", "CENTER", 0.004
    c.materials.append(M["ink"])
    add("letter", c, (x - ln / 2 + 0.36, y - 0.03, ht + 0.004))
    for i in range(R["shelves"]):
        fill(r, -1, i)
        fill(r, 1, i)

# --- the one yellow book --------------------------------------------------
yellow = material("yellow", MARIGOLD, 0.6)


def picture(name, file):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    i = t.nodes.new("ShaderNodeTexImage")
    i.image = bpy.data.images.load(os.path.join(ASSETS, file))
    t.links.new(i.outputs[0], t.nodes["Principled BSDF"].inputs["Base Color"])
    t.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.6
    return m


hr = next(r for r in L["racks"] if r["code"] == HERO["code"])
hx, hz = hr["x"] + HERO["x"], shelf_z(HERO["shelf"])
hy = hr["y"] - R["depth"] / 2 + 0.012
pivot = bpy.data.objects.new("hero", None)
col.objects.link(pivot)
hb = add("hero-book", book_mesh("hero", 16, (yellow, M["pages"])), (0, 0, -HB["h"] / 2), (HB["w"], HB["d"], HB["h"]), parent=pivot)


def decal(name, file, verts):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    for i, c in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[i].uv = c
    me.materials.append(picture(name, file))
    return add(name, me, parent=pivot)


e, hh = 0.0004, HB["h"] / 2
fx = HB["w"] / 2 + e
decal("cover", "cover.png", [(fx, 0.010, -hh), (fx, HB["d"], -hh), (fx, HB["d"], hh), (fx, 0.010, hh)])
sw = HB["w"] * 0.36
decal("spine", "spine.png", [(-sw, -e, -hh), (sw, -e, -hh), (sw, -e, hh), (-sw, -e, hh)])

# --- the way there --------------------------------------------------------
way = [(dx, -D / 2 - 0.9), (dx, L["aisleY"]), (hx, L["aisleY"]), (hx, hr["y"] - R["depth"] / 2 - 0.25)]
pts, rad = [way[0]], 0.35
for a, b, c in zip(way, way[1:], way[2:]):
    a, b, c = Vector(a), Vector(b), Vector(c)
    s, t = b + (a - b).normalized() * rad, b + (c - b).normalized() * rad
    pts += [tuple((1 - u) ** 2 * s + 2 * u * (1 - u) * b + u * u * t) for u in (i / 8 for i in range(9))]
pts.append(way[-1])
cu = bpy.data.curves.new("way", "CURVE")
cu.dimensions, cu.bevel_depth, cu.bevel_resolution, cu.use_fill_caps = "3D", 0.075, 4, True
sp = cu.splines.new("POLY")
sp.points.add(len(pts) - 1)
for q, (x, y) in zip(sp.points, pts):
    q.co = (x, y, 0, 1)
cu.bevel_factor_mapping_end = "SPLINE"
cu.materials.append(M["line"])
add("way", cu, (0, 0, 0.012), (1, 1, 0.2))
dot = cyl_mesh("dot", M["line"], 0.5, 1)
add("start", dot, (way[0][0], way[0][1], 0.0), (0.42, 0.42, 0.05))
goal = add("goal", dot, (way[-1][0], way[-1][1], 0.0), (0.42, 0.42, 0.05))

# --- light ----------------------------------------------------------------
sun = bpy.data.lights.new("sun", "SUN")
sun.energy, sun.angle, sun.color = 2.9, math.radians(9), (1, 0.97, 0.9)
add("sun", sun, rot=(math.radians(42), 0, math.radians(-34)))
world = scene.world or bpy.data.worlds.new("w")
scene.world = world
world.use_nodes = True
t = world.node_tree
t.nodes.clear()
out, mix = t.nodes.new("ShaderNodeOutputWorld"), t.nodes.new("ShaderNodeMixShader")
sky, seen, path = t.nodes.new("ShaderNodeBackground"), t.nodes.new("ShaderNodeBackground"), t.nodes.new("ShaderNodeLightPath")
sky.inputs[0].default_value, sky.inputs[1].default_value = rgb("#e4f3ea"), 0.75
seen.inputs[0].default_value = rgb(GROUND)
t.links.new(path.outputs["Is Camera Ray"], mix.inputs[0])
t.links.new(sky.outputs[0], mix.inputs[1])
t.links.new(seen.outputs[0], mix.inputs[2])
t.links.new(mix.outputs[0], out.inputs[0])

# --- camera ---------------------------------------------------------------
cam = bpy.data.cameras.new("cam")
cam.sensor_fit, cam.clip_start, cam.clip_end = "VERTICAL", 0.02, 500
co = add("cam", cam)
scene.camera = co
OUT = 0.30  # how far the book comes off the shelf
bz = hz + hh
by = hy - OUT  # the spine's y once it is out
# when, look-at x y z, height of the view there, field of view, elevation, heading
KEYS = {
    "wide": [
        (0.00, (-4.1, -0.35, 0), 14.6, 9, 90, 0),
        (0.32, (0.6, -2.4, 0.2), 8.4, 20, 56, -14),
        (0.56, (hx - 0.5, -3.1, 0.95), 3.3, 34, 20, -16),
        (0.74, (hx - 0.12, hy, bz), 0.80, 34, 4, -10),
        (0.90, (hx - 0.155, by, bz), 0.40, 30, 2, 0),
        (0.94, (hx - 0.15, by, bz), 0.385, 30, 2, 0),
        (1.00, (hx, by, bz), 0.13, 30, 0, 0),
    ],
    "tall": [
        (0.00, (0, 5.4, 0), 34.5, 9, 90, 0),
        (0.32, (2.2, -1.6, 0.2), 15.0, 20, 58, -10),
        (0.56, (hx - 0.1, -3.1, 0.75), 5.0, 34, 22, -12),
        (0.74, (hx, hy, bz - 0.12), 1.10, 34, 4, -8),
        (0.90, (hx, by, bz - 0.075), 0.47, 30, 2, 0),
        (0.94, (hx, by, bz - 0.072), 0.455, 30, 2, 0),
        (1.00, (hx, by, bz), 0.21, 30, 0, 0),
    ],
}[args.shape]


def smooth(a, b, x):
    x = max(0.0, min(1.0, (x - a) / (b - a)))
    return x * x * (3 - 2 * x)


def spline(f, get):
    """Monotone cubic through the keys, so the camera never overshoots or stops between them."""
    xs, ys = [q[0] for q in KEYS], [get(q) for q in KEYS]
    n = len(xs)
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [0.0] + [0 if d[i - 1] * d[i] <= 0 else 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]) for i in range(1, n - 1)] + [d[-1]]
    i = max(j for j in range(n - 1) if xs[j] <= f) if f < 1 else n - 2
    h = xs[i + 1] - xs[i]
    u = (f - xs[i]) / h
    return ((2 * u**3 - 3 * u**2 + 1) * ys[i] + (u**3 - 2 * u**2 + u) * h * m[i]
            + (-2 * u**3 + 3 * u**2) * ys[i + 1] + (u**3 - u**2) * h * m[i + 1])


def look(target, height, fov, el, az):
    el, az = math.radians(el), math.radians(az)
    dist = height / (2 * math.tan(math.radians(fov) / 2))
    back = Vector((math.cos(el) * math.sin(az), -math.cos(el) * math.cos(az), math.sin(el)))
    right = Vector((math.cos(az), math.sin(az), 0))
    up = back.cross(right)
    m = Matrix((right, up, back)).transposed().to_4x4()
    m.translation = Vector(target) + back * dist
    co.matrix_world = m
    cam.angle = math.radians(fov)
    return dist


def pose(f):
    target = tuple(spline(f, lambda q, i=i: q[1][i]) for i in range(3))
    height = math.exp(spline(f, lambda q: math.log(q[2])))
    dist = look(target, height, *(spline(f, lambda q, i=i: q[i]) for i in (3, 4, 5)))
    cu.bevel_factor_end = max(0.0001, smooth(0.02, 0.40, f))
    s = 0.42 * smooth(0.36, 0.44, f) + 0.0001
    goal.scale = (s, s, 0.05)
    slide, turn = smooth(0.66, 0.80, f), smooth(0.76, 0.90, f)
    # Turning about the book's middle keeps it in the space it was pulled into.
    mid = HB["d"] / 2 * (1 - turn)
    pivot.rotation_euler = (0, 0, -math.pi / 2 * turn)
    offset = Matrix.Rotation(-math.pi / 2 * turn, 3, "Z") @ Vector((0, HB["d"] / 2, 0))
    pivot.location = Vector((hx, hy - OUT * slide + mid, bz)) - offset
    cam.dof.use_dof = f > 0.5
    cam.dof.focus_distance = dist if f > 0.7 else max(dist, 0.1)
    cam.dof.aperture_fstop = 16 - 10.5 * smooth(0.55, 0.8, f)


# --- render ---------------------------------------------------------------
r = scene.render
r.engine = "CYCLES"
r.resolution_x, r.resolution_y = (1600, 900) if args.shape == "wide" else (800, 1640)
r.resolution_percentage = args.scale
r.use_persistent_data = True
r.image_settings.file_format = "PNG"
scene.view_settings.view_transform = "Standard"
c = scene.cycles
c.samples, c.use_adaptive_sampling, c.adaptive_threshold = args.samples, True, 0.02
c.use_denoising, c.denoiser, c.seed = True, "OPTIX", 1
c.max_bounces, c.diffuse_bounces = 5, 3
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"
prefs.get_devices()
for dev in prefs.devices:
    dev.use = dev.type == "OPTIX"
c.device = "GPU"
os.makedirs(args.out, exist_ok=True)

if args.still:
    pose(0.5)
    cam.dof.use_dof = False
    cu.bevel_factor_end = 1
    goal.scale = (0.42, 0.42, 0.05)
    if args.shape == "wide":
        look((-6.4, 0.6, 0), 15.6, 20, 36, -28)
    else:
        look((0.2, 4.2, 0), 31, 20, 42, -28)
    r.filepath = os.path.join(args.out, f"still-{args.shape}.png")
    bpy.ops.render.render(write_still=True)
else:
    idx, count = map(int, args.part.split("/"))
    frames = [int(x) for x in args.only.split(",")] if args.only else list(range(args.frames))[idx::count]
    for i in frames:
        pose(i / (args.frames - 1))
        r.filepath = os.path.join(args.out, f"{i:03d}.png")
        bpy.ops.render.render(write_still=True)
print("DONE", len(bpy.data.objects), "objects")
