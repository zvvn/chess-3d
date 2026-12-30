# Swapping In Your Custom 3D Chess Models

This project is architected so you can swap in your custom Blender 3D models at any time **without editing game logic or Three.js rendering code**.

## 1. Model Coordinate & Scale Spec
- **1.0 Blender unit = 1 chessboard square**
- **Origin / Pivot**: Center of the piece's base at `(0, 0, 0)`, resting flat on `Z = 0` (becomes `Y = 0` in glTF/Three.js).
- **Forward Direction** (Knights, characters, asymmetrical pieces): Face **`+Y` in Blender** (exports as `-Z` in Three.js, facing from White toward Black). Three.js automatically rotates Black pieces by `180°` around Y.
- **Recommended Heights** (matching `blender/chess_set_template.blend` scale cages):
  - Pawn: `0.95`, Rook: `1.12`, Knight: `1.28`, Bishop: `1.42`, Queen: `1.64`, King: `1.84`
  - Base diameter: `0.56`–`0.76` (fits comfortably inside a `1.0 × 1.0` square).

## 2. Three Ways to Swap Your Models

### Option A — Drop-In File Replacement (Fastest)
Export your custom models from Blender as `.glb` (glTF Binary, `+Y Up`, Apply Modifiers) and replace any file in `public/models/pieces/`:
- `pawn.glb`, `rook.glb`, `knight.glb`, `bishop.glb`, `queen.glb`, `king.glb`
- Optional custom board: `public/models/board.glb`

Even if your custom models have different scales or off-center pivots, `ModelRegistry` automatically grounds them to `Y = 0` and normalizes their height & square footprint when `"autoNormalize": true` in `public/models/manifest.json`!

### Option B — Separate White & Black Custom Sculpted Sets (Preserve Textures!)
In `public/models/manifest.json`, any piece entry supports:
```json
"n": {
  "whiteUrl": "models/pieces/white_knight.glb",
  "blackUrl": "models/pieces/black_knight.glb",
  "tintMode": "preserve",
  "autoNormalize": true,
  "targetHeight": 1.28,
  "whiteFacingRad": 0.0,
  "blackFacingRad": 3.1415926535
}
```
Supported `tintMode` values:
- `"recolor"`: Replaces mesh materials with the active White/Black theme PBR material (best for single untextured meshes).
- `"tint"`: Keeps your textures/normal maps and subtly multiplies color toward White or Black.
- `"preserve"`: Leaves your Blender PBR materials, albedo textures, roughness, metallic, and emissive maps 100% untouched.

### Option C — One-Command Blender Export From Your `.blend` File
Name your objects or collections `Pawn`, `Rook`, `Knight`, `Bishop`, `Queen`, `King` (or `White_King`, `Black_King`, `Board`), then run:
```powershell
blender --background my_custom_chess.blend --python blender/export_custom_models.py -- --output public/models --normalize-scale --preserve-materials --update-manifest
```

### Option D — Live In-Browser Preview Drawer
Click **3D Models** in the game toolbar to load any local `.glb` / `.gltf` file directly from your computer onto any piece slot in real time, tweak `tintMode` (`recolor` / `tint` / `preserve`), and inspect scale/facing immediately!
