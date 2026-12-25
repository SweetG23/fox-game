import bpy
import bmesh
import math
import os
import random
from mathutils import Vector, Euler, Matrix, noise

OUT_DIR = "/workspace/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_linear(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def col_srgb(r, g, b):
    """Convert intuitive sRGB 0..1 color to linear RGB for Blender BYTE_COLOR vertex colors."""
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def lerp_col(a, b, t):
    t = max(0.0, min(1.0, t))
    return (
        a[0] * (1.0 - t) + b[0] * t,
        a[1] * (1.0 - t) + b[1] * t,
        a[2] * (1.0 - t) + b[2] * t,
    )


def smoothstep(e0, e1, x):
    if e1 == e0:
        return 0.0 if x < e0 else 1.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def make_vc_material(
    name,
    roughness=0.82,
    metallic=0.0,
    emission_strength=0.0,
    emission_color=(1, 1, 1, 1),
):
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


def add_ellipsoid(name, radius_xyz, loc=(0, 0, 0), rot=(0, 0, 0), segs=20, rings=14, taper_y=0.0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    for v in bm.verts:
        scale_t = max(0.18, 1.0 + taper_y * v.co.y)
        v.co.x *= radius_xyz[0] * scale_t
        v.co.y *= radius_xyz[1]
        v.co.z *= radius_xyz[2] * scale_t
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj)
    return obj


def add_curved_tube(name, points, radii_xz, segs=20):
    """Build a smooth lofted organic tube with (rx, rz) elliptical cross-sections."""
    bm = bmesh.new()
    rings = []
    for idx, (pt, rad) in enumerate(zip(points, radii_xz)):
        p = Vector(pt)
        if idx == 0:
            tangent = (Vector(points[1]) - p).normalized()
        elif idx == len(points) - 1:
            tangent = (p - Vector(points[idx - 1])).normalized()
        else:
            tangent = (Vector(points[idx + 1]) - Vector(points[idx - 1])).normalized()
        up = Vector((0, 0, 1)) if abs(tangent.z) < 0.92 else Vector((0, 1, 0))
        side = tangent.cross(up).normalized()
        binorm = side.cross(tangent).normalized()

        rx, rz = rad if isinstance(rad, tuple) else (rad, rad)
        ring_verts = []
        for s in range(segs):
            ang = (s / segs) * math.pi * 2.0
            offset = side * (math.cos(ang) * rx) + binorm * (math.sin(ang) * rz)
            ring_verts.append(bm.verts.new(p + offset))
        rings.append(ring_verts)

    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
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


def add_cupped_ear(name, side, loc, rot):
    """Sculpt a tall, pointed, slightly cupped triangular red-fox ear."""
    bm = bmesh.new()
    # 7 vertical rings from base (z=0) to sharp tip (z=0.34)
    levels = [
        (0.00, 0.085, 0.044, 0.000),
        (0.05, 0.092, 0.042, 0.014),
        (0.11, 0.084, 0.036, 0.022),
        (0.18, 0.068, 0.029, 0.020),
        (0.25, 0.045, 0.021, 0.012),
        (0.30, 0.022, 0.013, 0.004),
        (0.345, 0.006, 0.006, 0.000),
    ]
    segs = 14
    rings = []
    for z, w, d, cup in levels:
        ring = []
        for s in range(segs):
            ang = (s / segs) * math.pi * 2.0
            cx = math.cos(ang) * w
            cy = math.sin(ang) * d
            # Front of ear is -Y; push center of front inward (+Y) for natural concave ear bowl
            if cy < 0:
                center_mask = max(0.0, 1.0 - (cx / max(w, 1e-4)) ** 2)
                cy += cup * center_mask
            ring.append(bm.verts.new((cx, cy, z)))
        rings.append(ring)

    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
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
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj)
    return obj


def join_and_remesh(objs, new_name, voxel_size=0.013, smooth_iters=6, decimate_ratio=0.45):
    """Join organic parts, voxel-remesh into a single seamless sculpted surface, smooth, and optimize."""
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = new_name

    # Voxel remesh fuses all intersecting forms into one seamless sculpted animal mesh
    rm = joined.modifiers.new(name="Remesh", type="REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = voxel_size
    rm.use_smooth_shade = True

    sm = joined.modifiers.new(name="Smooth", type="SMOOTH")
    sm.factor = 0.52
    sm.iterations = smooth_iters

    if decimate_ratio < 0.99:
        dec = joined.modifiers.new(name="Decimate", type="DECIMATE")
        dec.ratio = decimate_ratio

    bpy.ops.object.select_all(action="DESELECT")
    joined.select_set(True)
    bpy.context.view_layer.objects.active = joined
    for mod in list(joined.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)

    set_smooth(joined)
    return joined


def apply_fur_displacement(obj, region="body"):
    """Subtle organic fur-ruffle displacement along normals so silhouette feels plush, not plastic."""
    mesh = obj.data
    for v in mesh.vertices:
        p = v.co
        # Stretch noise along body length (Y) for directional fur ridges
        sample = Vector((p.x * 16.0, p.y * 7.5, p.z * 14.0))
        n = noise.noise(sample)
        amp = 0.0045
        if region == "body":
            # Extra plushness on chest ruff & neck mane
            chest_mask = smoothstep(-0.22, -0.45, p.y) * (1.0 - smoothstep(0.84, 0.98, p.z))
            amp = 0.004 + 0.009 * chest_mask
        elif region == "tail":
            # Plush bottle-brush waves along the tail
            amp = 0.011
        elif region == "head":
            # Extra fluff on flared cheeks, smooth on snout/face
            cheek_mask = smoothstep(0.11, 0.21, abs(p.x)) * smoothstep(-0.62, -0.46, p.y) * (1.0 - smoothstep(0.95, 1.05, p.z))
            snout_mask = smoothstep(-0.62, -0.78, p.y)
            amp = (0.002 + 0.008 * cheek_mask) * (1.0 - 0.7 * snout_mask)
        elif region == "leg":
            # Sleeker on lower legs, slightly fluffier on upper thigh
            amp = 0.002 + 0.003 * smoothstep(0.28, 0.50, p.z)
        v.co += v.normal * (n * amp)
    mesh.update()


def generate_triplanar_uvs(obj, scale=2.6):
    """Assign continuous directional UVs so fur-strand normal/detail maps flow cleanly along the body."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            if ax >= ay and ax >= az:
                # Side faces: U along Y (head-to-tail), V along Z
                uv_layer[loop_idx].uv = (v.y * scale, v.z * scale)
            elif az >= ax and az >= ay:
                # Top/bottom faces: U along Y (head-to-tail), V along X
                uv_layer[loop_idx].uv = (v.y * scale, v.x * scale)
            else:
                # Front/back faces: U along Z (vertical fur flow on chest), V along X
                uv_layer[loop_idx].uv = (v.z * scale, v.x * scale)


# ---------------------------------------------------------------------------
# TITLE-CARD-MATCHED PAINTERLY FUR PALETTE (calibrated from fox_in_enchanted_forest.jpeg)
# ---------------------------------------------------------------------------
C_RUSSET_BRIGHT = col_srgb(0.92, 0.43, 0.14)   # Vivid warm sunlit russet-orange (shoulders/head/back)
C_RUSSET_RICH   = col_srgb(0.80, 0.31, 0.09)   # Deep rich fox orange-russet
C_RUSSET_GOLD   = col_srgb(0.96, 0.58, 0.22)   # Golden-amber highlights on crown/back/ruff edge
C_RUSSET_DARK   = col_srgb(0.50, 0.18, 0.06)   # Warm auburn-sienna shadow transitions
C_SMOKY_GUARD   = col_srgb(0.32, 0.22, 0.18)   # Smoky grey-brown guard hairs on flanks & dorsal tail
C_CREAM_BRIGHT  = col_srgb(0.95, 0.93, 0.89)   # Crisp snowy-cream cheeks, throat, chest ruff, tail tip
C_CREAM_WARM    = col_srgb(0.84, 0.78, 0.70)   # Warm silver-cream shadowed ruff/belly
C_EAR_INNER     = col_srgb(0.90, 0.84, 0.76)   # Fluffy cream inner-ear fur
C_CHARCOAL      = col_srgb(0.11, 0.09, 0.09)   # Sleek dark charcoal ear backs/tips & leg stockings
C_CHARCOAL_MID  = col_srgb(0.24, 0.17, 0.14)   # Soft charcoal-brown transition at knees/ear rims


def fur_noise_3d(x, y, z):
    """Anisotropic painterly fur-strand noise stretched along fur flow."""
    n1 = noise.noise(Vector((x * 14.0, y * 6.0, z * 14.0)))
    n2 = noise.noise(Vector((x * 32.0, y * 13.0, z * 32.0))) * 0.45
    return n1 + n2


def paint_fox_part(obj, part_kind, world_offset=(0, 0, 0)):
    """Paint high-detail, feathered anatomical red-fox coat colors directly in 3D space."""
    mesh = obj.data
    if not mesh.color_attributes:
        mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    col_attr = mesh.color_attributes["Col"]
    ox, oy, oz = world_offset

    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            vi = mesh.loops[loop_idx].vertex_index
            v = mesh.vertices[vi]
            wx = v.co.x + ox
            wy = v.co.y + oy
            wz = v.co.z + oz
            nx, ny, nz = v.normal.x, v.normal.y, v.normal.z

            fn = fur_noise_3d(wx, wy, wz)
            # Subtle directional brushstroke variation
            brush = 1.0 + fn * 0.065

            if part_kind == "body":
                # Base coat: rich russet with golden-orange upper back/shoulders
                top_t = smoothstep(0.56, 0.80, wz + fn * 0.04)
                col = lerp_col(C_RUSSET_RICH, C_RUSSET_BRIGHT, top_t)
                gold_t = smoothstep(0.70, 0.84, wz + fn * 0.03) * smoothstep(0.15, -0.35, wy)
                col = lerp_col(col, C_RUSSET_GOLD, gold_t * 0.42)

                # Subtle smoky-brown guard-hair dusting on rear flanks / hips (just like title card!)
                flank_smoky = (
                    smoothstep(0.05, 0.42, wy + fn * 0.06)
                    * smoothstep(0.08, 0.19, abs(wx))
                    * (1.0 - smoothstep(0.70, 0.80, wz))
                    * smoothstep(0.46, 0.62, wz)
                )
                col = lerp_col(col, C_SMOKY_GUARD, flank_smoky * 0.58)

                # Lush cascading cream-white chest mane & throat bib (prominent in title card!)
                # Front chest faces -Y, extends from z=0.45 up to z=0.90, wrapping smoothly around front
                front_facing = smoothstep(0.05, -0.55, ny)
                chest_y = smoothstep(-0.24, -0.44, wy + fn * 0.045)
                chest_x = 1.0 - smoothstep(0.11, 0.21, abs(wx) - fn * 0.025)
                chest_z = smoothstep(0.42, 0.56, wz) * (1.0 - smoothstep(0.84, 0.96, wz))
                chest_mask = max(
                    chest_y * chest_x * chest_z,
                    front_facing * smoothstep(-0.30, -0.45, wy + fn * 0.035) * chest_z * 0.92,
                )
                # Blend bright cream at upper throat/chest and warm cream-gold on lower ruff edges
                ruff_col = lerp_col(C_CREAM_WARM, C_CREAM_BRIGHT, smoothstep(0.54, 0.82, wz + fn * 0.03))
                col = lerp_col(col, ruff_col, min(1.0, chest_mask * 1.15))

                # Soft cream-silver belly underneath
                belly_mask = smoothstep(-0.20, -0.75, nz) * smoothstep(0.55, 0.46, wz + fn * 0.025)
                col = lerp_col(col, C_CREAM_WARM, belly_mask * 0.88)

                # Gentle AO under belly and throat crease
                ao = (0.82 + 0.18 * (nz * 0.5 + 0.5)) * brush

            elif part_kind == "head":
                # Base coat: vibrant russet-orange on crown, forehead, snout bridge
                crown_t = smoothstep(0.95, 1.09, wz + fn * 0.025)
                col = lerp_col(C_RUSSET_RICH, C_RUSSET_BRIGHT, crown_t)
                col = lerp_col(col, C_RUSSET_GOLD, smoothstep(1.00, 1.10, wz) * 0.30)

                # Crisp snowy-cream cheeks, lower muzzle, upper lip & chin (iconic red-fox mask!)
                # White cheek line rises slightly toward outer flared cheek ruffs, dips under eye
                cheek_line_z = 0.942 + smoothstep(0.08, 0.20, abs(wx)) * 0.022 - smoothstep(-0.62, -0.78, wy) * 0.018
                white_face = 1.0 - smoothstep(cheek_line_z - 0.018, cheek_line_z + 0.022, wz + fn * 0.014)
                # Keep back of skull russet
                white_face *= smoothstep(-0.38, -0.50, wy + fn * 0.02)
                # Keep very tip of snout nose-area clean
                face_cream = lerp_col(C_CREAM_WARM, C_CREAM_BRIGHT, smoothstep(0.86, 0.95, wz))
                col = lerp_col(col, face_cream, white_face)

                # Delicate dark tear-stripe running from inner eye corner toward nose
                tear_dist = abs(abs(wx) - (0.072 - smoothstep(-0.68, -0.92, wy) * 0.042))
                tear_z = abs(wz - (0.975 - smoothstep(-0.68, -0.92, wy) * 0.045))
                tear_mask = (
                    (1.0 - smoothstep(0.008, 0.024, tear_dist))
                    * (1.0 - smoothstep(0.008, 0.022, tear_z))
                    * smoothstep(-0.66, -0.72, wy)
                    * (1.0 - smoothstep(-0.90, -0.96, wy))
                )
                col = lerp_col(col, C_CHARCOAL, tear_mask * 0.78)

                # Tall ears (above z = 1.06, |x| > 0.05)
                if wz > 1.055 and abs(wx) > 0.04:
                    ear_h = smoothstep(1.07, 1.38, wz + fn * 0.02)
                    # Back of ear (+Y normal) and upper tips/outer rims are dark charcoal-black!
                    ear_back = smoothstep(-0.10, 0.45, ny)
                    ear_tip = smoothstep(1.24, 1.37, wz + fn * 0.018)
                    dark_ear_mask = max(ear_tip, ear_back * smoothstep(1.09, 1.21, wz + fn * 0.02))
                    # Front concave bowl (-Y normal, lower-mid ear) has lush cream-white inner fur!
                    ear_front = smoothstep(0.05, -0.55, ny)
                    inner_mask = (
                        ear_front
                        * smoothstep(1.07, 1.14, wz)
                        * (1.0 - smoothstep(1.27, 1.36, wz + fn * 0.015))
                    )
                    col = lerp_col(col, C_EAR_INNER, inner_mask * 0.95)
                    col = lerp_col(col, C_CHARCOAL_MID, min(1.0, dark_ear_mask * 1.1) * 0.45)
                    col = lerp_col(col, C_CHARCOAL, smoothstep(0.28, 0.72, dark_ear_mask))

                ao = (0.85 + 0.15 * (nz * 0.5 + 0.5)) * brush

            elif part_kind == "tail":
                # Tail flows from base (y ~ 0.46) to tip (y ~ 1.62)
                tail_t = smoothstep(0.46, 1.56, wy + fn * 0.055)
                col = lerp_col(C_RUSSET_BRIGHT, C_RUSSET_RICH, smoothstep(0.0, 0.5, tail_t))
                # Smoky dark-brown guard-hair banding along upper/mid tail (signature title-card look!)
                smoky_band = (
                    smoothstep(0.14, 0.36, tail_t)
                    * (1.0 - smoothstep(0.68, 0.84, tail_t))
                    * smoothstep(-0.20, 0.65, nz + fn * 0.25)
                )
                col = lerp_col(col, C_SMOKY_GUARD, smoky_band * 0.68)
                # Generous soft feathered cream-white tail tip
                tip_mask = smoothstep(0.70, 0.86, tail_t)
                tip_col = lerp_col(C_CREAM_WARM, C_CREAM_BRIGHT, smoothstep(0.76, 0.96, tail_t))
                col = lerp_col(col, tip_col, tip_mask)
                ao = (0.80 + 0.20 * (nz * 0.5 + 0.5)) * brush

            else:  # "leg"
                # Upper leg is bright russet; smooth feathered transition at knee/hock (z ~ 0.31) into sleek dark charcoal stockings!
                stocking_t = 1.0 - smoothstep(0.23, 0.35, wz + fn * 0.030)
                upper_col = lerp_col(C_RUSSET_RICH, C_RUSSET_BRIGHT, smoothstep(0.32, 0.54, wz))
                # Subtle smoky shadow on back/outer thigh
                if wy > 0.15:
                    upper_col = lerp_col(upper_col, C_SMOKY_GUARD, smoothstep(0.34, 0.52, wz) * smoothstep(0.28, 0.44, wy) * 0.32)
                # Feathered charcoal-brown mid-transition to deep charcoal stocking & paw
                mid_col = lerp_col(upper_col, C_CHARCOAL_MID, smoothstep(0.0, 0.55, stocking_t))
                col = lerp_col(mid_col, C_CHARCOAL, smoothstep(0.42, 0.92, stocking_t))
                ao = (0.84 + 0.16 * (nz * 0.5 + 0.5)) * brush

            col_attr.data[loop_idx].color = (
                max(0.0, min(1.0, col[0] * ao)),
                max(0.0, min(1.0, col[1] * ao)),
                max(0.0, min(1.0, col[2] * ao)),
                1.0,
            )


def paint_solid(obj, base_col, top_col=None, bot_col=None):
    mesh = obj.data
    if not mesh.color_attributes:
        mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    col_attr = mesh.color_attributes["Col"]
    zs = [v.co.z for v in mesh.vertices]
    min_z, max_z = min(zs), max(zs)
    span_z = max(max_z - min_z, 1e-4)
    top_c = top_col if top_col else base_col
    bot_c = bot_col if bot_col else base_col
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index]
            t = (v.co.z - min_z) / span_z
            c = lerp_col(bot_c, base_col, t * 2.0) if t < 0.5 else lerp_col(base_col, top_c, (t - 0.5) * 2.0)
            col_attr.data[loop_idx].color = (c[0], c[1], c[2], 1.0)
    generate_triplanar_uvs(obj, scale=2.0)


def recenter_pivot(obj, pivot):
    px, py, pz = pivot
    for v in obj.data.vertices:
        v.co.x -= px
        v.co.y -= py
        v.co.z -= pz
    obj.location = pivot
    obj.data.update()


def build_fox():
    clear_scene()

    fur_mat = make_vc_material("FoxFur", roughness=0.84, metallic=0.0)
    nose_mat = make_vc_material("FoxNose", roughness=0.18, metallic=0.04)
    eye_iris_mat = make_vc_material(
        "FoxEyeIris",
        roughness=0.10,
        emission_strength=0.22,
        emission_color=(0.98, 0.58, 0.14, 1.0),
    )
    eye_dark_mat = make_vc_material("FoxEyeDark", roughness=0.05)
    eye_glint_mat = make_vc_material(
        "FoxEyeGlint",
        roughness=0.02,
        emission_strength=0.95,
        emission_color=(1.0, 0.99, 0.96, 1.0),
    )

    root = bpy.data.objects.new("FoxRoot", None)
    bpy.context.collection.objects.link(root)

    # =========================================================================
    # 1. SLEEK ANATOMICAL FOX BODY + LUSH CHEST MANE (Facing -Y in Blender -> +Z in Three.js)
    # =========================================================================
    body_parts = []
    # Graceful, lean canine spine & ribcage flowing smoothly into hips & tail root
    torso = add_curved_tube(
        "TorsoSpine",
        [
            (0.0, -0.44, 0.72),  # Base of neck / withers
            (0.0, -0.26, 0.70),  # Deep ribcage / shoulders
            (0.0, -0.04, 0.67),  # Mid ribcage
            (0.0,  0.18, 0.66),  # Lithe waist / loin
            (0.0,  0.38, 0.64),  # Pelvis / croup
            (0.0,  0.52, 0.61),  # Tail root
        ],
        [
            (0.132, 0.148),
            (0.162, 0.178),
            (0.152, 0.162),
            (0.144, 0.150),
            (0.152, 0.152),
            (0.112, 0.112),
        ],
        segs=20,
    )
    body_parts.append(torso)

    # Upright, slender, proud neck flowing smoothly into skull
    neck = add_curved_tube(
        "NeckCore",
        [
            (0.0, -0.34, 0.68),
            (0.0, -0.42, 0.80),
            (0.0, -0.47, 0.93),
        ],
        [
            (0.142, 0.156),
            (0.124, 0.136),
            (0.104, 0.106),
        ],
        segs=18,
    )
    body_parts.append(neck)

    # Prominent, plush cascading chest ruff / winter mane (iconic title-card silhouette!)
    chest_ruff = add_ellipsoid(
        "ChestRuff", (0.166, 0.165, 0.235), loc=(0, -0.42, 0.65),
        rot=(math.radians(-16), 0, 0), taper_y=-0.28
    )
    chest_plume = add_ellipsoid(
        "ChestPlume", (0.125, 0.120, 0.155), loc=(0, -0.46, 0.51),
        rot=(math.radians(-24), 0, 0), taper_y=-0.38
    )
    throat_fluff = add_ellipsoid(
        "ThroatFluff", (0.125, 0.130, 0.165), loc=(0, -0.47, 0.80),
        rot=(math.radians(16), 0, 0), taper_y=-0.22
    )
    shoulder_l = add_ellipsoid(
        "ShoulderL", (0.090, 0.155, 0.150), loc=(-0.105, -0.26, 0.66),
        rot=(math.radians(10), 0, math.radians(-6))
    )
    shoulder_r = add_ellipsoid(
        "ShoulderR", (0.090, 0.155, 0.150), loc=(0.105, -0.26, 0.66),
        rot=(math.radians(10), 0, math.radians(6))
    )
    haunch_l = add_ellipsoid(
        "HaunchL", (0.088, 0.160, 0.148), loc=(-0.100, 0.31, 0.61),
        rot=(math.radians(-12), 0, math.radians(5))
    )
    haunch_r = add_ellipsoid(
        "HaunchR", (0.088, 0.160, 0.148), loc=(0.100, 0.31, 0.61),
        rot=(math.radians(-12), 0, math.radians(-5))
    )
    body_parts.extend([chest_ruff, chest_plume, throat_fluff, shoulder_l, shoulder_r, haunch_l, haunch_r])

    body = join_and_remesh(body_parts, "FoxBody", voxel_size=0.015, smooth_iters=7, decimate_ratio=0.32)
    apply_fur_displacement(body, "body")
    paint_fox_part(body, "body")
    generate_triplanar_uvs(body, scale=2.6)
    body.data.materials.append(fur_mat)
    recenter_pivot(body, (0.0, 0.0, 0.60))
    body.parent = root

    # =========================================================================
    # 2. NOBLE VULPINE HEAD (Sharp tapered snout, flared white cheeks, tall cupped ears, amber eyes)
    # =========================================================================
    head_fur_parts = []
    skull = add_ellipsoid("Skull", (0.148, 0.185, 0.142), loc=(0, -0.50, 0.995), taper_y=0.14)
    forehead = add_ellipsoid(
        "Forehead", (0.112, 0.135, 0.095), loc=(0, -0.585, 1.032),
        rot=(math.radians(-16), 0, 0), taper_y=0.22
    )
    # Flared white cheek ruffs framing the face (triangular vulpine silhouette)
    cheek_l = add_ellipsoid(
        "CheekL", (0.118, 0.115, 0.078), loc=(-0.142, -0.51, 0.932),
        rot=(0, math.radians(-10), math.radians(-26)), taper_y=-0.32
    )
    cheek_r = add_ellipsoid(
        "CheekR", (0.118, 0.115, 0.078), loc=(0.142, -0.51, 0.932),
        rot=(0, math.radians(10), math.radians(26)), taper_y=-0.32
    )
    # Sleek, finely tapered upper fox snout (lower jaw is articulated separately for chomping!)
    snout = add_curved_tube(
        "Snout",
        [
            (0.0, -0.58, 0.978),
            (0.0, -0.71, 0.960),
            (0.0, -0.85, 0.948),
            (0.0, -0.96, 0.942),
        ],
        [
            (0.098, 0.080),
            (0.068, 0.056),
            (0.044, 0.038),
            (0.028, 0.024),
        ],
        segs=18,
    )
    head_fur_parts.extend([skull, forehead, cheek_l, cheek_r, snout])

    # Tall, stately, cupped pointed triangular fox ears (matching title card!)
    for side in (-1, 1):
        ear = add_cupped_ear(
            f"Ear_{side}",
            side,
            loc=(side * 0.105, -0.475, 1.075),
            rot=(math.radians(-8), side * math.radians(16), side * math.radians(-12)),
        )
        head_fur_parts.append(ear)

    head_fur = join_and_remesh(head_fur_parts, "FoxHeadFur", voxel_size=0.010, smooth_iters=5, decimate_ratio=0.45)
    apply_fur_displacement(head_fur, "head")
    paint_fox_part(head_fur, "head")
    generate_triplanar_uvs(head_fur, scale=3.2)
    head_fur.data.materials.append(fur_mat)

    # Crisp glossy black nose, expressive almond amber eyes & subtle upper mouth roof (un-remeshed for sharp detail!)
    head_detail_parts = [head_fur]

    mouth_mat = make_vc_material("FoxMouth", roughness=0.45, metallic=0.0)
    upper_palate = add_ellipsoid(
        "UpperPalate", (0.036, 0.125, 0.018),
        loc=(0, -0.76, 0.922), segs=12, rings=8, taper_y=0.35
    )
    paint_solid(upper_palate, col_srgb(0.42, 0.16, 0.18), col_srgb(0.32, 0.11, 0.13), col_srgb(0.55, 0.22, 0.24))
    upper_palate.data.materials.append(mouth_mat)
    head_detail_parts.append(upper_palate)

    nose = add_ellipsoid("Nose", (0.032, 0.032, 0.025), loc=(0, -0.975, 0.942), segs=16, rings=10)
    paint_solid(nose, col_srgb(0.06, 0.055, 0.055), col_srgb(0.16, 0.15, 0.15), col_srgb(0.03, 0.03, 0.03))
    nose.data.materials.append(nose_mat)
    head_detail_parts.append(nose)

    for side in (-1, 1):
        # Dark almond eyelid rim
        eyelid = add_ellipsoid(
            f"Eyelid_{side}", (0.030, 0.028, 0.028),
            loc=(side * 0.088, -0.648, 1.002),
            rot=(0, 0, side * math.radians(22)), segs=14, rings=10
        )
        paint_solid(eyelid, col_srgb(0.06, 0.045, 0.04))
        eyelid.data.materials.append(eye_dark_mat)
        head_detail_parts.append(eyelid)

        # Warm amber-gold iris
        iris = add_ellipsoid(
            f"EyeIris_{side}", (0.023, 0.023, 0.024),
            loc=(side * 0.094, -0.662, 1.003), segs=14, rings=10
        )
        paint_solid(iris, col_srgb(0.88, 0.48, 0.10), col_srgb(0.98, 0.78, 0.28), col_srgb(0.42, 0.16, 0.04))
        iris.data.materials.append(eye_iris_mat)
        head_detail_parts.append(iris)

        # Crisp dark slit/round pupil
        pupil = add_ellipsoid(
            f"EyePupil_{side}", (0.011, 0.013, 0.018),
            loc=(side * 0.099, -0.677, 1.003), segs=12, rings=8
        )
        paint_solid(pupil, col_srgb(0.02, 0.02, 0.025))
        pupil.data.materials.append(eye_dark_mat)
        head_detail_parts.append(pupil)

        # Bright painterly eye catchlight
        glint = add_ellipsoid(
            f"EyeGlint_{side}", (0.0065, 0.0065, 0.0075),
            loc=(side * 0.102, -0.680, 1.013), segs=8, rings=6
        )
        paint_solid(glint, col_srgb(1.0, 0.99, 0.96))
        glint.data.materials.append(eye_glint_mat)
        head_detail_parts.append(glint)

    bpy.ops.object.select_all(action="DESELECT")
    for o in head_detail_parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = head_fur
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    head = bpy.context.view_layer.objects.active
    head.name = "FoxHead"
    set_smooth(head)
    recenter_pivot(head, (0.0, -0.46, 0.93))
    head.parent = root

    # Articulated Lower Jaw + Pink Tongue (child of FoxHead, pivoted at jaw hinge!)
    jaw_outer = add_ellipsoid(
        "LowerJawOuter", (0.056, 0.175, 0.036),
        loc=(0.0, -0.75, 0.896),
        rot=(math.radians(3), 0, 0),
        segs=16, rings=12, taper_y=0.40
    )
    paint_solid(jaw_outer, C_CREAM_BRIGHT, C_CREAM_BRIGHT, C_CREAM_WARM)
    jaw_outer.data.materials.append(fur_mat)

    tongue = add_ellipsoid(
        "FoxTongue", (0.032, 0.120, 0.016),
        loc=(0.0, -0.77, 0.916),
        rot=(math.radians(2), 0, 0),
        segs=12, rings=8, taper_y=0.35
    )
    paint_solid(tongue, col_srgb(0.84, 0.36, 0.42), col_srgb(0.92, 0.46, 0.50), col_srgb(0.62, 0.22, 0.28))
    tongue.data.materials.append(mouth_mat)

    bpy.ops.object.select_all(action="DESELECT")
    jaw_outer.select_set(True)
    tongue.select_set(True)
    bpy.context.view_layer.objects.active = jaw_outer
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    jaw_obj = bpy.context.view_layer.objects.active
    jaw_obj.name = "FoxJaw"
    set_smooth(jaw_obj)
    # Pivot at jaw hinge in world coords, then parent to FoxHead (preserve local offset)
    jaw_hinge = (0.0, -0.60, 0.905)
    recenter_pivot(jaw_obj, jaw_hinge)
    jaw_obj.parent = head
    jaw_obj.location = (
        jaw_hinge[0] - 0.0,
        jaw_hinge[1] - (-0.46),
        jaw_hinge[2] - 0.93,
    )

    # =========================================================================
    # 3. GRAND, LUSH SWEEPING BOTTLE-BRUSH TAIL (Smoky dorsal band + cream-white tip)
    # =========================================================================
    tail_parts = []
    tail_main = add_curved_tube(
        "TailCore",
        [
            (0.0, 0.46, 0.60),
            (0.0, 0.64, 0.56),
            (0.0, 0.88, 0.45),
            (0.0, 1.14, 0.34),
            (0.0, 1.38, 0.27),
            (0.0, 1.56, 0.25),
            (0.0, 1.66, 0.26),
        ],
        [
            (0.115, 0.118),
            (0.155, 0.162),
            (0.195, 0.205),
            (0.190, 0.195),
            (0.145, 0.148),
            (0.075, 0.078),
            (0.018, 0.018),
        ],
        segs=20,
    )
    tail_parts.append(tail_main)

    # Soft feathered fur plumes along tail sides for plush painterly silhouette
    for side in (-1, 1):
        p1 = add_ellipsoid(
            f"TailPlume1_{side}", (0.085, 0.22, 0.105),
            loc=(side * 0.12, 0.85, 0.46),
            rot=(math.radians(-22), 0, side * math.radians(-16)), taper_y=-0.35
        )
        p2 = add_ellipsoid(
            f"TailPlume2_{side}", (0.078, 0.21, 0.095),
            loc=(side * 0.11, 1.15, 0.34),
            rot=(math.radians(-16), 0, side * math.radians(-14)), taper_y=-0.38
        )
        tail_parts.extend([p1, p2])

    tail = join_and_remesh(tail_parts, "FoxTail", voxel_size=0.014, smooth_iters=6, decimate_ratio=0.34)
    apply_fur_displacement(tail, "tail")
    paint_fox_part(tail, "tail")
    generate_triplanar_uvs(tail, scale=2.4)
    tail.data.materials.append(fur_mat)
    recenter_pivot(tail, (0.0, 0.48, 0.60))
    tail.parent = root

    # =========================================================================
    # 4. TALL, SLENDER, GRACEFUL LEGS WITH SLEEK DARK CHARCOAL STOCKINGS
    # =========================================================================
    leg_specs = [
        ("Leg_FL", -0.118, -0.27, 0.57, True),
        ("Leg_FR",  0.118, -0.27, 0.57, True),
        ("Leg_BL", -0.118,  0.31, 0.58, False),
        ("Leg_BR",  0.118,  0.31, 0.58, False),
    ]
    for lname, lx, ly, lz, is_front in leg_specs:
        lparts = []
        if is_front:
            # Slender elegant front leg: shoulder -> elbow -> straight slim forearm -> pastern -> neat paw
            limb = add_curved_tube(
                f"{lname}_tube",
                [
                    (lx, ly, lz + 0.04),
                    (lx, ly + 0.025, lz - 0.15),
                    (lx, ly + 0.010, lz - 0.28),
                    (lx, ly - 0.005, 0.12),
                    (lx, ly - 0.025, 0.032),
                ],
                [
                    (0.068, 0.082),
                    (0.046, 0.052),
                    (0.036, 0.038),
                    (0.029, 0.030),
                    (0.032, 0.026),
                ],
                segs=16,
            )
            paw = add_ellipsoid(
                f"{lname}_paw", (0.038, 0.062, 0.025),
                loc=(lx, ly - 0.048, 0.025)
            )
            lparts.extend([limb, paw])
        else:
            # Graceful canine hind leg: muscular thigh -> stifle -> angled hock -> slim vertical metatarsus -> paw
            limb = add_curved_tube(
                f"{lname}_tube",
                [
                    (lx, ly - 0.01, lz + 0.04),
                    (lx, ly - 0.04, lz - 0.12),
                    (lx, ly + 0.055, lz - 0.27),
                    (lx, ly + 0.025, 0.13),
                    (lx, ly - 0.010, 0.032),
                ],
                [
                    (0.074, 0.105),
                    (0.056, 0.072),
                    (0.038, 0.046),
                    (0.029, 0.031),
                    (0.032, 0.026),
                ],
                segs=16,
            )
            paw = add_ellipsoid(
                f"{lname}_paw", (0.038, 0.062, 0.025),
                loc=(lx, ly - 0.034, 0.025)
            )
            lparts.extend([limb, paw])

        leg = join_and_remesh(lparts, lname, voxel_size=0.010, smooth_iters=4, decimate_ratio=0.45)
        apply_fur_displacement(leg, "leg")
        paint_fox_part(leg, "leg")
        generate_triplanar_uvs(leg, scale=3.0)
        leg.data.materials.append(fur_mat)
        recenter_pivot(leg, (lx, ly, lz))
        leg.parent = root

    # Ensure ground contact minZ = 0 exactly across all meshes
    bpy.context.view_layer.update()
    min_z = 999.0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            mw = obj.matrix_world
            for v in obj.data.vertices:
                wz = (mw @ v.co).z
                if wz < min_z:
                    min_z = wz
    if abs(min_z) > 1e-4:
        for obj in bpy.data.objects:
            if obj.parent == root:
                obj.location.z -= min_z
        bpy.context.view_layer.update()

    out_path = os.path.join(OUT_DIR, "fox.glb")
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
    print(f"Exported sculpted title-card fox to {out_path}")


if __name__ == "__main__":
    build_fox()
