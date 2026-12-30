"""
Custom 3D Chess Model Exporter for Blender
==========================================
Run this script against YOUR custom .blend file to automatically normalize,
ground to Z=0, center pivot, optionally scale to tournament proportions,
and export ready-to-play .glb files directly into public/models/pieces/.

Naming conventions supported inside your .blend file (case-insensitive):
  - Shared pieces (Three.js applies White/Black theme or tint):
      Pawn, Rook, Knight, Bishop, Queen, King
  - Separate per-color pieces (preserves your custom White & Black art/textures!):
      White_Pawn, Black_Pawn, White_Knight, Black_Knight, ...
  - Optional custom board:
      Board (object or collection)

Usage:
    blender --background my_chess_set.blend --python blender/export_custom_models.py -- --output public/models --normalize-scale
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

TARGET_HEIGHTS = {
    "pawn": 0.95,
    "rook": 1.12,
    "knight": 1.28,
    "bishop": 1.42,
    "queen": 1.64,
    "king": 1.84,
}


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Export custom Blender chess models to glTF (.glb).")
    parser.add_argument("--output", default="public/models", help="Target models folder (default: public/models)")
    parser.add_argument(
        "--normalize-scale",
        action="store_true",
        help="Automatically scale each piece to standard Staunton target height",
    )
    parser.add_argument(
        "--preserve-materials",
        action="store_true",
        help="Update manifest.json tintMode to 'preserve' so Three.js keeps your custom textures intact",
    )
    parser.add_argument(
        "--update-manifest",
        action="store_true",
        help="Update public/models/manifest.json with the exported files",
    )
    return parser.parse_args(argv)


def find_mesh_objects_for_slot(slot_name: str) -> list[bpy.types.Object]:
    low = slot_name.lower()
    # 1. Check matching collection first
    for col in bpy.data.collections:
        if col.name.lower() == low:
            meshes = [o for o in col.all_objects if o.type == "MESH"]
            if meshes:
                return meshes
    # 2. Check exact object name or prefix
    exact = [o for o in bpy.data.objects if o.type == "MESH" and o.name.lower() == low]
    if exact:
        return exact
    return []


def compute_world_bounds(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    mins = Vector((float("inf"), float("inf"), float("inf")))
    maxs = Vector((float("-inf"), float("-inf"), float("-inf")))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in objs:
        eval_obj = obj.evaluated_get(depsgraph)
        for corner in eval_obj.bound_box:
            wc = eval_obj.matrix_world @ Vector(corner)
            mins.x = min(mins.x, wc.x)
            mins.y = min(mins.y, wc.y)
            mins.z = min(mins.z, wc.z)
            maxs.x = max(maxs.x, wc.x)
            maxs.y = max(maxs.y, wc.y)
            maxs.z = max(maxs.z, wc.z)
    return mins, maxs


def duplicate_and_normalize(
    objs: list[bpy.types.Object], target_height: float | None
) -> list[bpy.types.Object]:
    """Duplicate objects, center X/Y at 0, place bottom at Z=0, optionally scale."""
    clones = []
    for obj in objs:
        clone = obj.copy()
        clone.data = obj.data.copy()
        bpy.context.scene.collection.objects.link(clone)
        clones.append(clone)

    bpy.context.view_layer.update()
    mins, maxs = compute_world_bounds(clones)
    cx = 0.5 * (mins.x + maxs.x)
    cy = 0.5 * (mins.y + maxs.y)
    min_z = mins.z
    height = max(maxs.z - mins.z, 1e-5)
    scale = (target_height / height) if target_height else 1.0

    for clone in clones:
        clone.location.x = (clone.location.x - cx) * scale
        clone.location.y = (clone.location.y - cy) * scale
        clone.location.z = (clone.location.z - min_z) * scale
        clone.scale = clone.scale * scale

    bpy.context.view_layer.update()
    return clones


def export_glb(objs: list[bpy.types.Object], out_file: Path) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    out_file.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_file),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_materials="EXPORT",
    )


def cleanup_clones(clones: list[bpy.types.Object]) -> None:
    for clone in clones:
        data = clone.data
        bpy.data.objects.remove(clone, do_unlink=True)
        if data and data.users == 0:
            bpy.data.meshes.remove(data)


def main() -> None:
    args = parse_args()
    out_dir = Path(args.output).resolve()
    pieces_dir = out_dir / "pieces"
    pieces_dir.mkdir(parents=True, exist_ok=True)

    exported_slots: dict[str, dict] = {}

    for piece, target_h in TARGET_HEIGHTS.items():
        # Check color-specific models first, then shared model
        white_objs = find_mesh_objects_for_slot(f"white_{piece}")
        black_objs = find_mesh_objects_for_slot(f"black_{piece}")
        shared_objs = find_mesh_objects_for_slot(piece)

        entry = {}
        if white_objs:
            clones = duplicate_and_normalize(white_objs, target_h if args.normalize_scale else None)
            out_path = pieces_dir / f"white_{piece}.glb"
            export_glb(clones, out_path)
            cleanup_clones(clones)
            entry["whiteUrl"] = f"models/pieces/white_{piece}.glb"
            print(f"[CustomExport] Exported white_{piece}.glb")

        if black_objs:
            clones = duplicate_and_normalize(black_objs, target_h if args.normalize_scale else None)
            out_path = pieces_dir / f"black_{piece}.glb"
            export_glb(clones, out_path)
            cleanup_clones(clones)
            entry["blackUrl"] = f"models/pieces/black_{piece}.glb"
            print(f"[CustomExport] Exported black_{piece}.glb")

        if shared_objs:
            clones = duplicate_and_normalize(shared_objs, target_h if args.normalize_scale else None)
            out_path = pieces_dir / f"{piece}.glb"
            export_glb(clones, out_path)
            cleanup_clones(clones)
            entry["url"] = f"models/pieces/{piece}.glb"
            print(f"[CustomExport] Exported {piece}.glb")

        if entry:
            exported_slots[piece] = entry

    board_objs = find_mesh_objects_for_slot("board")
    if board_objs:
        clones = duplicate_and_normalize(board_objs, None)
        export_glb(clones, out_dir / "board.glb")
        cleanup_clones(clones)
        print("[CustomExport] Exported board.glb")

    if args.update_manifest:
        manifest_path = out_dir / "manifest.json"
        if manifest_path.exists():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        else:
            manifest = {"version": 1, "pieces": {}, "board": {"url": "models/board.glb"}}
        for piece, urls in exported_slots.items():
            slot = manifest.setdefault("pieces", {}).setdefault(piece, {})
            slot.update(urls)
            if args.preserve_materials:
                slot["tintMode"] = "preserve"
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        print(f"[CustomExport] Updated {manifest_path}")

    print(f"[CustomExport] Done. Exported {len(exported_slots)} piece slots.")


if __name__ == "__main__":
    main()
