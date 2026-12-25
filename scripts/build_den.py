import bpy
import bmesh
import math
import os
import random
from mathutils import Vector, noise

OUT_DIR = "/workspace/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_linear(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def col_srgb(r, g, b):
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def make_vc_material(name, roughness=0.92, metallic=0.0, emission_strength=0.0, emission_color=(1, 1, 1, 1)):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emission_color
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def set_smooth(obj):
    for p in obj.data.polygons:
        p.use_smooth = True


def paint_mesh(obj, base_col, top_col=None, bot_col=None, mottle=0.10, seed=11, noise_col=None, noise_mix=0.0):
    mesh = obj.data
    if not mesh.color_attributes:
        mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    col_attr = mesh.color_attributes["Col"]
    verts = mesh.vertices
    if not verts:
        return
    zs = [v.co.z for v in verts]
    min_z, max_z = min(zs), max(zs)
    span_z = max(max_z - min_z, 1e-4)
    tc = top_col if top_col else tuple(min(1.0, c * 1.15) for c in base_col)
    bc = bot_col if bot_col else tuple(max(0.0, c * 0.62) for c in base_col)
    rng = random.Random(seed)
    v_n = [1.0 + (rng.random() * 2.0 - 1.0) * mottle for _ in range(len(verts))]

    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            vi = mesh.loops[loop_idx].vertex_index
            v = verts[vi]
            t = max(0.0, min(1.0, (v.co.z - min_z) / span_z))
            nz = max(0.0, min(1.0, v.normal.z * 0.5 + 0.5))
            ao = (0.72 + 0.28 * nz) * v_n[vi]
            if t >= 0.5:
                f = (t - 0.5) * 2.0
                c = [base_col[k] * (1 - f) + tc[k] * f for k in range(3)]
            else:
                f = t * 2.0
                c = [bc[k] * (1 - f) + base_col[k] * f for k in range(3)]

            if noise_col is not None and noise_mix > 0.0:
                nv = noise.noise(Vector((v.co.x * 1.15 + seed, v.co.y * 1.15 - seed * 0.4, v.co.z * 1.4)))
                patch = max(0.0, min(1.0, (nv * 0.5 + 0.5) * 1.35 - 0.25)) * noise_mix * (0.35 + 0.65 * nz)
                c = [c[k] * (1.0 - patch) + noise_col[k] * patch for k in range(3)]

            col_attr.data[loop_idx].color = (
                max(0.0, min(1.0, c[0] * ao)),
                max(0.0, min(1.0, c[1] * ao)),
                max(0.0, min(1.0, c[2] * ao)),
                1.0,
            )

    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v = verts[mesh.loops[loop_idx].vertex_index]
            uv_layer[loop_idx].uv = (v.co.x * 0.45 + 0.5, (v.co.y + v.co.z) * 0.45 + 0.5)


def add_rock(name, rx, ry, rz, loc, rot=(0, 0, 0), segs=16, rings=12, noise_amp=0.16, seed=1, flatten_base=0.45):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    for v in bm.verts:
        p = v.co
        n1 = noise.noise(Vector((p.x * 1.9 + seed, p.y * 1.9 - seed * 0.5, p.z * 1.9)))
        n2 = noise.noise(Vector((p.x * 4.2 - seed * 0.3, p.y * 4.2 + seed, p.z * 3.8))) * 0.35
        d = 1.0 + (n1 + n2) * noise_amp
        # Broaden the lower skirt slightly so mounds feel rooted and earthen rather than balloon-like
        skirt = 1.0 + max(0.0, -p.z) * 0.24
        v.co.x *= rx * d * skirt
        v.co.y *= ry * d * skirt
        v.co.z *= rz * d
        if v.co.z < -rz * flatten_base:
            v.co.z = -rz * flatten_base
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj)
    return obj


def add_curved_tube(name, points, radii, segs=12, bark_bump=0.0, seed=1):
    bm = bmesh.new()
    rings = []
    for idx, (pt, rad) in enumerate(zip(points, radii)):
        p = Vector(pt)
        if idx == 0:
            tangent = (Vector(points[1]) - p).normalized()
        elif idx == len(points) - 1:
            tangent = (p - Vector(points[idx - 1])).normalized()
        else:
            tangent = (Vector(points[idx + 1]) - Vector(points[idx - 1])).normalized()
        up = Vector((0, 0, 1)) if abs(tangent.z) < 0.92 else Vector((1, 0, 0))
        side = tangent.cross(up).normalized()
        binorm = side.cross(tangent).normalized()
        ring = []
        for s in range(segs):
            ang = (s / segs) * math.pi * 2.0
            r_local = rad
            if bark_bump > 0.0:
                nv = noise.noise(Vector((p.x * 2.4 + math.cos(ang) + seed, p.y * 2.4 + math.sin(ang), p.z * 2.4)))
                r_local *= 1.0 + nv * bark_bump
            ring.append(bm.verts.new(p + (side * math.cos(ang) + binorm * math.sin(ang)) * r_local))
        rings.append(ring)
    for r_idx in range(len(rings) - 1):
        r0, r1 = rings[r_idx], rings[r_idx + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    set_smooth(obj)
    return obj


def add_weathered_stone(name, sx, sy, sz, loc, rot=(0, 0, 0), seed=1):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=2, use_grid_fill=True)
    for v in bm.verts:
        p = v.co
        n = noise.noise(Vector((p.x * 2.8 + seed, p.y * 2.8 - seed, p.z * 2.8)))
        d = 1.0 + n * 0.12
        v.co.x *= sx * d
        v.co.y *= sy * d
        v.co.z *= sz * d
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj)
    return obj


def build_detailed_fox_den():
    clear_scene()

    mat_earth = make_vc_material("DenEarth", roughness=0.96)
    mat_moss = make_vc_material("DenMoss", roughness=0.94)
    mat_stone = make_vc_material("DenStone", roughness=0.90)
    mat_wood = make_vc_material("DenWood", roughness=0.90)
    mat_interior = make_vc_material("DenInterior", roughness=0.96)
    mat_bedding = make_vc_material("DenBedding", roughness=0.92)
    mat_lantern_frame = make_vc_material("DenIron", roughness=0.48, metallic=0.52)
    mat_glow = make_vc_material(
        "DenWarmGlow",
        roughness=0.28,
        emission_strength=0.68,
        emission_color=(1.0, 0.72, 0.34, 1.0),
    )

    # Rich, natural earthy woodland palette (loam, peat, weathered bark, muted olive moss, warm slate stone)
    c_earth_base = col_srgb(0.25, 0.18, 0.12)
    c_earth_top = col_srgb(0.35, 0.26, 0.17)
    c_earth_bot = col_srgb(0.13, 0.09, 0.06)

    c_moss_base = col_srgb(0.21, 0.26, 0.13)
    c_moss_top = col_srgb(0.30, 0.35, 0.18)
    c_moss_bot = col_srgb(0.15, 0.15, 0.09)

    c_stone_base = col_srgb(0.37, 0.34, 0.30)
    c_stone_top = col_srgb(0.49, 0.45, 0.38)
    c_stone_bot = col_srgb(0.20, 0.18, 0.16)

    c_wood_base = col_srgb(0.30, 0.20, 0.13)
    c_wood_top = col_srgb(0.43, 0.31, 0.20)
    c_wood_bot = col_srgb(0.15, 0.10, 0.06)

    parts = []

    # 1. Organic, grounded earthen hillside bank (broad soil mounds with natural loam + sparse muted moss blending)
    # Facing -Y in Blender -> +Z in Three.js
    mound_main = add_rock(
        "MoundMain", 2.85, 2.65, 1.72, loc=(0.0, 0.72, 0.88),
        segs=24, rings=16, noise_amp=0.14, seed=10, flatten_base=0.52
    )
    paint_mesh(mound_main, c_earth_base, c_earth_top, c_earth_bot, mottle=0.12, seed=10, noise_col=c_moss_base, noise_mix=0.32)
    mound_main.data.materials.append(mat_earth)
    parts.append(mound_main)

    mound_left = add_rock(
        "MoundLeft", 2.05, 2.15, 1.24, loc=(-1.88, 0.32, 0.56), rot=(0, 0, 0.35),
        segs=18, rings=12, noise_amp=0.16, seed=11, flatten_base=0.48
    )
    paint_mesh(mound_left, c_earth_base, c_earth_top, c_earth_bot, mottle=0.12, seed=11, noise_col=c_moss_base, noise_mix=0.28)
    mound_left.data.materials.append(mat_earth)
    parts.append(mound_left)

    mound_right = add_rock(
        "MoundRight", 1.95, 2.05, 1.18, loc=(1.92, 0.42, 0.54), rot=(0, 0, -0.30),
        segs=18, rings=12, noise_amp=0.16, seed=12, flatten_base=0.48
    )
    paint_mesh(mound_right, c_earth_base, c_earth_top, c_earth_bot, mottle=0.12, seed=12, noise_col=c_moss_base, noise_mix=0.25)
    mound_right.data.materials.append(mat_earth)
    parts.append(mound_right)

    mound_back = add_rock(
        "MoundBack", 2.35, 1.85, 1.38, loc=(0.15, 2.05, 0.68), rot=(0, 0, 0.12),
        segs=18, rings=12, noise_amp=0.15, seed=14, flatten_base=0.50
    )
    paint_mesh(mound_back, c_earth_base, c_earth_top, c_earth_bot, mottle=0.11, seed=14, noise_col=c_moss_base, noise_mix=0.30)
    mound_back.data.materials.append(mat_earth)
    parts.append(mound_back)

    # Low earthen flank skirts tapering gently into the forest floor
    for si, (sx, sy, sz, rx, ry, rz, sd) in enumerate([
        (-2.85, -0.35, 0.24, 1.35, 1.15, 0.52, 15),
        (2.80, -0.25, 0.22, 1.30, 1.10, 0.48, 16),
        (-2.45, 1.65, 0.34, 1.45, 1.25, 0.65, 17),
        (2.40, 1.75, 0.32, 1.40, 1.20, 0.62, 18),
    ]):
        skirt = add_rock(f"EarthSkirt_{si}", rx, ry, rz, loc=(sx, sy, sz), noise_amp=0.18, seed=sd, flatten_base=0.46)
        paint_mesh(skirt, c_earth_bot, c_earth_base, c_earth_bot, mottle=0.12, seed=sd)
        skirt.data.materials.append(mat_earth)
        parts.append(skirt)

    # 2. Discrete, muted olive-moss cushions draped naturally over parts of the upper bank & root shoulders
    moss_patches = [
        (-0.85, 0.72, 2.02, 1.15, 0.95, 0.34, (0.08, -0.18, 0.2), 110),
        (1.05, 0.55, 1.88, 1.05, 0.88, 0.30, (0.06, 0.22, -0.3), 111),
        (0.10, 1.55, 2.08, 1.25, 0.92, 0.32, (-0.12, 0.04, 0.1), 112),
        (-2.10, 0.15, 1.26, 0.85, 0.72, 0.24, (0.10, -0.28, 0.4), 113),
        (2.05, 0.28, 1.18, 0.82, 0.68, 0.22, (0.10, 0.26, -0.35), 114),
    ]
    for pi, (mx, my, mz, rx, ry, rz, rot, sd) in enumerate(moss_patches):
        mp = add_rock(f"MossPatch_{pi}", rx, ry, rz, loc=(mx, my, mz), rot=rot, segs=14, rings=10, noise_amp=0.18, seed=sd)
        paint_mesh(mp, c_moss_base, c_moss_top, c_moss_bot, mottle=0.12, seed=sd, noise_col=c_earth_top, noise_mix=0.22)
        mp.data.materials.append(mat_moss)
        parts.append(mp)

    # 3. Ancient weathered hollow tree stump crowning the earthen bank
    stump = add_curved_tube(
        "AncientStumpCrown",
        [(0.35, 1.15, 1.55), (0.42, 1.22, 2.25), (0.50, 1.28, 2.85), (0.54, 1.32, 3.12)],
        [0.98, 0.74, 0.60, 0.54],
        segs=14, bark_bump=0.14, seed=40
    )
    paint_mesh(stump, c_wood_base, c_wood_top, c_wood_bot, mottle=0.13, seed=40, noise_col=c_moss_base, noise_mix=0.22)
    stump.data.materials.append(mat_wood)
    parts.append(stump)

    # 4. Recessed cozy dark cavern alcove, warm hearth ember glow & dried fern/straw bedding
    alcove_shell = add_rock("AlcoveDark", 1.14, 1.18, 1.14, loc=(0.0, -1.16, 0.78), segs=18, rings=12, noise_amp=0.04, seed=20)
    paint_mesh(alcove_shell, col_srgb(0.07, 0.05, 0.04), col_srgb(0.13, 0.09, 0.07), col_srgb(0.04, 0.03, 0.02), mottle=0.04)
    alcove_shell.data.materials.append(mat_interior)
    parts.append(alcove_shell)

    hearth_glow = add_rock("HearthGlow", 0.52, 0.24, 0.46, loc=(0.0, -1.40, 0.56), segs=14, rings=10, noise_amp=0.03, seed=21)
    paint_mesh(hearth_glow, col_srgb(0.95, 0.64, 0.26), col_srgb(1.0, 0.82, 0.48), col_srgb(0.72, 0.36, 0.12), mottle=0.03)
    hearth_glow.data.materials.append(mat_glow)
    parts.append(hearth_glow)

    nest = add_rock("NestBedding", 0.94, 0.56, 0.20, loc=(0.0, -1.54, 0.13), noise_amp=0.16, seed=22)
    paint_mesh(nest, col_srgb(0.60, 0.44, 0.22), col_srgb(0.74, 0.56, 0.28), col_srgb(0.38, 0.25, 0.12), mottle=0.12)
    nest.data.materials.append(mat_bedding)
    parts.append(nest)

    # 5. Weathered Carved Stone Archway (9 organic weathered voussoir stones framing the burrow entrance)
    arch_count = 9
    for i in range(arch_count):
        t = i / (arch_count - 1)
        ang = -math.pi * 0.48 + t * math.pi * 0.96
        ax = math.sin(ang) * 1.24
        az = math.cos(ang) * 1.22 + 0.32
        is_keystone = i == arch_count // 2
        sx = 0.44 if is_keystone else 0.35
        sy = 0.68 if is_keystone else 0.58
        sz = 0.48 if is_keystone else 0.38
        stone = add_weathered_stone(
            f"ArchStone_{i}", sx, sy, sz,
            loc=(ax, -1.56, az),
            rot=(0.0, ang, 0.0),
            seed=30 + i,
        )
        paint_mesh(stone, c_stone_base, c_stone_top, c_stone_bot, mottle=0.14, seed=30 + i, noise_col=c_moss_base, noise_mix=0.22)
        stone.data.materials.append(mat_stone)
        parts.append(stone)

    # 6. Rich Network of Intertwined Ancient Gnarled Roots gripping the earthen mound & wrapping the stone arch
    root_curves = [
        # Left & right arch-hugging main roots cascading from the stump crown
        [(0.32, 1.05, 2.30), (-0.42, -0.25, 2.18), (-1.18, -1.35, 1.56), (-1.68, -1.52, 0.86), (-2.18, -1.12, 0.26), (-2.68, -0.78, 0.04)],
        [(0.52, 1.02, 2.34), (0.85, -0.18, 2.14), (1.28, -1.38, 1.52), (1.76, -1.48, 0.82), (2.25, -1.04, 0.24), (2.78, -0.62, 0.04)],
        # Arch-crest weaving root
        [(-1.95, -0.92, 0.22), (-1.52, -1.54, 0.92), (-0.82, -1.66, 1.66), (0.05, -1.58, 1.98), (0.98, -1.42, 1.62), (1.68, -1.18, 0.74), (2.15, -0.82, 0.14)],
        # Flanking buttress roots anchoring left, right, and rear soil banks
        [(0.18, 1.12, 2.25), (-0.95, 0.65, 1.88), (-1.92, 0.25, 1.18), (-2.68, 0.35, 0.42), (-3.25, 0.48, 0.04)],
        [(0.65, 1.18, 2.22), (1.42, 0.72, 1.78), (2.15, 0.38, 1.06), (2.82, 0.52, 0.38), (3.30, 0.68, 0.04)],
        [(0.45, 1.38, 2.25), (-0.28, 2.02, 1.68), (-1.05, 2.68, 0.82), (-1.65, 3.15, 0.08)],
        [(0.58, 1.42, 2.20), (1.25, 2.15, 1.55), (1.88, 2.75, 0.74), (2.35, 3.22, 0.08)],
    ]
    for ri, pts in enumerate(root_curves):
        n_pts = len(pts)
        radii = [0.28 - (k / max(1, n_pts - 1)) * 0.16 for k in range(n_pts)]
        if ri == 2:
            radii = [0.16, 0.20, 0.22, 0.21, 0.19, 0.16, 0.12]
        rt = add_curved_tube(f"GnarledRoot_{ri}", pts, radii, segs=10, bark_bump=0.14, seed=50 + ri)
        paint_mesh(rt, c_wood_base, c_wood_top, c_wood_bot, mottle=0.13, seed=50 + ri, noise_col=c_moss_base, noise_mix=0.16)
        rt.data.materials.append(mat_wood)
        parts.append(rt)

    # 7. Layered Weathered Boulders & Retaining Stones flanking the earthen burrow
    boulder_specs = [
        (-2.32, -1.18, 0.42, 0.88, 0.74, 0.58, 60),
        (2.28, -1.12, 0.40, 0.84, 0.70, 0.56, 61),
        (-1.48, -1.68, 0.26, 0.54, 0.46, 0.36, 62),
        (1.50, -1.64, 0.24, 0.50, 0.44, 0.34, 63),
        (-2.95, 0.88, 0.50, 0.96, 0.86, 0.68, 64),
        (2.88, 0.96, 0.48, 0.92, 0.82, 0.64, 65),
        (0.0, 2.85, 0.60, 1.25, 0.95, 0.76, 66),
    ]
    for bi, (bx, by, bz, rx, ry, rz, sd) in enumerate(boulder_specs):
        b = add_rock(f"DenBoulder_{bi}", rx, ry, rz, loc=(bx, by, bz), noise_amp=0.18, seed=sd)
        paint_mesh(b, c_stone_base, c_stone_top, c_stone_bot, mottle=0.14, seed=sd, noise_col=c_moss_base, noise_mix=0.25)
        b.data.materials.append(mat_stone)
        parts.append(b)

    # 8. Cozy Weathered Stepping Stones leading into the doorway
    steps = [
        (0.0, -2.18, 0.05, 0.62, 0.42, 0.10),
        (-0.22, -2.85, 0.05, 0.48, 0.36, 0.09),
        (0.18, -3.42, 0.05, 0.44, 0.32, 0.08),
    ]
    for si, (sx, sy, sz, rx, ry, rz) in enumerate(steps):
        st = add_rock(f"StepStone_{si}", rx, ry, rz, loc=(sx, sy, sz), noise_amp=0.10, seed=70 + si)
        paint_mesh(st, col_srgb(0.42, 0.39, 0.34), col_srgb(0.54, 0.50, 0.43), c_stone_bot, mottle=0.10, seed=70 + si)
        st.data.materials.append(mat_stone)
        parts.append(st)

    # 9. Crooked Timber Lantern Post & Hanging Iron Lantern beside the entrance
    post = add_curved_tube(
        "LanternPost",
        [(1.74, -1.78, 0.0), (1.78, -1.80, 0.95), (1.72, -1.84, 1.85), (1.44, -1.94, 2.15), (1.18, -1.96, 2.08)],
        [0.12, 0.095, 0.082, 0.065, 0.048],
        segs=10, bark_bump=0.08, seed=80
    )
    paint_mesh(post, c_wood_base, c_wood_top, c_wood_bot, mottle=0.10, seed=80)
    post.data.materials.append(mat_wood)
    parts.append(post)

    lantern_cap = add_rock("LanternCap", 0.24, 0.24, 0.14, loc=(1.18, -1.96, 1.94), noise_amp=0.04, seed=81)
    paint_mesh(lantern_cap, col_srgb(0.18, 0.18, 0.20), col_srgb(0.28, 0.28, 0.30), col_srgb(0.10, 0.10, 0.12), mottle=0.04)
    lantern_cap.data.materials.append(mat_lantern_frame)
    parts.append(lantern_cap)

    lantern_base = add_rock("LanternBase", 0.18, 0.18, 0.08, loc=(1.18, -1.96, 1.56), noise_amp=0.03, seed=82)
    paint_mesh(lantern_base, col_srgb(0.18, 0.18, 0.20), col_srgb(0.28, 0.28, 0.30), col_srgb(0.10, 0.10, 0.12), mottle=0.04)
    lantern_base.data.materials.append(mat_lantern_frame)
    parts.append(lantern_base)

    lantern_glass = add_rock("LanternFlame", 0.15, 0.15, 0.20, loc=(1.18, -1.96, 1.75), noise_amp=0.02, seed=83)
    paint_mesh(lantern_glass, col_srgb(1.0, 0.78, 0.38), col_srgb(1.0, 0.90, 0.62), col_srgb(0.88, 0.54, 0.20), mottle=0.02)
    lantern_glass.data.materials.append(mat_glow)
    parts.append(lantern_glass)

    # 10. Weathered Stone Chimney Vent & Woodland Toadstools beside the left boulder
    chimney = add_curved_tube(
        "StoneChimney",
        [(-0.72, 1.05, 1.85), (-0.76, 1.08, 2.55), (-0.74, 1.06, 2.92)],
        [0.34, 0.28, 0.31],
        segs=10, bark_bump=0.08, seed=90
    )
    paint_mesh(chimney, c_stone_base, c_stone_top, c_stone_bot, mottle=0.14, seed=90)
    chimney.data.materials.append(mat_stone)
    parts.append(chimney)

    mush_specs = [
        (-1.84, -1.80, 0.22, 0.28),
        (-2.08, -1.60, 0.16, 0.20),
        (-1.64, -1.94, 0.13, 0.16),
    ]
    for mi, (mx, my, r_cap, h_stem) in enumerate(mush_specs):
        stem = add_curved_tube(f"MushStem_{mi}", [(mx, my, 0.0), (mx + 0.02, my - 0.02, h_stem)], [r_cap * 0.32, r_cap * 0.24], segs=8)
        paint_mesh(stem, col_srgb(0.76, 0.68, 0.54), col_srgb(0.84, 0.78, 0.64), col_srgb(0.54, 0.46, 0.35), mottle=0.05)
        stem.data.materials.append(mat_bedding)
        parts.append(stem)

        cap = add_rock(f"MushCap_{mi}", r_cap, r_cap, r_cap * 0.55, loc=(mx + 0.02, my - 0.02, h_stem + r_cap * 0.22), noise_amp=0.05, seed=95 + mi)
        paint_mesh(cap, col_srgb(0.68, 0.32, 0.16), col_srgb(0.80, 0.46, 0.22), col_srgb(0.46, 0.19, 0.09), mottle=0.08)
        cap.data.materials.append(mat_wood)
        parts.append(cap)

    # Join all parts into one clean mesh, ground minZ = 0, export GLB
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    den = bpy.context.view_layer.objects.active
    den.name = "FoxDen"
    set_smooth(den)

    min_z = min(v.co.z for v in den.data.vertices)
    for v in den.data.vertices:
        v.co.z -= min_z
    den.location = (0, 0, 0)
    den.data.update()

    out_path = os.path.join(OUT_DIR, "fox_den.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_lights=False,
        export_cameras=False,
        export_texcoords=True,
        export_normals=True,
        export_vertex_color="ACTIVE",
        export_materials="EXPORT",
    )
    print(f"Exported earthy woodland fox den to {out_path}")


if __name__ == "__main__":
    build_detailed_fox_den()
