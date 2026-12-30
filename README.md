# Grandmaster 3D Chess (Three.js + Blender Python + Complete FIDE Rules)

A 3D browser chess game built with **Three.js**, a **Blender Python (`bpy`)** procedural & custom-model asset pipeline, a **100% FIDE Laws of Chess** shared TypeScript engine, and a **WebSocket multiplayer lobby & automatic spectator server** ready to host on a game site.

## Key Features

### 1. Blender Python 3D Asset Pipeline (Ready for Custom 3D Models)
- `blender/generate_chess_assets.py` procedurally builds and exports all 6 generic Staunton pieces (`pawn.glb`, `rook.glb`, `knight.glb`, `bishop.glb`, `queen.glb`, `king.glb`), a beveled tournament chessboard (`board.glb`), and a master `blender/chess_set_template.blend` with scale cages.
- `blender/export_custom_models.py` converts your own `.blend` chess models into grounded, normalized `.glb` assets with one command.
- `public/models/manifest.json` + `src/scene/modelRegistry.ts` support:
  - Drop-in replacement of any piece `.glb` or separate `whiteUrl` / `blackUrl` custom sculpts
  - Automatic bounding-box grounding (`Y = 0`) and height/footprint normalization
  - `tintMode`: `"recolor"` (theme PBR), `"tint"` (keep textures, shade per side), or `"preserve"` (untouched Blender PBR textures)
  - Live **3D Models** preview drawer in the browser to load local `.glb`/`.gltf` files directly onto any piece slot.
- See [blender/CUSTOM_MODELS.md](blender/CUSTOM_MODELS.md) for exact pivot, axis, and scale guidelines.

### 2. Complete Current FIDE Laws of Chess
- Shared authoritative engine (`shared/chess/engine.ts`) validated on both server and client:
  - Legal movement, absolute pins, checks, double checks
  - Castling (`O-O`, `O-O-O`) including attack-on-transit/destination checks, `b1/b8` attack exception, and rook capture stripping castling rights
  - En Passant including subtle horizontal discovered-check pins
  - Pawn promotion (`Q`, `R`, `B`, `N`) with FIDE promotion dialog
  - Checkmate (Art. 5.1.1) & Stalemate (Art. 5.2.1)
  - FIDE Dead Positions / insufficient mating material (Art. 5.2.2)
  - FIDE Article 6.9 flag-fall draw exception when opponent cannot checkmate by any series of legal moves
  - Draw offers & implicit decline on move (Art. 9.1)
  - Threefold Repetition claim (Art. 9.2, respecting exact legal en-passant identity) & Fivefold Repetition automatic draw (Art. 9.6.1)
  - 50-Move Rule claim (Art. 9.3) & 75-Move Rule automatic draw (Art. 9.6.2, with checkmate precedence)
  - Fischer increment clocks, full Standard Algebraic Notation (SAN), FEN & PGN export.

### 3. Game-Site Lobby & Automatic Spectator System
- Public Lobby Browser + Private/Shareable Room Codes & invite URLs (`?room=CODE`).
- **Automatic Seat & Spectator Rule**: First two joiners fill White and Black seats and launch the match; **every person who joins after automatically becomes a live Spectator** (read-only enforced server-side, full move replay scrubbing, free 3D camera presets, live spectator count/roster, and table chat).
- Single-port production deployment (`npm run build && npm start`, configurable via `PORT`) with relative WebSocket paths (`./ws`) for effortless hosting behind reverse proxies or game-site iframes.

## Quick Start

```bash
# 1. Regenerate generic Blender 3D assets (optional, already generated in public/models/)
npm run assets:generate

# 2. Run FIDE rules + multiplayer lobby/spectator tests
npm test

# 3. Production build & run (single port http://localhost:8788)
npm run build
npm start

# Or development mode (Vite HMR on :5180 proxying WebSockets to :8788)
npm run dev
```

## Cloud Deployment (Game-Site Ready)
- **Docker**: `docker build -t chess-3d . && docker run -p 8788:8788 chess-3d`
- **Render**: Connect your repo using the included `render.yaml` blueprint (auto-builds and serves HTTP + WebSockets on `$PORT`).
- **Fly.io**: Run `fly launch --copy-config` with the included `fly.toml` and `Dockerfile`.
- **Iframe / Subpath Embed**: All HTTP & WebSocket endpoints use relative URLs (`./ws`, `models/...`) and CORS headers so the game works directly inside a game portal iframe or reverse proxy subpath.

