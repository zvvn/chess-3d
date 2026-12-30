"""
Blender Python (bpy) Procedural Chess Asset Generator
=====================================================
Generates clean, tournament-proportioned generic Staunton chess piece .glb models,
a beveled 3D chessboard .glb, and a master template .blend file with scale cages
so custom 3D artist models can be dropped in seamlessly.

Usage:
    blender --background --python blender/generate_chess_assets.py -- --output public/models

Coordinate & Scale Specification (glTF 2.0 Y-Up after export):
    - 1.0 unit = 1 board square
    - Playing surface sits strictly at Y = 0.0 (Blender Z = 0.0)
    - Every piece pivot is at center of base (0, 0, 0)
    - Forward facing axis = Blender +Y (glTF/Three.js -Z, i.e., White facing Black)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix, Vector


# Standard FIDE/Staunton proportions normalized to 1.0 square size
PIECE_SPECS = {
    "pawn": {"base_radius": 0.28, "height": 0.95},
    "rook": {"base_radius": 0.32, "height": 1.12},
    "knight": {"base_radius": 0.33, "height": 1.28},
    "bishop": {"base_radius": 0.33, "height": 1.42},
    "queen": {"base_radius": 0.36, "height": 1.64},
    "king": {"base_radius": 0.38, "height": 1.84},
}


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Generate 3D chess .glb assets in Blender.")
    parser.add_argument(
        "--output",
        default="public/models",
        help="Output directory for .glb assets (default: public/models)",
    )
    parser.add_argument(
        "--save-blend",
        default="blender/chess_set_template.blend",
        help="Path to save the master template .blend file",
    )
    parser.add_argument(
        "--segments",
        type=int,
        default=40,
        help="Radial segments for lathe geometry (default: 40)",
    )
    return parser.parse_args(argv)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def set_bsdf_input(bsdf, names: list[str], value) -> None:
    for name in names:
        if name in bsdf.inputs:
            bsdf.inputs[name].default_value = value
            return


def create_material(
    name: str,
    base_color: tuple[float, float, float, float],
    roughness: float = 0.28,
    metallic: float = 0.0,
    coat: float = 0.15,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        set_bsdf_input(bsdf, ["Base Color"], base_color)
        set_bsdf_input(bsdf, ["Roughness"], roughness)
        set_bsdf_input(bsdf, ["Metallic"], metallic)
        set_bsdf_input(bsdf, ["Coat Weight", "Clearcoat"], coat)
        set_bsdf_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], 0.12)
    return mat


def apply_smooth_with_creases(obj: bpy.types.Object, sharp_angle_deg: float = 42.0) -> None:
    mesh = obj.data
    if not mesh.polygons:
        return
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    # EdgeSplit modifier gives crisp edges across sharp angles cleanly in Blender 4.x/5.x & glTF
    mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    mod.split_angle = math.radians(sharp_angle_deg)
    mod.use_edge_angle = True
    mod.use_edge_sharp = True
    mesh.update()


def add_lathe_to_bmesh(
    bm: bmesh.types.BMesh,
    profile: list[tuple[float, float]],
    segments: int = 40,
    close_bottom: bool = True,
    close_top: bool = True,
) -> None:
    """Revolve a 2D (radius, z) profile around the Z axis into the given BMesh."""
    rings: list[list[bmesh.types.BMVert]] = []
    for r, z in profile:
        r = max(r, 0.0005)
        ring = []
        for i in range(segments):
            theta = (2.0 * math.pi * i) / segments
            v = bm.verts.new((r * math.cos(theta), r * math.sin(theta), z))
            ring.append(v)
        rings.append(ring)

    for idx in range(len(rings) - 1):
        r0 = rings[idx]
        r1 = rings[idx + 1]
        for i in range(segments):
            ni = (i + 1) % segments
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if close_bottom and rings:
        center_b = bm.verts.new((0.0, 0.0, profile[0][1]))
        bottom = rings[0]
        for i in range(segments):
            ni = (i + 1) % segments
            bm.faces.new((bottom[ni], bottom[i], center_b))

    if close_top and rings:
        center_t = bm.verts.new((0.0, 0.0, profile[-1][1]))
        top = rings[-1]
        for i in range(segments):
            ni = (i + 1) % segments
            bm.faces.new((top[i], top[ni], center_t))


def create_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    sharp_angle: float = 42.0,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj.data.materials.append(material)
    apply_smooth_with_creases(obj, sharp_angle_deg=sharp_angle)
    return obj


def build_pawn(mat: bpy.types.Material, col: bpy.types.Collection, seg: int) -> bpy.types.Object:
    bm = bmesh.new()
    profile = [
        (0.275, 0.000),
        (0.280, 0.025),
        (0.280, 0.075),
        (0.255, 0.115),
        (0.220, 0.155),
        (0.232, 0.180),
        (0.215, 0.210),
        (0.165, 0.270),
        (0.125, 0.370),
        (0.100, 0.490),
        (0.092, 0.560),
        (0.148, 0.590),
        (0.156, 0.615),
        (0.135, 0.640),
        (0.095, 0.660),
        # Spherical head
        (0.132, 0.690),
        (0.166, 0.745),
        (0.175, 0.805),
        (0.162, 0.865),
        (0.122, 0.915),
        (0.064, 0.942),
        (0.015, 0.950),
    ]
    add_lathe_to_bmesh(bm, profile, segments=seg)
    return create_mesh_object("Pawn", bm, mat, col, sharp_angle=45.0)


def build_rook(mat: bpy.types.Material, col: bpy.types.Collection, seg: int) -> bpy.types.Object:
    bm = bmesh.new()
    # Main tower body up to battlement floor
    profile = [
        (0.312, 0.000),
        (0.320, 0.025),
        (0.320, 0.090),
        (0.295, 0.135),
        (0.255, 0.180),
        (0.272, 0.212),
        (0.248, 0.248),
        (0.205, 0.320),
        (0.178, 0.480),
        (0.166, 0.660),
        (0.176, 0.745),
        (0.215, 0.785),
        (0.248, 0.825),
        (0.268, 0.865),
        (0.268, 0.960),
        # Recessed crown inner well
        (0.195, 0.960),
        (0.185, 0.905),
    ]
    add_lathe_to_bmesh(bm, profile, segments=seg)

    # 6 crisp crenellation merlons around the top parapet
    num_merlons = 6
    merlon_arc = math.radians(34.0)
    r_inner = 0.196
    r_outer = 0.268
    z_bot = 0.955
    z_top = 1.120
    arc_steps = 5

    for m in range(num_merlons):
        a_center = (2.0 * math.pi * m) / num_merlons
        a_start = a_center - merlon_arc * 0.5
        a_end = a_center + merlon_arc * 0.5

        bot_in, bot_out, top_in, top_out = [], [], [], []
        for s in range(arc_steps + 1):
            t = s / arc_steps
            ang = a_start + t * (a_end - a_start)
            ca, sa = math.cos(ang), math.sin(ang)
            bot_in.append(bm.verts.new((r_inner * ca, r_inner * sa, z_bot)))
            bot_out.append(bm.verts.new((r_outer * ca, r_outer * sa, z_bot)))
            top_in.append(bm.verts.new((r_inner * ca, r_inner * sa, z_top)))
            top_out.append(bm.verts.new((r_outer * ca, r_outer * sa, z_top)))

        for s in range(arc_steps):
            bm.faces.new((bot_out[s], bot_out[s + 1], top_out[s + 1], top_out[s]))
            bm.faces.new((bot_in[s + 1], bot_in[s], top_in[s], top_in[s + 1]))
            bm.faces.new((top_out[s], top_out[s + 1], top_in[s + 1], top_in[s]))
            bm.faces.new((bot_in[s], bot_in[s + 1], bot_out[s + 1], bot_out[s]))

        # End caps
        bm.faces.new((bot_in[0], bot_out[0], top_out[0], top_in[0]))
        bm.faces.new((bot_out[-1], bot_in[-1], top_in[-1], top_out[-1]))

    return create_mesh_object("Rook", bm, mat, col, sharp_angle=38.0)


def build_bishop(mat: bpy.types.Material, col: bpy.types.Collection, seg: int) -> bpy.types.Object:
    bm = bmesh.new()
    # Sculpted Staunton base + graceful stem + mitre body + finial
    profile = [
        (0.322, 0.000),
        (0.330, 0.025),
        (0.330, 0.088),
        (0.300, 0.135),
        (0.258, 0.180),
        (0.275, 0.215),
        (0.250, 0.250),
        (0.195, 0.340),
        (0.155, 0.480),
        (0.130, 0.640),
        (0.122, 0.730),
        # Prominent Staunton collar
        (0.198, 0.768),
        (0.208, 0.795),
        (0.185, 0.822),
        (0.140, 0.848),
        # Mitre bulb
        (0.185, 0.905),
        (0.222, 0.985),
        (0.225, 1.065),
        (0.198, 1.155),
        (0.145, 1.240),
        (0.080, 1.300),
        (0.042, 1.328),
        # Top orb finial
        (0.068, 1.352),
        (0.072, 1.380),
        (0.056, 1.406),
        (0.022, 1.420),
    ]
    add_lathe_to_bmesh(bm, profile, segments=seg)

    # Create the iconic diagonal mitre cleft by indenting a clean wedge on +Y/+X side
    for v in bm.verts:
        if 0.96 <= v.co.z <= 1.24 and v.co.y > 0.02:
            # Plane of the diagonal slot: z - 0.75*y - 1.02 = 0
            plane_dist = abs((v.co.z - 1.09) - 0.65 * (v.co.y - 0.10))
            if plane_dist < 0.048:
                depth = (1.0 - plane_dist / 0.048)
                # Indent along Y and slightly Z to carve crisp mitre notch
                v.co.y *= (1.0 - 0.58 * depth)
                v.co.x *= (1.0 - 0.20 * depth)

    return create_mesh_object("Bishop", bm, mat, col, sharp_angle=44.0)


def build_knight(mat: bpy.types.Material, col: bpy.types.Collection, seg: int) -> bpy.types.Object:
    """
    Construct a distinct, sculptural modern-Staunton Knight:
    - Turned circular base + collar (Z: 0.00 -> 0.34)
    - Lofted equestrian neck, chest, arched mane, tapered muzzle, brow & ears facing +Y
      (+Y in Blender exports to -Z in glTF/Three.js, i.e., White facing Black!)
    """
    bm = bmesh.new()

    # 1. Turned pedestal base
    base_profile = [
        (0.322, 0.000),
        (0.330, 0.025),
        (0.330, 0.090),
        (0.300, 0.140),
        (0.258, 0.185),
        (0.275, 0.220),
        (0.252, 0.258),
        (0.225, 0.310),
        (0.215, 0.345),
    ]
    add_lathe_to_bmesh(bm, base_profile, segments=seg)

    # 2. Lofted sculpted horse body/neck/head facing +Y
    # Each slice: (center_y, center_z, half_width_x, y_back, y_front, pitch_deg, crest_boost)
    # Cross-section uses 14 points around a sculpted oval with sharp mane ridge at back (-Y)
    slices = [
        # Lower pedestal blend
        (0.00, 0.33, 0.215, -0.215, 0.215, 0.0),
        # Chest & lower neck
        (-0.01, 0.44, 0.195, -0.225, 0.205, 0.0),
        (-0.03, 0.58, 0.178, -0.245, 0.180, 0.0),
        (-0.05, 0.74, 0.165, -0.260, 0.145, 0.0),
        # Upper arched neck
        (-0.05, 0.89, 0.155, -0.255, 0.130, 0.0),
        # Throat & jaw swell
        (-0.01, 1.00, 0.148, -0.225, 0.195, 0.0),
        # Cheek / eye ridge
        (0.05, 1.08, 0.132, -0.170, 0.275, 0.0),
        # Upper bridge of nose & crown
        (0.02, 1.16, 0.105, -0.125, 0.245, 0.0),
        # Poll (top of skull before ears)
        (-0.03, 1.215, 0.072, -0.095, 0.125, 0.0),
    ]

    ring_pts = 16
    loft_rings: list[list[bmesh.types.BMVert]] = []

    for cy, cz, hw, y_back, y_front, _ in slices:
        ring = []
        y_mid = 0.5 * (y_back + y_front)
        ry = 0.5 * (y_front - y_back)
        for i in range(ring_pts):
            ang = (2.0 * math.pi * i) / ring_pts
            # ang=0 -> +X, ang=pi/2 -> +Y (front), ang=3*pi/2 -> -Y (back/mane)
            cx = math.cos(ang)
            sy = math.sin(ang)
            x = hw * cx
            y = y_mid + ry * sy
            # Sculpt crisp mane spine on the back (-Y)
            if sy < -0.55 and cz > 0.40:
                pinch = (-sy - 0.55) / 0.45
                x *= 1.0 - 0.45 * pinch
                y -= 0.035 * pinch
            # Slightly flatten cheeks for noble equestrian silhouette
            if abs(cx) > 0.7 and cz > 0.85:
                x *= 0.92
            ring.append(bm.verts.new((x, y, cz)))
        loft_rings.append(ring)

    for idx in range(len(loft_rings) - 1):
        r0 = loft_rings[idx]
        r1 = loft_rings[idx + 1]
        for i in range(ring_pts):
            ni = (i + 1) % ring_pts
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    # Cap top of poll
    top_center = bm.verts.new((0.0, 0.01, 1.235))
    top_ring = loft_rings[-1]
    for i in range(ring_pts):
        ni = (i + 1) % ring_pts
        bm.faces.new((top_ring[i], top_ring[ni], top_center))

    # 3. Sculpted forward-sloping muzzle extending cleanly toward +Y and slightly down
    muzzle_sections = [
        # (y_pos, z_center, half_w, half_h)
        (0.11, 1.035, 0.125, 0.105),
        (0.20, 0.985, 0.105, 0.090),
        (0.29, 0.920, 0.084, 0.072),
        (0.355, 0.865, 0.068, 0.056),
        (0.380, 0.848, 0.044, 0.036),
    ]
    m_pts = 12
    m_rings: list[list[bmesh.types.BMVert]] = []
    for my, mz, mw, mh in muzzle_sections:
        ring = []
        for i in range(m_pts):
            ang = (2.0 * math.pi * i) / m_pts
            x = mw * math.cos(ang)
            z = mz + mh * math.sin(ang)
            # Subtle angular jaw & brow bevel
            if math.sin(ang) < -0.5:
                x *= 0.82
            ring.append(bm.verts.new((x, my, z)))
        m_rings.append(ring)

    for idx in range(len(m_rings) - 1):
        r0 = m_rings[idx]
        r1 = m_rings[idx + 1]
        for i in range(m_pts):
            ni = (i + 1) % m_pts
            bm.faces.new((r0[ni], r0[i], r1[i], r1[ni]))

    # Cap muzzle tip
    nose_tip = bm.verts.new((0.0, 0.392, 0.845))
    end_ring = m_rings[-1]
    for i in range(m_pts):
        ni = (i + 1) % m_pts
        bm.faces.new((end_ring[ni], end_ring[i], nose_tip))

    # Cap muzzle back (inside head)
    back_center = bm.verts.new((0.0, 0.09, 1.035))
    start_ring = m_rings[0]
    for i in range(m_pts):
        ni = (i + 1) % m_pts
        bm.faces.new((start_ring[i], start_ring[ni], back_center))

    # 4. Twin sculpted ears rising to height 1.28
    for side in (-1.0, 1.0):
        base_x = side * 0.062
        v0 = bm.verts.new((base_x - side * 0.025, -0.04, 1.15))
        v1 = bm.verts.new((base_x + side * 0.032, -0.02, 1.14))
        v2 = bm.verts.new((base_x + side * 0.022, 0.055, 1.15))
        v3 = bm.verts.new((base_x - side * 0.022, 0.040, 1.16))
        tip = bm.verts.new((base_x + side * 0.015, 0.025, 1.280))
        if side > 0:
            bm.faces.new((v0, v1, tip))
            bm.faces.new((v1, v2, tip))
            bm.faces.new((v2, v3, tip))
            bm.faces.new((v3, v0, tip))
            bm.faces.new((v3, v2, v1, v0))
        else:
            bm.faces.new((v1, v0, tip))
            bm.faces.new((v2, v1, tip))
            bm.faces.new((v3, v2, tip))
            bm.faces.new((v0, v3, tip))
            bm.faces.new((v0, v1, v2, v3))

    return create_mesh_object("Knight", bm, mat, col, sharp_angle=46.0)


def build_queen(mat: bpy.types.Material, col: bpy.types.Collection, seg: int) -> bpy.types.Object:
    bm = bmesh.new()
    profile = [
        (0.352, 0.000),
        (0.360, 0.028),
        (0.360, 0.098),
        (0.328, 0.150),
        (0.285, 0.200),
        (0.304, 0.238),
        (0.278, 0.278),
        (0.218, 0.380),
        (0.172, 0.560),
        (0.145, 0.780),
        (0.135, 0.920),
        # Upper collar
        (0.222, 0.962),
        (0.234, 0.992),
        (0.206, 1.022),
        (0.160, 1.055),
        # Flared coronet cup
        (0.186, 1.140),
        (0.228, 1.245),
        (0.264, 1.355),
        (0.276, 1.415),
        # Inner coronet rim + dome
        (0.220, 1.405),
        (0.195, 1.455),
        (0.145, 1.505),
        (0.068, 1.535),
        # Small top orb finial
        (0.052, 1.552),
        (0.072, 1.585),
        (0.068, 1.615),
        (0.036, 1.635),
        (0.010, 1.640),
    ]
    add_lathe_to_bmesh(bm, profile, segments=seg)

    # 8 royal coronet points + pearls around the crown rim
    num_points = 8
    for i in range(num_points):
        ang = (2.0 * math.pi * i) / num_points
        cx, cy = math.cos(ang), math.sin(ang)
        r_tip = 0.268
        # Small sculpted spike + pearl sphere
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=10,
            radius1=0.048,
            radius2=0.016,
            depth=0.115,
            matrix=Matrix.Translation((r_tip * 0.95 * cx, r_tip * 0.95 * cy, 1.445))
            @ Matrix.Rotation(math.radians(10.0), 4, Vector((-cy, cx, 0.0))),
        )
        bmesh.ops.create_uvsphere(
            bm,
            u_segments=10,
            v_segments=8,
            radius=0.032,
            matrix=Matrix.Translation((r_tip * 1.01 * cx, r_tip * 1.01 * cy, 1.515)),
        )

    return create_mesh_object("Queen", bm, mat, col, sharp_angle=44.0)


def build_king(mat: bpy.types.Material, col: bpy.types.Collection, seg: int) -> bpy.types.Object:
    bm = bmesh.new()
    profile = [
        (0.372, 0.000),
        (0.380, 0.030),
        (0.380, 0.105),
        (0.348, 0.160),
        (0.302, 0.215),
        (0.322, 0.256),
        (0.295, 0.298),
        (0.232, 0.410),
        (0.184, 0.610),
        (0.155, 0.860),
        (0.145, 1.030),
        # Royal collar
        (0.240, 1.075),
        (0.255, 1.108),
        (0.225, 1.140),
        (0.175, 1.178),
        # Flared imperial crown
        (0.205, 1.270),
        (0.248, 1.385),
        (0.278, 1.480),
        (0.268, 1.525),
        (0.215, 1.568),
        (0.135, 1.598),
        (0.055, 1.612),
    ]
    add_lathe_to_bmesh(bm, profile, segments=seg)

    # Bold beveled cross finial (Z: 1.60 -> 1.84)
    # Vertical bar
    bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=Matrix.Translation((0.0, 0.0, 1.720)) @ Matrix.Diagonal((0.068, 0.068, 0.240, 1.0)),
    )
    # Horizontal bar (oriented along X so it reads clearly from front/back)
    bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=Matrix.Translation((0.0, 0.0, 1.748)) @ Matrix.Diagonal((0.205, 0.064, 0.068, 1.0)),
    )

    return create_mesh_object("King", bm, mat, col, sharp_angle=40.0)


def build_board(
    mat_light: bpy.types.Material,
    mat_dark: bpy.types.Material,
    mat_frame: bpy.types.Material,
    mat_trim: bpy.types.Material,
    col: bpy.types.Collection,
) -> list[bpy.types.Object]:
    """
    Build a tournament-grade 3D chessboard:
    - 8x8 individual slightly-beveled tiles with top surface strictly at Z = 0.0
    - Square a1 is dark, centered at Blender (-3.5, -3.5) -> glTF (-3.5, +3.5)
      Wait: in glTF/Three.js, a1 is (-3.5, 0, +3.5), which corresponds to Blender (-3.5, -3.5, 0)!
      And h8 is (+3.5, 0, -3.5) in Three.js, which corresponds to Blender (+3.5, +3.5, 0)!
      Color rule: (file + rank) % 2 == 0 is DARK (a1 = 0+0 = 0 = dark).
    """
    objs: list[bpy.types.Object] = []

    bm_light = bmesh.new()
    bm_dark = bmesh.new()
    tile_w = 0.994
    tile_h = 0.080
    bevel_top = 0.006

    for file_idx in range(8):
        for rank_idx in range(8):
            cx = file_idx - 3.5
            cy = rank_idx - 3.5  # rank 0 (rank 1) -> Blender y=-3.5 -> glTF z=+3.5
            is_light = (file_idx + rank_idx) % 2 == 1
            bm = bm_light if is_light else bm_dark

            # Slightly chamfered top tile block from Z = -tile_h to Z = 0.0
            hw = tile_w * 0.5
            hw_top = hw - bevel_top
            v_bot = [
                bm.verts.new((cx - hw, cy - hw, -tile_h)),
                bm.verts.new((cx + hw, cy - hw, -tile_h)),
                bm.verts.new((cx + hw, cy + hw, -tile_h)),
                bm.verts.new((cx - hw, cy + hw, -tile_h)),
            ]
            v_mid = [
                bm.verts.new((cx - hw, cy - hw, -bevel_top)),
                bm.verts.new((cx + hw, cy - hw, -bevel_top)),
                bm.verts.new((cx + hw, cy + hw, -bevel_top)),
                bm.verts.new((cx - hw, cy + hw, -bevel_top)),
            ]
            v_top = [
                bm.verts.new((cx - hw_top, cy - hw_top, 0.0)),
                bm.verts.new((cx + hw_top, cy - hw_top, 0.0)),
                bm.verts.new((cx + hw_top, cy + hw_top, 0.0)),
                bm.verts.new((cx - hw_top, cy + hw_top, 0.0)),
            ]
            bm.faces.new(v_top)
            bm.faces.new(list(reversed(v_bot)))
            for i in range(4):
                ni = (i + 1) % 4
                bm.faces.new((v_bot[i], v_bot[ni], v_mid[ni], v_mid[i]))
                bm.faces.new((v_mid[i], v_mid[ni], v_top[ni], v_top[i]))

    objs.append(create_mesh_object("Board_LightSquares", bm_light, mat_light, col, sharp_angle=30.0))
    objs.append(create_mesh_object("Board_DarkSquares", bm_dark, mat_dark, col, sharp_angle=30.0))

    # Metallic brass inlay trim strip around the 8x8 playing field
    bm_trim = bmesh.new()
    inner_r = 4.005
    outer_r = 4.065
    z_top = -0.002
    z_bot = -0.085
    # 4 sides of frame trim
    bars = [
        ((0.0, -0.5 * (inner_r + outer_r), 0.5 * (z_top + z_bot)), (outer_r * 2.0, outer_r - inner_r, z_top - z_bot)),
        ((0.0, 0.5 * (inner_r + outer_r), 0.5 * (z_top + z_bot)), (outer_r * 2.0, outer_r - inner_r, z_top - z_bot)),
        ((-0.5 * (inner_r + outer_r), 0.0, 0.5 * (z_top + z_bot)), (outer_r - inner_r, inner_r * 2.0, z_top - z_bot)),
        ((0.5 * (inner_r + outer_r), 0.0, 0.5 * (z_top + z_bot)), (outer_r - inner_r, inner_r * 2.0, z_top - z_bot)),
    ]
    for pos, dim in bars:
        bmesh.ops.create_cube(
            bm_trim,
            size=1.0,
            matrix=Matrix.Translation(pos) @ Matrix.Diagonal((dim[0], dim[1], dim[2], 1.0)),
        )
    objs.append(create_mesh_object("Board_Trim", bm_trim, mat_trim, col, sharp_angle=30.0))

    # Rich beveled hardwood outer frame + solid plinth base
    bm_frame = bmesh.new()
    # Solid lower base plate under everything
    bmesh.ops.create_cube(
        bm_frame,
        size=1.0,
        matrix=Matrix.Translation((0.0, 0.0, -0.22)) @ Matrix.Diagonal((9.04, 9.04, 0.28, 1.0)),
    )
    # Tapered outer border ring around trim (outer edge 4.60, inner edge 4.06, top surface -0.008)
    r_in = 4.060
    r_out_top = 4.540
    r_out_bot = 4.660
    z_f_top = -0.008
    z_f_mid = -0.080
    z_f_bot = -0.360

    def quad_ring(r: float, z: float) -> list[bmesh.types.BMVert]:
        return [
            bm_frame.verts.new((-r, -r, z)),
            bm_frame.verts.new((r, -r, z)),
            bm_frame.verts.new((r, r, z)),
            bm_frame.verts.new((-r, r, z)),
        ]

    rin_t = quad_ring(r_in, z_f_top)
    rout_t = quad_ring(r_out_top, z_f_top)
    rout_m = quad_ring(r_out_bot, z_f_mid)
    rout_b = quad_ring(r_out_bot, z_f_bot)
    rin_b = quad_ring(r_in, z_f_bot)

    for i in range(4):
        ni = (i + 1) % 4
        bm_frame.faces.new((rin_t[i], rin_t[ni], rout_t[ni], rout_t[i]))
        bm_frame.faces.new((rout_t[i], rout_t[ni], rout_m[ni], rout_m[i]))
        bm_frame.faces.new((rout_m[i], rout_m[ni], rout_b[ni], rout_b[i]))
        bm_frame.faces.new((rout_b[i], rout_b[ni], rin_b[ni], rin_b[i]))

    objs.append(create_mesh_object("Board_Frame", bm_frame, mat_frame, col, sharp_angle=35.0))
    return objs


def export_selected_glb(objects: list[bpy.types.Object], filepath: Path) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]

    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_materials="EXPORT",
    )


def create_scale_guides(guide_col: bpy.types.Collection) -> None:
    """Create wireframe scale reference cages in the .blend template for custom 3D modeling."""
    x_offset = -5.0
    for idx, (name, spec) in enumerate(PIECE_SPECS.items()):
        bm = bmesh.new()
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=24,
            radius1=spec["base_radius"],
            radius2=spec["base_radius"],
            depth=spec["height"],
            matrix=Matrix.Translation((0.0, 0.0, spec["height"] * 0.5)),
        )
        mesh = bpy.data.meshes.new(f"Guide_{name}")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(f"Guide_{name}", mesh)
        obj.location = (x_offset + idx * 2.0, 6.2, 0.0)
        obj.display_type = "WIRE"
        obj.hide_render = True
        guide_col.objects.link(obj)


def main() -> None:
    args = parse_args()
    out_dir = Path(args.output).resolve()
    pieces_dir = out_dir / "pieces"
    pieces_dir.mkdir(parents=True, exist_ok=True)

    reset_scene()
    scene = bpy.context.scene

    pieces_col = bpy.data.collections.new("Pieces")
    board_col = bpy.data.collections.new("Board")
    guides_col = bpy.data.collections.new("CustomModel_ScaleGuides")
    scene.collection.children.link(pieces_col)
    scene.collection.children.link(board_col)
    scene.collection.children.link(guides_col)

    # Neutral studio PBR materials (Three.js applies White/Black & board theme finishes dynamically)
    mat_piece = create_material("Piece_Generic", (0.86, 0.83, 0.77, 1.0), roughness=0.24, metallic=0.02, coat=0.25)
    mat_light = create_material("Board_LightSquare", (0.88, 0.82, 0.71, 1.0), roughness=0.32, metallic=0.0, coat=0.18)
    mat_dark = create_material("Board_DarkSquare", (0.28, 0.17, 0.11, 1.0), roughness=0.30, metallic=0.0, coat=0.22)
    mat_frame = create_material("Board_FrameWood", (0.14, 0.08, 0.05, 1.0), roughness=0.26, metallic=0.02, coat=0.35)
    mat_trim = create_material("Board_BrassTrim", (0.78, 0.62, 0.28, 1.0), roughness=0.22, metallic=0.88, coat=0.10)

    builders = {
        "pawn": build_pawn,
        "rook": build_rook,
        "knight": build_knight,
        "bishop": build_bishop,
        "queen": build_queen,
        "king": build_king,
    }

    report = {}
    piece_objs = {}

    for piece_name, builder in builders.items():
        obj = builder(mat_piece, pieces_col, args.segments)
        piece_objs[piece_name] = obj
        out_path = pieces_dir / f"{piece_name}.glb"
        export_selected_glb([obj], out_path)

        bbox = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
        zs = [v.z for v in bbox]
        xs = [v.x for v in bbox]
        ys = [v.y for v in bbox]
        report[piece_name] = {
            "file": f"pieces/{piece_name}.glb",
            "verts": len(obj.data.vertices),
            "polys": len(obj.data.polygons),
            "width_x": round(max(xs) - min(xs), 4),
            "depth_y": round(max(ys) - min(ys), 4),
            "height_z": round(max(zs) - min(zs), 4),
            "size_bytes": out_path.stat().st_size,
        }
        print(f"[ChessGen] Exported {piece_name}.glb ({report[piece_name]['polys']} polys, h={report[piece_name]['height_z']})")

    # Build and export chessboard
    board_objs = build_board(mat_light, mat_dark, mat_frame, mat_trim, board_col)
    board_path = out_dir / "board.glb"
    export_selected_glb(board_objs, board_path)
    report["board"] = {
        "file": "board.glb",
        "size_bytes": board_path.stat().st_size,
    }
    print(f"[ChessGen] Exported board.glb ({board_path.stat().st_size} bytes)")

    # Arrange pieces cleanly beside the board in the master .blend template so opening it in Blender is welcoming
    for idx, (piece_name, obj) in enumerate(piece_objs.items()):
        obj.location = (-5.0 + idx * 2.0, 6.2, 0.0)
    create_scale_guides(guides_col)

    blend_path = Path(args.save_blend).resolve()
    blend_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    print(f"[ChessGen] Saved master template .blend to {blend_path}")
    print("[ChessGen] Summary:", json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
