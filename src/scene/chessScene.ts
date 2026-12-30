import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  indexToSquare,
  squareToIndex,
  type Color,
  type LegalMove,
  type MoveRecord,
  type Piece,
  type PieceType,
} from '../../shared/chess/index.js';
import { ModelRegistry } from './modelRegistry.js';
import { CHESS_THEMES, createThemeMaterials, type ChessTheme, type ThemeMaterials } from './themes.js';

export type CameraPreset = 'white' | 'black' | 'broadcast' | 'top' | 'lobby';

export type AnimationSpeed = 'instant' | 'fast' | 'normal';

export interface GameOverEffect {
  type: 'checkmate' | 'victory' | 'draw';
  loserKingSquare?: string | null;
  winnerKingSquare?: string | null;
}

export interface DragHandler {
  canDrag: (square: string) => boolean;
  onDragStart?: (square: string) => void;
  onDragDrop: (fromSquare: string, toSquare: string | null) => void;
  onDragCancel?: (fromSquare: string) => void;
}

interface PieceVisual {
  square: string;
  color: Color;
  type: PieceType;
  mesh: THREE.Group;
}

interface DragState {
  square: string;
  visual: PieceVisual;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
}

interface ArrowStyleOptions {
  color: number;
  opacity: number;
  y: number;
  renderOrder: number;
  shaftWidth?: number;
  headWidth?: number;
  headLength?: number;
  startOffset?: number;
  endInset?: number;
}

interface ActiveAnim {
  obj: THREE.Object3D;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  arcHeight: number;
  startTime: number;
  duration: number;
  fadeOut?: boolean;
  onComplete?: () => void;
}

interface CameraGoal {
  pos: THREE.Vector3;
  target: THREE.Vector3;
  startPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  startTime: number;
  duration: number;
}

interface ToppledKingState {
  square: string;
  visual: PieceVisual;
  baseRotY: number;
  targetRoll: number;
  startTime: number;
  duration: number;
  settled: boolean;
}

interface VictoryParticlesState {
  points: THREE.Points;
  baseX: number;
  baseZ: number;
  count: number;
  angles: Float32Array;
  radii: Float32Array;
  phases: Float32Array;
  speeds: Float32Array;
  swirlSpeeds: Float32Array;
}

interface CheckShockwave {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  startTime: number;
  duration: number;
}

const CAPTURED_PIECE_ORDER: Record<PieceType, number> = {
  k: 0,
  q: 1,
  r: 2,
  b: 3,
  n: 4,
  p: 5,
};
const CAPTURED_TRAY_TOP_Y = -0.256;
const CAPTURED_PIECE_SCALE = 0.58;

export function squareToWorld(square: string): THREE.Vector3 {
  const idx = squareToIndex(square);
  const rank = Math.floor(idx / 8);
  const file = idx % 8;
  return new THREE.Vector3(file - 3.5, 0, 3.5 - rank);
}

export class ChessScene {
  private container: HTMLElement;
  private registry: ModelRegistry;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private theme: ChessTheme = CHESS_THEMES.walnut;
  private materials: ThemeMaterials;

  private boardGroup: THREE.Group | null = null;
  private capturedTraysGroup = new THREE.Group();
  private capturedGroup = new THREE.Group();
  private coordGroup = new THREE.Group();
  private pickTilesGroup = new THREE.Group();
  private highlightGroup = new THREE.Group();
  private piecesGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private gameOverFxGroup = new THREE.Group();
  private shockwaveGroup = new THREE.Group();
  private pickTiles: THREE.Mesh[] = [];

  private pieceMap = new Map<string, PieceVisual>();
  private currentBoardSnapshot: (Piece | null)[] = new Array(64).fill(null);
  private capturedByWhite: PieceType[] = [];
  private capturedByBlack: PieceType[] = [];
  private currentCapturedKey = '|';
  private animations: ActiveAnim[] = [];
  private cameraGoal: CameraGoal | null = null;
  private ambientOrbit = true;
  private rafId = 0;
  private lastFrameTime = performance.now();

  // Player QoL visual controls
  private animationSpeed: AnimationSpeed = 'normal';
  private showCoordinates = true;
  private showLegalMoves = true;
  private blindfold = false;

  // Interactive highlight meshes & pools
  private selectedMesh: THREE.Mesh;
  private hoverMesh: THREE.Mesh;
  private checkHaloMesh: THREE.Mesh;
  private lastMoveMeshes: [THREE.Mesh, THREE.Mesh];
  private premoveToRingGroup: THREE.Group;
  private premoveQueueGroup = new THREE.Group();
  private legalMarkerPool = new THREE.Group();
  private premoveMarkerPool = new THREE.Group();
  private annotationGroup = new THREE.Group();
  private previewArrowGroup = new THREE.Group();
  private pendingConfirmArrowGroup = new THREE.Group();
  private pendingConfirmRingGroup: THREE.Group;
  private bestMoveArrowGroup = new THREE.Group();

  private selectedSquare: string | null = null;
  private currentPremoveKey = '';
  private currentPendingConfirmKey: string | null = null;
  private currentBestMoveKey: string | null = null;
  private lastCheckedKingSquare: string | null = null;

  // Game-over & check polish FX state
  private currentGameOverKey: string | null = null;
  private toppledKing: ToppledKingState | null = null;
  private gameOverHaloMesh: THREE.Object3D | null = null;
  private victoryParticles: VictoryParticlesState | null = null;
  private shockwaves: CheckShockwave[] = [];

  // User tactical annotations (right-click arrows & square rings)
  private annotationArrows = new Map<string, number>();
  private annotationSquares = new Map<string, number>();

  // Pointer, Drag-and-Drop & Raycaster
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = new THREE.Vector2();
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private dragHitPoint = new THREE.Vector3();
  private dragHandler: DragHandler | null = null;
  private dragState: DragState | null = null;
  private rightPointerDown = false;
  private rightPointerDownPos = new THREE.Vector2();
  private rightDragStartSquare: string | null = null;
  private rightDragColor = 0x22c55e;
  private rightPreviewTargetSquare: string | null = null;
  private lastRightPointerUpAt = -Infinity;
  private activePointers = new Set<number>();
  private multiTouchGesture = false;
  private cameraLocked = false;
  private hoveredSquare: string | null = null;
  private onSquareClick: (square: string) => void;
  private onRightClick: (() => boolean | void) | null = null;
  private eventAbort = new AbortController();

  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    registry: ModelRegistry,
    onSquareClick: (square: string) => void
  ) {
    this.container = container;
    this.registry = registry;
    this.onSquareClick = onSquareClick;
    this.materials = createThemeMaterials(this.theme);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.theme.background);
    this.scene.fog = new THREE.FogExp2(this.theme.fogColor, 0.022);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
    this.camera.position.set(0, 8.6, 8.9);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    // Studio IBL environment for crisp reflections on polished wood, ivory, ebony & brass
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.setupLights();
    this.setupPedestalTable();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    // Reserve right-click (including Shift/Ctrl/Alt right-drag) for tactical arrows & annotations
    this.controls.mouseButtons.RIGHT = null;
    this.controls.minDistance = 6.0;
    this.controls.maxDistance = 44.0;
    this.controls.maxPolarAngle = Math.PI * 0.45;
    this.controls.minPolarAngle = 0.08;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };
    this.controls.target.set(0, 0.15, 0);
    this.controls.addEventListener('start', () => {
      this.cameraGoal = null;
    });

    // Highlight layers
    this.selectedMesh = this.createSquareOverlay(0xf0ca7b, 0.42, 0.009);
    this.selectedMesh.renderOrder = 4;
    this.selectedMesh.visible = false;

    this.hoverMesh = this.createSquareOverlay(0xffffff, 0.15, 0.008);
    this.hoverMesh.renderOrder = 3;
    this.hoverMesh.visible = false;

    this.checkHaloMesh = this.createCheckHalo();
    this.checkHaloMesh.renderOrder = 5;
    this.checkHaloMesh.visible = false;

    this.lastMoveMeshes = [
      this.createSquareOverlay(0xe5a93c, 0.28, 0.006),
      this.createSquareOverlay(0xe5a93c, 0.36, 0.006),
    ];
    this.lastMoveMeshes[0].renderOrder = 1;
    this.lastMoveMeshes[1].renderOrder = 1;
    this.lastMoveMeshes[0].visible = false;
    this.lastMoveMeshes[1].visible = false;

    this.premoveToRingGroup = this.createPremoveToRing();
    this.premoveToRingGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) child.renderOrder = 7;
    });
    this.premoveToRingGroup.visible = false;

    this.pendingConfirmRingGroup = this.createPendingConfirmRing();
    this.pendingConfirmRingGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) child.renderOrder = 11;
    });
    this.pendingConfirmRingGroup.visible = false;

    this.highlightGroup.add(
      this.selectedMesh,
      this.hoverMesh,
      this.checkHaloMesh,
      this.lastMoveMeshes[0],
      this.lastMoveMeshes[1],
      this.premoveQueueGroup,
      this.premoveToRingGroup,
      this.legalMarkerPool,
      this.premoveMarkerPool,
      this.annotationGroup,
      this.previewArrowGroup,
      this.pendingConfirmArrowGroup,
      this.pendingConfirmRingGroup,
      this.bestMoveArrowGroup
    );

    this.fxGroup.add(this.gameOverFxGroup, this.shockwaveGroup);
    this.buildCapturedTrays();
    this.buildPickTiles();
    this.scene.add(
      this.capturedTraysGroup,
      this.capturedGroup,
      this.coordGroup,
      this.pickTilesGroup,
      this.highlightGroup,
      this.piecesGroup,
      this.fxGroup
    );

    this.bindPointerEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    const { signal } = this.eventAbort;
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) {
          this.handleResize();
          this.renderer.render(this.scene, this.camera);
        }
      },
      { signal }
    );
    window.addEventListener(
      'blur',
      () => {
        this.abortActiveDrag();
        this.rightPointerDown = false;
        this.rightDragStartSquare = null;
        this.updatePreviewArrow(null, null, this.rightDragColor);
        this.activePointers.clear();
        this.multiTouchGesture = false;
      },
      { signal }
    );

    this.animate = this.animate.bind(this);
    this.rafId = requestAnimationFrame(this.animate);
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xf6f0e4, 0x1b2030, 0.55);
    this.scene.add(hemi);

    const isTouchDevice =
      typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    const shadowSize = isTouchDevice ? 1024 : 2048;

    const key = new THREE.DirectionalLight(0xfff4e0, 1.9);
    key.position.set(6.5, 13.5, 7.5);
    key.castShadow = true;
    key.shadow.mapSize.set(shadowSize, shadowSize);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 30;
    const d = 6.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.025;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x9ec0ff, 0.75);
    rim.position.set(-8.5, 7.0, -7.5);
    this.scene.add(rim);

    const fill = new THREE.PointLight(0xffd9a0, 0.45, 22);
    fill.position.set(0, 6.5, -5.0);
    this.scene.add(fill);
  }

  private setupPedestalTable(): void {
    const tableGeo = new THREE.CylinderGeometry(9.6, 10.2, 0.45, 64);
    const tableMat = new THREE.MeshStandardMaterial({
      color: 0x12151e,
      roughness: 0.72,
      metalness: 0.12,
    });
    const table = new THREE.Mesh(tableGeo, tableMat);
    table.position.y = -0.585;
    table.receiveShadow = true;
    this.scene.add(table);

    // Subtle brass halo inlay on table
    const ringGeo = new THREE.RingGeometry(6.75, 6.82, 72);
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xb38e46,
      roughness: 0.35,
      metalness: 0.85,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.358;
    this.scene.add(ring);
  }

  private buildPickTiles(): void {
    const geo = new THREE.PlaneGeometry(0.995, 0.995);
    const mat = new THREE.MeshBasicMaterial({ visible: false });
    for (let idx = 0; idx < 64; idx++) {
      const sq = indexToSquare(idx);
      const tile = new THREE.Mesh(geo, mat);
      tile.rotation.x = -Math.PI / 2;
      const wp = squareToWorld(sq);
      tile.position.set(wp.x, 0.004, wp.z);
      tile.userData.square = sq;
      this.pickTiles.push(tile);
      this.pickTilesGroup.add(tile);
    }
  }

  private buildCoordinates(): void {
    while (this.coordGroup.children.length > 0) {
      const child = this.coordGroup.children.pop()!;
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.geometry.dispose();
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
    }

    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const makeLabel = (text: string, x: number, z: number, rotZ: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, 64, 64);
      ctx.font = '700 34px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.theme.coordColor;
      ctx.fillText(text, 32, 34);

      const tex = new THREE.CanvasTexture(canvas);
      tex.anisotropy = 4;
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.32), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = rotZ;
      mesh.position.set(x, -0.004, z);
      this.coordGroup.add(mesh);
    };

    for (let f = 0; f < 8; f++) {
      const x = f - 3.5;
      makeLabel(files[f], x, 4.30, 0);
      makeLabel(files[f], x, -4.30, Math.PI);
    }
    for (let r = 0; r < 8; r++) {
      const z = 3.5 - r;
      const label = String(r + 1);
      makeLabel(label, -4.30, z, 0);
      makeLabel(label, 4.30, z, Math.PI);
    }
  }

  private createSquareOverlay(color: number, opacity: number, y: number): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(0.96, 0.96);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    return mesh;
  }

  private createCheckHalo(): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255, 45, 45, 0.92)');
    grad.addColorStop(0.65, 'rgba(230, 30, 30, 0.55)');
    grad.addColorStop(1, 'rgba(230, 30, 30, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.12, 1.12),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.011;
    return mesh;
  }

  private createPremoveToRing(): THREE.Group {
    const group = new THREE.Group();

    // Soft glowing violet halo radiating around the crisp destination ring
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 34, 64, 64, 63);
      grad.addColorStop(0.0, 'rgba(179, 107, 255, 0.0)');
      grad.addColorStop(0.55, 'rgba(210, 140, 255, 0.72)');
      grad.addColorStop(0.75, 'rgba(179, 107, 255, 0.38)');
      grad.addColorStop(1.0, 'rgba(155, 93, 229, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);

      const tex = new THREE.CanvasTexture(canvas);
      const glowMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1.04, 1.04),
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
        })
      );
      glowMesh.rotation.x = -Math.PI / 2;
      glowMesh.position.y = -0.0002;
      group.add(glowMesh);
    }

    // Crisp luminous violet core ring that frames both empty and occupied destination squares
    const coreRing = new THREE.Mesh(
      new THREE.RingGeometry(0.37, 0.45, 48),
      new THREE.MeshBasicMaterial({
        color: 0xe2baff,
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    coreRing.rotation.x = -Math.PI / 2;
    group.add(coreRing);

    group.position.y = 0.0125;
    return group;
  }

  private createPendingConfirmRing(): THREE.Group {
    const group = new THREE.Group();

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 30, 64, 64, 63);
      grad.addColorStop(0.0, 'rgba(251, 191, 36, 0.0)');
      grad.addColorStop(0.55, 'rgba(253, 224, 71, 0.78)');
      grad.addColorStop(0.78, 'rgba(251, 191, 36, 0.36)');
      grad.addColorStop(1.0, 'rgba(245, 158, 11, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);

      const tex = new THREE.CanvasTexture(canvas);
      const glowMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1.08, 1.08),
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
        })
      );
      glowMesh.rotation.x = -Math.PI / 2;
      glowMesh.position.y = -0.0002;
      group.add(glowMesh);
    }

    const coreRing = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.455, 48),
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    coreRing.rotation.x = -Math.PI / 2;
    group.add(coreRing);

    group.position.y = 0.0145;
    return group;
  }

  private clearCapturedTrays(): void {
    while (this.capturedTraysGroup.children.length > 0) {
      const child = this.capturedTraysGroup.children.pop()!;
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
    }
  }

  private buildCapturedTrays(): void {
    this.clearCapturedTrays();

    const trayWidth = 0.96;
    const trayLength = 8.4;
    const trayHeight = 0.095;
    const baseY = -0.355;
    const bodyCenterY = baseY + trayHeight * 0.5; // -0.3075, top at -0.260

    const bedWidth = 0.86;
    const bedLength = 8.26;
    const bedHeight = 0.008;
    const bedCenterY = CAPTURED_TRAY_TOP_Y - bedHeight * 0.5; // top strictly at -0.256

    const rimThick = 0.024;
    const rimHeight = 0.014;
    const rimCenterY = CAPTURED_TRAY_TOP_Y + 0.002;

    for (const sideX of [-5.45, 5.45]) {
      const tray = new THREE.Group();
      tray.position.set(sideX, 0, 0);

      // Sleek theme-matched wooden tray ledge resting cleanly on the pedestal table
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(trayWidth, trayHeight, trayLength),
        this.materials.frame
      );
      body.position.y = bodyCenterY;
      body.castShadow = true;
      body.receiveShadow = true;
      tray.add(body);

      // Subtle inlaid dark wood / stone deck for crisp contrast under captured miniatures
      const bed = new THREE.Mesh(
        new THREE.BoxGeometry(bedWidth, bedHeight, bedLength),
        this.materials.darkSquare
      );
      bed.position.y = bedCenterY;
      bed.receiveShadow = true;
      tray.add(bed);

      // Subtle brass perimeter rim accents matching the board bezel trim
      const longOffsetX = (trayWidth - rimThick) * 0.5 - 0.01;
      for (const rx of [-longOffsetX, longOffsetX]) {
        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(rimThick, rimHeight, trayLength - 0.02),
          this.materials.trim
        );
        rail.position.set(rx, rimCenterY, 0);
        rail.castShadow = true;
        rail.receiveShadow = true;
        tray.add(rail);
      }

      const endOffsetZ = (trayLength - rimThick) * 0.5 - 0.01;
      for (const rz of [-endOffsetZ, endOffsetZ]) {
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(trayWidth - 0.02, rimHeight, rimThick),
          this.materials.trim
        );
        cap.position.set(0, rimCenterY, rz);
        cap.castShadow = true;
        cap.receiveShadow = true;
        tray.add(cap);
      }

      this.capturedTraysGroup.add(tray);
    }
  }

  private rebuildCapturedPieceMeshes(): void {
    // Only remove cloned registry instances; never dispose shared ModelRegistry template geometries
    this.capturedGroup.clear();

    const populateTray = (
      pieces: readonly PieceType[],
      victimColor: Color,
      innerX: number,
      outerX: number,
      zStart: number,
      zDir: number
    ) => {
      if (pieces.length === 0) return;
      const maxRows = Math.ceil(pieces.length / 2);
      const zStep = Math.min(0.86, maxRows > 1 ? 6.8 / (maxRows - 0.5) : 0.86);
      const stagger = zStep * 0.5;

      for (let i = 0; i < pieces.length; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const px = col === 0 ? innerX : outerX;
        const pz = zStart + zDir * (row * zStep + (col === 1 ? stagger : 0));

        const mesh = this.registry.createPieceInstance(pieces[i], victimColor, this.materials);
        mesh.scale.setScalar(CAPTURED_PIECE_SCALE);
        mesh.position.set(px, CAPTURED_TRAY_TOP_Y, pz);
        this.capturedGroup.add(mesh);
      }
    };

    // White's captures (black victims) on the right tray; Black's captures (white victims) on the left tray
    populateTray(this.capturedByWhite, 'b', 5.22, 5.68, 3.32, -1);
    populateTray(this.capturedByBlack, 'w', -5.22, -5.68, -3.32, 1);
    this.capturedGroup.visible = !this.blindfold;
  }

  public setCapturedPieces(
    capturedByWhite: readonly PieceType[],
    capturedByBlack: readonly PieceType[]
  ): void {
    const sortByValue = (list: readonly PieceType[]): PieceType[] =>
      [...list].sort((a, b) => CAPTURED_PIECE_ORDER[a] - CAPTURED_PIECE_ORDER[b]);

    const sortedW = sortByValue(capturedByWhite);
    const sortedB = sortByValue(capturedByBlack);
    const key = `${sortedW.join('')}|${sortedB.join('')}`;

    this.capturedByWhite = sortedW;
    this.capturedByBlack = sortedB;
    if (key === this.currentCapturedKey) return;

    this.currentCapturedKey = key;
    this.rebuildCapturedPieceMeshes();
  }

  public setAnimationSpeed(speed: AnimationSpeed): void {
    this.animationSpeed = speed;
  }

  private getAnimationSpeedMultiplier(): number {
    if (this.animationSpeed === 'instant') return 0;
    if (this.animationSpeed === 'fast') return 0.45;
    return 1.0;
  }

  public setShowCoordinates(show: boolean): void {
    this.showCoordinates = show;
    this.coordGroup.visible = show;
  }

  public setShowLegalMoves(show: boolean): void {
    this.showLegalMoves = show;
    this.legalMarkerPool.visible = show;
  }

  public setBlindfold(enabled: boolean): void {
    this.blindfold = enabled;
    this.piecesGroup.visible = !enabled;
    this.capturedGroup.visible = !enabled;
  }

  private restoreToppledKing(): void {
    if (!this.toppledKing) return;
    const { visual, baseRotY } = this.toppledKing;
    this.toppledKing = null;
    visual.mesh.rotation.set(0, baseRotY, 0);
    if (!(this.dragState?.active && this.dragState.visual === visual)) {
      visual.mesh.position.y = 0;
    }
  }

  private clearGameOverFxVisuals(): void {
    this.clearGroup(this.gameOverFxGroup);
    this.gameOverHaloMesh = null;
    this.victoryParticles = null;
  }

  private buildVictoryFx(winnerSquare: string): void {
    const idx = squareToIndex(winnerSquare);
    if (idx < 0 || idx >= 64) return;
    const pos = squareToWorld(winnerSquare);

    // Warm pulsing golden radial aura + luminous outer halo ring around winning King
    const haloGroup = new THREE.Group();
    haloGroup.position.set(pos.x, 0.014, pos.z);

    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = 128;
    haloCanvas.height = 128;
    const hCtx = haloCanvas.getContext('2d');
    if (hCtx) {
      const grad = hCtx.createRadialGradient(64, 64, 8, 64, 64, 62);
      grad.addColorStop(0.0, 'rgba(255, 232, 148, 0.90)');
      grad.addColorStop(0.48, 'rgba(245, 190, 62, 0.56)');
      grad.addColorStop(0.80, 'rgba(217, 152, 28, 0.18)');
      grad.addColorStop(1.0, 'rgba(217, 152, 28, 0.0)');
      hCtx.fillStyle = grad;
      hCtx.fillRect(0, 0, 128, 128);

      const haloTex = new THREE.CanvasTexture(haloCanvas);
      const disc = new THREE.Mesh(
        new THREE.PlaneGeometry(1.48, 1.48),
        new THREE.MeshBasicMaterial({
          map: haloTex,
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      disc.rotation.x = -Math.PI / 2;
      disc.renderOrder = 6;
      haloGroup.add(disc);
    }

    const goldRing = new THREE.Mesh(
      new THREE.RingGeometry(0.41, 0.49, 48),
      new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    goldRing.rotation.x = -Math.PI / 2;
    goldRing.position.y = 0.0008;
    goldRing.renderOrder = 6;
    haloGroup.add(goldRing);

    this.gameOverFxGroup.add(haloGroup);
    this.gameOverHaloMesh = haloGroup;

    // Lightweight THREE.Points rising golden sparkle motes (~24 gentle particles looping above King)
    const count = 24;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const angles = new Float32Array(count);
    const radii = new Float32Array(count);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const swirlSpeeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      angles[i] = (i / count) * Math.PI * 2 + (i % 3) * 0.42;
      radii[i] = 0.18 + ((i * 7) % 11) * 0.032;
      phases[i] = i / count;
      speeds[i] = 0.28 + (i % 5) * 0.055;
      swirlSpeeds[i] = (i % 2 === 0 ? 1 : -1) * (0.45 + (i % 4) * 0.14);

      const h = 0.14 + phases[i] * 2.15;
      positions[i * 3] = pos.x + Math.cos(angles[i]) * radii[i];
      positions[i * 3 + 1] = h;
      positions[i * 3 + 2] = pos.z + Math.sin(angles[i]) * radii[i];

      const fade = Math.sin(phases[i] * Math.PI);
      colors[i * 3] = 1.0 * fade;
      colors[i * 3 + 1] = 0.86 * fade;
      colors[i * 3 + 2] = 0.42 * fade;
    }

    const ptGeo = new THREE.BufferGeometry();
    ptGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    ptGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const moteCanvas = document.createElement('canvas');
    moteCanvas.width = 32;
    moteCanvas.height = 32;
    const mCtx = moteCanvas.getContext('2d');
    let moteTex: THREE.CanvasTexture | undefined;
    if (mCtx) {
      const mGrad = mCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
      mGrad.addColorStop(0.0, 'rgba(255, 252, 232, 1.0)');
      mGrad.addColorStop(0.45, 'rgba(255, 224, 130, 0.82)');
      mGrad.addColorStop(1.0, 'rgba(255, 195, 65, 0.0)');
      mCtx.fillStyle = mGrad;
      mCtx.fillRect(0, 0, 32, 32);
      moteTex = new THREE.CanvasTexture(moteCanvas);
    }

    const ptMat = new THREE.PointsMaterial({
      map: moteTex,
      size: 0.16,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(ptGeo, ptMat);
    points.renderOrder = 14;
    this.gameOverFxGroup.add(points);

    this.victoryParticles = {
      points,
      baseX: pos.x,
      baseZ: pos.z,
      count,
      angles,
      radii,
      phases,
      speeds,
      swirlSpeeds,
    };
  }

  private buildDrawFx(): void {
    const drawGroup = new THREE.Group();
    drawGroup.position.set(0, 0.013, 0);

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
      grad.addColorStop(0.0, 'rgba(235, 228, 206, 0.42)');
      grad.addColorStop(0.52, 'rgba(202, 212, 228, 0.24)');
      grad.addColorStop(1.0, 'rgba(180, 194, 214, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);

      const tex = new THREE.CanvasTexture(canvas);
      const disc = new THREE.Mesh(
        new THREE.PlaneGeometry(3.8, 3.8),
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      disc.rotation.x = -Math.PI / 2;
      disc.renderOrder = 5;
      drawGroup.add(disc);
    }

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.26, 1.32, 64),
      new THREE.MeshBasicMaterial({
        color: 0xe2dfd2,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.0006;
    innerRing.renderOrder = 5;
    drawGroup.add(innerRing);

    this.gameOverFxGroup.add(drawGroup);
    this.gameOverHaloMesh = drawGroup;
  }

  public setGameOverEffect(effect: GameOverEffect | null): void {
    if (!effect) {
      this.currentGameOverKey = null;
      this.restoreToppledKing();
      this.clearGameOverFxVisuals();
      return;
    }

    const nextKey = `${effect.type}:${effect.loserKingSquare ?? ''}:${effect.winnerKingSquare ?? ''}`;
    const toppleTargetMatches =
      effect.type !== 'checkmate' ||
      !effect.loserKingSquare ||
      this.toppledKing?.visual === this.pieceMap.get(effect.loserKingSquare);

    if (nextKey === this.currentGameOverKey && toppleTargetMatches) {
      return;
    }

    this.currentGameOverKey = nextKey;
    this.restoreToppledKing();
    this.clearGameOverFxVisuals();

    // Checkmate King-Topple animation
    if (effect.type === 'checkmate' && effect.loserKingSquare) {
      const kingVisual = this.pieceMap.get(effect.loserKingSquare);
      if (kingVisual) {
        const baseRotY = kingVisual.mesh.rotation.y;
        const kingPos = squareToWorld(effect.loserKingSquare);
        const facingCos = Math.cos(baseRotY);
        const tipSign = kingPos.x < 0 ? (facingCos >= 0 ? -1 : 1) : (facingCos >= 0 ? 1 : -1);
        const targetRoll = tipSign * 1.36;
        const duration =
          this.animationSpeed === 'instant' ? 0 : this.animationSpeed === 'fast' ? 320 : 560;

        if (duration === 0) {
          kingVisual.mesh.rotation.set(0, baseRotY, targetRoll);
          kingVisual.mesh.position.y = 0.23 * Math.sin(Math.abs(targetRoll));
          this.toppledKing = {
            square: effect.loserKingSquare,
            visual: kingVisual,
            baseRotY,
            targetRoll,
            startTime: performance.now(),
            duration: 0,
            settled: true,
          };
        } else {
          this.toppledKing = {
            square: effect.loserKingSquare,
            visual: kingVisual,
            baseRotY,
            targetRoll,
            startTime: performance.now(),
            duration,
            settled: false,
          };
        }
      }
    }

    // Victory Gold Halo + Rising Shimmer Particles, or Draw Silver-Gold Glow
    if ((effect.type === 'checkmate' || effect.type === 'victory') && effect.winnerKingSquare) {
      this.buildVictoryFx(effect.winnerKingSquare);
    } else if (effect.type === 'draw') {
      this.buildDrawFx();
    }
  }

  private triggerCheckShockwave(square: string): void {
    const idx = squareToIndex(square);
    if (idx < 0 || idx >= 64) return;
    const pos = squareToWorld(square);
    const geo = new THREE.RingGeometry(0.32, 0.42, 48);
    const material = new THREE.MeshBasicMaterial({
      color: 0xff3b3b,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.016, pos.z);
    mesh.scale.setScalar(0.85);
    mesh.renderOrder = 13;
    this.shockwaveGroup.add(mesh);
    this.shockwaves.push({
      mesh,
      material,
      startTime: performance.now(),
      duration: 450,
    });
  }

  private disposeThemeMaterials(mats: ThemeMaterials): void {
    mats.whitePiece.dispose();
    mats.blackPiece.dispose();
    mats.lightSquare.dispose();
    mats.darkSquare.dispose();
    mats.frame.dispose();
    mats.trim.dispose();
  }

  public rebuildBoardAndPieces(): void {
    if (this.boardGroup) {
      this.scene.remove(this.boardGroup);
    }
    this.boardGroup = this.registry.createBoardInstance(this.materials);
    this.scene.add(this.boardGroup);
    this.buildCapturedTrays();
    this.buildCoordinates();
    this.coordGroup.visible = this.showCoordinates;
    this.syncBoard(this.currentBoardSnapshot, null);
    this.rebuildCapturedPieceMeshes();
  }

  public setTheme(themeId: string): void {
    const next = CHESS_THEMES[themeId] ?? CHESS_THEMES.walnut;
    const prevMaterials = this.materials;
    this.theme = next;
    this.scene.background = new THREE.Color(next.background);
    this.scene.fog = new THREE.FogExp2(next.fogColor, 0.022);
    this.materials = createThemeMaterials(next);
    this.rebuildBoardAndPieces();
    this.disposeThemeMaterials(prevMaterials);
  }

  public setAmbientOrbit(enabled: boolean): void {
    this.ambientOrbit = enabled;
  }

  public setCameraLocked(locked: boolean): void {
    this.cameraLocked = locked;
    this.controls.enableRotate = locked ? false : !this.dragState;
  }

  public isCameraLocked(): boolean {
    return this.cameraLocked;
  }

  public setCameraPreset(preset: CameraPreset, instant = false): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = Math.max(0.42, w / Math.max(1, h));
    const isPortrait = aspect < 0.85;
    const isShortLandscape = h < 420 && aspect > 1.3;

    let dir: THREE.Vector3;
    const target = new THREE.Vector3(0, 0.15, 0);

    switch (preset) {
      case 'white':
        dir = isPortrait
          ? new THREE.Vector3(0, 0.85, 0.53).normalize()
          : new THREE.Vector3(0, 0.70, 0.71).normalize();
        break;
      case 'black':
        dir = isPortrait
          ? new THREE.Vector3(0, 0.85, -0.53).normalize()
          : new THREE.Vector3(0, 0.70, -0.71).normalize();
        break;
      case 'broadcast':
        dir = isPortrait
          ? new THREE.Vector3(0.54, 0.74, 0.46).normalize()
          : new THREE.Vector3(0.62, 0.65, 0.52).normalize();
        break;
      case 'top':
        dir = new THREE.Vector3(0, 0.999, 0.002).normalize();
        break;
      case 'lobby':
        dir = new THREE.Vector3(0.55, 0.56, 0.62).normalize();
        break;
    }

    // Exact perspective frustum fit over the full 3D board bezel + tall piece corners
    // so near-edge perspective foreshortening never clips a1/h1 on narrow portrait screens
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const tanHalfH = tanHalfV * aspect;
    const worldUp = preset === 'top' ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(worldUp, dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right).normalize();

    const frameHalf = 4.95;
    const pieceHalf = 3.95;
    const corners = [
      // Board wooden bezel corners
      new THREE.Vector3(-frameHalf, -0.36, -frameHalf),
      new THREE.Vector3(frameHalf, -0.36, -frameHalf),
      new THREE.Vector3(-frameHalf, -0.36, frameHalf),
      new THREE.Vector3(frameHalf, -0.36, frameHalf),
      new THREE.Vector3(-frameHalf, 0.05, -frameHalf),
      new THREE.Vector3(frameHalf, 0.05, -frameHalf),
      new THREE.Vector3(-frameHalf, 0.05, frameHalf),
      new THREE.Vector3(frameHalf, 0.05, frameHalf),
      // Tall piece tops (Kings/Queens on back & front ranks)
      new THREE.Vector3(-pieceHalf, 1.85, -pieceHalf),
      new THREE.Vector3(pieceHalf, 1.85, -pieceHalf),
      new THREE.Vector3(-pieceHalf, 1.85, pieceHalf),
      new THREE.Vector3(pieceHalf, 1.85, pieceHalf),
    ];

    const margin = isShortLandscape ? 1.05 : 1.08;
    let requiredDist = isShortLandscape ? 13.4 : 14.6;
    const rel = new THREE.Vector3();
    for (const pt of corners) {
      rel.subVectors(pt, target);
      const alongView = rel.dot(dir);
      const projX = Math.abs(rel.dot(right));
      const projY = Math.abs(rel.dot(up));
      const dH = alongView + (projX * margin) / tanHalfH;
      const dV = alongView + (projY * margin) / tanHalfV;
      if (dH > requiredDist) requiredDist = dH;
      if (dV > requiredDist) requiredDist = dV;
    }

    const pos = target.clone().addScaledVector(dir, requiredDist);

    if (instant) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.cameraGoal = null;
      return;
    }

    this.cameraGoal = {
      pos,
      target,
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      startTime: performance.now(),
      duration: 620,
    };
  }

  public flipCamera(): void {
    const cur = this.camera.position;
    const goalPos = new THREE.Vector3(-cur.x, cur.y, -cur.z);
    this.cameraGoal = {
      pos: goalPos,
      target: new THREE.Vector3(0, 0.25, 0),
      startPos: cur.clone(),
      startTarget: this.controls.target.clone(),
      startTime: performance.now(),
      duration: 580,
    };
  }

  /**
   * Synchronize 3D piece meshes to a 64-square board snapshot.
   * When `animatedMove` is provided and matches the transition, plays silky piece movement,
   * knight parabolic hops, simultaneous standard/Chess960 castling slides, and capture fades!
   */
  public syncBoard(board: (Piece | null)[], animatedMove: MoveRecord | null): void {
    this.currentBoardSnapshot = board.map((p) => (p ? { ...p } : null));

    const resolveCastlingRookSquares = (mv: MoveRecord) => {
      const rank = mv.color === 'w' ? '1' : '8';
      const defaultRookFrom = mv.isCastling === 'K' ? `h${rank}` : `a${rank}`;
      const defaultRookTo = mv.isCastling === 'K' ? `f${rank}` : `d${rank}`;
      return {
        rookFrom: mv.castlingRookFrom ?? defaultRookFrom,
        rookTo: mv.castlingRookTo ?? defaultRookTo,
      };
    };

    // Preserve an active drag if an unrelated piece animates (e.g. opponent move during premove drag);
    // otherwise abort cleanly before rebuilding or moving/capturing the dragged piece.
    if (this.dragState) {
      const capSq =
        animatedMove && !animatedMove.isCastling
          ? (animatedMove.capturedSquare ?? (animatedMove.captured ? animatedMove.to : null))
          : null;
      const rookFrom = animatedMove?.isCastling
        ? resolveCastlingRookSquares(animatedMove).rookFrom
        : null;
      const canPreserveDrag =
        animatedMove !== null &&
        this.pieceMap.has(animatedMove.from) &&
        this.pieceMap.get(animatedMove.from)!.color === animatedMove.color &&
        animatedMove.from !== this.dragState.square &&
        capSq !== this.dragState.square &&
        rookFrom !== this.dragState.square &&
        (!animatedMove.isCastling ||
          (rookFrom !== null &&
            this.pieceMap.has(rookFrom) &&
            this.pieceMap.get(rookFrom) !== this.pieceMap.get(animatedMove.from)));
      if (!canPreserveDrag) {
        this.abortActiveDrag();
      }
    }

    // Finish any in-progress animations cleanly first
    if (this.animations.length > 0) {
      for (const a of this.animations) {
        a.obj.position.copy(a.endPos);
        a.onComplete?.();
      }
      this.animations = [];
    }

    // Attempt smooth animated delta if a single move was just played
    if (animatedMove && this.pieceMap.has(animatedMove.from)) {
      const movingVisual = this.pieceMap.get(animatedMove.from)!;
      if (movingVisual.color === animatedMove.color) {
        // For castling (including Chess960), grab BOTH movingVisual and rookVisual BEFORE mutating pieceMap!
        let rookFrom: string | null = null;
        let rookTo: string | null = null;
        let rookVisual: PieceVisual | undefined;
        let castlingValid = true;

        if (animatedMove.isCastling) {
          const rookSquares = resolveCastlingRookSquares(animatedMove);
          rookFrom = rookSquares.rookFrom;
          rookTo = rookSquares.rookTo;
          const candidateRook = this.pieceMap.get(rookFrom);
          if (candidateRook && candidateRook !== movingVisual) {
            rookVisual = candidateRook;
          } else {
            castlingValid = false;
          }
        }

        if (castlingValid) {
          const now = performance.now();
          const speedMult = this.getAnimationSpeedMultiplier();
          const isInstant = speedMult === 0;

          const capSq = !animatedMove.isCastling
            ? (animatedMove.capturedSquare ?? (animatedMove.captured ? animatedMove.to : null))
            : null;

          // If a previously toppled king is moved or captured, restore upright rotation first
          if (
            this.toppledKing &&
            (this.toppledKing.visual === movingVisual ||
              this.toppledKing.visual === rookVisual ||
              (capSq !== null && this.toppledKing.square === capSq))
          ) {
            this.restoreToppledKing();
          }

          if (capSq && this.pieceMap.has(capSq)) {
            const victim = this.pieceMap.get(capSq)!;
            this.pieceMap.delete(capSq);
            if (isInstant) {
              this.piecesGroup.remove(victim.mesh);
            } else {
              this.animations.push({
                obj: victim.mesh,
                startPos: victim.mesh.position.clone(),
                endPos: victim.mesh.position.clone().add(new THREE.Vector3(0, 1.35, 0)),
                arcHeight: 0,
                startTime: now,
                duration: Math.max(1, Math.round(240 * speedMult)),
                fadeOut: true,
                onComplete: () => {
                  this.piecesGroup.remove(victim.mesh);
                },
              });
            }
          }

          // Delete both old keys BEFORE setting both new keys so Chess960 swaps/overlaps never overwrite each other
          this.pieceMap.delete(animatedMove.from);
          if (rookVisual && rookFrom) {
            this.pieceMap.delete(rookFrom);
          }

          const targetPos = squareToWorld(animatedMove.to);
          const isKnight = animatedMove.piece === 'n';
          const promotedType = animatedMove.promotion;

          movingVisual.square = animatedMove.to;
          movingVisual.mesh.userData.square = animatedMove.to;
          this.pieceMap.set(animatedMove.to, movingVisual);

          if (rookVisual && rookTo) {
            rookVisual.square = rookTo;
            rookVisual.mesh.userData.square = rookTo;
            this.pieceMap.set(rookTo, rookVisual);
          }

          const applyPromotion = () => {
            if (promotedType && this.pieceMap.get(animatedMove.to) === movingVisual) {
              this.piecesGroup.remove(movingVisual.mesh);
              const promoMesh = this.registry.createPieceInstance(
                promotedType,
                animatedMove.color,
                this.materials
              );
              promoMesh.position.copy(targetPos);
              promoMesh.userData.square = animatedMove.to;
              this.piecesGroup.add(promoMesh);
              movingVisual.mesh = promoMesh;
              movingVisual.type = promotedType;
            }
          };

          if (isInstant) {
            movingVisual.mesh.position.copy(targetPos);
            applyPromotion();
            if (rookVisual && rookTo) {
              rookVisual.mesh.position.copy(squareToWorld(rookTo));
            }
          } else {
            if (animatedMove.from !== animatedMove.to) {
              this.animations.push({
                obj: movingVisual.mesh,
                startPos: movingVisual.mesh.position.clone(),
                endPos: targetPos,
                arcHeight: isKnight ? 1.35 : animatedMove.captured ? 0.45 : 0.16,
                startTime: now,
                duration: Math.max(1, Math.round((isKnight ? 360 : 280) * speedMult)),
                onComplete: applyPromotion,
              });
            } else {
              movingVisual.mesh.position.copy(targetPos);
              applyPromotion();
            }

            if (rookVisual && rookTo) {
              const rookTargetPos = squareToWorld(rookTo);
              if (rookFrom !== rookTo) {
                this.animations.push({
                  obj: rookVisual.mesh,
                  startPos: rookVisual.mesh.position.clone(),
                  endPos: rookTargetPos,
                  arcHeight: 0.42,
                  startTime: now,
                  duration: Math.max(1, Math.round(320 * speedMult)),
                });
              } else {
                rookVisual.mesh.position.copy(rookTargetPos);
              }
            }
          }

          return;
        }
      }
    }

    // Full rebuild from board array (initial load, replay scrubbing, model hot-swap, theme change)
    this.toppledKing = null;
    for (const v of this.pieceMap.values()) {
      this.piecesGroup.remove(v.mesh);
    }
    this.pieceMap.clear();

    for (let idx = 0; idx < 64; idx++) {
      const p = board[idx];
      if (!p) continue;
      const sq = indexToSquare(idx);
      const mesh = this.registry.createPieceInstance(p.type, p.color, this.materials);
      mesh.position.copy(squareToWorld(sq));
      mesh.userData.square = sq;
      this.piecesGroup.add(mesh);
      this.pieceMap.set(sq, { square: sq, color: p.color, type: p.type, mesh });
    }
  }

  public setDragHandler(handler: DragHandler | null): void {
    this.dragHandler = handler;
    if (!handler && this.dragState) {
      this.abortActiveDrag();
    }
  }

  public setOnRightClick(cb: (() => boolean | void) | null): void {
    this.onRightClick = cb;
  }

  public clearAnnotations(): void {
    if (
      this.annotationArrows.size === 0 &&
      this.annotationSquares.size === 0 &&
      this.annotationGroup.children.length === 0
    ) {
      return;
    }
    this.annotationArrows.clear();
    this.annotationSquares.clear();
    this.clearGroup(this.annotationGroup);
  }

  private disposeObjectTree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.Points).isPoints) {
        const renderable = obj as THREE.Mesh | THREE.Points;
        renderable.geometry.dispose();
        const mats = Array.isArray(renderable.material)
          ? renderable.material
          : [renderable.material];
        for (const m of mats) {
          const textured = m as THREE.MeshBasicMaterial | THREE.PointsMaterial;
          if (textured.map) textured.map.dispose();
          m.dispose();
        }
      }
    });
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const c = group.children.pop()!;
      this.disposeObjectTree(c);
    }
  }

  /**
   * Builds a single-mesh flat 3D board arrow (straight with rounded tail, or 90-degree
   * knight L-bend with smooth rounded elbow) so translucent arrows have zero overlap seams.
   */
  private createBoardArrowMesh(
    fromSquare: string,
    toSquare: string,
    opts: ArrowStyleOptions
  ): THREE.Mesh | null {
    if (fromSquare === toSquare) return null;
    const fromIdx = squareToIndex(fromSquare);
    const toIdx = squareToIndex(toSquare);
    if (fromIdx < 0 || fromIdx >= 64 || toIdx < 0 || toIdx >= 64) return null;

    const fromPos = squareToWorld(fromSquare);
    const toPos = squareToWorld(toSquare);
    const fromFile = fromIdx % 8;
    const fromRank = Math.floor(fromIdx / 8);
    const toFile = toIdx % 8;
    const toRank = Math.floor(toIdx / 8);
    const df = toFile - fromFile;
    const dr = toRank - fromRank;

    const halfW = (opts.shaftWidth ?? 0.22) * 0.5;
    const headHalfW = (opts.headWidth ?? 0.50) * 0.5;
    const desiredHeadLen = opts.headLength ?? 0.42;
    const startOffset = opts.startOffset ?? 0.22;
    const endInset = opts.endInset ?? 0.06;

    const isKnight =
      (Math.abs(df) === 1 && Math.abs(dr) === 2) ||
      (Math.abs(df) === 2 && Math.abs(dr) === 1);

    const shape = new THREE.Shape();
    let angle = 0;

    if (isKnight) {
      // 2D board-plane vector (u = world x = df, v = -world z = dr)
      const l1x = Math.abs(df) > Math.abs(dr) ? df : 0;
      const l1y = Math.abs(df) > Math.abs(dr) ? 0 : dr;
      const l2x = Math.abs(df) > Math.abs(dr) ? 0 : df;
      const l2y = Math.abs(df) > Math.abs(dr) ? dr : 0;

      angle = Math.atan2(l1y, l1x);
      const cross = l1x * l2y - l1y * l2x;
      const turnLeft = cross > 0;

      const cornerX = 2.0;
      const tipY = 1.0 - endInset;
      const headLen = Math.min(desiredHeadLen, 0.40);
      const neckY = tipY - headLen;

      // Rounded tail along -X centered at (startOffset, 0)
      shape.absarc(startOffset, 0, halfW, Math.PI / 2, (3 * Math.PI) / 2, false);

      if (turnLeft) {
        shape.lineTo(cornerX, -halfW);
        shape.absarc(cornerX, 0, halfW, -Math.PI / 2, 0, false);
        shape.lineTo(cornerX + halfW, neckY);
        shape.lineTo(cornerX + headHalfW, neckY);
        shape.lineTo(cornerX, tipY);
        shape.lineTo(cornerX - headHalfW, neckY);
        shape.lineTo(cornerX - halfW, neckY);
        shape.lineTo(cornerX - halfW, halfW);
        shape.lineTo(startOffset, halfW);
      } else {
        shape.lineTo(cornerX - halfW, -halfW);
        shape.lineTo(cornerX - halfW, -neckY);
        shape.lineTo(cornerX - headHalfW, -neckY);
        shape.lineTo(cornerX, -tipY);
        shape.lineTo(cornerX + headHalfW, -neckY);
        shape.lineTo(cornerX + halfW, -neckY);
        shape.lineTo(cornerX + halfW, 0);
        shape.absarc(cornerX, 0, halfW, 0, Math.PI / 2, false);
        shape.lineTo(startOffset, halfW);
      }
      shape.closePath();
    } else {
      const dx = toPos.x - fromPos.x;
      const dz = toPos.z - fromPos.z;
      const totalLen = Math.hypot(dx, dz);
      if (totalLen < 0.05) return null;

      angle = Math.atan2(-dz, dx);
      const tipX = totalLen - endInset;
      const span = Math.max(0.25, tipX - startOffset);
      const headLen = Math.min(desiredHeadLen, span * 0.52);
      const neckX = Math.max(startOffset + 0.04, tipX - headLen);

      // CCW contour: rounded tail -> bottom shaft -> arrowhead -> top shaft
      shape.absarc(startOffset, 0, halfW, Math.PI / 2, (3 * Math.PI) / 2, false);
      shape.lineTo(neckX, -halfW);
      shape.lineTo(neckX, -headHalfW);
      shape.lineTo(tipX, 0);
      shape.lineTo(neckX, headHalfW);
      shape.lineTo(neckX, halfW);
      shape.closePath();
    }

    const geo = new THREE.ShapeGeometry(shape, 14);
    const mat = new THREE.MeshBasicMaterial({
      color: opts.color,
      transparent: true,
      opacity: opts.opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    // Default Euler 'XYZ' applies Z rotation in XY plane first, then tilts flat onto XZ board plane
    mesh.rotation.set(-Math.PI / 2, 0, angle);
    mesh.position.set(fromPos.x, opts.y, fromPos.z);
    mesh.renderOrder = opts.renderOrder;
    return mesh;
  }

  private getAnnotationColor(e: PointerEvent): number {
    if (e.shiftKey) return 0xef4444; // crimson
    if (e.altKey) return 0x38bdf8; // sky blue
    if (e.ctrlKey || e.metaKey) return 0xf59e0b; // amber gold
    return 0x22c55e; // emerald
  }

  private toggleAnnotationArrow(fromSquare: string, toSquare: string, color: number): void {
    const key = `${fromSquare}->${toSquare}`;
    if (this.annotationArrows.get(key) === color) {
      this.annotationArrows.delete(key);
    } else {
      this.annotationArrows.set(key, color);
    }
    this.rebuildAnnotations();
  }

  private toggleAnnotationSquare(square: string, color: number): void {
    if (this.annotationSquares.get(square) === color) {
      this.annotationSquares.delete(square);
    } else {
      this.annotationSquares.set(square, color);
    }
    this.rebuildAnnotations();
  }

  private rebuildAnnotations(): void {
    this.clearGroup(this.annotationGroup);

    // Translucent colored square annotation fills + crisp rings
    for (const [sq, color] of this.annotationSquares) {
      const pos = squareToWorld(sq);

      const fill = this.createSquareOverlay(color, 0.26, 0.0135);
      fill.position.set(pos.x, 0.0135, pos.z);
      fill.renderOrder = 8;
      this.annotationGroup.add(fill);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.37, 0.455, 48),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.86,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pos.x, 0.0142, pos.z);
      ring.renderOrder = 8;
      this.annotationGroup.add(ring);
    }

    // Crisp 3D tactical arrows
    for (const [key, color] of this.annotationArrows) {
      const [fromSq, toSq] = key.split('->');
      const arrow = this.createBoardArrowMesh(fromSq, toSq, {
        color,
        opacity: 0.82,
        y: 0.017,
        renderOrder: 10,
        shaftWidth: 0.22,
        headWidth: 0.50,
        headLength: 0.42,
        startOffset: 0.22,
        endInset: 0.06,
      });
      if (arrow) this.annotationGroup.add(arrow);
    }
  }

  private updatePreviewArrow(fromSq: string | null, toSq: string | null, color: number): void {
    const nextTarget = fromSq && toSq && fromSq !== toSq ? `${fromSq}->${toSq}:${color}` : null;
    if (nextTarget === this.rightPreviewTargetSquare) return;
    this.rightPreviewTargetSquare = nextTarget;
    this.clearGroup(this.previewArrowGroup);

    if (fromSq && toSq && fromSq !== toSq) {
      const preview = this.createBoardArrowMesh(fromSq, toSq, {
        color,
        opacity: 0.46,
        y: 0.0175,
        renderOrder: 11,
        shaftWidth: 0.22,
        headWidth: 0.50,
        headLength: 0.42,
        startOffset: 0.22,
        endInset: 0.06,
      });
      if (preview) this.previewArrowGroup.add(preview);
    }
  }

  public setHighlights(opts: {
    selectedSquare: string | null;
    legalMoves: LegalMove[];
    lastMove: { from: string; to: string } | null;
    checkedKingSquare: string | null;
    premove?: { from: string; to: string } | null;
    premoves?: readonly { from: string; to: string }[];
    premoveTargets?: string[];
    pendingConfirm?: { from: string; to: string } | null;
    bestMoveArrow?: { from: string; to: string } | null;
  }): void {
    this.selectedSquare = opts.selectedSquare;
    const premoveTargets = opts.premoveTargets ?? [];
    const isPremoveSelection = premoveTargets.length > 0 && opts.legalMoves.length === 0;

    // Selected square (gold for active-turn moves, violet for premove selection)
    const selectedMat = this.selectedMesh.material as THREE.MeshBasicMaterial;
    if (isPremoveSelection) {
      selectedMat.color.setHex(0xb57cff);
      selectedMat.opacity = 0.46;
    } else {
      selectedMat.color.setHex(0xf0ca7b);
      selectedMat.opacity = 0.42;
    }
    if (opts.selectedSquare) {
      const pos = squareToWorld(opts.selectedSquare);
      this.selectedMesh.position.set(pos.x, 0.009, pos.z);
      this.selectedMesh.visible = true;
    } else {
      this.selectedMesh.visible = false;
    }

    // Last move highlight
    if (opts.lastMove) {
      const f = squareToWorld(opts.lastMove.from);
      const t = squareToWorld(opts.lastMove.to);
      this.lastMoveMeshes[0].position.set(f.x, 0.006, f.z);
      this.lastMoveMeshes[1].position.set(t.x, 0.006, t.z);
      this.lastMoveMeshes[0].visible = true;
      this.lastMoveMeshes[1].visible = true;
    } else {
      this.lastMoveMeshes[0].visible = false;
      this.lastMoveMeshes[1].visible = false;
    }

    // Multi-premove queue highlights (violet square overlays + violet 3D arrows + pulsing latest destination ring)
    const queuedPremoves: readonly { from: string; to: string }[] =
      opts.premoves && opts.premoves.length > 0
        ? opts.premoves
        : opts.premove
          ? [opts.premove]
          : [];
    const premoveKey = queuedPremoves.map((p) => `${p.from}->${p.to}`).join('|');

    if (premoveKey !== this.currentPremoveKey) {
      this.currentPremoveKey = premoveKey;
      this.clearGroup(this.premoveQueueGroup);

      if (queuedPremoves.length > 0) {
        const squareStyles = new Map<string, { color: number; opacity: number }>();
        for (const pm of queuedPremoves) {
          if (!squareStyles.has(pm.from)) {
            squareStyles.set(pm.from, { color: 0x9b5de5, opacity: 0.38 });
          }
          squareStyles.set(pm.to, { color: 0xb36bff, opacity: 0.50 });
        }

        for (const [sq, style] of squareStyles) {
          const pos = squareToWorld(sq);
          const overlay = this.createSquareOverlay(style.color, style.opacity, 0.0075);
          overlay.position.set(pos.x, 0.0075, pos.z);
          overlay.renderOrder = 2;
          this.premoveQueueGroup.add(overlay);
        }

        for (const pm of queuedPremoves) {
          const arrow = this.createBoardArrowMesh(pm.from, pm.to, {
            color: 0xc084fc,
            opacity: 0.72,
            y: 0.0155,
            renderOrder: 9,
            shaftWidth: 0.19,
            headWidth: 0.44,
            headLength: 0.38,
            startOffset: 0.22,
            endInset: 0.08,
          });
          if (arrow) this.premoveQueueGroup.add(arrow);
        }
      }
    }

    if (queuedPremoves.length > 0) {
      const latestDest = squareToWorld(queuedPremoves[queuedPremoves.length - 1].to);
      this.premoveToRingGroup.position.set(latestDest.x, 0.0125, latestDest.z);
      this.premoveToRingGroup.visible = true;
    } else {
      this.premoveToRingGroup.visible = false;
    }

    // Move-confirmation preview (warm gold translucent 3D arrow + pulsing destination ring)
    const pendingConfirm = opts.pendingConfirm ?? null;
    const pendingConfirmKey = pendingConfirm
      ? `${pendingConfirm.from}->${pendingConfirm.to}`
      : null;
    if (pendingConfirmKey !== this.currentPendingConfirmKey) {
      this.currentPendingConfirmKey = pendingConfirmKey;
      this.clearGroup(this.pendingConfirmArrowGroup);
      if (pendingConfirm) {
        const arrow = this.createBoardArrowMesh(pendingConfirm.from, pendingConfirm.to, {
          color: 0xfbbf24,
          opacity: 0.85,
          y: 0.0185,
          renderOrder: 11,
          shaftWidth: 0.23,
          headWidth: 0.52,
          headLength: 0.44,
          startOffset: 0.22,
          endInset: 0.06,
        });
        if (arrow) this.pendingConfirmArrowGroup.add(arrow);
      }
    }

    if (pendingConfirm) {
      const dest = squareToWorld(pendingConfirm.to);
      this.pendingConfirmRingGroup.position.set(dest.x, 0.0145, dest.z);
      this.pendingConfirmRingGroup.visible = true;
    } else {
      this.pendingConfirmRingGroup.visible = false;
    }

    // Best-move analysis arrow (independent from user tactical annotations)
    const bestMoveKey = opts.bestMoveArrow
      ? `${opts.bestMoveArrow.from}->${opts.bestMoveArrow.to}`
      : null;
    if (bestMoveKey !== this.currentBestMoveKey) {
      this.currentBestMoveKey = bestMoveKey;
      this.clearGroup(this.bestMoveArrowGroup);
      if (opts.bestMoveArrow) {
        const arrow = this.createBoardArrowMesh(
          opts.bestMoveArrow.from,
          opts.bestMoveArrow.to,
          {
            color: 0x38bdf8,
            opacity: 0.82,
            y: 0.019,
            renderOrder: 12,
            shaftWidth: 0.22,
            headWidth: 0.50,
            headLength: 0.42,
            startOffset: 0.22,
            endInset: 0.06,
          }
        );
        if (arrow) this.bestMoveArrowGroup.add(arrow);
      }
    }

    // King in Check pulsing halo + expanding crimson Check-Flash shockwave on new check
    if (opts.checkedKingSquare) {
      if (opts.checkedKingSquare !== this.lastCheckedKingSquare) {
        this.triggerCheckShockwave(opts.checkedKingSquare);
      }
      const k = squareToWorld(opts.checkedKingSquare);
      this.checkHaloMesh.position.set(k.x, 0.011, k.z);
      this.checkHaloMesh.visible = true;
    } else {
      this.checkHaloMesh.visible = false;
    }
    this.lastCheckedKingSquare = opts.checkedKingSquare;

    // Legal move markers (deduplicate promotion target squares; show Chess960 king-onto-rook target when colliding)
    this.clearGroup(this.legalMarkerPool);

    const nonCastlingTargets = new Set<string>();
    for (const mv of opts.legalMoves) {
      if (!mv.isCastling) nonCastlingTargets.add(mv.to);
    }

    const seenTargets = new Set<string>();
    for (const mv of opts.legalMoves) {
      const markerSq =
        mv.isCastling &&
        mv.castlingRookFrom &&
        (mv.to === mv.from || nonCastlingTargets.has(mv.to))
          ? mv.castlingRookFrom
          : mv.to;
      if (seenTargets.has(markerSq)) continue;
      seenTargets.add(markerSq);
      const pos = squareToWorld(markerSq);

      let mesh: THREE.Mesh;
      if (mv.captured || mv.isEnPassant) {
        // Capture ring
        mesh = new THREE.Mesh(
          new THREE.RingGeometry(0.34, 0.44, 36),
          new THREE.MeshBasicMaterial({
            color: 0xf26457,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
      } else if (mv.isCastling) {
        // Castling cyan double ring
        mesh = new THREE.Mesh(
          new THREE.RingGeometry(0.22, 0.36, 36),
          new THREE.MeshBasicMaterial({
            color: 0x62d2ff,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
      } else {
        // Quiet legal move disc
        mesh = new THREE.Mesh(
          new THREE.CircleGeometry(0.16, 28),
          new THREE.MeshBasicMaterial({
            color: 0x5be39d,
            transparent: true,
            opacity: 0.78,
            depthWrite: false,
          })
        );
      }

      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(pos.x, 0.012, pos.z);
      mesh.renderOrder = 6;
      this.legalMarkerPool.add(mesh);
    }
    this.legalMarkerPool.visible = this.showLegalMoves;

    // Premove target markers (violet/lavender tactical rings during opponent's turn)
    this.clearGroup(this.premoveMarkerPool);

    if (premoveTargets.length > 0) {
      const seenPremoveTargets = new Set<string>();
      for (const targetSq of premoveTargets) {
        if (seenPremoveTargets.has(targetSq)) continue;
        seenPremoveTargets.add(targetSq);
        const pos = squareToWorld(targetSq);
        const isOccupied = this.pieceMap.has(targetSq);
        const mesh = isOccupied
          ? new THREE.Mesh(
              new THREE.RingGeometry(0.35, 0.44, 36),
              new THREE.MeshBasicMaterial({
                color: 0xc78dff,
                transparent: true,
                opacity: 0.86,
                side: THREE.DoubleSide,
                depthWrite: false,
              })
            )
          : new THREE.Mesh(
              new THREE.RingGeometry(0.14, 0.23, 28),
              new THREE.MeshBasicMaterial({
                color: 0xb57cff,
                transparent: true,
                opacity: 0.78,
                side: THREE.DoubleSide,
                depthWrite: false,
              })
            );
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(pos.x, 0.012, pos.z);
        mesh.renderOrder = 6;
        this.premoveMarkerPool.add(mesh);
      }
    }
  }

  private setHoverSquare(sq: string | null): void {
    this.hoveredSquare = sq;
    if (sq) {
      const p = squareToWorld(sq);
      this.hoverMesh.position.set(p.x, 0.008, p.z);
      this.hoverMesh.visible = true;
    } else {
      this.hoverMesh.visible = false;
    }
  }

  private updateIdleCursor(sq: string | null): void {
    const dom = this.renderer.domElement;
    const nextCursor = sq
      ? this.dragHandler?.canDrag(sq) && this.pieceMap.has(sq)
        ? 'grab'
        : 'pointer'
      : this.cameraLocked
        ? 'default'
        : 'grab';
    if (dom.style.cursor !== nextCursor) {
      dom.style.cursor = nextCursor;
    }
  }

  private stripAnimationsForObject(obj: THREE.Object3D): void {
    for (let i = this.animations.length - 1; i >= 0; i--) {
      if (this.animations[i].obj === obj) {
        this.animations.splice(i, 1);
      }
    }
  }

  private hasPointerCaptureSafe(pointerId: number): boolean {
    const dom = this.renderer.domElement;
    try {
      return typeof dom.hasPointerCapture === 'function' && dom.hasPointerCapture(pointerId);
    } catch {
      return false;
    }
  }

  private trySetPointerCapture(pointerId: number): void {
    const dom = this.renderer.domElement;
    try {
      if (typeof dom.setPointerCapture === 'function' && !this.hasPointerCaptureSafe(pointerId)) {
        dom.setPointerCapture(pointerId);
      }
    } catch {
      // Ignore synthetic/non-active pointer capture errors
    }
  }

  private tryReleasePointerCapture(pointerId: number): void {
    const dom = this.renderer.domElement;
    try {
      if (this.hasPointerCaptureSafe(pointerId) && typeof dom.releasePointerCapture === 'function') {
        dom.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if capture was already released
    }
  }

  private isPointerOverCanvas(e: PointerEvent): boolean {
    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      return false;
    }
    if (typeof document.elementFromPoint === 'function') {
      const topEl = document.elementFromPoint(e.clientX, e.clientY);
      if (topEl && topEl !== dom && topEl !== this.container) {
        return false;
      }
    }
    return e.target === dom || this.hasPointerCaptureSafe(e.pointerId);
  }

  private abortActiveDrag(releaseCapture = true): void {
    const drag = this.dragState;
    if (!drag) return;
    this.dragState = null;
    drag.visual.mesh.position.copy(squareToWorld(drag.square));
    this.controls.enableRotate = !this.cameraLocked;
    if (releaseCapture) {
      this.tryReleasePointerCapture(drag.pointerId);
    }
    if (drag.active) {
      this.setHoverSquare(null);
      this.updateIdleCursor(null);
      this.dragHandler?.onDragCancel?.(drag.square);
    }
  }

  private bindPointerEvents(): void {
    const dom = this.renderer.domElement;
    const { signal } = this.eventAbort;

    dom.addEventListener(
      'contextmenu',
      (e) => {
        e.preventDefault();
        // Defer when a right-button pointer gesture is active (macOS) or was just evaluated on pointerup
        // so right-click drags never cancel and right-click taps fire once.
        if (this.rightPointerDown || performance.now() - this.lastRightPointerUpAt < 100) {
          return;
        }
        this.onRightClick?.();
      },
      { signal }
    );

    // Capture-phase listener on parent container guarantees we pause/restore OrbitControls.enableRotate
    // BEFORE OrbitControls' own pointerdown handler runs on the canvas element.
    this.container.addEventListener(
      'pointerdown',
      (e) => {
        if (e.target !== dom) return;

        if (e.pointerType !== 'touch' && e.button === 2) {
          // Right-clicking mid-drag cleanly cancels the active drag
          if (this.dragState) {
            this.abortActiveDrag();
            return;
          }
          this.rightPointerDown = true;
          this.rightPointerDownPos.set(e.clientX, e.clientY);
          this.rightDragStartSquare = this.raycastSquare(e);
          this.rightDragColor = this.getAnnotationColor(e);
          this.updatePreviewArrow(null, null, this.rightDragColor);
          return;
        }

        if (e.pointerType !== 'touch' && e.button !== 0) {
          return;
        }

        this.activePointers.add(e.pointerId);
        if (this.activePointers.size > 1) {
          this.multiTouchGesture = true;
          if (this.dragState) {
            // Preserve OrbitControls pointer capture for seamless 2-finger pinch-to-zoom
            this.abortActiveDrag(false);
          }
          return;
        }

        this.multiTouchGesture = false;
        this.pointerDownPos.set(e.clientX, e.clientY);

        // Arm pending 3D drag on a draggable friendly piece and temporarily pause OrbitControls rotation
        const sq = this.raycastSquare(e);
        if (sq && this.dragHandler?.canDrag(sq)) {
          const visual = this.pieceMap.get(sq);
          if (visual) {
            this.dragState = {
              square: sq,
              visual,
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              active: false,
            };
            this.controls.enableRotate = false;
          }
        }
      },
      { capture: true, signal }
    );

    // Bind move/up/cancel on window so drags, right-drags, and multi-touch pointers always
    // track and finalize cleanly even when moving/releasing over HUD overlays or outside the canvas.
    window.addEventListener(
      'pointermove',
      (e) => {
        // 1. Pending or active 3D piece drag (both mouse and single-finger touch)
        if (this.dragState && e.pointerId === this.dragState.pointerId) {
          const drag = this.dragState;
          if (!drag.active) {
            const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
            const threshold = e.pointerType === 'touch' ? 10 : 6;
            if (dist <= threshold) return;

            drag.active = true;
            this.trySetPointerCapture(drag.pointerId);
            this.stripAnimationsForObject(drag.visual.mesh);
            this.clearAnnotations();
            this.dragHandler?.onDragStart?.(drag.square);
            if (e.pointerType !== 'touch') {
              dom.style.cursor = 'grabbing';
            }
          }

          const hit = this.projectPointerToBoardPlane(e, this.dragHitPoint);
          if (hit) {
            drag.visual.mesh.position.x = THREE.MathUtils.clamp(hit.x, -4.4, 4.4);
            drag.visual.mesh.position.z = THREE.MathUtils.clamp(hit.z, -4.4, 4.4);
            this.setHoverSquare(this.isPointerOverCanvas(e) ? this.worldToSquare(hit.x, hit.z) : null);
          } else {
            this.setHoverSquare(null);
          }
          return;
        }

        // 2. Live tactical arrow preview during mouse right-drag
        if (this.rightPointerDown && e.pointerType !== 'touch') {
          if (this.rightDragStartSquare) {
            const hoverSq = this.isPointerOverCanvas(e) ? this.raycastSquare(e) : null;
            if (hoverSq && hoverSq !== this.rightDragStartSquare) {
              this.updatePreviewArrow(this.rightDragStartSquare, hoverSq, this.rightDragColor);
            } else {
              this.updatePreviewArrow(null, null, this.rightDragColor);
            }
          }
          return;
        }

        // 3. Desktop hover highlight & cursor (skip on touch screens)
        if (e.pointerType === 'touch') return;
        if (!this.isPointerOverCanvas(e)) {
          if (this.hoveredSquare !== null) {
            this.setHoverSquare(null);
          }
          return;
        }
        const sq = this.raycastSquare(e);
        if (sq !== this.hoveredSquare) {
          this.setHoverSquare(sq);
        }
        this.updateIdleCursor(sq);
      },
      { signal }
    );

    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerType !== 'touch' && e.button === 2) {
          if (this.rightPointerDown) {
            const startSq = this.rightDragStartSquare;
            const color = this.rightDragColor;
            this.rightPointerDown = false;
            this.rightDragStartSquare = null;
            this.updatePreviewArrow(null, null, color);
            this.lastRightPointerUpAt = performance.now();

            const overCanvas = this.isPointerOverCanvas(e);
            const endSq = overCanvas ? this.raycastSquare(e) : null;
            const dist = Math.hypot(
              e.clientX - this.rightPointerDownPos.x,
              e.clientY - this.rightPointerDownPos.y
            );

            if (startSq && endSq && startSq !== endSq) {
              this.toggleAnnotationArrow(startSq, endSq, color);
            } else if ((!endSq || startSq === endSq) && dist <= 7) {
              const consumed = this.onRightClick?.() === true;
              if (!consumed && startSq) {
                this.toggleAnnotationSquare(startSq, color);
              }
            }
          }
          return;
        }

        const wasTracked = this.activePointers.delete(e.pointerId);
        const matchesDrag = this.dragState !== null && e.pointerId === this.dragState.pointerId;

        if (this.multiTouchGesture) {
          if (matchesDrag) {
            this.abortActiveDrag(false);
          }
          if (this.activePointers.size === 0) this.multiTouchGesture = false;
          return;
        }

        if (!wasTracked && !matchesDrag) return;
        if (e.pointerType !== 'touch' && e.button !== 0) return;

        if (matchesDrag && this.dragState) {
          const drag = this.dragState;
          const overCanvas = this.isPointerOverCanvas(e);
          this.dragState = null;
          this.controls.enableRotate = !this.cameraLocked;
          this.tryReleasePointerCapture(drag.pointerId);

          if (drag.active) {
            const hit = overCanvas ? this.projectPointerToBoardPlane(e, this.dragHitPoint) : null;
            const dropSquare = hit ? this.worldToSquare(hit.x, hit.z) : null;
            drag.visual.mesh.position.copy(squareToWorld(drag.square));
            if (e.pointerType === 'touch') {
              this.setHoverSquare(null);
            } else {
              this.setHoverSquare(dropSquare);
              this.updateIdleCursor(dropSquare);
            }
            this.dragHandler?.onDragDrop(drag.square, dropSquare);
            return;
          }
          // Short tap/click on a draggable piece: fall through cleanly to onSquareClick
        }

        if (!this.isPointerOverCanvas(e)) return;
        const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
        const maxTapDrift = e.pointerType === 'touch' ? 18 : 7;
        if (dist > maxTapDrift) return; // Ignore orbit drags
        const sq = this.raycastSquare(e);
        if (sq) {
          this.clearAnnotations();
          this.onSquareClick(sq);
        }
      },
      { signal }
    );

    window.addEventListener(
      'pointercancel',
      (e) => {
        if (this.dragState && (e.pointerId === this.dragState.pointerId || e.pointerType === 'touch')) {
          this.abortActiveDrag();
        }
        if (this.rightPointerDown && e.pointerType !== 'touch') {
          this.rightPointerDown = false;
          this.rightDragStartSquare = null;
          this.updatePreviewArrow(null, null, this.rightDragColor);
        }
        this.activePointers.delete(e.pointerId);
        if (this.activePointers.size === 0) this.multiTouchGesture = false;
      },
      { signal }
    );
  }

  private projectPointerToBoardPlane(
    e: PointerEvent,
    out = new THREE.Vector3()
  ): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.raycaster.ray.intersectPlane(this.dragPlane, out);
  }

  private worldToSquare(x: number, z: number): string | null {
    if (x < -4 || x > 4 || z < -4 || z > 4) return null;
    const file = Math.min(7, Math.max(0, Math.floor(x + 4)));
    const rank = Math.min(7, Math.max(0, Math.floor(4 - z)));
    return indexToSquare(rank * 8 + file);
  }

  private raycastSquare(e: PointerEvent): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // Check piece meshes first when visible so clicking tall pieces (King/Queen) selects their square cleanly;
    // in blindfold mode raycast pickTiles directly so invisible tall meshes never occlude board squares.
    if (this.piecesGroup.visible) {
      const pieceHits = this.raycaster.intersectObjects(this.piecesGroup.children, true);
      if (pieceHits.length > 0) {
        let cur: THREE.Object3D | null = pieceHits[0].object;
        while (cur && cur.parent !== this.piecesGroup) {
          cur = cur.parent;
        }
        if (cur && typeof cur.userData.square === 'string') {
          return cur.userData.square;
        }
      }
    }

    const tileHits = this.raycaster.intersectObjects(this.pickTiles, false);
    if (tileHits.length > 0) {
      return tileHits[0].object.userData.square as string;
    }
    return null;
  }

  private handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private animate(now: number): void {
    this.rafId = requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    // Gentle cinematic orbit while on lobby screen
    if (this.ambientOrbit && !this.cameraGoal) {
      const ang = now * 0.00018;
      this.camera.position.set(Math.sin(ang) * 9.8, 7.2, Math.cos(ang) * 9.8);
      this.controls.target.set(0, 0.25, 0);
    }

    // Smooth camera preset fly-to
    if (this.cameraGoal) {
      const g = this.cameraGoal;
      const t = Math.min(1, (now - g.startTime) / g.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(g.startPos, g.pos, ease);
      this.controls.target.lerpVectors(g.startTarget, g.target, ease);
      if (t >= 1) this.cameraGoal = null;
    }

    // Piece movement animations
    for (let i = this.animations.length - 1; i >= 0; i--) {
      const a = this.animations[i];
      const t = a.duration <= 0 ? 1 : Math.min(1, (now - a.startTime) / a.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      a.obj.position.lerpVectors(a.startPos, a.endPos, ease);
      if (a.arcHeight > 0) {
        a.obj.position.y += Math.sin(Math.PI * t) * a.arcHeight;
      }
      if (a.fadeOut) {
        const s = Math.max(0.01, 1 - ease);
        a.obj.scale.setScalar(s);
      }
      if (t >= 1) {
        a.obj.position.copy(a.endPos);
        a.onComplete?.();
        this.animations.splice(i, 1);
      }
    }

    // Checkmate King-Topple fall + damped settle bounce
    if (this.toppledKing && !this.toppledKing.settled) {
      const tk = this.toppledKing;
      const t = tk.duration <= 0 ? 1 : Math.min(1, (now - tk.startTime) / tk.duration);
      const sign = Math.sign(tk.targetRoll) || 1;
      const maxAngle = Math.abs(tk.targetRoll);
      let angle: number;
      if (t < 0.72) {
        const u = t / 0.72;
        angle = maxAngle * Math.pow(u, 2.2);
      } else if (t < 1) {
        const u = (t - 0.72) / 0.28;
        const rebound = Math.abs(Math.sin(u * Math.PI * 2)) * Math.exp(-3.4 * u) * 0.15;
        angle = Math.max(0, maxAngle - rebound);
      } else {
        angle = maxAngle;
        tk.settled = true;
      }
      tk.visual.mesh.rotation.set(0, tk.baseRotY, sign * angle);
      tk.visual.mesh.position.y = 0.23 * Math.sin(angle);
    }

    // Smooth vertical lift for actively dragged piece (y = 0.52) and selected piece (y = 0.14)
    const dragAlpha = 1 - Math.exp(-22 * dt);
    const selectAlpha = 1 - Math.exp(-18 * dt);
    for (const visual of this.pieceMap.values()) {
      const mesh = visual.mesh;
      if (this.dragState?.active && this.dragState.visual === visual) {
        mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, 0.52, dragAlpha);
        continue;
      }
      if (this.toppledKing && this.toppledKing.visual === visual) {
        continue;
      }
      let isAnimating = false;
      for (let i = 0; i < this.animations.length; i++) {
        if (this.animations[i].obj === mesh) {
          isAnimating = true;
          break;
        }
      }
      if (isAnimating) continue;

      const targetY = this.selectedSquare === visual.square ? 0.14 : 0;
      if (Math.abs(mesh.position.y - targetY) > 0.0005) {
        mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, targetY, selectAlpha);
      } else if (mesh.position.y !== targetY) {
        mesh.position.y = targetY;
      }
    }

    // Pulse check halo gently
    if (this.checkHaloMesh.visible) {
      const s = 1.0 + 0.08 * Math.sin(now * 0.008);
      this.checkHaloMesh.scale.set(s, s, 1);
    }

    // Subtle breathing pulse on queued premove destination ring
    if (this.premoveToRingGroup.visible) {
      const s = 1.0 + 0.03 * Math.sin(now * 0.0055);
      this.premoveToRingGroup.scale.set(s, 1, s);
    }

    // Warm golden pulse on move-confirmation destination ring
    if (this.pendingConfirmRingGroup.visible) {
      const s = 1.0 + 0.045 * Math.sin(now * 0.007);
      this.pendingConfirmRingGroup.scale.set(s, 1, s);
    }

    // Pulse victory gold aura / draw silver-gold halo
    if (this.gameOverHaloMesh) {
      const s = 1.0 + 0.055 * Math.sin(now * 0.0042);
      this.gameOverHaloMesh.scale.set(s, 1, s);
    }

    // Rising golden sparkle motes above winning King
    if (this.victoryParticles) {
      const vp = this.victoryParticles;
      const posAttr = vp.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const colAttr = vp.points.geometry.getAttribute('color') as THREE.BufferAttribute;
      const posArr = posAttr.array as Float32Array;
      const colArr = colAttr.array as Float32Array;

      for (let i = 0; i < vp.count; i++) {
        let phase = vp.phases[i] + vp.speeds[i] * dt;
        if (phase >= 1) phase -= Math.floor(phase);
        vp.phases[i] = phase;

        const ang = vp.angles[i] + vp.swirlSpeeds[i] * dt;
        vp.angles[i] = ang;

        const radialBreath = vp.radii[i] * (1.0 - 0.18 * phase);
        posArr[i * 3] = vp.baseX + Math.cos(ang) * radialBreath;
        posArr[i * 3 + 1] = 0.14 + phase * 2.15;
        posArr[i * 3 + 2] = vp.baseZ + Math.sin(ang) * radialBreath;

        const fade = Math.sin(phase * Math.PI);
        const twinkle = 0.82 + 0.18 * Math.sin(now * 0.009 + i * 1.7);
        const intensity = fade * twinkle;
        colArr[i * 3] = 1.0 * intensity;
        colArr[i * 3 + 1] = 0.86 * intensity;
        colArr[i * 3 + 2] = 0.42 * intensity;
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
    }

    // Expanding crimson Check-Flash shockwave rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      const t = Math.min(1, (now - sw.startTime) / sw.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const scale = 0.85 + ease * 1.85;
      sw.mesh.scale.setScalar(scale);
      sw.material.opacity = 0.92 * Math.pow(1 - t, 1.6);
      if (t >= 1) {
        this.shockwaveGroup.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.material.dispose();
        this.shockwaves.splice(i, 1);
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.eventAbort.abort();
    this.clearGroup(this.legalMarkerPool);
    this.clearGroup(this.premoveMarkerPool);
    this.clearGroup(this.premoveQueueGroup);
    this.clearGroup(this.annotationGroup);
    this.clearGroup(this.previewArrowGroup);
    this.clearGroup(this.pendingConfirmArrowGroup);
    this.clearGroup(this.bestMoveArrowGroup);
    this.clearGroup(this.gameOverFxGroup);
    this.clearGroup(this.shockwaveGroup);
    this.clearGroup(this.coordGroup);
    this.clearCapturedTrays();
    this.capturedGroup.clear();
    this.disposeObjectTree(this.selectedMesh);
    this.disposeObjectTree(this.hoverMesh);
    this.disposeObjectTree(this.checkHaloMesh);
    this.disposeObjectTree(this.lastMoveMeshes[0]);
    this.disposeObjectTree(this.lastMoveMeshes[1]);
    this.disposeObjectTree(this.premoveToRingGroup);
    this.disposeObjectTree(this.pendingConfirmRingGroup);
    this.disposeThemeMaterials(this.materials);
    this.shockwaves = [];
    this.gameOverHaloMesh = null;
    this.victoryParticles = null;
    this.toppledKing = null;
    this.annotationArrows.clear();
    this.annotationSquares.clear();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
