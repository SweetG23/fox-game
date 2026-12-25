import bpy
import bmesh
import math
import os
import random
from mathutils import Vector, Euler, Matrix

OUT_DIR = "/workspace/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_vc_material(
    name,
    roughness=0.72,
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


def paint_mesh_with_ao(
    obj,
    base_color,
    top_color=None,
    bottom_color=None,
    grad_axis="Z",
    mottle=0.06,
    speckle_color=None,
    speckle_chance=0.0,
    seed=42,
):
    """Assign painterly vertex colors with height/axis gradient, pseudo-AO, brushwork mottling, and UV unwrap."""
    mesh = obj.data
    if not mesh.color_attributes:
        mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    col_attr = mesh.color_attributes["Col"]

    verts = mesh.vertices
    if not verts:
        return
    xs = [v.co.x for v in verts]
    ys = [v.co.y for v in verts]
    zs = [v.co.z for v in verts]
    min_x, max_x = min(xs), max(xs)
    span_x = max(max_x - min_x, 1e-4)
    min_y, max_y = min(ys), max(ys)
    span_y = max(max_y - min_y, 1e-4)
    min_z, max_z = min(zs), max(zs)
    span_z = max(max_z - min_z, 1e-4)

    top_c = top_color if top_color else tuple(min(1.0, c * 1.18) for c in base_color)
    bot_c = bottom_color if bottom_color else tuple(max(0.0, c * 0.68) for c in base_color)
    rng = random.Random(seed)

    v_noise = [
        1.0 + (rng.random() * 2.0 - 1.0) * mottle
        for _ in range(len(verts))
    ]
    v_speckle = [
        (speckle_color is not None and rng.random() < speckle_chance)
        for _ in range(len(verts))
    ]

    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            vi = mesh.loops[loop_idx].vertex_index
            v = mesh.vertices[vi]
            if grad_axis == "Z":
                t = (v.co.z - min_z) / span_z
            elif grad_axis == "X":
                t = (v.co.x - min_x) / span_x
            else:
                t = (v.co.y - min_y) / span_y
            t = max(0.0, min(1.0, t))
            nz = max(0.0, min(1.0, v.normal.z * 0.5 + 0.5))
            ao = (0.78 + 0.22 * nz) * v_noise[vi]

            if v_speckle[vi] and speckle_color is not None:
                r, g, b = speckle_color
            else:
                if t >= 0.5:
                    f = (t - 0.5) * 2.0
                    r = (base_color[0] * (1 - f) + top_c[0] * f) * ao
                    g = (base_color[1] * (1 - f) + top_c[1] * f) * ao
                    b = (base_color[2] * (1 - f) + top_c[2] * f) * ao
                else:
                    f = t * 2.0
                    r = (bot_c[0] * (1 - f) + base_color[0] * f) * ao
                    g = (bot_c[1] * (1 - f) + base_color[1] * f) * ao
                    b = (bot_c[2] * (1 - f) + base_color[2] * f) * ao

            col_attr.data[loop_idx].color = (
                max(0.0, min(1.0, r)),
                max(0.0, min(1.0, g)),
                max(0.0, min(1.0, b)),
                1.0,
            )

    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index]
            uv_layer[loop_idx].uv = (v.co.x * 0.5 + 0.5, v.co.z * 0.5 + 0.5)


def set_smooth(obj):
    for p in obj.data.polygons:
        p.use_smooth = True


def add_sculpted_ellipsoid(
    name,
    radius_xyz,
    loc=(0, 0, 0),
    rot=(0, 0, 0),
    segs=16,
    rings=12,
    taper_y=0.0,
    noise_amp=0.0,
    seed=7,
):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    rng = random.Random(seed)
    for v in bm.verts:
        scale_t = 1.0 + taper_y * v.co.y
        n = 1.0 + (rng.random() * 2.0 - 1.0) * noise_amp if noise_amp > 0 else 1.0
        v.co.x *= radius_xyz[0] * max(0.22, scale_t) * n
        v.co.y *= radius_xyz[1] * n
        v.co.z *= radius_xyz[2] * max(0.22, scale_t) * n
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj)
    return obj


def add_tapered_limb(name, r_top, r_bot, length, segs=12, loc=(0, 0, 0), rot=(0, 0, 0)):
    """Creates a tapered limb with origin at TOP (z=0) extending down to z=-length."""
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=length,
    )
    for v in bm.verts:
        v.co.z -= length * 0.5
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj)
    return obj


def add_curved_tube(name, points, radii, segs=10, smooth=True):
    """Builds a smooth organic curved tube (gnarled trunks, branches, roots, mushroom stems)."""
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

        ring_verts = []
        for s in range(segs):
            ang = (s / segs) * math.pi * 2.0
            offset = (side * math.cos(ang) + binorm * math.sin(ang)) * rad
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
    if smooth:
        set_smooth(obj)
    return obj


def add_crystal_spire(name, radius, height, sides=6, loc=(0, 0, 0), rot=(0, 0, 0)):
    """Faceted crystal column with pointed hexagonal crown."""
    bm = bmesh.new()
    body_h = height * 0.76
    base_ring = []
    mid_ring = []
    for i in range(sides):
        ang = (i / sides) * math.pi * 2.0
        base_ring.append(bm.verts.new((math.cos(ang) * radius, math.sin(ang) * radius, 0.0)))
        mid_ring.append(bm.verts.new((math.cos(ang) * radius * 0.84, math.sin(ang) * radius * 0.84, body_h)))
    tip = bm.verts.new((0.0, 0.0, height))

    bm.faces.new(list(reversed(base_ring)))
    for i in range(sides):
        ni = (i + 1) % sides
        bm.faces.new((base_ring[i], base_ring[ni], mid_ring[ni], mid_ring[i]))
        bm.faces.new((mid_ring[i], mid_ring[ni], tip))

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    return obj


def add_prism(name, radius, height, sides=6, loc=(0, 0, 0), rot=(0, 0, 0), smooth=False):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=sides,
        radius1=radius,
        radius2=radius,
        depth=height,
    )
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    if smooth:
        set_smooth(obj)
    return obj


def add_ring(name, major_r, minor_r, maj_segs=28, min_segs=10, loc=(0, 0, 0), rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r,
        minor_radius=minor_r,
        major_segments=maj_segs,
        minor_segments=min_segs,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    set_smooth(obj)
    return obj


def join_objects(objs, new_name, pivot=(0, 0, 0)):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = new_name
    px, py, pz = pivot
    for v in joined.data.vertices:
        v.co.x -= px
        v.co.y -= py
        v.co.z -= pz
    joined.location = pivot
    return joined


def export_glb(filepath):
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        export_lights=False,
        export_cameras=False,
        export_texcoords=True,
        export_normals=True,
        export_vertex_color="ACTIVE",
        export_materials="EXPORT",
    )
    print(f"Exported {filepath}")


# ---------------------------------------------------------------------------
# 1. RUSSET FOX (Finely sculpted, painterly storybook fantasy proportions)
# Facing -Y in Blender -> +Z in Three.js
# ---------------------------------------------------------------------------
def build_fox():
    clear_scene()
    fur_mat = make_vc_material("FoxFur", roughness=0.80)
    nose_mat = make_vc_material("FoxNose", roughness=0.22)
    eye_iris_mat = make_vc_material(
        "FoxEyeIris",
        roughness=0.12,
        emission_strength=0.26,
        emission_color=(0.98, 0.62, 0.14, 1.0),
    )
    eye_dark_mat = make_vc_material("FoxEyeDark", roughness=0.06)
    eye_glint_mat = make_vc_material(
        "FoxEyeGlint",
        roughness=0.04,
        emission_strength=0.78,
        emission_color=(1.0, 0.99, 0.95, 1.0),
    )

    # Rich fiery russet-orange fox palette matching assets/cover.jpg (calibrated for ACESFilmic sRGB)
    russet = (0.64, 0.14, 0.015)
    russet_hi = (0.86, 0.28, 0.032)
    russet_mid = (0.48, 0.10, 0.012)
    russet_lo = (0.26, 0.05, 0.008)
    sienna = (0.34, 0.08, 0.014)
    smoky_tail = (0.18, 0.07, 0.04)
    cream = (0.80, 0.76, 0.70)
    cream_hi = (0.88, 0.85, 0.80)
    cream_lo = (0.62, 0.54, 0.44)
    dark_ear = (0.05, 0.04, 0.038)
    dark_paw = (0.045, 0.038, 0.035)
    dark_paw_hi = (0.14, 0.09, 0.06)
    inner_pink = (0.76, 0.60, 0.52)

    root = bpy.data.objects.new("FoxRoot", None)
    bpy.context.collection.objects.link(root)

    # --- SLEEK, REGAL CONTINUOUS BODY & LUSH LAYERED CREAM CHEST MANE (matching cover.jpg) ---
    torso_core = add_curved_tube(
        "TorsoCore",
        [
            (0.0, -0.40, 0.67),
            (0.0, -0.22, 0.65),
            (0.0,  0.02, 0.63),
            (0.0,  0.24, 0.625),
            (0.0,  0.42, 0.61),
            (0.0,  0.50, 0.595),
        ],
        [0.148, 0.212, 0.185, 0.198, 0.162, 0.095],
        segs=20,
    )
    for v in torso_core.data.vertices:
        v.co.x *= 0.88
        v.co.z = 0.63 + (v.co.z - 0.63) * 1.08
    shoulder_mantle = add_sculpted_ellipsoid(
        "ShoulderMantle", (0.182, 0.24, 0.14), loc=(0, -0.23, 0.735),
        rot=(math.radians(14), 0, 0), segs=18, rings=12, taper_y=-0.16, noise_amp=0.020, seed=14
    )
    for p in (torso_core, shoulder_mantle):
        paint_mesh_with_ao(p, russet, russet_hi, russet_lo, mottle=0.075, seed=21)
        p.data.materials.append(fur_mat)

    # Graceful upright neck transitioning smoothly into noble fox head
    neck = add_sculpted_ellipsoid(
        "Neck", (0.136, 0.160, 0.245), loc=(0, -0.40, 0.815),
        rot=(math.radians(24), 0, 0), segs=18, rings=12, taper_y=-0.12, noise_amp=0.018, seed=16
    )
    paint_mesh_with_ao(neck, russet, russet_hi, russet_mid, mottle=0.06, seed=22)
    neck.data.materials.append(fur_mat)

    # Lush, full, cascading warm cream-white chest mane / ruff (prominent in cover.jpg!)
    ruff_center = add_sculpted_ellipsoid(
        "ChestRuffCenter", (0.168, 0.205, 0.265), loc=(0, -0.435, 0.635),
        rot=(math.radians(-16), 0, 0), segs=18, rings=12, taper_y=-0.30, noise_amp=0.028, seed=17
    )
    ruff_throat = add_sculpted_ellipsoid(
        "ThroatBib", (0.132, 0.155, 0.195), loc=(0, -0.465, 0.775),
        rot=(math.radians(18), 0, 0), segs=16, rings=10, taper_y=-0.24, noise_amp=0.022, seed=18
    )
    ruff_plume = add_sculpted_ellipsoid(
        "ChestPlumeLow", (0.125, 0.145, 0.165), loc=(0, -0.465, 0.515),
        rot=(math.radians(-26), 0, 0), segs=14, rings=10, taper_y=-0.38, noise_amp=0.026, seed=25
    )
    ruff_l = add_sculpted_ellipsoid(
        "ChestTuftL", (0.112, 0.165, 0.205), loc=(-0.118, -0.375, 0.645),
        rot=(math.radians(-12), math.radians(-18), math.radians(-14)),
        segs=14, rings=10, taper_y=-0.32, noise_amp=0.026, seed=19
    )
    ruff_r = add_sculpted_ellipsoid(
        "ChestTuftR", (0.112, 0.165, 0.205), loc=(0.118, -0.375, 0.645),
        rot=(math.radians(-12), math.radians(18), math.radians(14)),
        segs=14, rings=10, taper_y=-0.32, noise_amp=0.026, seed=20
    )
    belly = add_sculpted_ellipsoid(
        "Belly", (0.125, 0.36, 0.095), loc=(0, 0.02, 0.495),
        segs=16, rings=10, noise_amp=0.015, seed=23
    )
    for p in (ruff_center, ruff_throat, ruff_plume, ruff_l, ruff_r, belly):
        paint_mesh_with_ao(p, cream, cream_hi, cream_lo, mottle=0.04, seed=24)
        p.data.materials.append(fur_mat)

    body = join_objects(
        [torso_core, shoulder_mantle, neck, ruff_center, ruff_throat, ruff_plume, ruff_l, ruff_r, belly],
        "FoxBody",
        pivot=(0, 0, 0.60),
    )
    body.parent = root

    # --- NOBLE, EXPRESSIVE FOX HEAD (slender tapered snout, crisp white cheeks, tall dark-rimmed ears) ---
    skull = add_sculpted_ellipsoid(
        "Skull", (0.170, 0.210, 0.162), loc=(0, -0.505, 0.985),
        segs=20, rings=14, taper_y=0.14, noise_amp=0.016, seed=30
    )
    forehead = add_sculpted_ellipsoid(
        "Forehead", (0.128, 0.150, 0.106), loc=(0, -0.580, 1.028),
        rot=(math.radians(-14), 0, 0), segs=16, rings=12, taper_y=0.18, noise_amp=0.014, seed=31
    )
    for p in (skull, forehead):
        paint_mesh_with_ao(p, russet, russet_hi, russet_lo, mottle=0.055, seed=32)
        p.data.materials.append(fur_mat)

    # Flared crisp white cheek ruffs framing the face (iconic cover.jpg silhouette)
    cheek_base = add_sculpted_ellipsoid(
        "CheekBase", (0.195, 0.145, 0.098), loc=(0, -0.52, 0.910),
        segs=16, rings=10, noise_amp=0.024, seed=33
    )
    cheek_l = add_sculpted_ellipsoid(
        "CheekTuftL", (0.110, 0.125, 0.072), loc=(-0.178, -0.500, 0.910),
        rot=(0, math.radians(-12), math.radians(-28)), segs=14, rings=10, taper_y=-0.34, noise_amp=0.026, seed=34
    )
    cheek_r = add_sculpted_ellipsoid(
        "CheekTuftR", (0.110, 0.125, 0.072), loc=(0.178, -0.500, 0.910),
        rot=(0, math.radians(12), math.radians(28)), segs=14, rings=10, taper_y=-0.34, noise_amp=0.026, seed=35
    )
    for p in (cheek_base, cheek_l, cheek_r):
        paint_mesh_with_ao(p, cream, cream_hi, cream_lo, mottle=0.035, seed=36)
        p.data.materials.append(fur_mat)

    # Sleek, finely tapered fox snout & crisp white lower muzzle/chin
    snout_bridge = add_sculpted_ellipsoid(
        "SnoutBridge", (0.072, 0.245, 0.062), loc=(0, -0.745, 0.945),
        rot=(math.radians(-6), 0, 0), segs=18, rings=12, taper_y=0.48, noise_amp=0.010, seed=37
    )
    paint_mesh_with_ao(snout_bridge, russet, russet_hi, russet_mid, mottle=0.04, seed=38)
    snout_bridge.data.materials.append(fur_mat)

    muzzle_l = add_sculpted_ellipsoid(
        "MuzzlePadL", (0.046, 0.130, 0.038), loc=(-0.042, -0.765, 0.912),
        rot=(0, 0, math.radians(-10)), segs=12, rings=8, taper_y=0.38, noise_amp=0.01, seed=39
    )
    muzzle_r = add_sculpted_ellipsoid(
        "MuzzlePadR", (0.046, 0.130, 0.038), loc=(0.042, -0.765, 0.912),
        rot=(0, 0, math.radians(10)), segs=12, rings=8, taper_y=0.38, noise_amp=0.01, seed=40
    )
    jaw = add_sculpted_ellipsoid(
        "Jaw", (0.054, 0.190, 0.036), loc=(0, -0.715, 0.885),
        rot=(math.radians(4), 0, 0), segs=14, rings=10, taper_y=0.40, noise_amp=0.01, seed=41
    )
    for p in (muzzle_l, muzzle_r, jaw):
        paint_mesh_with_ao(p, cream, cream_hi, cream_lo, mottle=0.025, seed=42)
        p.data.materials.append(fur_mat)

    head_parts = [skull, forehead, cheek_base, cheek_l, cheek_r, snout_bridge, muzzle_l, muzzle_r, jaw]
    for side in (-1, 1):
        stripe = add_sculpted_ellipsoid(
            f"TearStripe_{side}", (0.018, 0.105, 0.017),
            loc=(side * 0.066, -0.705, 0.946),
            rot=(math.radians(-8), 0, side * math.radians(14)),
            segs=10, rings=8, taper_y=0.36
        )
        paint_mesh_with_ao(stripe, dark_ear, sienna, (0.04, 0.03, 0.03), mottle=0.03)
        stripe.data.materials.append(fur_mat)
        head_parts.append(stripe)

    # Crisp glossy black nose tip
    nose = add_sculpted_ellipsoid(
        "Nose", (0.036, 0.038, 0.028), loc=(0, -0.975, 0.936),
        segs=14, rings=10, taper_y=0.20
    )
    paint_mesh_with_ao(nose, (0.04, 0.035, 0.035), (0.14, 0.13, 0.13), (0.015, 0.015, 0.015))
    nose.data.materials.append(nose_mat)
    head_parts.append(nose)

    # Tall, alert, stately pointed fox ears with dark charcoal rims/tips & creamy inner ear fur
    for side in (-1, 1):
        ear_outer = add_tapered_limb(
            f"EarOuter_{side}", 0.011, 0.096, 0.35, segs=14,
            loc=(side * 0.128, -0.465, 1.395),
            rot=(math.radians(-10), side * math.radians(-14), side * math.radians(8)),
        )
        for v in ear_outer.data.vertices:
            v.co.y *= 0.58
        paint_mesh_with_ao(ear_outer, russet, dark_ear, russet_mid, grad_axis="Z", mottle=0.05, seed=50 + side)
        ear_outer.data.materials.append(fur_mat)
        head_parts.append(ear_outer)

        ear_tip = add_tapered_limb(
            f"EarTip_{side}", 0.008, 0.048, 0.13, segs=12,
            loc=(side * 0.136, -0.455, 1.415),
            rot=(math.radians(-10), side * math.radians(-14), side * math.radians(8)),
        )
        for v in ear_tip.data.vertices:
            v.co.y *= 0.58
        paint_mesh_with_ao(ear_tip, dark_ear, (0.04, 0.035, 0.035), dark_paw_hi)
        ear_tip.data.materials.append(fur_mat)
        head_parts.append(ear_tip)

        ear_inner = add_tapered_limb(
            f"EarInner_{side}", 0.008, 0.062, 0.25, segs=10,
            loc=(side * 0.120, -0.498, 1.305),
            rot=(math.radians(-10), side * math.radians(-14), side * math.radians(8)),
        )
        for v in ear_inner.data.vertices:
            v.co.y *= 0.42
        paint_mesh_with_ao(ear_inner, cream, cream_hi, inner_pink)
        ear_inner.data.materials.append(fur_mat)
        head_parts.append(ear_inner)

        tuft1 = add_sculpted_ellipsoid(
            f"EarTuftA_{side}", (0.038, 0.022, 0.076),
            loc=(side * 0.102, -0.506, 1.165),
            rot=(math.radians(-8), side * math.radians(24), side * math.radians(10)),
            segs=10, rings=8, taper_y=-0.26, noise_amp=0.03
        )
        tuft2 = add_sculpted_ellipsoid(
            f"EarTuftB_{side}", (0.030, 0.018, 0.058),
            loc=(side * 0.118, -0.502, 1.225),
            rot=(math.radians(-10), side * math.radians(16), side * math.radians(6)),
            segs=10, rings=8, taper_y=-0.26, noise_amp=0.03
        )
        for t in (tuft1, tuft2):
            paint_mesh_with_ao(t, cream, cream_hi, cream_lo, mottle=0.035)
            t.data.materials.append(fur_mat)
            head_parts.append(t)

    # Expressive multi-layered amber eyes with crisp dark eyeliner & bright catchlight
    for side in (-1, 1):
        brow = add_sculpted_ellipsoid(
            f"Brow_{side}", (0.044, 0.048, 0.022),
            loc=(side * 0.102, -0.635, 1.044),
            rot=(math.radians(-12), side * math.radians(-14), side * math.radians(18)),
            segs=10, rings=8
        )
        paint_mesh_with_ao(brow, russet_hi, cream, russet)
        brow.data.materials.append(fur_mat)
        head_parts.append(brow)

        eyelid = add_sculpted_ellipsoid(
            f"Eyelid_{side}", (0.035, 0.032, 0.036),
            loc=(side * 0.106, -0.642, 1.004),
            rot=(0, 0, side * math.radians(14)),
            segs=12, rings=10
        )
        paint_mesh_with_ao(eyelid, dark_ear, (0.12, 0.08, 0.06), (0.02, 0.02, 0.02))
        eyelid.data.materials.append(eye_dark_mat)
        head_parts.append(eyelid)

        iris = add_sculpted_ellipsoid(
            f"EyeIris_{side}", (0.027, 0.027, 0.031),
            loc=(side * 0.112, -0.660, 1.005),
            segs=12, rings=10
        )
        paint_mesh_with_ao(iris, (0.96, 0.58, 0.10), (1.0, 0.88, 0.34), (0.44, 0.16, 0.03))
        iris.data.materials.append(eye_iris_mat)
        head_parts.append(iris)

        pupil = add_sculpted_ellipsoid(
            f"EyePupil_{side}", (0.011, 0.015, 0.023),
            loc=(side * 0.117, -0.678, 1.005),
            segs=10, rings=8
        )
        paint_mesh_with_ao(pupil, (0.02, 0.02, 0.03), (0.05, 0.05, 0.07), (0.01, 0.01, 0.02))
        pupil.data.materials.append(eye_dark_mat)
        head_parts.append(pupil)

        glint = add_sculpted_ellipsoid(
            f"EyeGlint_{side}", (0.008, 0.008, 0.009),
            loc=(side * 0.120, -0.682, 1.018),
            segs=8, rings=6
        )
        paint_mesh_with_ao(glint, (1.0, 0.99, 0.96), (1.0, 1.0, 1.0), (0.94, 0.94, 0.92))
        glint.data.materials.append(eye_glint_mat)
        head_parts.append(glint)

    head = join_objects(head_parts, "FoxHead", pivot=(0, -0.45, 0.92))
    head.parent = root

    # --- GRAND SWEEPING PLUSH BUSHY TAIL WITH SMOKY MID-SHADING & CREAMY WHITE TIP ---
    tail_parts = []
    tail_base = add_sculpted_ellipsoid(
        "TailBase", (0.135, 0.25, 0.145), loc=(0, 0.60, 0.59),
        rot=(math.radians(-16), 0, 0), segs=16, rings=12, taper_y=-0.10, noise_amp=0.032, seed=60
    )
    tail_mid = add_sculpted_ellipsoid(
        "TailMid", (0.205, 0.34, 0.205), loc=(0, 0.86, 0.49),
        rot=(math.radians(-18), 0, 0), segs=18, rings=14, taper_y=-0.12, noise_amp=0.038, seed=61
    )
    tail_plume = add_sculpted_ellipsoid(
        "TailPlume", (0.188, 0.29, 0.185), loc=(0, 1.10, 0.40),
        rot=(math.radians(-10), 0, 0), segs=16, rings=12, taper_y=-0.22, noise_amp=0.036, seed=62
    )
    paint_mesh_with_ao(tail_base, russet, russet_hi, russet_lo, mottle=0.08, seed=63)
    tail_base.data.materials.append(fur_mat)
    tail_parts.append(tail_base)

    # Rich russet with smoky charcoal-russet top guard-hair shading (just like cover.jpg!)
    paint_mesh_with_ao(tail_mid, russet, smoky_tail, russet_mid, grad_axis="Z", mottle=0.09, seed=64)
    tail_mid.data.materials.append(fur_mat)
    tail_parts.append(tail_mid)

    paint_mesh_with_ao(tail_plume, russet, smoky_tail, russet_lo, grad_axis="Z", mottle=0.09, seed=65)
    tail_plume.data.materials.append(fur_mat)
    tail_parts.append(tail_plume)

    for side in (-1, 1):
        t_side1 = add_sculpted_ellipsoid(
            f"TailSideTuft1_{side}", (0.108, 0.23, 0.125),
            loc=(side * 0.142, 0.80, 0.51),
            rot=(math.radians(-16), side * math.radians(8), side * math.radians(-16)),
            segs=14, rings=10, taper_y=-0.34, noise_amp=0.036, seed=66 + side
        )
        t_side2 = add_sculpted_ellipsoid(
            f"TailSideTuft2_{side}", (0.102, 0.22, 0.118),
            loc=(side * 0.135, 1.03, 0.42),
            rot=(math.radians(-12), side * math.radians(6), side * math.radians(-14)),
            segs=14, rings=10, taper_y=-0.38, noise_amp=0.036, seed=68 + side
        )
        for p in (t_side1, t_side2):
            paint_mesh_with_ao(p, russet, russet_hi, sienna, mottle=0.08, seed=70)
            p.data.materials.append(fur_mat)
            tail_parts.append(p)

    # Generous, soft multi-tuft creamy-white tail tip
    tip_core = add_sculpted_ellipsoid(
        "TailTipCore", (0.145, 0.28, 0.145), loc=(0, 1.32, 0.365),
        rot=(math.radians(4), 0, 0), segs=16, rings=12, taper_y=-0.46, noise_amp=0.032, seed=71
    )
    tip_point = add_sculpted_ellipsoid(
        "TailTipPoint", (0.078, 0.18, 0.078), loc=(0, 1.52, 0.380),
        rot=(math.radians(10), 0, 0), segs=14, rings=10, taper_y=-0.56, noise_amp=0.026, seed=72
    )
    white_tufts = [tip_core, tip_point]
    for side in (-1, 1):
        wt = add_sculpted_ellipsoid(
            f"TailWhiteTuft_{side}", (0.082, 0.195, 0.088),
            loc=(side * 0.092, 1.26, 0.365),
            rot=(math.radians(2), 0, side * math.radians(-16)),
            segs=12, rings=10, taper_y=-0.45, noise_amp=0.032, seed=73 + side
        )
        white_tufts.append(wt)
    wt_top = add_sculpted_ellipsoid(
        "TailWhiteTuftTop", (0.086, 0.185, 0.076),
        loc=(0, 1.28, 0.455),
        rot=(math.radians(-4), 0, 0),
        segs=12, rings=10, taper_y=-0.45, noise_amp=0.032, seed=76
    )
    white_tufts.append(wt_top)

    for p in white_tufts:
        paint_mesh_with_ao(p, cream, cream_hi, cream_lo, mottle=0.04, seed=77)
        p.data.materials.append(fur_mat)
        tail_parts.append(p)

    tail = join_objects(tail_parts, "FoxTail", pivot=(0, 0.48, 0.61))
    tail.parent = root

    # --- TALLER, SLENDER ARTICULATED LEGS WITH CRISP DARK CHARCOAL STOCKINGS (cover.jpg) ---
    leg_specs = [
        ("Leg_FL", -0.132, -0.28, 0.54, True),
        ("Leg_FR",  0.132, -0.28, 0.54, True),
        ("Leg_BL", -0.132,  0.30, 0.55, False),
        ("Leg_BR",  0.132,  0.30, 0.55, False),
    ]
    for lname, lx, ly, lz, is_front in leg_specs:
        leg_parts = []
        if is_front:
            upper = add_tapered_limb(
                f"{lname}_u", 0.072, 0.044, 0.24, segs=14,
                loc=(lx, ly, lz), rot=(math.radians(5), 0, 0)
            )
            paint_mesh_with_ao(upper, russet, russet_hi, russet_lo, mottle=0.06)
            upper.data.materials.append(fur_mat)
            leg_parts.append(upper)

            knee = add_sculpted_ellipsoid(
                f"{lname}_k", (0.042, 0.044, 0.042), loc=(lx, ly + 0.018, lz - 0.23),
                segs=12, rings=8
            )
            paint_mesh_with_ao(knee, dark_paw_hi, sienna, dark_paw)
            knee.data.materials.append(fur_mat)
            leg_parts.append(knee)

            lower = add_tapered_limb(
                f"{lname}_l", 0.039, 0.029, 0.29, segs=14,
                loc=(lx, ly + 0.018, lz - 0.22), rot=(math.radians(-4), 0, 0)
            )
            paint_mesh_with_ao(lower, dark_paw, dark_paw_hi, (0.035, 0.03, 0.028), mottle=0.035)
            lower.data.materials.append(fur_mat)
            leg_parts.append(lower)
        else:
            thigh = add_sculpted_ellipsoid(
                f"{lname}_th", (0.082, 0.118, 0.155), loc=(lx, ly + 0.01, lz - 0.07),
                rot=(math.radians(-16), 0, 0), segs=14, rings=10, noise_amp=0.015
            )
            paint_mesh_with_ao(thigh, russet, russet_hi, russet_lo, mottle=0.06)
            thigh.data.materials.append(fur_mat)
            leg_parts.append(thigh)

            hock = add_sculpted_ellipsoid(
                f"{lname}_hk", (0.042, 0.050, 0.044), loc=(lx, ly + 0.055, lz - 0.24),
                segs=12, rings=8
            )
            paint_mesh_with_ao(hock, dark_paw_hi, sienna, dark_paw)
            hock.data.materials.append(fur_mat)
            leg_parts.append(hock)

            lower = add_tapered_limb(
                f"{lname}_l", 0.039, 0.029, 0.30, segs=14,
                loc=(lx, ly + 0.052, lz - 0.24), rot=(math.radians(-10), 0, 0)
            )
            paint_mesh_with_ao(lower, dark_paw, dark_paw_hi, (0.035, 0.03, 0.028), mottle=0.035)
            lower.data.materials.append(fur_mat)
            leg_parts.append(lower)

        paw_y = ly - 0.022 if is_front else ly - 0.014
        paw_main = add_sculpted_ellipsoid(
            f"{lname}_p", (0.044, 0.064, 0.028), loc=(lx, paw_y, 0.028),
            segs=14, rings=10
        )
        paw_toes = add_sculpted_ellipsoid(
            f"{lname}_t", (0.038, 0.034, 0.020), loc=(lx, paw_y - 0.045, 0.020),
            segs=12, rings=8
        )
        for p in (paw_main, paw_toes):
            paint_mesh_with_ao(p, dark_paw, dark_paw_hi, (0.03, 0.025, 0.025))
            p.data.materials.append(fur_mat)
            leg_parts.append(p)

        leg = join_objects(leg_parts, lname, pivot=(lx, ly, lz))
        leg.parent = root

    export_glb(os.path.join(OUT_DIR, "fox.glb"))



# ---------------------------------------------------------------------------
# 2. FIVE MYSTICAL CREATURES (Matching assets/cover.jpg exactly!)
#   1. Luminous Cyan Fairy seated on spotted toadstool (left foreground of cover)
#   2. Airborne Cosmic Rainbow-Winged Owl (top-right of cover)
#   3. Perched Iridescent Jade & Violet Dragon (mid-left of cover)
#   4. Star-Speckled Lavender Astral Deer (right of cover)
#   5. Tiny Golden-Amber Hovering Woodland Sprite/Pixie (center-left by fox's nose!)
# ---------------------------------------------------------------------------
def build_creature_fairy():
    clear_scene()
    mat_body = make_vc_material("FairyGlow", roughness=0.32, emission_strength=0.42, emission_color=(0.12, 0.72, 1.0, 1.0))
    mat_wing = make_vc_material("FairyWing", roughness=0.22, emission_strength=0.55, emission_color=(0.24, 0.85, 1.0, 1.0))
    mat_mush_cap = make_vc_material("MushCap", roughness=0.58, emission_strength=0.14, emission_color=(0.35, 0.65, 0.78, 1.0))
    mat_mush_stem = make_vc_material("MushStem", roughness=0.68, emission_strength=0.12, emission_color=(0.95, 0.72, 0.36, 1.0))

    root = bpy.data.objects.new("CreatureRoot", None)
    bpy.context.collection.objects.link(root)

    # Large spotted luminous toadstool perch + warm baby mushrooms (matching cover.jpg bottom-left!)
    stem = add_curved_tube(
        "MushStem",
        [(0, 0, 0.0), (0.02, 0.02, 0.34), (0, 0, 0.72)],
        [0.24, 0.15, 0.13],
        segs=14,
    )
    paint_mesh_with_ao(stem, (0.78, 0.62, 0.42), (0.94, 0.82, 0.62), (0.45, 0.30, 0.18))
    stem.data.materials.append(mat_mush_stem)

    cap = add_sculpted_ellipsoid("MushCap", (0.64, 0.64, 0.26), loc=(0, 0, 0.74), noise_amp=0.02)
    paint_mesh_with_ao(
        cap,
        (0.24, 0.42, 0.56),
        (0.55, 0.72, 0.84),
        (0.12, 0.22, 0.34),
        speckle_color=(0.96, 0.96, 0.94),
        speckle_chance=0.24,
    )
    cap.data.materials.append(mat_mush_cap)

    sub_parts = [stem, cap]
    for mx, my, mh, mr in [(-0.46, -0.28, 0.32, 0.21), (0.42, -0.34, 0.24, 0.16), (-0.28, 0.38, 0.20, 0.14)]:
        s2 = add_tapered_limb(f"S_{mx}", 0.045, 0.07, mh, segs=10, loc=(mx, my, mh))
        c2 = add_sculpted_ellipsoid(f"C_{mx}", (mr, mr, mr * 0.56), loc=(mx, my, mh + 0.03))
        paint_mesh_with_ao(s2, (0.80, 0.66, 0.46))
        paint_mesh_with_ao(c2, (0.76, 0.44, 0.22), (0.94, 0.68, 0.38), (0.44, 0.22, 0.10))
        s2.data.materials.append(mat_mush_stem)
        c2.data.materials.append(mat_mush_stem)
        sub_parts.extend([s2, c2])

    perch = join_objects(sub_parts, "Perch", pivot=(0, 0, 0))
    perch.parent = root

    # Seated luminous cyan-blue fairy (bent knees perched gracefully on the toadstool edge)
    hips = add_sculpted_ellipsoid("FHips", (0.12, 0.11, 0.10), loc=(0, 0.04, 1.02))
    torso = add_sculpted_ellipsoid("FTorso", (0.105, 0.085, 0.20), loc=(0, 0.02, 1.24), rot=(math.radians(8), 0, 0))
    head = add_sculpted_ellipsoid("FHead", (0.10, 0.105, 0.11), loc=(0, -0.02, 1.52))
    hair = add_sculpted_ellipsoid("FHair", (0.115, 0.14, 0.17), loc=(0, 0.06, 1.44), taper_y=-0.28)
    f_parts = [hips, torso, head, hair]

    for side in (-1, 1):
        thigh = add_tapered_limb(
            f"FThigh_{side}", 0.046, 0.036, 0.26, segs=8,
            loc=(side * 0.075, -0.02, 1.02),
            rot=(math.radians(78), 0, side * math.radians(-8)),
        )
        shin = add_tapered_limb(
            f"FShin_{side}", 0.034, 0.024, 0.28, segs=8,
            loc=(side * 0.085, -0.26, 1.06),
            rot=(math.radians(-16), 0, 0),
        )
        arm = add_tapered_limb(
            f"FArm_{side}", 0.030, 0.022, 0.26, segs=8,
            loc=(side * 0.115, -0.02, 1.36),
            rot=(math.radians(38), 0, side * math.radians(-12)),
        )
        f_parts.extend([thigh, shin, arm])

    for p in f_parts:
        paint_mesh_with_ao(p, (0.08, 0.58, 0.92), (0.42, 0.88, 1.0), (0.04, 0.28, 0.62))
        p.data.materials.append(mat_body)
    body = join_objects(f_parts, "FairyBody", pivot=(0, 0, 0.98))
    body.parent = root

    for side in (-1, 1):
        w_up = add_sculpted_ellipsoid(
            f"WingU_{side}", (0.48, 0.022, 0.24),
            loc=(side * 0.34, 0.20, 1.56),
            rot=(math.radians(-12), side * math.radians(-38), side * math.radians(24)),
        )
        w_lo = add_sculpted_ellipsoid(
            f"WingL_{side}", (0.30, 0.020, 0.16),
            loc=(side * 0.24, 0.18, 1.24),
            rot=(math.radians(8), side * math.radians(16), side * math.radians(18)),
        )
        for w in (w_up, w_lo):
            paint_mesh_with_ao(w, (0.14, 0.72, 0.98), (0.68, 0.95, 1.0), (0.06, 0.36, 0.78))
            w.data.materials.append(mat_wing)
        wing = join_objects([w_up, w_lo], f"Wing_{'L' if side < 0 else 'R'}", pivot=(side * 0.06, 0.10, 1.32))
        wing.parent = root

    export_glb(os.path.join(OUT_DIR, "creature_fairy.glb"))


def build_creature_owl():
    clear_scene()
    mat_owl = make_vc_material("OwlPlume", roughness=0.62, emission_strength=0.14, emission_color=(0.32, 0.34, 0.82, 1.0))
    mat_face = make_vc_material("OwlFace", roughness=0.58, emission_strength=0.08, emission_color=(0.90, 0.92, 0.98, 1.0))
    mat_eye = make_vc_material("OwlEye", roughness=0.06)
    mat_wing = make_vc_material("OwlWing", roughness=0.42, emission_strength=0.22, emission_color=(0.56, 0.30, 0.88, 1.0))

    root = bpy.data.objects.new("CreatureRoot", None)
    bpy.context.collection.objects.link(root)

    torso = add_sculpted_ellipsoid("OwlTorso", (0.30, 0.26, 0.40), loc=(0, 0, 1.66), noise_amp=0.02)
    paint_mesh_with_ao(
        torso,
        (0.26, 0.22, 0.64),
        (0.48, 0.56, 0.88),
        (0.14, 0.10, 0.38),
        speckle_color=(0.96, 0.94, 0.84),
        speckle_chance=0.20,
    )
    torso.data.materials.append(mat_owl)

    head = add_sculpted_ellipsoid("OwlHead", (0.26, 0.24, 0.24), loc=(0, -0.06, 2.08))
    paint_mesh_with_ao(head, (0.38, 0.42, 0.72), (0.68, 0.74, 0.92), (0.18, 0.20, 0.48))
    head.data.materials.append(mat_owl)

    face_l = add_sculpted_ellipsoid("FaceL", (0.12, 0.08, 0.14), loc=(-0.09, -0.24, 2.10), rot=(0, 0, math.radians(-12)))
    face_r = add_sculpted_ellipsoid("FaceR", (0.12, 0.08, 0.14), loc=(0.09, -0.24, 2.10), rot=(0, 0, math.radians(12)))
    for f in (face_l, face_r):
        paint_mesh_with_ao(f, (0.86, 0.88, 0.94), (0.96, 0.97, 1.0), (0.62, 0.66, 0.78))
        f.data.materials.append(mat_face)

    eye_l = add_sculpted_ellipsoid("OwlEyeL", (0.046, 0.040, 0.050), loc=(-0.095, -0.30, 2.12))
    eye_r = add_sculpted_ellipsoid("OwlEyeR", (0.046, 0.040, 0.050), loc=(0.095, -0.30, 2.12))
    for e in (eye_l, eye_r):
        paint_mesh_with_ao(e, (0.03, 0.03, 0.06), (0.10, 0.12, 0.20), (0.01, 0.01, 0.03))
        e.data.materials.append(mat_eye)

    beak = add_sculpted_ellipsoid("Beak", (0.042, 0.085, 0.052), loc=(0, -0.31, 2.04), rot=(math.radians(-18), 0, 0))
    paint_mesh_with_ao(beak, (0.88, 0.62, 0.14))
    beak.data.materials.append(mat_owl)

    tail = add_sculpted_ellipsoid("OwlTail", (0.26, 0.30, 0.055), loc=(0, 0.28, 1.38), rot=(math.radians(-26), 0, 0))
    paint_mesh_with_ao(tail, (0.58, 0.24, 0.72), (0.88, 0.48, 0.36), (0.20, 0.18, 0.56))
    tail.data.materials.append(mat_wing)

    body = join_objects([torso, head, face_l, face_r, eye_l, eye_r, beak, tail], "OwlBody", pivot=(0, 0, 1.72))
    body.parent = root

    for side in (-1, 1):
        w_parts = []
        w_main = add_sculpted_ellipsoid(
            f"OWingMain_{side}", (0.82, 0.28, 0.055),
            loc=(side * 0.78, 0.02, 1.88),
            rot=(0, side * math.radians(-18), 0),
        )
        paint_mesh_with_ao(
            w_main,
            (0.46, 0.24, 0.78),
            (0.92, 0.52, 0.22),
            (0.14, 0.56, 0.84),
            grad_axis="X",
            speckle_color=(1.0, 0.94, 0.72),
            speckle_chance=0.18,
        )
        w_main.data.materials.append(mat_wing)
        w_parts.append(w_main)

        for fi in range(4):
            ft = add_sculpted_ellipsoid(
                f"OFeather_{side}_{fi}", (0.38, 0.075, 0.032),
                loc=(side * (1.28 + fi * 0.04), 0.14 - fi * 0.09, 2.02 - fi * 0.06),
                rot=(0, side * math.radians(-24 + fi * 6), side * math.radians(14 - fi * 8)),
            )
            fcol = [(0.86, 0.28, 0.54), (0.94, 0.58, 0.18), (0.20, 0.72, 0.62), (0.28, 0.38, 0.88)][fi]
            paint_mesh_with_ao(ft, fcol, (0.98, 0.82, 0.66), (0.24, 0.18, 0.54))
            ft.data.materials.append(mat_wing)
            w_parts.append(ft)

        wing = join_objects(w_parts, f"Wing_{'L' if side < 0 else 'R'}", pivot=(side * 0.24, 0, 1.78))
        wing.parent = root

    base = add_sculpted_ellipsoid("MoonBase", (0.38, 0.38, 0.09), loc=(0, 0, 0.08), noise_amp=0.05)
    paint_mesh_with_ao(base, (0.24, 0.30, 0.46), (0.42, 0.52, 0.72), (0.14, 0.18, 0.30))
    base.data.materials.append(mat_owl)
    base.parent = root

    export_glb(os.path.join(OUT_DIR, "creature_owl.glb"))


def build_creature_dragon():
    clear_scene()
    mat_scale = make_vc_material("DragonScale", roughness=0.40, metallic=0.20, emission_strength=0.14, emission_color=(0.14, 0.68, 0.54, 1.0))
    mat_belly = make_vc_material("DragonBelly", roughness=0.48, emission_strength=0.08, emission_color=(0.72, 0.62, 0.86, 1.0))
    mat_wing = make_vc_material("DragonWing", roughness=0.30, emission_strength=0.28, emission_color=(0.56, 0.34, 0.82, 1.0))

    root = bpy.data.objects.new("CreatureRoot", None)
    bpy.context.collection.objects.link(root)

    rock = add_sculpted_ellipsoid("Rock", (0.74, 0.62, 0.28), loc=(0, 0.05, 0.24), noise_amp=0.06)
    paint_mesh_with_ao(rock, (0.18, 0.34, 0.26), (0.28, 0.52, 0.32), (0.10, 0.16, 0.14))
    rock.data.materials.append(mat_scale)

    torso = add_sculpted_ellipsoid("DTorso", (0.26, 0.40, 0.28), loc=(0, 0.04, 0.70), rot=(math.radians(24), 0, 0), noise_amp=0.02)
    belly = add_sculpted_ellipsoid("DBelly", (0.19, 0.30, 0.20), loc=(0, -0.06, 0.68), rot=(math.radians(26), 0, 0))
    neck = add_curved_tube("DNeck", [(0, -0.14, 0.82), (0, -0.26, 1.05), (0, -0.32, 1.24)], [0.15, 0.12, 0.11], segs=12)
    head = add_sculpted_ellipsoid("DHead", (0.16, 0.28, 0.14), loc=(0, -0.44, 1.28), taper_y=0.24)
    horn_l = add_tapered_limb("HornL", 0.012, 0.042, 0.28, segs=8, loc=(-0.10, -0.26, 1.50), rot=(math.radians(-48), math.radians(-22), 0))
    horn_r = add_tapered_limb("HornR", 0.012, 0.042, 0.28, segs=8, loc=(0.10, -0.26, 1.50), rot=(math.radians(-48), math.radians(22), 0))
    frill_l = add_tapered_limb("FrillL", 0.008, 0.032, 0.18, segs=8, loc=(-0.15, -0.32, 1.32), rot=(math.radians(-35), math.radians(-52), 0))
    frill_r = add_tapered_limb("FrillR", 0.008, 0.032, 0.18, segs=8, loc=(0.15, -0.32, 1.32), rot=(math.radians(-35), math.radians(52), 0))
    tail = add_curved_tube(
        "DTail",
        [(0, 0.34, 0.56), (0.18, 0.62, 0.44), (0.42, 0.58, 0.38), (0.56, 0.36, 0.42)],
        [0.14, 0.10, 0.065, 0.025],
        segs=10,
    )

    legs = []
    for side in (-1, 1):
        fl = add_tapered_limb(f"DLegF_{side}", 0.068, 0.046, 0.34, segs=8, loc=(side * 0.20, -0.18, 0.66), rot=(math.radians(12), 0, 0))
        bl = add_sculpted_ellipsoid(f"DLegB_{side}", (0.11, 0.18, 0.15), loc=(side * 0.24, 0.22, 0.54))
        legs.extend([fl, bl])

    scale_parts = [torso, neck, head, horn_l, horn_r, frill_l, frill_r, tail] + legs
    for p in scale_parts:
        paint_mesh_with_ao(p, (0.12, 0.54, 0.44), (0.44, 0.34, 0.74), (0.06, 0.26, 0.26), mottle=0.07)
        p.data.materials.append(mat_scale)

    paint_mesh_with_ao(belly, (0.72, 0.64, 0.80), (0.90, 0.82, 0.72), (0.44, 0.38, 0.56))
    belly.data.materials.append(mat_belly)

    body = join_objects([rock, belly] + scale_parts, "DragonBody", pivot=(0, 0, 0))
    body.parent = root

    for side in (-1, 1):
        w_mem = add_sculpted_ellipsoid(
            f"DWing_{side}", (0.76, 0.36, 0.038),
            loc=(side * 0.62, 0.18, 1.12),
            rot=(math.radians(16), side * math.radians(-32), side * math.radians(18)),
        )
        paint_mesh_with_ao(
            w_mem,
            (0.48, 0.28, 0.78),
            (0.92, 0.58, 0.26),
            (0.14, 0.62, 0.68),
            grad_axis="X",
        )
        w_mem.data.materials.append(mat_wing)

        spar = add_tapered_limb(
            f"DSpar_{side}", 0.022, 0.042, 0.92, segs=8,
            loc=(side * 0.18, 0.08, 0.92),
            rot=(math.radians(18), side * math.radians(-118), side * math.radians(18)),
        )
        paint_mesh_with_ao(spar, (0.12, 0.40, 0.38), (0.34, 0.30, 0.62), (0.06, 0.20, 0.20))
        spar.data.materials.append(mat_scale)

        wing = join_objects([w_mem, spar], f"Wing_{'L' if side < 0 else 'R'}", pivot=(side * 0.18, 0.06, 0.88))
        wing.parent = root

    export_glb(os.path.join(OUT_DIR, "creature_dragon.glb"))


def build_creature_deer():
    clear_scene()
    mat_deer = make_vc_material("DeerStar", roughness=0.48, emission_strength=0.22, emission_color=(0.48, 0.36, 0.88, 1.0))
    mat_antler = make_vc_material("AntlerGlow", roughness=0.22, emission_strength=0.62, emission_color=(0.82, 0.74, 1.0, 1.0))

    root = bpy.data.objects.new("CreatureRoot", None)
    bpy.context.collection.objects.link(root)

    body_col = (0.36, 0.28, 0.72)
    body_hi = (0.68, 0.60, 0.94)
    body_lo = (0.18, 0.14, 0.44)

    torso = add_sculpted_ellipsoid("DeerTorso", (0.29, 0.62, 0.31), loc=(0, 0, 1.12))
    neck = add_sculpted_ellipsoid("DeerNeck", (0.14, 0.16, 0.42), loc=(0, -0.46, 1.50), rot=(math.radians(16), 0, 0))
    head = add_sculpted_ellipsoid("DeerHead", (0.14, 0.27, 0.14), loc=(0, -0.62, 1.86), taper_y=0.24)
    tail = add_sculpted_ellipsoid("DeerTail", (0.08, 0.15, 0.11), loc=(0, 0.62, 1.24), rot=(math.radians(32), 0, 0))
    parts = [torso, neck, head, tail]

    for side in (-1, 1):
        ear = add_sculpted_ellipsoid(
            f"DeerEar_{side}", (0.065, 0.042, 0.16),
            loc=(side * 0.14, -0.50, 2.02),
            rot=(math.radians(-14), side * math.radians(-38), 0),
        )
        parts.append(ear)

    for lx, ly in [(-0.15, -0.36), (0.15, -0.36), (-0.15, 0.38), (0.15, 0.38)]:
        leg = add_tapered_limb(f"DLeg_{lx}_{ly}", 0.064, 0.032, 1.04, segs=10, loc=(lx, ly, 1.04))
        parts.append(leg)

    for p in parts:
        paint_mesh_with_ao(p, body_col, body_hi, body_lo, speckle_color=(1.0, 0.96, 1.0), speckle_chance=0.22)
        p.data.materials.append(mat_deer)

    antlers = []
    for side in (-1, 1):
        a1 = add_tapered_limb(f"Ant1_{side}", 0.015, 0.036, 0.68, segs=8, loc=(side * 0.18, -0.50, 2.50), rot=(math.radians(-14), side * math.radians(-26), 0))
        a2 = add_tapered_limb(f"Ant2_{side}", 0.012, 0.024, 0.38, segs=8, loc=(side * 0.36, -0.54, 2.58), rot=(math.radians(16), side * math.radians(-42), 0))
        a3 = add_tapered_limb(f"Ant3_{side}", 0.010, 0.020, 0.28, segs=8, loc=(side * 0.14, -0.58, 2.34), rot=(math.radians(34), side * math.radians(-14), 0))
        a4 = add_tapered_limb(f"Ant4_{side}", 0.009, 0.018, 0.24, segs=8, loc=(side * 0.28, -0.46, 2.66), rot=(math.radians(-18), side * math.radians(-18), 0))
        for a in (a1, a2, a3, a4):
            paint_mesh_with_ao(a, (0.86, 0.80, 0.98), (0.98, 0.96, 1.0), (0.58, 0.52, 0.86))
            a.data.materials.append(mat_antler)
            antlers.append(a)

    deer = join_objects(parts + antlers, "DeerBody", pivot=(0, 0, 0))
    deer.parent = root

    export_glb(os.path.join(OUT_DIR, "creature_deer.glb"))


def build_creature_sprite():
    """5th creature from cover.jpg: Tiny hovering Golden-Amber Woodland Sprite/Pixie with glowing wings & golden moth!"""
    clear_scene()
    mat_gold = make_vc_material("SpriteGold", roughness=0.28, emission_strength=0.45, emission_color=(0.98, 0.64, 0.14, 1.0))
    mat_wing = make_vc_material("SpriteWing", roughness=0.20, emission_strength=0.58, emission_color=(1.0, 0.80, 0.32, 1.0))
    mat_moss = make_vc_material("SpriteMoss", roughness=0.78)

    root = bpy.data.objects.new("CreatureRoot", None)
    bpy.context.collection.objects.link(root)

    base = add_sculpted_ellipsoid("SpriteBase", (0.36, 0.36, 0.10), loc=(0, 0, 0.08), noise_amp=0.05)
    paint_mesh_with_ao(base, (0.24, 0.36, 0.18), (0.48, 0.44, 0.20), (0.14, 0.18, 0.10))
    base.data.materials.append(mat_moss)
    base.parent = root

    torso = add_sculpted_ellipsoid("STorso", (0.10, 0.08, 0.21), loc=(0, 0, 1.36), rot=(math.radians(16), 0, 0))
    skirt = add_tapered_limb("SSkirt", 0.08, 0.18, 0.26, segs=12, loc=(0, 0.04, 1.24), rot=(math.radians(18), 0, 0))
    head = add_sculpted_ellipsoid("SHead", (0.10, 0.10, 0.108), loc=(0, -0.04, 1.64))
    hair_bun = add_sculpted_ellipsoid("SHairBun", (0.085, 0.095, 0.085), loc=(0, 0.06, 1.70))
    s_parts = [torso, skirt, head, hair_bun]

    for side in (-1, 1):
        leg = add_tapered_limb(
            f"SLeg_{side}", 0.036, 0.020, 0.36, segs=8,
            loc=(side * 0.05, 0.06, 1.12),
            rot=(math.radians(-26 + side * 12), 0, side * math.radians(6)),
        )
        arm = add_tapered_limb(
            f"SArm_{side}", 0.026, 0.018, 0.24, segs=8,
            loc=(side * 0.10, -0.02, 1.48),
            rot=(math.radians(48), 0, side * math.radians(-20)),
        )
        s_parts.extend([leg, arm])

    moth_b = add_sculpted_ellipsoid("MothBody", (0.025, 0.07, 0.025), loc=(0.34, -0.22, 1.48))
    moth_wl = add_sculpted_ellipsoid("MothWL", (0.10, 0.015, 0.08), loc=(0.26, -0.22, 1.52), rot=(0, math.radians(-28), 0))
    moth_wr = add_sculpted_ellipsoid("MothWR", (0.10, 0.015, 0.08), loc=(0.42, -0.22, 1.52), rot=(0, math.radians(28), 0))
    s_parts.extend([moth_b, moth_wl, moth_wr])

    for p in s_parts:
        paint_mesh_with_ao(p, (0.92, 0.56, 0.12), (1.0, 0.84, 0.36), (0.64, 0.30, 0.06))
        p.data.materials.append(mat_gold)
    body = join_objects(s_parts, "SpriteBody", pivot=(0, 0, 1.36))
    body.parent = root

    for side in (-1, 1):
        w_up = add_sculpted_ellipsoid(
            f"SWingU_{side}", (0.44, 0.020, 0.22),
            loc=(side * 0.32, 0.18, 1.62),
            rot=(math.radians(-10), side * math.radians(-34), side * math.radians(22)),
        )
        w_lo = add_sculpted_ellipsoid(
            f"SWingL_{side}", (0.28, 0.018, 0.15),
            loc=(side * 0.22, 0.16, 1.34),
            rot=(math.radians(10), side * math.radians(16), side * math.radians(16)),
        )
        for w in (w_up, w_lo):
            paint_mesh_with_ao(w, (0.96, 0.72, 0.22), (1.0, 0.92, 0.56), (0.74, 0.42, 0.10))
            w.data.materials.append(mat_wing)
        wing = join_objects([w_up, w_lo], f"Wing_{'L' if side < 0 else 'R'}", pivot=(side * 0.06, 0.08, 1.44))
        wing.parent = root

    export_glb(os.path.join(OUT_DIR, "creature_sprite.glb"))


# ---------------------------------------------------------------------------
# 3. HERO LANDMARKS: Portal Arch, Final Fox Den, & Starlight Beacon
# ---------------------------------------------------------------------------
def build_portal():
    clear_scene()
    mat_stone = make_vc_material("PortalStone", roughness=0.78)
    mat_rune = make_vc_material("PortalRune", roughness=0.16, emission_strength=1.55, emission_color=(0.38, 0.92, 1.0, 1.0))

    parts = []
    num_stones = 13
    arch_r = 2.25
    for i in range(num_stones):
        ang = math.pi * (i / (num_stones - 1))
        x = math.cos(ang) * arch_r
        z = math.sin(ang) * arch_r + 0.58
        s = add_sculpted_ellipsoid(
            f"ArchStone_{i}", (0.46, 0.52, 0.42),
            loc=(x, 0, z),
            rot=(0, ang - math.pi / 2, 0),
            noise_amp=0.06,
            seed=100 + i,
        )
        paint_mesh_with_ao(s, (0.30, 0.38, 0.45), (0.32, 0.60, 0.40), (0.16, 0.20, 0.26), mottle=0.09)
        s.data.materials.append(mat_stone)
        parts.append(s)

    for side in (-1, 1):
        base = add_sculpted_ellipsoid(f"Base_{side}", (0.70, 0.72, 0.42), loc=(side * arch_r, 0, 0.34), noise_amp=0.05)
        paint_mesh_with_ao(base, (0.28, 0.35, 0.40), (0.32, 0.56, 0.38), (0.16, 0.18, 0.22), mottle=0.08)
        base.data.materials.append(mat_stone)
        parts.append(base)

    gem = add_sculpted_ellipsoid("ApexGem", (0.26, 0.26, 0.46), loc=(0, 0, arch_r + 1.12))
    paint_mesh_with_ao(gem, (0.48, 0.95, 1.0), (0.94, 0.99, 1.0), (0.20, 0.64, 0.90))
    gem.data.materials.append(mat_rune)
    parts.append(gem)

    for side in (-1, 1):
        rune = add_sculpted_ellipsoid(f"SideRune_{side}", (0.14, 0.18, 0.28), loc=(side * (arch_r - 0.12), 0, 1.25))
        paint_mesh_with_ao(rune, (0.45, 0.92, 1.0), (0.90, 0.98, 1.0), (0.20, 0.60, 0.88))
        rune.data.materials.append(mat_rune)
        parts.append(rune)

    join_objects(parts, "PortalArch", pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "portal.glb"))


def build_fox_den():
    clear_scene()
    mat_moss = make_vc_material("DenMoss", roughness=0.84)
    mat_wood = make_vc_material("DenWood", roughness=0.80)
    mat_glow = make_vc_material("DenGlow", roughness=0.22, emission_strength=1.55, emission_color=(1.0, 0.74, 0.28, 1.0))

    parts = []
    mound = add_sculpted_ellipsoid("Mound", (2.6, 2.3, 1.58), loc=(0, 0.45, 1.10), noise_amp=0.05)
    paint_mesh_with_ao(mound, (0.22, 0.46, 0.24), (0.36, 0.64, 0.30), (0.20, 0.16, 0.12), mottle=0.10)
    mound.data.materials.append(mat_moss)
    parts.append(mound)

    for i, ang in enumerate([-0.82, -0.45, -0.15, 0.15, 0.45, 0.82]):
        rx = math.sin(ang) * 1.28
        rz = math.cos(ang) * 1.18 + 0.12
        root_seg = add_sculpted_ellipsoid(
            f"Root_{i}", (0.34, 0.46, 0.32),
            loc=(rx, -1.28, rz),
            rot=(0, ang, 0),
            noise_amp=0.06,
            seed=200 + i,
        )
        paint_mesh_with_ao(root_seg, (0.34, 0.22, 0.13), (0.42, 0.32, 0.18), (0.18, 0.12, 0.08), mottle=0.09)
        root_seg.data.materials.append(mat_wood)
        parts.append(root_seg)

    hearth = add_sculpted_ellipsoid("Hearth", (0.90, 0.36, 0.84), loc=(0, -0.98, 0.72))
    paint_mesh_with_ao(hearth, (1.0, 0.74, 0.28), (1.0, 0.90, 0.56), (0.85, 0.45, 0.12))
    hearth.data.materials.append(mat_glow)
    parts.append(hearth)

    lantern = add_sculpted_ellipsoid("Lantern", (0.20, 0.20, 0.24), loc=(0, -1.56, 1.40))
    paint_mesh_with_ao(lantern, (1.0, 0.84, 0.40), (1.0, 0.96, 0.74), (0.92, 0.58, 0.18))
    lantern.data.materials.append(mat_glow)
    parts.append(lantern)

    join_objects(parts, "FoxDen", pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "fox_den.glb"))


def build_starlight_beacon():
    clear_scene()
    mat_stone = make_vc_material("BeaconStone", roughness=0.80)
    mat_brass = make_vc_material("BeaconBrass", roughness=0.30, metallic=0.68)
    mat_crystal = make_vc_material(
        "BeaconCrystal",
        roughness=0.14,
        metallic=0.15,
        emission_strength=1.45,
        emission_color=(0.55, 0.94, 1.0, 1.0),
    )

    root = bpy.data.objects.new("BeaconRoot", None)
    bpy.context.collection.objects.link(root)

    plinth = add_prism("Plinth", 0.72, 0.30, sides=8, loc=(0, 0, 0.15))
    column = add_tapered_limb("Column", 0.36, 0.52, 1.05, segs=8, loc=(0, 0, 1.25))
    collar = add_prism("Collar", 0.48, 0.16, sides=8, loc=(0, 0, 1.28))
    for p in (plinth, column, collar):
        paint_mesh_with_ao(p, (0.32, 0.40, 0.46), (0.34, 0.58, 0.42), (0.18, 0.22, 0.26), mottle=0.08)
        p.data.materials.append(mat_stone)
    base = join_objects([plinth, column, collar], "BeaconBase", pivot=(0, 0, 0))
    base.parent = root

    nozzle = add_tapered_limb("Nozzle", 0.055, 0.11, 0.28, segs=8, loc=(0, -0.30, 1.80), rot=(math.radians(-90), 0, 0))
    paint_mesh_with_ao(nozzle, (0.88, 0.72, 0.36), (1.0, 0.90, 0.56), (0.50, 0.36, 0.14))
    nozzle.data.materials.append(mat_brass)

    crystal = add_sculpted_ellipsoid("StarCrystal", (0.29, 0.29, 0.29), loc=(0, 0, 1.80), segs=16, rings=12, noise_amp=0.0)
    paint_mesh_with_ao(crystal, (0.64, 0.96, 1.0), (0.98, 1.0, 1.0), (0.34, 0.74, 0.94))
    crystal.data.materials.append(mat_crystal)

    head = join_objects([nozzle, crystal], "BeaconHead", pivot=(0, 0, 1.48))
    head.parent = root

    export_glb(os.path.join(OUT_DIR, "starlight_beacon.glb"))


# ---------------------------------------------------------------------------
# 4. FANTASTICAL STORYBOOK HERO PROPS (Replaces basic primitives!)
# ---------------------------------------------------------------------------
def build_prop_gnarled_tree():
    """Towering ancient storybook forest tree with tall gnarled trunk, massive buttress roots, sweeping boughs, and lush painterly canopy."""
    clear_scene()
    mat_bark = make_vc_material("TreeBark", roughness=0.92)
    mat_leaf = make_vc_material("TreeLeaf", roughness=0.88)

    parts = []
    # Towering curved ancient trunk (~11.8 units tall, sturdy flared base)
    trunk = add_curved_tube(
        "Trunk",
        [
            (0.0, 0.0, -0.35),
            (0.18, -0.10, 1.6),
            (-0.22, 0.16, 4.2),
            (0.16, -0.14, 7.0),
            (-0.10, 0.10, 9.6),
            (0.0, 0.0, 11.8),
        ],
        [1.42, 1.02, 0.80, 0.64, 0.46, 0.26],
        segs=14,
    )
    paint_mesh_with_ao(trunk, (0.44, 0.32, 0.23), (0.48, 0.56, 0.38), (0.24, 0.17, 0.12), mottle=0.14)
    trunk.data.materials.append(mat_bark)
    parts.append(trunk)

    # 7 wide sprawling gnarled buttress roots gripping the earth
    for r in range(7):
        ang = (r / 7) * math.pi * 2 + 0.18
        ca, sa = math.cos(ang), math.sin(ang)
        reach = 2.45 + (r % 3) * 0.24
        root_t = add_curved_tube(
            f"Root_{r}",
            [
                (ca * 0.62, sa * 0.62, 2.35),
                (ca * (reach * 0.54), sa * (reach * 0.54), 0.95),
                (ca * (reach * 0.88), sa * (reach * 0.88), 0.22),
                (ca * reach, sa * reach, -0.30),
            ],
            [0.42, 0.30, 0.18, 0.10],
            segs=10,
        )
        paint_mesh_with_ao(root_t, (0.42, 0.31, 0.22), (0.42, 0.54, 0.36), (0.22, 0.16, 0.11), mottle=0.12)
        root_t.data.materials.append(mat_bark)
        parts.append(root_t)

    # 6 sweeping high primary boughs (starting above y=6.0 so fox & camera pass cleanly underneath)
    bough_specs = [
        [(0.0, 0.0, 6.4), (-1.9, 0.7, 7.8), (-3.8, 1.3, 8.7)],
        [(0.0, 0.0, 6.8), (2.1, -0.8, 8.1), (4.1, -1.4, 9.1)],
        [(0.0, 0.0, 7.3), (0.6, 2.1, 8.7), (1.3, 3.8, 9.6)],
        [(0.0, 0.0, 7.1), (-0.9, -2.0, 8.5), (-1.8, -3.7, 9.4)],
        [(0.0, 0.0, 8.6), (1.6, 1.5, 9.8), (3.0, 2.6, 10.7)],
        [(0.0, 0.0, 8.9), (-1.7, -1.3, 10.1), (-3.1, -2.2, 11.0)],
    ]
    for bi, pts in enumerate(bough_specs):
        br = add_curved_tube(f"Bough_{bi}", pts, [0.38, 0.25, 0.13], segs=9)
        paint_mesh_with_ao(br, (0.42, 0.31, 0.22), (0.46, 0.52, 0.36), (0.24, 0.17, 0.12), mottle=0.11)
        br.data.materials.append(mat_bark)
        parts.append(br)

    # Lush multi-layered storybook fantasy crown (painterly scalloped boughs with warm sunlit highlights)
    canopy_specs = [
        # Lower overhanging bough shelves
        ((-3.6, 1.2, 9.2), (2.8, 2.5, 1.35), (0.20, 0.48, 0.30), (0.42, 0.72, 0.38)),
        ((3.8, -1.3, 9.5), (2.9, 2.6, 1.40), (0.22, 0.50, 0.28), (0.46, 0.74, 0.36)),
        ((1.2, 3.6, 9.8), (2.6, 2.5, 1.32), (0.18, 0.46, 0.34), (0.38, 0.70, 0.44)),
        ((-1.7, -3.5, 9.6), (2.6, 2.4, 1.30), (0.21, 0.48, 0.29), (0.44, 0.72, 0.38)),
        ((2.8, 2.4, 10.9), (2.5, 2.3, 1.28), (0.22, 0.52, 0.31), (0.46, 0.76, 0.40)),
        ((-2.9, -2.0, 11.1), (2.5, 2.4, 1.28), (0.20, 0.49, 0.32), (0.42, 0.72, 0.42)),
        # Broad mid-canopy cathedral dome
        ((0.0, 0.0, 11.4), (3.9, 3.7, 1.95), (0.22, 0.52, 0.32), (0.46, 0.78, 0.42)),
        ((-2.2, 1.8, 11.8), (2.7, 2.6, 1.48), (0.19, 0.48, 0.34), (0.40, 0.74, 0.44)),
        ((2.4, 0.6, 12.1), (2.8, 2.5, 1.48), (0.25, 0.54, 0.30), (0.52, 0.78, 0.38)),
        ((-0.6, -2.3, 11.9), (2.6, 2.5, 1.44), (0.23, 0.50, 0.30), (0.48, 0.74, 0.38)),
        ((0.8, -1.8, 12.5), (2.4, 2.3, 1.36), (0.24, 0.53, 0.31), (0.50, 0.78, 0.40)),
        # Towering sunlit upper crown spires
        ((-1.1, 0.5, 13.4), (2.6, 2.4, 1.50), (0.26, 0.56, 0.32), (0.54, 0.82, 0.42)),
        ((1.3, -0.3, 13.7), (2.5, 2.3, 1.46), (0.28, 0.58, 0.31), (0.58, 0.84, 0.40)),
        ((0.1, 0.1, 14.7), (2.2, 2.1, 1.32), (0.30, 0.60, 0.33), (0.62, 0.86, 0.44)),
    ]
    for ci, (loc, rad, col, hi) in enumerate(canopy_specs):
        puff = add_sculpted_ellipsoid(
            f"Canopy_{ci}",
            rad,
            loc=loc,
            segs=16,
            rings=12,
            noise_amp=0.22,
            seed=300 + ci,
        )
        paint_mesh_with_ao(puff, col, hi, (0.09, 0.22, 0.16), mottle=0.16, seed=400 + ci)
        puff.data.materials.append(mat_leaf)
        parts.append(puff)

    # Improve UVs on trunk/roots/boughs for seamless cylindrical bark PBR wrapping
    for obj in parts:
        if obj.data.materials and obj.data.materials[0] == mat_bark:
            mesh = obj.data
            uv_layer = mesh.uv_layers.active.data
            for poly in mesh.polygons:
                for loop_idx in poly.loop_indices:
                    v = mesh.vertices[mesh.loops[loop_idx].vertex_index]
                    ang = math.atan2(v.co.y, v.co.x) / (2.0 * math.pi) + 0.5
                    uv_layer[loop_idx].uv = (ang * 2.5, v.co.z * 0.28)
        elif obj.data.materials and obj.data.materials[0] == mat_leaf:
            mesh = obj.data
            uv_layer = mesh.uv_layers.active.data
            for poly in mesh.polygons:
                for loop_idx in poly.loop_indices:
                    v = mesh.vertices[mesh.loops[loop_idx].vertex_index]
                    uv_layer[loop_idx].uv = ((v.co.x + v.co.y) * 0.35, v.co.z * 0.35)

    join_objects(parts, "GnarledTree", pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "prop_gnarled_tree.glb"))



def build_prop_crystal_cluster():
    """Dramatic glowing faceted crystal spire cluster on weathered rock base."""
    clear_scene()
    mat_rock = make_vc_material("ClusterRock", roughness=0.88)
    mat_crys = make_vc_material("ClusterCrystal", roughness=0.18, metallic=0.22, emission_strength=0.35, emission_color=(0.18, 0.74, 0.72, 1.0))

    parts = []
    base = add_sculpted_ellipsoid("CrysBase", (1.25, 1.15, 0.45), loc=(0, 0, 0.28), segs=12, rings=8, noise_amp=0.10, seed=41)
    paint_mesh_with_ao(base, (0.14, 0.18, 0.24), (0.24, 0.30, 0.38), (0.08, 0.10, 0.14), mottle=0.09)
    base.data.materials.append(mat_rock)
    parts.append(base)

    spire_specs = [
        ((0.0, 0.0, 0.25), (math.radians(4), math.radians(-5), 0), 0.34, 3.2),
        ((0.55, 0.28, 0.20), (math.radians(-16), math.radians(22), 0.6), 0.24, 2.3),
        ((-0.52, -0.24, 0.20), (math.radians(18), math.radians(-20), 1.2), 0.26, 2.5),
        ((0.18, -0.54, 0.18), (math.radians(-24), math.radians(-10), 2.1), 0.20, 1.7),
        ((-0.26, 0.52, 0.18), (math.radians(22), math.radians(14), 0.4), 0.18, 1.6),
    ]
    for si, (loc, rot, rad, h) in enumerate(spire_specs):
        sp = add_crystal_spire(f"Spire_{si}", rad, h, sides=6, loc=loc, rot=rot)
        paint_mesh_with_ao(sp, (0.14, 0.62, 0.66), (0.52, 0.88, 0.92), (0.08, 0.24, 0.38), mottle=0.05)
        sp.data.materials.append(mat_crys)
        parts.append(sp)

    join_objects(parts, "CrystalCluster", pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "prop_crystal_cluster.glb"))


def build_prop_glow_mushroom_grove():
    """Giant bioluminescent storybook mushroom cluster with curved stems & spotted glowing caps."""
    clear_scene()
    mat_stem = make_vc_material("GMushStem", roughness=0.72, emission_strength=0.08, emission_color=(0.82, 0.72, 0.54, 1.0))
    mat_cap = make_vc_material("GMushCap", roughness=0.46, emission_strength=0.28, emission_color=(0.52, 0.28, 0.86, 1.0))

    parts = []
    mush_specs = [
        ([(0, 0, 0.0), (0.12, 0.08, 1.1), (-0.05, 0.04, 2.35)], [0.28, 0.18, 0.14], (1.28, 1.22, 0.44), (0.30, 0.18, 0.64), (0.64, 0.42, 0.88)),
        ([(0.85, 0.45, 0.0), (1.05, 0.55, 0.75), (1.12, 0.60, 1.48)], [0.18, 0.12, 0.10], (0.82, 0.78, 0.32), (0.12, 0.48, 0.62), (0.42, 0.78, 0.88)),
        ([(-0.78, -0.38, 0.0), (-0.95, -0.45, 0.55), (-1.02, -0.48, 1.05)], [0.15, 0.10, 0.08], (0.62, 0.60, 0.25), (0.64, 0.32, 0.18), (0.90, 0.62, 0.30)),
    ]
    for mi, (pts, rads, cap_r, col, hi) in enumerate(mush_specs):
        st = add_curved_tube(f"GMStem_{mi}", pts, rads, segs=10)
        paint_mesh_with_ao(st, (0.68, 0.58, 0.46), (0.86, 0.78, 0.64), (0.36, 0.28, 0.22))
        st.data.materials.append(mat_stem)
        parts.append(st)

        top = pts[-1]
        cp = add_sculpted_ellipsoid(f"GMCap_{mi}", cap_r, loc=(top[0], top[1], top[2] + 0.06), segs=14, rings=10, noise_amp=0.04, seed=50 + mi)
        paint_mesh_with_ao(cp, col, hi, (0.12, 0.08, 0.24), speckle_color=(0.98, 0.94, 0.86), speckle_chance=0.20)
        cp.data.materials.append(mat_cap)
        parts.append(cp)

    join_objects(parts, "GlowMushroomGrove", pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "prop_glow_mushroom_grove.glb"))


def build_prop_ruin_arch():
    """Weathered ancient stone ruin archway built from chiseled octagonal stone pillars, carved lintel slab, moss cap, and rune keystone."""
    clear_scene()
    mat_stone = make_vc_material("RuinStone", roughness=0.88)
    mat_moss = make_vc_material("RuinMoss", roughness=0.90)
    mat_rune = make_vc_material("RuinRune", roughness=0.24, emission_strength=0.65, emission_color=(0.30, 0.78, 0.95, 1.0))

    parts = []
    # Two grand weathered octagonal stone monolith columns with plinths & capitals
    for side in (-1, 1):
        px = side * 1.55
        plinth = add_prism(f"RPlinth_{side}", 0.58, 0.42, sides=6, loc=(px, 0, 0.21))
        shaft = add_prism(f"RShaft_{side}", 0.42, 2.75, sides=6, loc=(px, 0, 1.78), rot=(0, side * math.radians(2.5), 0))
        cap = add_prism(f"RCap_{side}", 0.54, 0.34, sides=6, loc=(px, 0, 3.24))
        for blk in (plinth, shaft, cap):
            paint_mesh_with_ao(blk, (0.20, 0.24, 0.30), (0.30, 0.36, 0.38), (0.10, 0.12, 0.16), mottle=0.10)
            blk.data.materials.append(mat_stone)
            parts.append(blk)

    # Grand chiseled horizontal stone lintel beam spanning across both columns
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= 4.15
        v.co.y *= 0.86
        v.co.z *= 0.62
        if v.co.z > 0:
            v.co.x *= 0.92
            v.co.y *= 0.88
    mesh = bpy.data.meshes.new("RLintel")
    bm.to_mesh(mesh)
    bm.free()
    lintel = bpy.data.objects.new("RLintel", mesh)
    bpy.context.collection.objects.link(lintel)
    lintel.location = (0, 0, 3.68)
    paint_mesh_with_ao(lintel, (0.22, 0.26, 0.32), (0.26, 0.40, 0.32), (0.12, 0.14, 0.18), mottle=0.12)
    lintel.data.materials.append(mat_stone)
    parts.append(lintel)

    # Draped forest moss cushion over top of lintel
    moss = add_sculpted_ellipsoid("ArchMoss", (1.65, 0.48, 0.24), loc=(0.15, 0, 4.02), segs=12, rings=8, noise_amp=0.12)
    paint_mesh_with_ao(moss, (0.10, 0.30, 0.18), (0.22, 0.46, 0.26), (0.06, 0.14, 0.10), mottle=0.14)
    moss.data.materials.append(mat_moss)
    parts.append(moss)

    # Subtle glowing rune keystone inlaid into the lintel front
    keystone = add_sculpted_ellipsoid("KeyRune", (0.16, 0.18, 0.24), loc=(0, -0.40, 3.68), segs=8, rings=6)
    paint_mesh_with_ao(keystone, (0.28, 0.78, 0.95), (0.76, 0.96, 1.0), (0.12, 0.42, 0.68))
    keystone.data.materials.append(mat_rune)
    parts.append(keystone)

    join_objects(parts, "RuinArch", pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "prop_ruin_arch.glb"))


if __name__ == "__main__":
    import sys
    if "--only-tree" in sys.argv:
        build_prop_gnarled_tree()
        print("Gnarled tree model regenerated successfully.")
    elif "--only-beacon" in sys.argv:
        build_starlight_beacon()
        print("Starlight beacon model regenerated successfully.")
    elif "--only-refined" in sys.argv:
        build_fox()
        build_prop_gnarled_tree()
        print("Refined fox and gnarled tree models regenerated successfully.")
    else:
        build_fox()
        build_creature_fairy()
        build_creature_owl()
        build_creature_dragon()
        build_creature_deer()
        build_creature_sprite()
        build_portal()
        build_fox_den()
        build_starlight_beacon()
        build_prop_gnarled_tree()
        build_prop_crystal_cluster()
        build_prop_glow_mushroom_grove()
        build_prop_ruin_arch()
        print("All models generated successfully.")
