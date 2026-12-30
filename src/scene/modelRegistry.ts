import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Color, PieceType } from '../../shared/chess/types.js';
import type { ThemeMaterials } from './themes.js';

export type TintMode = 'recolor' | 'tint' | 'preserve';

export interface PieceSlotConfig {
  name: string;
  url?: string;
  whiteUrl?: string;
  blackUrl?: string;
  targetHeight: number;
  maxFootprint: number;
  autoNormalize: boolean;
  scale: number;
  yOffset: number;
  whiteFacingRad: number;
  blackFacingRad: number;
  tintMode: TintMode;
}

export interface BoardSlotConfig {
  url: string;
  scale: number;
  yOffset: number;
  applyThemeMaterials: boolean;
}

export interface ModelManifest {
  version: number;
  setName: string;
  squareSize: number;
  board: BoardSlotConfig;
  pieces: Record<PieceType, PieceSlotConfig>;
}

const DEFAULT_MANIFEST: ModelManifest = {
  version: 1,
  setName: 'Generic Staunton (Blender Procedural)',
  squareSize: 1.0,
  board: { url: 'models/board.glb', scale: 1, yOffset: 0, applyThemeMaterials: true },
  pieces: {
    p: { name: 'Pawn', url: 'models/pieces/pawn.glb', targetHeight: 0.95, maxFootprint: 0.72, autoNormalize: true, scale: 1, yOffset: 0, whiteFacingRad: 0, blackFacingRad: Math.PI, tintMode: 'recolor' },
    r: { name: 'Rook', url: 'models/pieces/rook.glb', targetHeight: 1.12, maxFootprint: 0.76, autoNormalize: true, scale: 1, yOffset: 0, whiteFacingRad: 0, blackFacingRad: Math.PI, tintMode: 'recolor' },
    n: { name: 'Knight', url: 'models/pieces/knight.glb', targetHeight: 1.28, maxFootprint: 0.80, autoNormalize: true, scale: 1, yOffset: 0, whiteFacingRad: 0, blackFacingRad: Math.PI, tintMode: 'recolor' },
    b: { name: 'Bishop', url: 'models/pieces/bishop.glb', targetHeight: 1.42, maxFootprint: 0.78, autoNormalize: true, scale: 1, yOffset: 0, whiteFacingRad: 0, blackFacingRad: Math.PI, tintMode: 'recolor' },
    q: { name: 'Queen', url: 'models/pieces/queen.glb', targetHeight: 1.64, maxFootprint: 0.82, autoNormalize: true, scale: 1, yOffset: 0, whiteFacingRad: 0, blackFacingRad: Math.PI, tintMode: 'recolor' },
    k: { name: 'King', url: 'models/pieces/king.glb', targetHeight: 1.84, maxFootprint: 0.84, autoNormalize: true, scale: 1, yOffset: 0, whiteFacingRad: 0, blackFacingRad: Math.PI, tintMode: 'recolor' },
  },
};

export interface LoadedSlotSummary {
  slot: PieceType | 'board';
  label: string;
  sourceLabel: string;
  isCustomOverride: boolean;
}

export class ModelRegistry {
  private loader = new GLTFLoader();
  private manifest: ModelManifest = structuredClone(DEFAULT_MANIFEST);
  private templateCache = new Map<string, THREE.Group>();
  private customLabels = new Map<string, string>();
  private blobUrls: string[] = [];

  public getManifest(): ModelManifest {
    return this.manifest;
  }

  public async loadInitialAssets(): Promise<void> {
    try {
      const res = await fetch('models/manifest.json', { cache: 'no-cache' });
      if (res.ok) {
        const parsed = (await res.json()) as Partial<ModelManifest>;
        this.manifest = {
          ...structuredClone(DEFAULT_MANIFEST),
          ...parsed,
          board: { ...DEFAULT_MANIFEST.board, ...(parsed.board ?? {}) },
          pieces: {
            ...structuredClone(DEFAULT_MANIFEST.pieces),
            ...(parsed.pieces ?? {}),
          },
        };
      }
    } catch {
      // Use default manifest
    }

    const jobs: Promise<void>[] = [this.loadBoardTemplate()];
    for (const type of ['p', 'r', 'n', 'b', 'q', 'k'] as PieceType[]) {
      const cfg = this.manifest.pieces[type];
      if (cfg.whiteUrl) {
        jobs.push(this.loadPieceTemplate(`w_${type}`, cfg.whiteUrl, cfg));
      }
      if (cfg.blackUrl) {
        jobs.push(this.loadPieceTemplate(`b_${type}`, cfg.blackUrl, cfg));
      }
      if (cfg.url) {
        jobs.push(this.loadPieceTemplate(`shared_${type}`, cfg.url, cfg));
      }
    }
    await Promise.allSettled(jobs);
  }

  private async loadBoardTemplate(): Promise<void> {
    try {
      const gltf = await this.loader.loadAsync(this.manifest.board.url);
      const group = new THREE.Group();
      group.name = 'ChessBoard_GLB';
      group.add(gltf.scene);
      group.scale.setScalar(this.manifest.board.scale);
      group.position.y = this.manifest.board.yOffset;
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.receiveShadow = true;
          mesh.castShadow = true;
        }
      });
      this.templateCache.set('board', group);
    } catch (err) {
      console.warn('[ModelRegistry] Could not load board.glb, using procedural fallback:', err);
      this.templateCache.set('board', this.createFallbackBoard());
    }
  }

  private async loadPieceTemplate(
    cacheKey: string,
    url: string,
    cfg: PieceSlotConfig
  ): Promise<void> {
    try {
      const gltf = await this.loader.loadAsync(url);
      const normalized = this.normalizePieceGroup(gltf.scene, cfg);
      this.templateCache.set(cacheKey, normalized);
    } catch (err) {
      console.warn(`[ModelRegistry] Failed loading ${url}, falling back to procedural mesh:`, err);
    }
  }

  /**
   * Automatically centers X/Z at 0, rests bottom strictly on Y = 0.0,
   * and (when autoNormalize is enabled) fits height & footprint cleanly to the board square.
   */
  private normalizePieceGroup(rawScene: THREE.Object3D, cfg: PieceSlotConfig): THREE.Group {
    const root = new THREE.Group();
    const inner = rawScene.clone(true);
    root.add(inner);

    inner.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inner);
    if (!box.isEmpty()) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      // Center horizontally & rest lowest vertex strictly on Y = 0
      inner.position.x -= center.x;
      inner.position.z -= center.z;
      inner.position.y -= box.min.y;

      if (cfg.autoNormalize && size.y > 0.0001) {
        const heightScale = cfg.targetHeight / size.y;
        const maxXZ = Math.max(size.x, size.z, 0.0001);
        const footprintScale = cfg.maxFootprint / maxXZ;
        // Respect target height while preventing wide custom models from spilling outside their square
        const uniform = Math.min(heightScale, footprintScale * 1.12) * cfg.scale;
        root.scale.setScalar(uniform);
      } else {
        root.scale.setScalar(cfg.scale);
      }
    }

    root.position.y = cfg.yOffset;
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    return root;
  }

  public createBoardInstance(materials: ThemeMaterials): THREE.Group {
    const tmpl = this.templateCache.get('board') ?? this.createFallbackBoard();
    const clone = tmpl.clone(true);
    if (this.manifest.board.applyThemeMaterials) {
      this.applyBoardThemeMaterials(clone, materials);
    }
    return clone;
  }

  public applyBoardThemeMaterials(boardGroup: THREE.Object3D, materials: ThemeMaterials): void {
    boardGroup.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const name = `${mesh.name} ${(mesh.material as THREE.Material)?.name ?? ''}`.toLowerCase();
      if (name.includes('light')) mesh.material = materials.lightSquare;
      else if (name.includes('dark')) mesh.material = materials.darkSquare;
      else if (name.includes('trim') || name.includes('brass')) mesh.material = materials.trim;
      else if (name.includes('frame') || name.includes('wood')) mesh.material = materials.frame;
    });
  }

  public createPieceInstance(
    type: PieceType,
    color: Color,
    materials: ThemeMaterials
  ): THREE.Group {
    const cfg = this.manifest.pieces[type];
    const specificKey = `${color}_${type}`;
    const sharedKey = `shared_${type}`;
    const template =
      this.templateCache.get(specificKey) ??
      this.templateCache.get(sharedKey) ??
      this.createFallbackPiece(type);

    const wrapper = new THREE.Group();
    const model = template.clone(true);

    // Apply tintMode: recolor (theme PBR), tint (multiply custom texture), or preserve (untouched artist materials)
    if (cfg.tintMode === 'recolor') {
      const targetMat = color === 'w' ? materials.whitePiece : materials.blackPiece;
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).material = targetMat;
        }
      });
    } else if (cfg.tintMode === 'tint') {
      const tintColor = color === 'w' ? new THREE.Color(0xfff6e5) : new THREE.Color(0x4b4f5c);
      model.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        const applyTint = (m: THREE.Material) => {
          const cloned = m.clone();
          if ('color' in cloned && cloned.color instanceof THREE.Color) {
            cloned.color.multiply(tintColor);
          }
          return cloned;
        };
        mesh.material = Array.isArray(mesh.material)
          ? mesh.material.map(applyTint)
          : applyTint(mesh.material);
      });
    }
    // 'preserve' leaves the custom Blender GLB materials & textures completely intact!

    wrapper.add(model);
    wrapper.rotation.y = color === 'w' ? cfg.whiteFacingRad : cfg.blackFacingRad;
    return wrapper;
  }

  /**
   * Live browser hot-swap for previewing custom Blender .glb / .gltf models without restarting!
   */
  public async overrideSlotFromFile(
    slot: PieceType | 'board',
    file: File,
    options: { side?: 'shared' | Color; tintMode: TintMode; autoNormalize: boolean }
  ): Promise<void> {
    const blobUrl = URL.createObjectURL(file);
    this.blobUrls.push(blobUrl);

    if (slot === 'board') {
      const gltf = await this.loader.loadAsync(blobUrl);
      const group = new THREE.Group();
      group.add(gltf.scene);
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).receiveShadow = true;
          (obj as THREE.Mesh).castShadow = true;
        }
      });
      this.templateCache.set('board', group);
      this.manifest.board.applyThemeMaterials = options.tintMode === 'recolor';
      this.customLabels.set('board', file.name);
      return;
    }

    const cfg = this.manifest.pieces[slot];
    cfg.tintMode = options.tintMode;
    cfg.autoNormalize = options.autoNormalize;

    const side = options.side ?? 'shared';
    const gltf = await this.loader.loadAsync(blobUrl);
    const normalized = this.normalizePieceGroup(gltf.scene, cfg);

    if (side === 'shared') {
      this.templateCache.set(`shared_${slot}`, normalized);
      this.templateCache.delete(`w_${slot}`);
      this.templateCache.delete(`b_${slot}`);
      this.customLabels.set(slot, file.name);
    } else {
      this.templateCache.set(`${side}_${slot}`, normalized);
      this.customLabels.set(slot, `${side === 'w' ? 'W' : 'B'}: ${file.name}`);
    }
  }

  public setGlobalModelOptions(tintMode: TintMode, autoNormalize: boolean): void {
    for (const type of ['p', 'r', 'n', 'b', 'q', 'k'] as PieceType[]) {
      this.manifest.pieces[type].tintMode = tintMode;
      this.manifest.pieces[type].autoNormalize = autoNormalize;
    }
  }

  public async resetToDefaults(): Promise<void> {
    for (const u of this.blobUrls) URL.revokeObjectURL(u);
    this.blobUrls = [];
    this.customLabels.clear();
    this.templateCache.clear();
    await this.loadInitialAssets();
  }

  public getSlotSummaries(): LoadedSlotSummary[] {
    const pieces: PieceType[] = ['p', 'r', 'n', 'b', 'q', 'k'];
    const list: LoadedSlotSummary[] = pieces.map((slot) => {
      const cfg = this.manifest.pieces[slot];
      const custom = this.customLabels.get(slot);
      return {
        slot,
        label: cfg.name,
        sourceLabel: custom ?? cfg.url ?? cfg.whiteUrl ?? 'procedural',
        isCustomOverride: Boolean(custom),
      };
    });
    list.push({
      slot: 'board',
      label: 'Chessboard',
      sourceLabel: this.customLabels.get('board') ?? this.manifest.board.url,
      isCustomOverride: this.customLabels.has('board'),
    });
    return list;
  }

  private createFallbackPiece(type: PieceType): THREE.Group {
    const group = new THREE.Group();
    const h = this.manifest.pieces[type].targetHeight;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, h * 0.65, 24));
    base.position.y = h * 0.325;
    base.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 20, 16));
    head.position.y = h * 0.78;
    head.castShadow = true;
    group.add(base, head);
    return group;
  }

  private createFallbackBoard(): THREE.Group {
    const group = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.32, 9.0));
    frame.name = 'Board_Frame';
    frame.position.y = -0.17;
    frame.receiveShadow = true;
    group.add(frame);

    const tileGeo = new THREE.BoxGeometry(0.99, 0.05, 0.99);
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const isLight = (r + f) % 2 === 1;
        const tile = new THREE.Mesh(tileGeo);
        tile.name = isLight ? 'Board_LightSquares' : 'Board_DarkSquares';
        tile.position.set(f - 3.5, -0.025, 3.5 - r);
        tile.receiveShadow = true;
        group.add(tile);
      }
    }
    return group;
  }
}
