import { FideChessGame, indexToSquare, squareToIndex } from './engine.js';
import type { CastlingRookFiles, LegalMove, MoveInput, MoveRecord, PromotionPiece } from './types.js';

export type AiDifficulty = 'beginner' | 'casual' | 'intermediate' | 'master';

export interface AiProfile {
  id: AiDifficulty;
  label: string;
  eloLabel: string;
  name: string;
  description: string;
  thinkDelayMs: [number, number];
}

export const AI_PROFILES: readonly AiProfile[] = [
  {
    id: 'beginner',
    label: 'Novice',
    eloLabel: '~800',
    name: 'Clara',
    description: 'Approachable beginner bot — plays natural developing moves with occasional tactical oversights.',
    thinkDelayMs: [350, 650],
  },
  {
    id: 'casual',
    label: 'Club',
    eloLabel: '~1200',
    name: 'Arthur',
    description: 'Solid club competitor — watches immediate captures and basics with realistic human inaccuracies.',
    thinkDelayMs: [400, 750],
  },
  {
    id: 'intermediate',
    label: 'Candidate',
    eloLabel: '~1600',
    name: 'Elena',
    description: 'Sharp tactical player — calculates combinations, forks, and clean endgames with quiescence.',
    thinkDelayMs: [450, 820],
  },
  {
    id: 'master',
    label: 'Grandmaster',
    eloLabel: '~2000+',
    name: 'Viktor',
    description: 'Deep iterative calculation — classical repertoire, tactical precision, and clinical endgame technique.',
    thinkDelayMs: [500, 900],
  },
] as const;

export function getAiProfile(id: AiDifficulty): AiProfile {
  const found = AI_PROFILES.find((p) => p.id === id);
  return found ?? AI_PROFILES[2];
}

export interface AiMoveResult {
  /** 100% FIDE-legal move verified against FideChessGame */
  move: MoveInput;
  /** Evaluation in centipawns from the side-to-move's perspective (mate scores near +/-30000) */
  scoreCp: number;
  /** Completed search depth in plies (0 when played from opening book) */
  depth: number;
  /** Total search nodes evaluated */
  nodes: number;
}

// ---------------------------------------------------------------------------
// Internal FastBoard Representation (0..63 matching engine.ts: rank*8 + file)
// ---------------------------------------------------------------------------

const WHITE = 0;
const BLACK = 1;

const EMPTY = 0;
const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;

const WP = (WHITE << 3) | PAWN;   // 1
const WN = (WHITE << 3) | KNIGHT; // 2
const WB = (WHITE << 3) | BISHOP; // 3
const WR = (WHITE << 3) | ROOK;   // 4
const WQ = (WHITE << 3) | QUEEN;  // 5
const WK = (WHITE << 3) | KING;   // 6

const BP = (BLACK << 3) | PAWN;   // 9
const BN = (BLACK << 3) | KNIGHT; // 10
const BB = (BLACK << 3) | BISHOP; // 11
const BR = (BLACK << 3) | ROOK;   // 12
const BQ = (BLACK << 3) | QUEEN;  // 13
const BK = (BLACK << 3) | KING;   // 14

// Move flags (3 bits)
const FLAG_NORMAL = 0;
const FLAG_DOUBLE_PUSH = 1;
const FLAG_EP = 2;
const FLAG_CASTLE_K = 3;
const FLAG_CASTLE_Q = 4;

// Castling bitmask
const CASTLE_WK = 1;
const CASTLE_WQ = 2;
const CASTLE_BK = 4;
const CASTLE_BQ = 8;

const MAX_PLY = 64;
const MAX_GAME_PLY = 1024;
const INF = 32000;
const MATE_SCORE = 30000;
const MATE_BOUND = 29000;

function encodeMove(
  from: number,
  to: number,
  promo: number,
  flag: number,
  capturedType: number,
  movedType: number
): number {
  return (
    from |
    (to << 6) |
    (promo << 12) |
    (flag << 15) |
    (capturedType << 18) |
    (movedType << 21)
  );
}

function moveFrom(m: number): number {
  return m & 63;
}
function moveTo(m: number): number {
  return (m >>> 6) & 63;
}
function movePromo(m: number): number {
  return (m >>> 12) & 7;
}
function moveFlag(m: number): number {
  return (m >>> 15) & 7;
}
function moveCaptured(m: number): number {
  return (m >>> 18) & 7;
}
function moveMoved(m: number): number {
  return (m >>> 21) & 7;
}

function promoTypeToChar(promo: number): PromotionPiece | undefined {
  if (promo === QUEEN) return 'q';
  if (promo === ROOK) return 'r';
  if (promo === BISHOP) return 'b';
  if (promo === KNIGHT) return 'n';
  return undefined;
}

function charToPromoType(ch?: PromotionPiece): number {
  if (ch === 'q') return QUEEN;
  if (ch === 'r') return ROOK;
  if (ch === 'b') return BISHOP;
  if (ch === 'n') return KNIGHT;
  return 0;
}

// Castling mask table: bitwise-AND with from and to on every move
const CASTLING_MASK = new Uint8Array(64).fill(15);
CASTLING_MASK[0] = 15 & ~CASTLE_WQ;
CASTLING_MASK[4] = 15 & ~(CASTLE_WK | CASTLE_WQ);
CASTLING_MASK[7] = 15 & ~CASTLE_WK;
CASTLING_MASK[56] = 15 & ~CASTLE_BQ;
CASTLING_MASK[60] = 15 & ~(CASTLE_BK | CASTLE_BQ);
CASTLING_MASK[63] = 15 & ~CASTLE_BK;

// Precomputed knight & king attack tables
const KNIGHT_ATTACKS: Uint8Array[] = new Array(64);
const KING_ATTACKS: Uint8Array[] = new Array(64);

// Precomputed ray distances for 8 directions:
// 0:SW(-9), 1:SE(-7), 2:NW(+7), 3:NE(+9), 4:S(-8), 5:N(+8), 6:W(-1), 7:E(+1)
const RAY_DELTAS = new Int8Array([-9, -7, 7, 9, -8, 8, -1, 1]);
const RAY_DIST = new Uint8Array(64 * 8);

// Center Manhattan distance (for endgame mop-up: 0 in center d4/e4/d5/e5, 6 in corners)
const CENTER_DIST = new Uint8Array(64);

(function initAttackTables() {
  const knightDeltas = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  const kingDeltas = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1],           [0, 1],
    [1, -1],  [1, 0],  [1, 1],
  ];
  const rayDirs = [
    [-1, -1], [-1, 1], [1, -1], [1, 1],
    [-1, 0],  [1, 0],  [0, -1], [0, 1],
  ];

  for (let sq = 0; sq < 64; sq++) {
    const r = sq >> 3;
    const f = sq & 7;

    const kList: number[] = [];
    for (const [dr, df] of knightDeltas) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
        kList.push((nr << 3) | nf);
      }
    }
    KNIGHT_ATTACKS[sq] = new Uint8Array(kList);

    const kingList: number[] = [];
    for (const [dr, df] of kingDeltas) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
        kingList.push((nr << 3) | nf);
      }
    }
    KING_ATTACKS[sq] = new Uint8Array(kingList);

    for (let d = 0; d < 8; d++) {
      const [dr, df] = rayDirs[d];
      let steps = 0;
      let nr = r + dr;
      let nf = f + df;
      while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
        steps++;
        nr += dr;
        nf += df;
      }
      RAY_DIST[(sq << 3) | d] = steps;
    }

    const dfCenter = f < 4 ? 3 - f : f - 4;
    const drCenter = r < 4 ? 3 - r : r - 4;
    CENTER_DIST[sq] = dfCenter + drCenter;
  }
})();

// ---------------------------------------------------------------------------
// Deterministic 64-bit Zobrist Hashing (split hi/lo uint32 for V8 speed)
// ---------------------------------------------------------------------------

const ZOBRIST_PIECE_HI = new Uint32Array(16 * 64);
const ZOBRIST_PIECE_LO = new Uint32Array(16 * 64);
const ZOBRIST_CASTLE_HI = new Uint32Array(16);
const ZOBRIST_CASTLE_LO = new Uint32Array(16);
const ZOBRIST_EP_HI = new Uint32Array(9); // 0..7 files, 8 = none
const ZOBRIST_EP_LO = new Uint32Array(9);
let ZOBRIST_SIDE_HI = 0;
let ZOBRIST_SIDE_LO = 0;

(function initZobrist() {
  let s = 0x9e3779b9;
  const nextU32 = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };

  for (let i = 0; i < 16 * 64; i++) {
    ZOBRIST_PIECE_HI[i] = nextU32();
    ZOBRIST_PIECE_LO[i] = nextU32();
  }
  for (let i = 0; i < 16; i++) {
    ZOBRIST_CASTLE_HI[i] = nextU32();
    ZOBRIST_CASTLE_LO[i] = nextU32();
  }
  for (let i = 0; i < 8; i++) {
    ZOBRIST_EP_HI[i] = nextU32();
    ZOBRIST_EP_LO[i] = nextU32();
  }
  // Index 8 = no EP (0 so XORing is a no-op)
  ZOBRIST_EP_HI[8] = 0;
  ZOBRIST_EP_LO[8] = 0;
  ZOBRIST_SIDE_HI = nextU32();
  ZOBRIST_SIDE_LO = nextU32();
})();

// ---------------------------------------------------------------------------
// Tapered Evaluation Tables (Classical PeSTO-inspired MG & EG)
// Written visually from rank 8 (top) to rank 1 (bottom).
// White piece on `sq` indexes `sq ^ 56`; Black piece on `sq` indexes `sq`.
// ---------------------------------------------------------------------------

const MG_VALUE = new Int16Array([0, 100, 320, 335, 500, 920, 0]);
const EG_VALUE = new Int16Array([0, 110, 310, 335, 525, 960, 0]);
const PHASE_WEIGHT = new Uint8Array([0, 0, 1, 1, 2, 4, 0]);
const MVV_VALUE = new Int16Array([0, 100, 320, 335, 500, 920, 10000]);

const PST_PAWN_MG = new Int16Array([
    0,   0,   0,   0,   0,   0,   0,   0,
   85,  95,  80,  85,  85,  80,  95,  85,
   28,  32,  40,  46,  46,  40,  32,  28,
   10,  14,  18,  28,  28,  18,  14,  10,
    2,   5,  10,  22,  22,  10,   5,   2,
    4,   0,  -4,   4,   6,  -4,   0,   4,
    6,  10,   8, -16, -16,   8,  10,   6,
    0,   0,   0,   0,   0,   0,   0,   0,
]);

const PST_PAWN_EG = new Int16Array([
    0,   0,   0,   0,   0,   0,   0,   0,
  140, 140, 135, 130, 130, 135, 140, 140,
   80,  80,  75,  70,  70,  75,  80,  80,
   42,  42,  38,  34,  34,  38,  42,  42,
   18,  16,  12,  10,  10,  12,  16,  18,
    4,   2,   0,   0,   0,   0,   2,   4,
    0,   0,   0,   0,   0,   0,   0,   0,
    0,   0,   0,   0,   0,   0,   0,   0,
]);

const PST_KNIGHT_MG = new Int16Array([
  -50, -35, -25, -25, -25, -25, -35, -50,
  -35, -15,   5,  12,  12,   5, -15, -35,
  -25,  10,  20,  26,  26,  20,  10, -25,
  -20,   8,  20,  28,  28,  20,   8, -20,
  -20,   6,  16,  22,  22,  16,   6, -20,
  -25,   4,  14,  16,  16,  14,   4, -25,
  -35, -15,   0,   4,   4,   0, -15, -35,
  -50, -35, -25, -20, -20, -25, -35, -50,
]);

const PST_KNIGHT_EG = new Int16Array([
  -45, -30, -20, -15, -15, -20, -30, -45,
  -30, -12,  -4,   2,   2,  -4, -12, -30,
  -20,  -4,  12,  18,  18,  12,  -4, -20,
  -15,   2,  18,  24,  24,  18,   2, -15,
  -15,   2,  18,  24,  24,  18,   2, -15,
  -20,  -4,  12,  18,  18,  12,  -4, -20,
  -30, -12,  -4,   2,   2,  -4, -12, -30,
  -45, -30, -20, -15, -15, -20, -30, -45,
]);

const PST_BISHOP_MG = new Int16Array([
  -20, -12, -12, -10, -10, -12, -12, -20,
  -10,   4,   0,   4,   4,   0,   4, -10,
  -10,   6,  14,  16,  16,  14,   6, -10,
  -10,  10,  14,  20,  20,  14,  10, -10,
   -8,   8,  14,  18,  18,  14,   8,  -8,
   -8,  12,  14,  14,  14,  14,  12,  -8,
  -10,  12,   8,   6,   6,   8,  12, -10,
  -20, -12, -12, -10, -10, -12, -12, -20,
]);

const PST_BISHOP_EG = new Int16Array([
  -16, -10,  -8,  -6,  -6,  -8, -10, -16,
  -10,  -2,   4,   6,   6,   4,  -2, -10,
   -8,   4,  10,  12,  12,  10,   4,  -8,
   -6,   6,  12,  16,  16,  12,   6,  -6,
   -6,   6,  12,  16,  16,  12,   6,  -6,
   -8,   4,  10,  12,  12,  10,   4,  -8,
  -10,  -2,   4,   6,   6,   4,  -2, -10,
  -16, -10,  -8,  -6,  -6,  -8, -10, -16,
]);

const PST_ROOK_MG = new Int16Array([
    6,   8,  10,  12,  12,  10,   8,   6,
   16,  20,  22,  24,  24,  22,  20,  16,
   -4,   0,   4,   6,   6,   4,   0,  -4,
   -6,  -2,   2,   4,   4,   2,  -2,  -6,
   -6,  -2,   0,   4,   4,   0,  -2,  -6,
   -6,  -2,   0,   2,   2,   0,  -2,  -6,
   -6,  -4,   0,   2,   2,   0,  -4,  -6,
   -4,  -2,   4,  12,  12,   6,  -2,  -4,
]);

const PST_ROOK_EG = new Int16Array([
   10,  12,  12,  14,  14,  12,  12,  10,
   12,  14,  16,  16,  16,  16,  14,  12,
    4,   6,   8,   8,   8,   8,   6,   4,
    2,   4,   6,   6,   6,   6,   4,   2,
    0,   2,   4,   4,   4,   4,   2,   0,
   -4,  -2,   0,   0,   0,   0,  -2,  -4,
   -6,  -4,  -2,  -2,  -2,  -2,  -4,  -6,
   -8,  -6,  -4,  -2,  -2,  -4,  -6,  -8,
]);

const PST_QUEEN_MG = new Int16Array([
  -18, -10,  -8,  -4,  -4,  -8, -10, -18,
  -10,   0,   4,   6,   6,   4,   0, -10,
   -8,   4,   8,  10,  10,   8,   4,  -8,
   -4,   4,   8,  10,  10,   8,   4,  -4,
   -4,   4,   8,  10,  10,   8,   4,  -4,
   -8,   4,   8,   8,   8,   8,   4,  -8,
  -10,   0,   4,   4,   4,   4,   0, -10,
  -18, -10,  -8,  -4,  -4,  -8, -10, -18,
]);

const PST_QUEEN_EG = new Int16Array([
  -24, -14, -10,  -8,  -8, -10, -14, -24,
  -14,  -4,   2,   4,   4,   2,  -4, -14,
  -10,   2,  10,  14,  14,  10,   2, -10,
   -8,   4,  14,  18,  18,  14,   4,  -8,
   -8,   4,  14,  18,  18,  14,   4,  -8,
  -10,   2,  10,  14,  14,  10,   2, -10,
  -14,  -4,   2,   4,   4,   2,  -4, -14,
  -24, -14, -10,  -8,  -8, -10, -14, -24,
]);

const PST_KING_MG = new Int16Array([
  -40, -45, -45, -50, -50, -45, -45, -40,
  -35, -40, -40, -45, -45, -40, -40, -35,
  -30, -35, -35, -40, -40, -35, -35, -30,
  -25, -30, -30, -35, -35, -30, -30, -25,
  -18, -24, -25, -30, -30, -25, -24, -18,
  -12, -16, -18, -22, -22, -18, -16, -12,
   10,  14,   2,  -8,  -8,   2,  14,  10,
   18,  28,  16,  -4,   0,   6,  30,  20,
]);

const PST_KING_EG = new Int16Array([
  -38, -24, -18, -14, -14, -18, -24, -38,
  -24,  -8,   4,  10,  10,   4,  -8, -24,
  -18,   4,  18,  24,  24,  18,   4, -18,
  -14,  10,  24,  32,  32,  24,  10, -14,
  -14,  10,  24,  32,  32,  24,  10, -14,
  -18,   4,  16,  22,  22,  16,   4, -18,
  -24,  -8,   2,   8,   8,   2,  -8, -24,
  -38, -24, -18, -14, -14, -18, -24, -38,
]);

const PST_MG: readonly (Int16Array | null)[] = [
  null,
  PST_PAWN_MG,
  PST_KNIGHT_MG,
  PST_BISHOP_MG,
  PST_ROOK_MG,
  PST_QUEEN_MG,
  PST_KING_MG,
];

const PST_EG: readonly (Int16Array | null)[] = [
  null,
  PST_PAWN_EG,
  PST_KNIGHT_EG,
  PST_BISHOP_EG,
  PST_ROOK_EG,
  PST_QUEEN_EG,
  PST_KING_EG,
];

const PASSED_PAWN_MG = new Int16Array([0, 6, 10, 16, 28, 48, 80, 0]);
const PASSED_PAWN_EG = new Int16Array([0, 12, 20, 34, 58, 96, 155, 0]);

// ---------------------------------------------------------------------------
// FastBoard Class
// ---------------------------------------------------------------------------

class FastBoard {
  public readonly board = new Int8Array(64);
  public readonly kingSq = new Int8Array(2);
  public side = WHITE;
  public castling = 0;
  public epSq = -1;
  public halfmoveClock = 0;
  public hashHi = 0;
  public hashLo = 0;

  // Chess960 castling support (standard chess uses default [7, 0, 63, 56] & fast path)
  public isChess960 = false;
  // Indexed: 0 = wK, 1 = wQ, 2 = bK, 3 = bQ (-1 when unavailable)
  public readonly castleRookSq = new Int8Array([7, 0, 63, 56]);
  public readonly castleMask = new Uint8Array(CASTLING_MASK);

  // Undo stacks for search (indexed by search ply 0..MAX_PLY-1)
  private readonly undoCastling = new Uint8Array(MAX_PLY);
  private readonly undoEp = new Int8Array(MAX_PLY);
  private readonly undoHalfmove = new Uint16Array(MAX_PLY);
  private readonly undoCaptured = new Int8Array(MAX_PLY);
  private readonly undoHashHi = new Uint32Array(MAX_PLY);
  private readonly undoHashLo = new Uint32Array(MAX_PLY);

  // Full game + search Zobrist history for repetition detection
  public readonly histHi = new Uint32Array(MAX_GAME_PLY);
  public readonly histLo = new Uint32Array(MAX_GAME_PLY);
  public histLen = 0;

  // Scratch arrays for evaluation (zero allocation during eval)
  private readonly wFilePawns = new Uint8Array(8);
  private readonly bFilePawns = new Uint8Array(8);
  private readonly wMinRank = new Uint8Array(8);
  private readonly bMaxRank = new Uint8Array(8);

  public loadFen(fen: string, explicitRookFiles?: CastlingRookFiles): void {
    this.board.fill(EMPTY);
    this.kingSq[0] = -1;
    this.kingSq[1] = -1;

    const parts = fen.trim().split(/\s+/);
    const placement = parts[0] ?? '';
    const turnStr = parts[1] ?? 'w';
    const castleStr = parts[2] ?? '-';
    const epStr = parts[3] ?? '-';
    const halfStr = parts[4] ?? '0';

    const ranks = placement.split('/');
    for (let fenRank = 0; fenRank < 8; fenRank++) {
      const r = 7 - fenRank;
      let f = 0;
      const row = ranks[fenRank] ?? '';
      for (let i = 0; i < row.length; i++) {
        const ch = row[i];
        if (ch >= '1' && ch <= '8') {
          f += ch.charCodeAt(0) - 48;
        } else {
          const sq = (r << 3) | f;
          const p = fenCharToFastPiece(ch);
          this.board[sq] = p;
          if (p === WK) this.kingSq[WHITE] = sq;
          else if (p === BK) this.kingSq[BLACK] = sq;
          f++;
        }
      }
    }

    this.side = turnStr === 'b' ? BLACK : WHITE;
    this.castling = 0;
    this.castleRookSq[0] = -1;
    this.castleRookSq[1] = -1;
    this.castleRookSq[2] = -1;
    this.castleRookSq[3] = -1;

    const wk = this.kingSq[WHITE];
    const bk = this.kingSq[BLACK];
    const wOnRank1 = wk >= 0 && wk < 8;
    const bOnRank8 = bk >= 56 && bk < 64;
    let usedShredder = false;

    const findOutermostRook = (rankBase: number, rookPiece: number, kingSq: number, dir: 1 | -1): number => {
      if (dir === 1) {
        for (let sq = rankBase + 7; sq > kingSq; sq--) {
          if (this.board[sq] === rookPiece) return sq;
        }
      } else {
        for (let sq = rankBase; sq < kingSq; sq++) {
          if (this.board[sq] === rookPiece) return sq;
        }
      }
      return -1;
    };

    if (castleStr !== '-') {
      if (castleStr.includes('K')) {
        this.castling |= CASTLE_WK;
        this.castleRookSq[0] = wOnRank1 ? findOutermostRook(0, WR, wk, 1) : -1;
      }
      if (castleStr.includes('Q')) {
        this.castling |= CASTLE_WQ;
        this.castleRookSq[1] = wOnRank1 ? findOutermostRook(0, WR, wk, -1) : -1;
      }
      if (castleStr.includes('k')) {
        this.castling |= CASTLE_BK;
        this.castleRookSq[2] = bOnRank8 ? findOutermostRook(56, BR, bk, 1) : -1;
      }
      if (castleStr.includes('q')) {
        this.castling |= CASTLE_BQ;
        this.castleRookSq[3] = bOnRank8 ? findOutermostRook(56, BR, bk, -1) : -1;
      }

      for (let i = 0; i < castleStr.length; i++) {
        const ch = castleStr[i];
        if (ch >= 'A' && ch <= 'H') {
          usedShredder = true;
          const rSq = ch.charCodeAt(0) - 65;
          if (wOnRank1) {
            if (rSq > wk) {
              this.castling |= CASTLE_WK;
              this.castleRookSq[0] = rSq;
            } else if (rSq < wk) {
              this.castling |= CASTLE_WQ;
              this.castleRookSq[1] = rSq;
            }
          }
        } else if (ch >= 'a' && ch <= 'h') {
          usedShredder = true;
          const rSq = 56 + (ch.charCodeAt(0) - 97);
          if (bOnRank8) {
            if (rSq > bk) {
              this.castling |= CASTLE_BK;
              this.castleRookSq[2] = rSq;
            } else if (rSq < bk) {
              this.castling |= CASTLE_BQ;
              this.castleRookSq[3] = rSq;
            }
          }
        }
      }
    }

    if (explicitRookFiles) {
      if ((this.castling & CASTLE_WK) !== 0 && explicitRookFiles.wK !== null) {
        this.castleRookSq[0] = explicitRookFiles.wK;
      }
      if ((this.castling & CASTLE_WQ) !== 0 && explicitRookFiles.wQ !== null) {
        this.castleRookSq[1] = explicitRookFiles.wQ;
      }
      if ((this.castling & CASTLE_BK) !== 0 && explicitRookFiles.bK !== null) {
        this.castleRookSq[2] = 56 + explicitRookFiles.bK;
      }
      if ((this.castling & CASTLE_BQ) !== 0 && explicitRookFiles.bQ !== null) {
        this.castleRookSq[3] = 56 + explicitRookFiles.bQ;
      }
    }

    this.isChess960 =
      usedShredder ||
      ((this.castling & CASTLE_WK) !== 0 && this.castleRookSq[0] >= 0 && (wk !== 4 || this.castleRookSq[0] !== 7)) ||
      ((this.castling & CASTLE_WQ) !== 0 && this.castleRookSq[1] >= 0 && (wk !== 4 || this.castleRookSq[1] !== 0)) ||
      ((this.castling & CASTLE_BK) !== 0 && this.castleRookSq[2] >= 0 && (bk !== 60 || this.castleRookSq[2] !== 63)) ||
      ((this.castling & CASTLE_BQ) !== 0 && this.castleRookSq[3] >= 0 && (bk !== 60 || this.castleRookSq[3] !== 56));

    if (!this.isChess960) {
      this.castleMask.set(CASTLING_MASK);
      this.castleRookSq[0] = 7;
      this.castleRookSq[1] = 0;
      this.castleRookSq[2] = 63;
      this.castleRookSq[3] = 56;
    } else {
      this.castleMask.fill(15);
      if (wOnRank1) this.castleMask[wk] &= ~(CASTLE_WK | CASTLE_WQ);
      if (this.castleRookSq[0] >= 0) this.castleMask[this.castleRookSq[0]] &= ~CASTLE_WK;
      if (this.castleRookSq[1] >= 0) this.castleMask[this.castleRookSq[1]] &= ~CASTLE_WQ;
      if (bOnRank8) this.castleMask[bk] &= ~(CASTLE_BK | CASTLE_BQ);
      if (this.castleRookSq[2] >= 0) this.castleMask[this.castleRookSq[2]] &= ~CASTLE_BK;
      if (this.castleRookSq[3] >= 0) this.castleMask[this.castleRookSq[3]] &= ~CASTLE_BQ;
    }

    this.epSq = epStr === '-' ? -1 : squareToIndex(epStr);
    this.halfmoveClock = Math.max(0, Number.parseInt(halfStr, 10) || 0);

    this.recomputeHash();
    this.histLen = 0;
    this.pushHistory();
  }

  private epHashIndex(): number {
    if (this.epSq < 0) return 8;
    // Only include EP file in Zobrist hash if an enemy pawn sits adjacent to capture it
    // (mirrors FIDE 9.2.2 position identity closely while staying O(1))
    const f = this.epSq & 7;
    const pawnRank = this.side === WHITE ? 4 : 3;
    const moverPawn = (this.side << 3) | PAWN;
    const leftSq = (pawnRank << 3) | (f - 1);
    const rightSq = (pawnRank << 3) | (f + 1);
    if ((f > 0 && this.board[leftSq] === moverPawn) || (f < 7 && this.board[rightSq] === moverPawn)) {
      return f;
    }
    return 8;
  }

  public recomputeHash(): void {
    let hi = 0;
    let lo = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = this.board[sq];
      if (p !== EMPTY) {
        const idx = (p << 6) | sq;
        hi = (hi ^ ZOBRIST_PIECE_HI[idx]) >>> 0;
        lo = (lo ^ ZOBRIST_PIECE_LO[idx]) >>> 0;
      }
    }
    hi = (hi ^ ZOBRIST_CASTLE_HI[this.castling]) >>> 0;
    lo = (lo ^ ZOBRIST_CASTLE_LO[this.castling]) >>> 0;

    const epIdx = this.epHashIndex();
    hi = (hi ^ ZOBRIST_EP_HI[epIdx]) >>> 0;
    lo = (lo ^ ZOBRIST_EP_LO[epIdx]) >>> 0;

    if (this.side === BLACK) {
      hi = (hi ^ ZOBRIST_SIDE_HI) >>> 0;
      lo = (lo ^ ZOBRIST_SIDE_LO) >>> 0;
    }

    this.hashHi = hi;
    this.hashLo = lo;
  }

  public pushHistory(): void {
    if (this.histLen < MAX_GAME_PLY) {
      this.histHi[this.histLen] = this.hashHi;
      this.histLo[this.histLen] = this.hashLo;
    }
    this.histLen++;
  }

  public popHistory(): void {
    this.histLen--;
  }

  public isRepetition(): boolean {
    const curIdx = this.histLen - 1;
    if (curIdx < 4) return false;
    const minIdx = Math.max(0, curIdx - this.halfmoveClock);
    const hi = this.hashHi;
    const lo = this.hashLo;
    for (let i = curIdx - 2; i >= minIdx; i -= 2) {
      if (i < MAX_GAME_PLY && this.histHi[i] === hi && this.histLo[i] === lo) {
        return true;
      }
    }
    return false;
  }

  public isSquareAttacked(sq: number, byColor: number): boolean {
    const board = this.board;
    const r = sq >> 3;
    const f = sq & 7;

    // 1. Pawn attacks
    if (byColor === WHITE) {
      if (r > 0) {
        if (f > 0 && board[sq - 9] === WP) return true;
        if (f < 7 && board[sq - 7] === WP) return true;
      }
    } else {
      if (r < 7) {
        if (f > 0 && board[sq + 7] === BP) return true;
        if (f < 7 && board[sq + 9] === BP) return true;
      }
    }

    // 2. Knight attacks
    const enemyKnight = (byColor << 3) | KNIGHT;
    const kTargets = KNIGHT_ATTACKS[sq];
    for (let i = 0; i < kTargets.length; i++) {
      if (board[kTargets[i]] === enemyKnight) return true;
    }

    // 3. King attacks
    const enemyKing = (byColor << 3) | KING;
    const kingTargets = KING_ATTACKS[sq];
    for (let i = 0; i < kingTargets.length; i++) {
      if (board[kingTargets[i]] === enemyKing) return true;
    }

    // 4. Diagonal rays (Bishop / Queen)
    const enemyBishop = (byColor << 3) | BISHOP;
    const enemyQueen = (byColor << 3) | QUEEN;
    const base = sq << 3;
    for (let d = 0; d < 4; d++) {
      const dist = RAY_DIST[base | d];
      const delta = RAY_DELTAS[d];
      let target = sq;
      for (let step = 0; step < dist; step++) {
        target += delta;
        const p = board[target];
        if (p !== EMPTY) {
          if (p === enemyBishop || p === enemyQueen) return true;
          break;
        }
      }
    }

    // 5. Orthogonal rays (Rook / Queen)
    const enemyRook = (byColor << 3) | ROOK;
    for (let d = 4; d < 8; d++) {
      const dist = RAY_DIST[base | d];
      const delta = RAY_DELTAS[d];
      let target = sq;
      for (let step = 0; step < dist; step++) {
        target += delta;
        const p = board[target];
        if (p !== EMPTY) {
          if (p === enemyRook || p === enemyQueen) return true;
          break;
        }
      }
    }

    return false;
  }

  public isInCheck(color: number = this.side): boolean {
    const kSq = this.kingSq[color];
    if (kSq < 0) return false;
    return this.isSquareAttacked(kSq, color ^ 1);
  }

  public hasNonPawnMaterial(color: number): boolean {
    const board = this.board;
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (p !== EMPTY && ((p >> 3) & 1) === color) {
        const pt = p & 7;
        if (pt >= KNIGHT && pt <= QUEEN) return true;
      }
    }
    return false;
  }

  public isInsufficientMaterial(): boolean {
    let wMinors = 0;
    let bMinors = 0;
    let lightBishops = 0;
    let darkBishops = 0;
    let knights = 0;

    const board = this.board;
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (p === EMPTY) continue;
      const pt = p & 7;
      if (pt === PAWN || pt === ROOK || pt === QUEEN) return false;
      if (pt === KING) continue;
      const c = (p >> 3) & 1;
      if (c === WHITE) wMinors++;
      else bMinors++;
      if (pt === KNIGHT) {
        knights++;
      } else {
        if ((((sq >> 3) + (sq & 7)) & 1) === 1) lightBishops++;
        else darkBishops++;
      }
    }

    // K vs K
    if (wMinors === 0 && bMinors === 0) return true;
    // K+N vs K
    if (knights === 1 && lightBishops === 0 && darkBishops === 0) return true;
    // Only bishops, all on the same square color
    if (knights === 0 && (lightBishops === 0 || darkBishops === 0)) return true;

    return false;
  }

  public generatePseudoMoves(buf: Int32Array, capturesOnly = false): number {
    let count = 0;
    const board = this.board;
    const side = this.side;
    const enemy = side ^ 1;

    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (p === EMPTY || ((p >> 3) & 1) !== side) continue;
      const pt = p & 7;
      const r = sq >> 3;
      const f = sq & 7;

      if (pt === PAWN) {
        if (side === WHITE) {
          const promoRank = r === 6;
          // Push
          const one = sq + 8;
          if (board[one] === EMPTY) {
            if (promoRank) {
              buf[count++] = encodeMove(sq, one, QUEEN, FLAG_NORMAL, 0, PAWN);
              if (!capturesOnly) {
                buf[count++] = encodeMove(sq, one, ROOK, FLAG_NORMAL, 0, PAWN);
                buf[count++] = encodeMove(sq, one, BISHOP, FLAG_NORMAL, 0, PAWN);
                buf[count++] = encodeMove(sq, one, KNIGHT, FLAG_NORMAL, 0, PAWN);
              }
            } else if (!capturesOnly) {
              buf[count++] = encodeMove(sq, one, 0, FLAG_NORMAL, 0, PAWN);
              if (r === 1 && board[sq + 16] === EMPTY) {
                buf[count++] = encodeMove(sq, sq + 16, 0, FLAG_DOUBLE_PUSH, 0, PAWN);
              }
            }
          }
          // Left capture (sq + 7)
          if (f > 0) {
            const cap = sq + 7;
            const tp = board[cap];
            if (tp !== EMPTY && ((tp >> 3) & 1) === BLACK) {
              const capType = tp & 7;
              if (promoRank) {
                buf[count++] = encodeMove(sq, cap, QUEEN, FLAG_NORMAL, capType, PAWN);
                if (!capturesOnly) {
                  buf[count++] = encodeMove(sq, cap, ROOK, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, BISHOP, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, KNIGHT, FLAG_NORMAL, capType, PAWN);
                }
              } else {
                buf[count++] = encodeMove(sq, cap, 0, FLAG_NORMAL, capType, PAWN);
              }
            } else if (cap === this.epSq) {
              buf[count++] = encodeMove(sq, cap, 0, FLAG_EP, PAWN, PAWN);
            }
          }
          // Right capture (sq + 9)
          if (f < 7) {
            const cap = sq + 9;
            const tp = board[cap];
            if (tp !== EMPTY && ((tp >> 3) & 1) === BLACK) {
              const capType = tp & 7;
              if (promoRank) {
                buf[count++] = encodeMove(sq, cap, QUEEN, FLAG_NORMAL, capType, PAWN);
                if (!capturesOnly) {
                  buf[count++] = encodeMove(sq, cap, ROOK, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, BISHOP, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, KNIGHT, FLAG_NORMAL, capType, PAWN);
                }
              } else {
                buf[count++] = encodeMove(sq, cap, 0, FLAG_NORMAL, capType, PAWN);
              }
            } else if (cap === this.epSq) {
              buf[count++] = encodeMove(sq, cap, 0, FLAG_EP, PAWN, PAWN);
            }
          }
        } else {
          // Black pawn
          const promoRank = r === 1;
          const one = sq - 8;
          if (board[one] === EMPTY) {
            if (promoRank) {
              buf[count++] = encodeMove(sq, one, QUEEN, FLAG_NORMAL, 0, PAWN);
              if (!capturesOnly) {
                buf[count++] = encodeMove(sq, one, ROOK, FLAG_NORMAL, 0, PAWN);
                buf[count++] = encodeMove(sq, one, BISHOP, FLAG_NORMAL, 0, PAWN);
                buf[count++] = encodeMove(sq, one, KNIGHT, FLAG_NORMAL, 0, PAWN);
              }
            } else if (!capturesOnly) {
              buf[count++] = encodeMove(sq, one, 0, FLAG_NORMAL, 0, PAWN);
              if (r === 6 && board[sq - 16] === EMPTY) {
                buf[count++] = encodeMove(sq, sq - 16, 0, FLAG_DOUBLE_PUSH, 0, PAWN);
              }
            }
          }
          // Left capture (sq - 9)
          if (f > 0) {
            const cap = sq - 9;
            const tp = board[cap];
            if (tp !== EMPTY && ((tp >> 3) & 1) === WHITE) {
              const capType = tp & 7;
              if (promoRank) {
                buf[count++] = encodeMove(sq, cap, QUEEN, FLAG_NORMAL, capType, PAWN);
                if (!capturesOnly) {
                  buf[count++] = encodeMove(sq, cap, ROOK, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, BISHOP, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, KNIGHT, FLAG_NORMAL, capType, PAWN);
                }
              } else {
                buf[count++] = encodeMove(sq, cap, 0, FLAG_NORMAL, capType, PAWN);
              }
            } else if (cap === this.epSq) {
              buf[count++] = encodeMove(sq, cap, 0, FLAG_EP, PAWN, PAWN);
            }
          }
          // Right capture (sq - 7)
          if (f < 7) {
            const cap = sq - 7;
            const tp = board[cap];
            if (tp !== EMPTY && ((tp >> 3) & 1) === WHITE) {
              const capType = tp & 7;
              if (promoRank) {
                buf[count++] = encodeMove(sq, cap, QUEEN, FLAG_NORMAL, capType, PAWN);
                if (!capturesOnly) {
                  buf[count++] = encodeMove(sq, cap, ROOK, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, BISHOP, FLAG_NORMAL, capType, PAWN);
                  buf[count++] = encodeMove(sq, cap, KNIGHT, FLAG_NORMAL, capType, PAWN);
                }
              } else {
                buf[count++] = encodeMove(sq, cap, 0, FLAG_NORMAL, capType, PAWN);
              }
            } else if (cap === this.epSq) {
              buf[count++] = encodeMove(sq, cap, 0, FLAG_EP, PAWN, PAWN);
            }
          }
        }
      } else if (pt === KNIGHT) {
        const targets = KNIGHT_ATTACKS[sq];
        for (let i = 0; i < targets.length; i++) {
          const to = targets[i];
          const tp = board[to];
          if (tp === EMPTY) {
            if (!capturesOnly) {
              buf[count++] = encodeMove(sq, to, 0, FLAG_NORMAL, 0, KNIGHT);
            }
          } else if (((tp >> 3) & 1) === enemy) {
            buf[count++] = encodeMove(sq, to, 0, FLAG_NORMAL, tp & 7, KNIGHT);
          }
        }
      } else if (pt === BISHOP || pt === ROOK || pt === QUEEN) {
        const startDir = pt === ROOK ? 4 : 0;
        const endDir = pt === BISHOP ? 4 : 8;
        const base = sq << 3;
        for (let d = startDir; d < endDir; d++) {
          const dist = RAY_DIST[base | d];
          const delta = RAY_DELTAS[d];
          let to = sq;
          for (let step = 0; step < dist; step++) {
            to += delta;
            const tp = board[to];
            if (tp === EMPTY) {
              if (!capturesOnly) {
                buf[count++] = encodeMove(sq, to, 0, FLAG_NORMAL, 0, pt);
              }
            } else {
              if (((tp >> 3) & 1) === enemy) {
                buf[count++] = encodeMove(sq, to, 0, FLAG_NORMAL, tp & 7, pt);
              }
              break;
            }
          }
        }
      } else if (pt === KING) {
        const targets = KING_ATTACKS[sq];
        for (let i = 0; i < targets.length; i++) {
          const to = targets[i];
          const tp = board[to];
          if (tp === EMPTY) {
            if (!capturesOnly) {
              buf[count++] = encodeMove(sq, to, 0, FLAG_NORMAL, 0, KING);
            }
          } else if (((tp >> 3) & 1) === enemy) {
            buf[count++] = encodeMove(sq, to, 0, FLAG_NORMAL, tp & 7, KING);
          }
        }

        // Castling (only when not capturesOnly)
        if (!capturesOnly) {
          if (!this.isChess960) {
            if (side === WHITE && sq === 4 && (this.castling & (CASTLE_WK | CASTLE_WQ)) !== 0) {
              if (!this.isSquareAttacked(4, BLACK)) {
                if (
                  (this.castling & CASTLE_WK) !== 0 &&
                  board[5] === EMPTY &&
                  board[6] === EMPTY &&
                  board[7] === WR &&
                  !this.isSquareAttacked(5, BLACK) &&
                  !this.isSquareAttacked(6, BLACK)
                ) {
                  buf[count++] = encodeMove(4, 6, 0, FLAG_CASTLE_K, 0, KING);
                }
                if (
                  (this.castling & CASTLE_WQ) !== 0 &&
                  board[1] === EMPTY &&
                  board[2] === EMPTY &&
                  board[3] === EMPTY &&
                  board[0] === WR &&
                  !this.isSquareAttacked(3, BLACK) &&
                  !this.isSquareAttacked(2, BLACK)
                ) {
                  buf[count++] = encodeMove(4, 2, 0, FLAG_CASTLE_Q, 0, KING);
                }
              }
            } else if (side === BLACK && sq === 60 && (this.castling & (CASTLE_BK | CASTLE_BQ)) !== 0) {
              if (!this.isSquareAttacked(60, WHITE)) {
                if (
                  (this.castling & CASTLE_BK) !== 0 &&
                  board[61] === EMPTY &&
                  board[62] === EMPTY &&
                  board[63] === BR &&
                  !this.isSquareAttacked(61, WHITE) &&
                  !this.isSquareAttacked(62, WHITE)
                ) {
                  buf[count++] = encodeMove(60, 62, 0, FLAG_CASTLE_K, 0, KING);
                }
                if (
                  (this.castling & CASTLE_BQ) !== 0 &&
                  board[57] === EMPTY &&
                  board[58] === EMPTY &&
                  board[59] === EMPTY &&
                  board[56] === BR &&
                  !this.isSquareAttacked(59, WHITE) &&
                  !this.isSquareAttacked(58, WHITE)
                ) {
                  buf[count++] = encodeMove(60, 58, 0, FLAG_CASTLE_Q, 0, KING);
                }
              }
            }
          } else {
            const homeRank = side === WHITE ? 0 : 7;
            if (r === homeRank) {
              const rankBase = homeRank << 3;
              const ownRook = (side << 3) | ROOK;

              for (let cSide = 0; cSide < 2; cSide++) {
                const isK = cSide === 0;
                const bit = side === WHITE ? (isK ? CASTLE_WK : CASTLE_WQ) : (isK ? CASTLE_BK : CASTLE_BQ);
                if ((this.castling & bit) === 0) continue;

                const rSq = this.castleRookSq[side === WHITE ? cSide : 2 + cSide];
                if (rSq < 0 || board[rSq] !== ownRook) continue;
                if (isK ? rSq <= sq : rSq >= sq) continue;

                const kDest = rankBase + (isK ? 6 : 2);
                const rDest = rankBase + (isK ? 5 : 3);

                const minClear = Math.min(sq, kDest, rSq, rDest);
                const maxClear = Math.max(sq, kDest, rSq, rDest);
                let blocked = false;
                for (let s = minClear; s <= maxClear; s++) {
                  if (s !== sq && s !== rSq && board[s] !== EMPTY) {
                    blocked = true;
                    break;
                  }
                }
                if (blocked) continue;

                const minK = Math.min(sq, kDest);
                const maxK = Math.max(sq, kDest);
                let attacked = false;
                for (let s = minK; s <= maxK; s++) {
                  if (this.isSquareAttacked(s, enemy)) {
                    attacked = true;
                    break;
                  }
                }
                if (attacked) continue;

                buf[count++] = encodeMove(sq, kDest, 0, isK ? FLAG_CASTLE_K : FLAG_CASTLE_Q, 0, KING);
              }
            }
          }
        }
      }
    }

    return count;
  }

  /**
   * Applies move at `ply`. Returns `true` if legal (mover's king not left in check).
   * If illegal, automatically unmakes the move and returns `false`.
   */
  public makeMove(move: number, ply: number): boolean {
    const board = this.board;
    const from = moveFrom(move);
    const to = moveTo(move);
    const promo = movePromo(move);
    const flag = moveFlag(move);
    const side = this.side;
    const movingPiece = board[from];

    this.undoCastling[ply] = this.castling;
    this.undoEp[ply] = this.epSq;
    this.undoHalfmove[ply] = this.halfmoveClock;
    this.undoHashHi[ply] = this.hashHi;
    this.undoHashLo[ply] = this.hashLo;

    let hi = this.hashHi;
    let lo = this.hashLo;

    // Remove old EP and castling from hash
    const oldEpIdx = this.epHashIndex();
    hi = (hi ^ ZOBRIST_EP_HI[oldEpIdx] ^ ZOBRIST_CASTLE_HI[this.castling]) >>> 0;
    lo = (lo ^ ZOBRIST_EP_LO[oldEpIdx] ^ ZOBRIST_CASTLE_LO[this.castling]) >>> 0;

    if (flag === FLAG_CASTLE_K || flag === FLAG_CASTLE_Q) {
      this.undoCaptured[ply] = EMPTY;
      const isK = flag === FLAG_CASTLE_K;
      const rFrom = this.castleRookSq[side === WHITE ? (isK ? 0 : 1) : (isK ? 2 : 3)];
      const rTo = (side === WHITE ? 0 : 56) + (isK ? 5 : 3);
      const rook = (side << 3) | ROOK;

      // Clear both start squares first so Chess960 swaps & stationary king/rook work cleanly
      board[from] = EMPTY;
      board[rFrom] = EMPTY;
      board[to] = movingPiece;
      board[rTo] = rook;
      this.kingSq[side] = to;

      hi = (
        hi ^
        ZOBRIST_PIECE_HI[(movingPiece << 6) | from] ^
        ZOBRIST_PIECE_HI[(rook << 6) | rFrom] ^
        ZOBRIST_PIECE_HI[(movingPiece << 6) | to] ^
        ZOBRIST_PIECE_HI[(rook << 6) | rTo]
      ) >>> 0;
      lo = (
        lo ^
        ZOBRIST_PIECE_LO[(movingPiece << 6) | from] ^
        ZOBRIST_PIECE_LO[(rook << 6) | rFrom] ^
        ZOBRIST_PIECE_LO[(movingPiece << 6) | to] ^
        ZOBRIST_PIECE_LO[(rook << 6) | rTo]
      ) >>> 0;

      this.castling &= side === WHITE ? ~(CASTLE_WK | CASTLE_WQ) : ~(CASTLE_BK | CASTLE_BQ);
      this.epSq = -1;
      this.halfmoveClock++;
    } else {
      const capturedPiece = board[to];
      this.undoCaptured[ply] = capturedPiece;

      // Remove moving piece from `from`
      board[from] = EMPTY;
      const fromKey = (movingPiece << 6) | from;
      hi = (hi ^ ZOBRIST_PIECE_HI[fromKey]) >>> 0;
      lo = (lo ^ ZOBRIST_PIECE_LO[fromKey]) >>> 0;

      // Remove captured piece (normal or EP)
      if (flag === FLAG_EP) {
        const capSq = side === WHITE ? to - 8 : to + 8;
        const capPiece = board[capSq];
        board[capSq] = EMPTY;
        const capKey = (capPiece << 6) | capSq;
        hi = (hi ^ ZOBRIST_PIECE_HI[capKey]) >>> 0;
        lo = (lo ^ ZOBRIST_PIECE_LO[capKey]) >>> 0;
      } else if (capturedPiece !== EMPTY) {
        const capKey = (capturedPiece << 6) | to;
        hi = (hi ^ ZOBRIST_PIECE_HI[capKey]) >>> 0;
        lo = (lo ^ ZOBRIST_PIECE_LO[capKey]) >>> 0;
      }

      // Place moved/promoted piece on `to`
      const placedPiece = promo !== 0 ? ((side << 3) | promo) : movingPiece;
      board[to] = placedPiece;
      const toKey = (placedPiece << 6) | to;
      hi = (hi ^ ZOBRIST_PIECE_HI[toKey]) >>> 0;
      lo = (lo ^ ZOBRIST_PIECE_LO[toKey]) >>> 0;

      if ((movingPiece & 7) === KING) {
        this.kingSq[side] = to;
      }

      // Update castling rights, EP square, halfmove clock
      this.castling &= this.castleMask[from] & this.castleMask[to];
      this.epSq = flag === FLAG_DOUBLE_PUSH ? ((from + to) >> 1) : -1;
      if ((movingPiece & 7) === PAWN || capturedPiece !== EMPTY || flag === FLAG_EP) {
        this.halfmoveClock = 0;
      } else {
        this.halfmoveClock++;
      }
    }

    this.side = side ^ 1;

    // Add new castling, EP, and flip side in hash
    const newEpIdx = this.epHashIndex();
    hi = (hi ^ ZOBRIST_CASTLE_HI[this.castling] ^ ZOBRIST_EP_HI[newEpIdx] ^ ZOBRIST_SIDE_HI) >>> 0;
    lo = (lo ^ ZOBRIST_CASTLE_LO[this.castling] ^ ZOBRIST_EP_LO[newEpIdx] ^ ZOBRIST_SIDE_LO) >>> 0;
    this.hashHi = hi;
    this.hashLo = lo;

    // Legality check: did mover leave own king in check?
    if (this.isSquareAttacked(this.kingSq[side], this.side)) {
      this.unmakeMove(move, ply, false);
      return false;
    }

    this.pushHistory();
    return true;
  }

  public unmakeMove(move: number, ply: number, popHist = true): void {
    if (popHist) {
      this.popHistory();
    }

    const board = this.board;
    const from = moveFrom(move);
    const to = moveTo(move);
    const promo = movePromo(move);
    const flag = moveFlag(move);

    this.side ^= 1;
    const side = this.side;

    if (flag === FLAG_CASTLE_K || flag === FLAG_CASTLE_Q) {
      const isK = flag === FLAG_CASTLE_K;
      const rFrom = this.castleRookSq[side === WHITE ? (isK ? 0 : 1) : (isK ? 2 : 3)];
      const rTo = (side === WHITE ? 0 : 56) + (isK ? 5 : 3);
      board[to] = EMPTY;
      board[rTo] = EMPTY;
      board[from] = (side << 3) | KING;
      board[rFrom] = (side << 3) | ROOK;
      this.kingSq[side] = from;
    } else {
      const movedPiece = promo !== 0 ? ((side << 3) | PAWN) : board[to];
      board[from] = movedPiece;
      board[to] = this.undoCaptured[ply];

      if (flag === FLAG_EP) {
        const capSq = side === WHITE ? to - 8 : to + 8;
        board[capSq] = ((side ^ 1) << 3) | PAWN;
      } else if ((movedPiece & 7) === KING) {
        this.kingSq[side] = from;
      }
    }

    this.castling = this.undoCastling[ply];
    this.epSq = this.undoEp[ply];
    this.halfmoveClock = this.undoHalfmove[ply];
    this.hashHi = this.undoHashHi[ply];
    this.hashLo = this.undoHashLo[ply];
  }

  public makeNullMove(ply: number): void {
    this.undoCastling[ply] = this.castling;
    this.undoEp[ply] = this.epSq;
    this.undoHalfmove[ply] = this.halfmoveClock;
    this.undoHashHi[ply] = this.hashHi;
    this.undoHashLo[ply] = this.hashLo;

    const oldEpIdx = this.epHashIndex();
    this.epSq = -1;
    this.side ^= 1;
    this.halfmoveClock++;
    this.hashHi = (this.hashHi ^ ZOBRIST_EP_HI[oldEpIdx] ^ ZOBRIST_SIDE_HI) >>> 0;
    this.hashLo = (this.hashLo ^ ZOBRIST_EP_LO[oldEpIdx] ^ ZOBRIST_SIDE_LO) >>> 0;
    this.pushHistory();
  }

  public unmakeNullMove(ply: number): void {
    this.popHistory();
    this.side ^= 1;
    this.castling = this.undoCastling[ply];
    this.epSq = this.undoEp[ply];
    this.halfmoveClock = this.undoHalfmove[ply];
    this.hashHi = this.undoHashHi[ply];
    this.hashLo = this.undoHashLo[ply];
  }

  /**
   * Applies a UCI move (e.g. 'e2e4', 'e7e8q') if legal; returns true on success.
   */
  public applyUciMove(uci: string, buf: Int32Array): boolean {
    if (uci.length < 4) return false;
    const from = squareToIndex(uci.slice(0, 2));
    const to = squareToIndex(uci.slice(2, 4));
    const promo = uci.length >= 5 ? charToPromoType(uci[4] as PromotionPiece) : 0;
    const count = this.generatePseudoMoves(buf, false);
    for (let i = 0; i < count; i++) {
      const m = buf[i];
      if (moveFrom(m) === from && moveTo(m) === to && movePromo(m) === promo) {
        return this.makeMove(m, 0);
      }
    }
    return false;
  }

  public applyMoveRecord(rec: MoveRecord, buf: Int32Array): boolean {
    const from = squareToIndex(rec.from);
    const to = squareToIndex(rec.to);
    const promo = charToPromoType(rec.promotion);
    const count = this.generatePseudoMoves(buf, false);
    for (let i = 0; i < count; i++) {
      const m = buf[i];
      const flag = moveFlag(m);
      if (rec.isCastling === 'K') {
        if (moveFrom(m) === from && flag === FLAG_CASTLE_K) {
          return this.makeMove(m, 0);
        }
      } else if (rec.isCastling === 'Q') {
        if (moveFrom(m) === from && flag === FLAG_CASTLE_Q) {
          return this.makeMove(m, 0);
        }
      } else if (
        flag !== FLAG_CASTLE_K &&
        flag !== FLAG_CASTLE_Q &&
        moveFrom(m) === from &&
        moveTo(m) === to &&
        movePromo(m) === promo
      ) {
        return this.makeMove(m, 0);
      }
    }
    return false;
  }

  public hasAnyLegalMove(buf: Int32Array, ply: number): boolean {
    const count = this.generatePseudoMoves(buf, false);
    for (let i = 0; i < count; i++) {
      if (this.makeMove(buf[i], ply)) {
        this.unmakeMove(buf[i], ply);
        return true;
      }
    }
    return false;
  }

  /**
   * Static evaluation from side-to-move's perspective (in centipawns).
   * Tapered MG/EG material + PSTs + bishop pair + pawn structure & passed pawns +
   * rook open/semi-open/7th + mobility + king safety shield + endgame mop-up.
   */
  public evaluate(): number {
    if (this.isInsufficientMaterial()) return 0;

    const board = this.board;
    let mg = 0;
    let eg = 0;
    let phase = 0;

    let wBishops = 0;
    let bBishops = 0;
    let wQueens = 0;
    let bQueens = 0;
    let wNonPawnMat = 0;
    let bNonPawnMat = 0;

    const wFilePawns = this.wFilePawns;
    const bFilePawns = this.bFilePawns;
    const wMinRank = this.wMinRank;
    const bMaxRank = this.bMaxRank;
    wFilePawns.fill(0);
    bFilePawns.fill(0);
    wMinRank.fill(8);
    bMaxRank.fill(0);

    // Pass 1: material, PST, phase, pawn file summaries
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (p === EMPTY) continue;
      const c = (p >> 3) & 1;
      const pt = p & 7;
      const r = sq >> 3;
      const f = sq & 7;

      phase += PHASE_WEIGHT[pt];

      if (c === WHITE) {
        const pstSq = sq ^ 56;
        mg += MG_VALUE[pt] + PST_MG[pt]![pstSq];
        eg += EG_VALUE[pt] + PST_EG[pt]![pstSq];
        if (pt === PAWN) {
          wFilePawns[f]++;
          if (r < wMinRank[f]) wMinRank[f] = r;
        } else if (pt === BISHOP) {
          wBishops++;
          wNonPawnMat += 335;
        } else if (pt === QUEEN) {
          wQueens++;
          wNonPawnMat += 920;
        } else if (pt === KNIGHT) {
          wNonPawnMat += 320;
        } else if (pt === ROOK) {
          wNonPawnMat += 500;
        }
      } else {
        mg -= MG_VALUE[pt] + PST_MG[pt]![sq];
        eg -= EG_VALUE[pt] + PST_EG[pt]![sq];
        if (pt === PAWN) {
          bFilePawns[f]++;
          if (r > bMaxRank[f]) bMaxRank[f] = r;
        } else if (pt === BISHOP) {
          bBishops++;
          bNonPawnMat += 335;
        } else if (pt === QUEEN) {
          bQueens++;
          bNonPawnMat += 920;
        } else if (pt === KNIGHT) {
          bNonPawnMat += 320;
        } else if (pt === ROOK) {
          bNonPawnMat += 500;
        }
      }
    }

    // Bishop pair bonus
    if (wBishops >= 2) {
      mg += 30;
      eg += 45;
    }
    if (bBishops >= 2) {
      mg -= 30;
      eg -= 45;
    }

    // Doubled & isolated pawn structure
    for (let f = 0; f < 8; f++) {
      if (wFilePawns[f] > 0) {
        if (wFilePawns[f] > 1) {
          const extra = wFilePawns[f] - 1;
          mg -= extra * 12;
          eg -= extra * 18;
        }
        const hasLeft = f > 0 && wFilePawns[f - 1] > 0;
        const hasRight = f < 7 && wFilePawns[f + 1] > 0;
        if (!hasLeft && !hasRight) {
          mg -= 12;
          eg -= 16;
        }
      }
      if (bFilePawns[f] > 0) {
        if (bFilePawns[f] > 1) {
          const extra = bFilePawns[f] - 1;
          mg += extra * 12;
          eg += extra * 18;
        }
        const hasLeft = f > 0 && bFilePawns[f - 1] > 0;
        const hasRight = f < 7 && bFilePawns[f + 1] > 0;
        if (!hasLeft && !hasRight) {
          mg += 12;
          eg += 16;
        }
      }
    }

    // Pass 2: Passed pawns, protected pawns, rooks on open files / 7th, and mobility
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (p === EMPTY) continue;
      const c = (p >> 3) & 1;
      const pt = p & 7;
      const r = sq >> 3;
      const f = sq & 7;

      if (pt === PAWN) {
        if (c === WHITE) {
          // Passed pawn check: no black pawn on f-1, f, f+1 strictly ahead (rank > r)
          const blocked =
            bMaxRank[f] > r ||
            (f > 0 && bMaxRank[f - 1] > r) ||
            (f < 7 && bMaxRank[f + 1] > r);
          if (!blocked) {
            mg += PASSED_PAWN_MG[r];
            eg += PASSED_PAWN_EG[r];
            // Unobstructed square directly ahead
            if (r < 7 && board[sq + 8] === EMPTY) {
              eg += r * 4;
            }
          }
          // Connected / supported pawn
          if (r > 1) {
            if ((f > 0 && board[sq - 9] === WP) || (f < 7 && board[sq - 7] === WP)) {
              mg += 7;
              eg += 9;
            }
          }
        } else {
          const blocked =
            wMinRank[f] < r ||
            (f > 0 && wMinRank[f - 1] < r) ||
            (f < 7 && wMinRank[f + 1] < r);
          if (!blocked) {
            const adv = 7 - r;
            mg -= PASSED_PAWN_MG[adv];
            eg -= PASSED_PAWN_EG[adv];
            if (r > 0 && board[sq - 8] === EMPTY) {
              eg -= adv * 4;
            }
          }
          if (r < 6) {
            if ((f > 0 && board[sq + 7] === BP) || (f < 7 && board[sq + 9] === BP)) {
              mg -= 7;
              eg -= 9;
            }
          }
        }
      } else if (pt === KNIGHT) {
        const targets = KNIGHT_ATTACKS[sq];
        let mob = 0;
        for (let i = 0; i < targets.length; i++) {
          const tp = board[targets[i]];
          if (tp === EMPTY || ((tp >> 3) & 1) !== c) mob++;
        }
        const bonus = (mob - 4) * 4;
        if (c === WHITE) {
          mg += bonus;
          eg += bonus;
        } else {
          mg -= bonus;
          eg -= bonus;
        }
      } else if (pt === BISHOP) {
        const base = sq << 3;
        let mob = 0;
        for (let d = 0; d < 4; d++) {
          const dist = RAY_DIST[base | d];
          const delta = RAY_DELTAS[d];
          let target = sq;
          for (let step = 0; step < dist; step++) {
            target += delta;
            const tp = board[target];
            if (tp === EMPTY) {
              mob++;
            } else {
              if (((tp >> 3) & 1) !== c) mob++;
              break;
            }
          }
        }
        const bonus = (mob - 6) * 4;
        if (c === WHITE) {
          mg += bonus;
          eg += bonus;
        } else {
          mg -= bonus;
          eg -= bonus;
        }
      } else if (pt === ROOK) {
        // Open / semi-open files + 7th rank
        if (c === WHITE) {
          if (wFilePawns[f] === 0) {
            if (bFilePawns[f] === 0) {
              mg += 22;
              eg += 14;
            } else {
              mg += 11;
              eg += 7;
            }
          }
          if (r === 6) {
            mg += 20;
            eg += 30;
          }
        } else {
          if (bFilePawns[f] === 0) {
            if (wFilePawns[f] === 0) {
              mg -= 22;
              eg -= 14;
            } else {
              mg -= 11;
              eg -= 7;
            }
          }
          if (r === 1) {
            mg -= 20;
            eg -= 30;
          }
        }
        // Mobility
        const base = sq << 3;
        let mob = 0;
        for (let d = 4; d < 8; d++) {
          const dist = RAY_DIST[base | d];
          const delta = RAY_DELTAS[d];
          let target = sq;
          for (let step = 0; step < dist; step++) {
            target += delta;
            const tp = board[target];
            if (tp === EMPTY) {
              mob++;
            } else {
              if (((tp >> 3) & 1) !== c) mob++;
              break;
            }
          }
        }
        const bonus = (mob - 7) * 2;
        if (c === WHITE) {
          mg += bonus;
          eg += bonus;
        } else {
          mg -= bonus;
          eg -= bonus;
        }
      } else if (pt === QUEEN) {
        const base = sq << 3;
        let mob = 0;
        for (let d = 0; d < 8; d++) {
          const dist = RAY_DIST[base | d];
          const delta = RAY_DELTAS[d];
          let target = sq;
          for (let step = 0; step < dist; step++) {
            target += delta;
            const tp = board[target];
            if (tp === EMPTY) {
              mob++;
            } else {
              if (((tp >> 3) & 1) !== c) mob++;
              break;
            }
          }
        }
        const bonus = mob - 12;
        if (c === WHITE) {
          mg += bonus;
          eg += bonus;
        } else {
          mg -= bonus;
          eg -= bonus;
        }
      }
    }

    // King safety pawn shield (middlegame)
    const wk = this.kingSq[WHITE];
    const bk = this.kingSq[BLACK];

    if (wk >= 0 && bQueens > 0) {
      const wr = wk >> 3;
      const wf = wk & 7;
      if (wr <= 1 && (wf <= 2 || wf >= 5)) {
        const fStart = Math.max(0, wf - 1);
        const fEnd = Math.min(7, wf + 1);
        for (let sf = fStart; sf <= fEnd; sf++) {
          if (board[((wr + 1) << 3) | sf] === WP) {
            mg += 14;
          } else if (wr === 0 && board[(2 << 3) | sf] === WP) {
            mg += 7;
          } else if (wFilePawns[sf] === 0) {
            mg -= bFilePawns[sf] === 0 ? 16 : 9;
          }
        }
      } else if (wr === 0 && wf >= 3 && wf <= 4 && (this.castling & (CASTLE_WK | CASTLE_WQ)) === 0) {
        mg -= 22;
      }
    }

    if (bk >= 0 && wQueens > 0) {
      const br = bk >> 3;
      const bf = bk & 7;
      if (br >= 6 && (bf <= 2 || bf >= 5)) {
        const fStart = Math.max(0, bf - 1);
        const fEnd = Math.min(7, bf + 1);
        for (let sf = fStart; sf <= fEnd; sf++) {
          if (board[((br - 1) << 3) | sf] === BP) {
            mg -= 14;
          } else if (br === 7 && board[(5 << 3) | sf] === BP) {
            mg -= 7;
          } else if (bFilePawns[sf] === 0) {
            mg += wFilePawns[sf] === 0 ? 16 : 9;
          }
        }
      } else if (br === 7 && bf >= 3 && bf <= 4 && (this.castling & (CASTLE_BK | CASTLE_BQ)) === 0) {
        mg += 22;
      }
    }

    // Endgame mop-up: drive losing king to corner and bring winning king closer
    if (wk >= 0 && bk >= 0) {
      const kDist = Math.abs((wk >> 3) - (bk >> 3)) + Math.abs((wk & 7) - (bk & 7));
      if (eg > 200 && bNonPawnMat <= 335) {
        eg += CENTER_DIST[bk] * 14 + (14 - kDist) * 6;
      } else if (eg < -200 && wNonPawnMat <= 335) {
        eg -= CENTER_DIST[wk] * 14 + (14 - kDist) * 6;
      }
    }

    const mgPhase = phase > 24 ? 24 : phase;
    const egPhase = 24 - mgPhase;
    let score = Math.trunc((mg * mgPhase + eg * egPhase) / 24);

    // Tempo bonus
    score += this.side === WHITE ? 10 : -10;

    return this.side === WHITE ? score : -score;
  }
}

function fenCharToFastPiece(ch: string): number {
  switch (ch) {
    case 'P': return WP;
    case 'N': return WN;
    case 'B': return WB;
    case 'R': return WR;
    case 'Q': return WQ;
    case 'K': return WK;
    case 'p': return BP;
    case 'n': return BN;
    case 'b': return BB;
    case 'r': return BR;
    case 'q': return BQ;
    case 'k': return BK;
    default: return EMPTY;
  }
}

// ---------------------------------------------------------------------------
// Curated Classical Opening Book (built lazily from move lines -> Zobrist)
// ---------------------------------------------------------------------------

interface BookEntry {
  uci: string;
  weight: number;
}

const OPENING_LINES: readonly { moves: readonly string[]; weight: number }[] = [
  // Open Games: Ruy Lopez
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7'], weight: 14 },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'g8f6', 'e1g1', 'f6e4'], weight: 8 },
  // Italian Game (Giuoco Piano & Two Knights)
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d3', 'd7d6'], weight: 14 },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'd2d3', 'f8c5', 'e1g1', 'd7d6'], weight: 10 },
  // Scotch Game
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd2d4', 'e5d4', 'f3d4', 'g8f6'], weight: 9 },
  // Petrov Defense
  { moves: ['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f3e5', 'd7d6', 'e5f3', 'f6e4'], weight: 6 },
  // Sicilian Defense (Najdorf / Classical / Dragon / Kan / Alapin)
  { moves: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6'], weight: 15 },
  { moves: ['e2e4', 'c7c5', 'g1f3', 'b8c6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'e7e5'], weight: 10 },
  { moves: ['e2e4', 'c7c5', 'g1f3', 'e7e6', 'd2d4', 'c5d4', 'f3d4', 'a7a6', 'b1c3', 'd8c7'], weight: 9 },
  { moves: ['e2e4', 'c7c5', 'c2c3', 'g8f6', 'e4e5', 'f6d5', 'd2d4', 'c5d4'], weight: 7 },
  // French Defense
  { moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1c3', 'g8f6', 'e4e5', 'f6d7'], weight: 10 },
  { moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1d2', 'g8f6', 'e4e5', 'f6d7'], weight: 8 },
  // Caro-Kann Defense
  { moves: ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'b1c3', 'd5e4', 'c3e4', 'c8f5'], weight: 10 },
  { moves: ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'e4e5', 'c8f5', 'g1f3', 'e7e6'], weight: 8 },
  // Queen's Gambit Declined & Slav
  { moves: ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3', 'g8f6', 'c1g5', 'f8e7'], weight: 14 },
  { moves: ['d2d4', 'd7d5', 'c2c4', 'c7c6', 'g1f3', 'g8f6', 'b1c3', 'd5c4'], weight: 11 },
  { moves: ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'g1f3', 'g8f6', 'g2g3', 'f8e7'], weight: 9 },
  // London System
  { moves: ['d2d4', 'd7d5', 'c1f4', 'g8f6', 'e2e3', 'e7e6', 'g1f3', 'f8d6'], weight: 9 },
  // King's Indian & Nimzo-Indian & Grunfeld
  { moves: ['d2d4', 'g8f6', 'c2c4', 'g7g6', 'b1c3', 'f8g7', 'e2e4', 'd7d6', 'g1f3', 'e8g8'], weight: 12 },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'e7e6', 'b1c3', 'f8b4', 'e2e3', 'e8g8'], weight: 11 },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'g7g6', 'b1c3', 'd7d5', 'c4d5', 'f6d5'], weight: 8 },
  // English Opening
  { moves: ['c2c4', 'e7e5', 'b1c3', 'g8f6', 'g1f3', 'b8c6', 'g2g3', 'f8b4'], weight: 10 },
  { moves: ['c2c4', 'c7c5', 'b1c3', 'b8c6', 'g1f3', 'g8f6', 'g2g3', 'g7g6'], weight: 8 },
  // Reti Opening
  { moves: ['g1f3', 'd7d5', 'g2g3', 'g8f6', 'f1g2', 'e7e6', 'e1g1', 'f8e7'], weight: 9 },
  { moves: ['g1f3', 'g8f6', 'c2c4', 'e7e6', 'g2g3', 'd7d5', 'f1g2', 'f8e7'], weight: 8 },
];

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
let openingBookMap: Map<string, BookEntry[]> | null = null;

function getOpeningBook(): Map<string, BookEntry[]> {
  if (openingBookMap) return openingBookMap;
  const map = new Map<string, BookEntry[]>();
  const fb = new FastBoard();
  const buf = new Int32Array(256);

  for (const line of OPENING_LINES) {
    fb.loadFen(START_FEN);
    for (const uci of line.moves) {
      const key = `${fb.hashHi.toString(16)}:${fb.hashLo.toString(16)}`;
      let list = map.get(key);
      if (!list) {
        list = [];
        map.set(key, list);
      }
      const existing = list.find((e) => e.uci === uci);
      if (existing) {
        existing.weight += line.weight;
      } else {
        list.push({ uci, weight: line.weight });
      }
      if (!fb.applyUciMove(uci, buf)) break;
    }
  }

  openingBookMap = map;
  return map;
}

function probeOpeningBook(
  fb: FastBoard,
  legalMoves: LegalMove[],
  rng: () => number
): LegalMove | null {
  const book = getOpeningBook();
  const key = `${fb.hashHi.toString(16)}:${fb.hashLo.toString(16)}`;
  const entries = book.get(key);
  if (!entries || entries.length === 0) return null;

  const valid: Array<{ move: LegalMove; weight: number }> = [];
  let totalWeight = 0;
  for (const entry of entries) {
    const from = entry.uci.slice(0, 2);
    const to = entry.uci.slice(2, 4);
    const promo = entry.uci.length >= 5 ? (entry.uci[4] as PromotionPiece) : undefined;
    const match = legalMoves.find(
      (m) => m.from === from && m.to === to && (m.promotion ?? undefined) === promo
    );
    if (match) {
      valid.push({ move: match, weight: entry.weight });
      totalWeight += entry.weight;
    }
  }

  if (valid.length === 0 || totalWeight <= 0) return null;
  let roll = rng() * totalWeight;
  for (const item of valid) {
    roll -= item.weight;
    if (roll <= 0) return item.move;
  }
  return valid[valid.length - 1].move;
}

// ---------------------------------------------------------------------------
// Transposition Table (fixed-size flat typed arrays, generation-stamped)
// ---------------------------------------------------------------------------

const TT_BITS = 16;
const TT_SIZE = 1 << TT_BITS; // 65,536 entries
const TT_MASK = TT_SIZE - 1;

const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;

const ttKeyHi = new Uint32Array(TT_SIZE);
const ttKeyLo = new Uint32Array(TT_SIZE);
const ttScore = new Int16Array(TT_SIZE);
const ttMove = new Int32Array(TT_SIZE);
const ttDepth = new Int8Array(TT_SIZE);
const ttFlag = new Uint8Array(TT_SIZE);
const ttGen = new Uint16Array(TT_SIZE);
let currentTtGen = 1;

function nextTtGeneration(): number {
  currentTtGen++;
  if (currentTtGen >= 65000) {
    ttGen.fill(0);
    currentTtGen = 1;
  }
  return currentTtGen;
}

function storeTt(
  gen: number,
  hi: number,
  lo: number,
  depth: number,
  score: number,
  flag: number,
  move: number,
  ply: number
): void {
  const idx = (lo ^ (hi >>> 1)) & TT_MASK;
  // Replace if older generation, deeper/equal search, or exact bound
  if (
    ttGen[idx] !== gen ||
    depth >= ttDepth[idx] ||
    flag === TT_EXACT
  ) {
    let encodedScore = score;
    if (encodedScore > MATE_BOUND) encodedScore += ply;
    else if (encodedScore < -MATE_BOUND) encodedScore -= ply;

    ttKeyHi[idx] = hi;
    ttKeyLo[idx] = lo;
    ttScore[idx] = encodedScore;
    ttMove[idx] = move;
    ttDepth[idx] = depth;
    ttFlag[idx] = flag;
    ttGen[idx] = gen;
  }
}

// ---------------------------------------------------------------------------
// Search Engine (Alpha-Beta + Quiescence + Iterative Deepening + Ordering)
// ---------------------------------------------------------------------------

interface SearchConfig {
  maxDepth: number;
  defaultMaxTimeMs: number;
  useQuiescence: boolean;
  maxQDepth: number;
  useTt: boolean;
  useNullMove: boolean;
  useLmr: boolean;
  useCheckExt: boolean;
  bookChance: number;
  bookMaxPly: number;
  noiseCp: number;
  blunderChance: number;
  candidateWindowCp: number;
}

const DIFFICULTY_CONFIGS: Record<AiDifficulty, SearchConfig> = {
  beginner: {
    maxDepth: 1,
    defaultMaxTimeMs: 120,
    useQuiescence: false,
    maxQDepth: 0,
    useTt: false,
    useNullMove: false,
    useLmr: false,
    useCheckExt: false,
    bookChance: 0.2,
    bookMaxPly: 2,
    noiseCp: 165,
    blunderChance: 0.18,
    candidateWindowCp: 240,
  },
  casual: {
    maxDepth: 2,
    defaultMaxTimeMs: 220,
    useQuiescence: true,
    maxQDepth: 2,
    useTt: true,
    useNullMove: false,
    useLmr: false,
    useCheckExt: false,
    bookChance: 0.55,
    bookMaxPly: 4,
    noiseCp: 60,
    blunderChance: 0.08,
    candidateWindowCp: 95,
  },
  intermediate: {
    maxDepth: 4,
    defaultMaxTimeMs: 340,
    useQuiescence: true,
    maxQDepth: 6,
    useTt: true,
    useNullMove: false,
    useLmr: false,
    useCheckExt: true,
    bookChance: 0.85,
    bookMaxPly: 6,
    noiseCp: 12,
    blunderChance: 0,
    candidateWindowCp: 22,
  },
  master: {
    maxDepth: 12,
    defaultMaxTimeMs: 550,
    useQuiescence: true,
    maxQDepth: 10,
    useTt: true,
    useNullMove: true,
    useLmr: true,
    useCheckExt: true,
    bookChance: 1.0,
    bookMaxPly: 8,
    noiseCp: 0,
    blunderChance: 0,
    candidateWindowCp: 5,
  },
};

interface RootCandidate {
  move: number;
  score: number;
}

class SearchContext {
  private readonly fb: FastBoard;
  private readonly cfg: SearchConfig;
  private readonly ttGen: number;
  private readonly startTime: number;
  private readonly hardDeadline: number;
  private readonly softDeadline: number;
  private readonly rootSide: number;
  private rootContempt = 0;

  // Per-ply move and score buffers (pre-allocated)
  private readonly moveBufs: Int32Array[];
  private readonly scoreBufs: Int32Array[];

  // Killer moves (2 per ply) & history heuristic [side][from*64 + to]
  private readonly killer1 = new Int32Array(MAX_PLY);
  private readonly killer2 = new Int32Array(MAX_PLY);
  private readonly history = [new Int32Array(4096), new Int32Array(4096)];

  public nodes = 0;
  public aborted = false;

  constructor(fb: FastBoard, cfg: SearchConfig, maxTimeMs: number) {
    this.fb = fb;
    this.cfg = cfg;
    this.ttGen = cfg.useTt ? nextTtGeneration() : 0;
    this.startTime = Date.now();
    const clampedMs = Math.max(1, maxTimeMs);
    this.hardDeadline = this.startTime + clampedMs;
    this.softDeadline = this.startTime + Math.max(1, Math.floor(clampedMs * 0.65));
    this.rootSide = fb.side;

    // Slight repetition contempt when ahead so winning side avoids repeating
    const staticEval = fb.evaluate();
    if (staticEval > 80) {
      this.rootContempt = -20;
    } else if (staticEval < -80) {
      this.rootContempt = 15;
    } else {
      this.rootContempt = -6;
    }

    this.moveBufs = new Array(MAX_PLY);
    this.scoreBufs = new Array(MAX_PLY);
    for (let i = 0; i < MAX_PLY; i++) {
      this.moveBufs[i] = new Int32Array(256);
      this.scoreBufs[i] = new Int32Array(256);
    }
  }

  private checkTime(): boolean {
    if ((this.nodes & 511) === 0 && Date.now() >= this.hardDeadline) {
      this.aborted = true;
      return true;
    }
    return this.aborted;
  }

  private drawScore(): number {
    // From side-to-move's perspective: rootContempt applies to rootSide
    return this.fb.side === this.rootSide ? this.rootContempt : -this.rootContempt;
  }

  private scoreMoves(
    moves: Int32Array,
    scores: Int32Array,
    count: number,
    ply: number,
    ttBest: number
  ): void {
    const k1 = this.killer1[ply];
    const k2 = this.killer2[ply];
    const hist = this.history[this.fb.side];

    for (let i = 0; i < count; i++) {
      const m = moves[i];
      if (m === ttBest && ttBest !== 0) {
        scores[i] = 2_000_000;
        continue;
      }

      const cap = moveCaptured(m);
      const promo = movePromo(m);
      if (cap !== 0 || promo !== 0) {
        const victim = MVV_VALUE[cap];
        const attacker = MVV_VALUE[moveMoved(m)];
        const promoBonus = promo !== 0 ? MVV_VALUE[promo] * 8 : 0;
        scores[i] = 1_000_000 + victim * 16 - attacker + promoBonus;
      } else if (m === k1) {
        scores[i] = 900_000;
      } else if (m === k2) {
        scores[i] = 850_000;
      } else {
        const hIdx = (moveFrom(m) << 6) | moveTo(m);
        scores[i] = hist[hIdx];
      }
    }
  }

  private pickNextMove(moves: Int32Array, scores: Int32Array, start: number, count: number): number {
    let bestIdx = start;
    let bestScore = scores[start];
    for (let i = start + 1; i < count; i++) {
      if (scores[i] > bestScore) {
        bestScore = scores[i];
        bestIdx = i;
      }
    }
    if (bestIdx !== start) {
      const tmpM = moves[start];
      moves[start] = moves[bestIdx];
      moves[bestIdx] = tmpM;

      const tmpS = scores[start];
      scores[start] = scores[bestIdx];
      scores[bestIdx] = tmpS;
    }
    return moves[start];
  }

  private quiescence(alpha: number, beta: number, ply: number, qDepth: number): number {
    this.nodes++;
    if (this.checkTime()) return 0;

    if (ply >= MAX_PLY - 1) {
      return this.fb.evaluate();
    }

    const inCheck = this.fb.isInCheck();
    const moves = this.moveBufs[ply];
    const scores = this.scoreBufs[ply];

    if (!inCheck) {
      const standPat = this.fb.evaluate();
      if (standPat >= beta) return beta;
      if (standPat > alpha) alpha = standPat;
      if (qDepth <= 0) return alpha;

      const count = this.fb.generatePseudoMoves(moves, true);
      if (count === 0) return alpha;

      // Score captures / queen promotions by MVV-LVA
      for (let i = 0; i < count; i++) {
        const m = moves[i];
        scores[i] =
          MVV_VALUE[moveCaptured(m)] * 16 -
          MVV_VALUE[moveMoved(m)] +
          (movePromo(m) !== 0 ? 8000 : 0);
      }

      for (let i = 0; i < count; i++) {
        const m = this.pickNextMove(moves, scores, i, count);

        // Delta pruning (skip clearly hopeless captures unless promoting)
        const promo = movePromo(m);
        if (promo === 0) {
          const capVal = MVV_VALUE[moveCaptured(m)];
          if (standPat + capVal + 180 < alpha) continue;
        }

        if (!this.fb.makeMove(m, ply)) continue;
        const score = -this.quiescence(-beta, -alpha, ply + 1, qDepth - 1);
        this.fb.unmakeMove(m, ply);

        if (this.aborted) return 0;
        if (score >= beta) return beta;
        if (score > alpha) alpha = score;
      }

      return alpha;
    }

    // In check: must generate ALL evasions so checkmates at the horizon are always spotted!
    const count = this.fb.generatePseudoMoves(moves, false);
    this.scoreMoves(moves, scores, count, ply, 0);

    let legalCount = 0;
    for (let i = 0; i < count; i++) {
      const m = this.pickNextMove(moves, scores, i, count);
      if (!this.fb.makeMove(m, ply)) continue;
      legalCount++;

      const score =
        qDepth > 0
          ? -this.quiescence(-beta, -alpha, ply + 1, qDepth - 1)
          : -this.fb.evaluate();
      this.fb.unmakeMove(m, ply);

      if (this.aborted) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }

    if (legalCount === 0) {
      return -MATE_SCORE + ply;
    }

    return alpha;
  }

  private negamax(
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    allowNull: boolean,
    checkExtLeft: number
  ): number {
    this.nodes++;
    if (ply > 0 && this.checkTime()) return 0;

    // Repetition and insufficient material checks (never at root)
    if (ply > 0) {
      if (this.fb.isRepetition() || this.fb.isInsufficientMaterial()) {
        return this.drawScore();
      }
      // Mate distance pruning
      const mateAlpha = Math.max(alpha, -MATE_SCORE + ply);
      const mateBeta = Math.min(beta, MATE_SCORE - ply - 1);
      if (mateAlpha >= mateBeta) return mateAlpha;
    }

    const inCheck = this.fb.isInCheck();

    // Check extension
    let effDepth = depth;
    let nextExt = checkExtLeft;
    if (inCheck && this.cfg.useCheckExt && nextExt > 0 && ply < MAX_PLY - 4) {
      effDepth++;
      nextExt--;
    }

    if (effDepth <= 0 || ply >= MAX_PLY - 1) {
      if (this.cfg.useQuiescence) {
        return this.quiescence(alpha, beta, ply, this.cfg.maxQDepth);
      }
      // Even without quiescence (e.g. Beginner depth 1), detect immediate checkmate / stalemate!
      if (inCheck && !this.fb.hasAnyLegalMove(this.moveBufs[ply], ply)) {
        return -MATE_SCORE + ply;
      }
      return this.fb.evaluate();
    }

    // Check 50-move draw (checkmate takes precedence, so defer if inCheck)
    if (ply > 0 && this.fb.halfmoveClock >= 100 && !inCheck) {
      if (this.fb.hasAnyLegalMove(this.moveBufs[ply], ply)) {
        return 0;
      }
      return 0; // Stalemate is also 0
    }

    const origAlpha = alpha;
    let ttBest = 0;

    // Transposition Table probe
    if (this.cfg.useTt) {
      const idx = (this.fb.hashLo ^ (this.fb.hashHi >>> 1)) & TT_MASK;
      if (
        ttGen[idx] === this.ttGen &&
        ttKeyHi[idx] === this.fb.hashHi &&
        ttKeyLo[idx] === this.fb.hashLo
      ) {
        ttBest = ttMove[idx];
        if (ply > 0 && ttDepth[idx] >= effDepth) {
          let s = ttScore[idx];
          if (s > MATE_BOUND) s -= ply;
          else if (s < -MATE_BOUND) s += ply;

          const flag = ttFlag[idx];
          if (flag === TT_EXACT) return s;
          if (flag === TT_LOWER && s >= beta) return s;
          if (flag === TT_UPPER && s <= alpha) return s;
        }
      }
    }

    // Null-Move Pruning (Master only, when safe)
    if (
      this.cfg.useNullMove &&
      allowNull &&
      !inCheck &&
      effDepth >= 3 &&
      ply > 0 &&
      beta < MATE_BOUND &&
      alpha > -MATE_BOUND &&
      this.fb.hasNonPawnMaterial(this.fb.side)
    ) {
      const staticEval = this.fb.evaluate();
      if (staticEval >= beta) {
        const R = effDepth >= 6 ? 3 : 2;
        this.fb.makeNullMove(ply);
        const nullScore = -this.negamax(effDepth - 1 - R, -beta, -beta + 1, ply + 1, false, nextExt);
        this.fb.unmakeNullMove(ply);
        if (this.aborted) return 0;
        if (nullScore >= beta && nullScore < MATE_BOUND) {
          return beta;
        }
      }
    }

    const moves = this.moveBufs[ply];
    const scores = this.scoreBufs[ply];
    const count = this.fb.generatePseudoMoves(moves, false);
    this.scoreMoves(moves, scores, count, ply, ttBest);

    let legalCount = 0;
    let bestMove = 0;
    let bestScore = -INF;

    for (let i = 0; i < count; i++) {
      const m = this.pickNextMove(moves, scores, i, count);
      if (!this.fb.makeMove(m, ply)) continue;
      legalCount++;

      const isQuiet = moveCaptured(m) === 0 && movePromo(m) === 0;
      const givesCheck = this.fb.isInCheck();
      let score: number;

      if (legalCount === 1) {
        score = -this.negamax(effDepth - 1, -beta, -alpha, ply + 1, true, nextExt);
      } else {
        let reduction = 0;
        if (
          this.cfg.useLmr &&
          effDepth >= 3 &&
          legalCount >= 4 &&
          isQuiet &&
          !inCheck &&
          !givesCheck &&
          m !== this.killer1[ply] &&
          m !== this.killer2[ply]
        ) {
          reduction = legalCount >= 10 && effDepth >= 5 ? 2 : 1;
        }

        // Principal Variation Search (zero-window scout)
        score = -this.negamax(effDepth - 1 - reduction, -alpha - 1, -alpha, ply + 1, true, nextExt);
        if (!this.aborted && reduction > 0 && score > alpha) {
          score = -this.negamax(effDepth - 1, -alpha - 1, -alpha, ply + 1, true, nextExt);
        }
        if (!this.aborted && score > alpha && score < beta) {
          score = -this.negamax(effDepth - 1, -beta, -alpha, ply + 1, true, nextExt);
        }
      }

      this.fb.unmakeMove(m, ply);

      if (this.aborted) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) {
            if (isQuiet) {
              if (this.killer1[ply] !== m) {
                this.killer2[ply] = this.killer1[ply];
                this.killer1[ply] = m;
              }
              const hIdx = (moveFrom(m) << 6) | moveTo(m);
              const hist = this.history[this.fb.side];
              hist[hIdx] = Math.min(700_000, hist[hIdx] + effDepth * effDepth);
            }
            break;
          }
        }
      }
    }

    if (legalCount === 0) {
      return inCheck ? -MATE_SCORE + ply : 0;
    }

    if (this.cfg.useTt) {
      let flag = TT_EXACT;
      if (bestScore <= origAlpha) flag = TT_UPPER;
      else if (bestScore >= beta) flag = TT_LOWER;
      storeTt(
        this.ttGen,
        this.fb.hashHi,
        this.fb.hashLo,
        effDepth,
        bestScore,
        flag,
        bestMove,
        ply
      );
    }

    return bestScore;
  }

  public searchRoot(): {
    bestMove: number;
    bestScore: number;
    completedDepth: number;
    candidates: RootCandidate[];
  } {
    const rootMoves = this.moveBufs[0];
    const rootScores = this.scoreBufs[0];
    const pseudoCount = this.fb.generatePseudoMoves(rootMoves, false);

    // Filter exact legal root moves once
    const legalRoot: number[] = [];
    for (let i = 0; i < pseudoCount; i++) {
      const m = rootMoves[i];
      if (this.fb.makeMove(m, 0)) {
        legalRoot.push(m);
        this.fb.unmakeMove(m, 0);
      }
    }

    if (legalRoot.length === 0) {
      return { bestMove: 0, bestScore: 0, completedDepth: 0, candidates: [] };
    }

    // Single legal move: return swiftly with quick static evaluation
    if (legalRoot.length === 1) {
      const onlyMove = legalRoot[0];
      this.fb.makeMove(onlyMove, 0);
      this.nodes++;
      let s = -this.fb.evaluate();
      if (this.fb.isInCheck() && !this.fb.hasAnyLegalMove(this.moveBufs[1], 1)) {
        s = MATE_SCORE - 1;
      }
      this.fb.unmakeMove(onlyMove, 0);
      return {
        bestMove: onlyMove,
        bestScore: s,
        completedDepth: 1,
        candidates: [{ move: onlyMove, score: s }],
      };
    }

    let bestMove = legalRoot[0];
    let bestScore = -INF;
    let completedDepth = 0;
    let bestCandidates: RootCandidate[] = [];

    // Iterative Deepening
    for (let depth = 1; depth <= this.cfg.maxDepth; depth++) {
      if (depth > 1 && Date.now() >= this.softDeadline) {
        break;
      }

      // Copy legal moves into root buffer & order with previous PV best move first
      for (let i = 0; i < legalRoot.length; i++) {
        rootMoves[i] = legalRoot[i];
      }
      this.scoreMoves(rootMoves, rootScores, legalRoot.length, 0, bestMove);

      // Beginner/Casual evaluate all root moves with full window on their shallow final depth
      // so realistic human inaccuracies have exact candidate scores.
      const fullWindowAll =
        (this.cfg.blunderChance > 0) && depth === this.cfg.maxDepth;
      const tieWindow =
        !fullWindowAll && this.cfg.noiseCp > 0 ? this.cfg.candidateWindowCp : 0;

      let iterBestMove = legalRoot[0];
      let iterBestScore = -INF;
      const iterCandidates: RootCandidate[] = [];

      // Never abort during depth 1 so we always return a searched move
      const allowAbortThisDepth = depth > 1;

      for (let i = 0; i < legalRoot.length; i++) {
        const m = this.pickNextMove(rootMoves, rootScores, i, legalRoot.length);
        this.fb.makeMove(m, 0);

        let score: number;
        let isExact = false;

        if (fullWindowAll || i === 0) {
          score = -this.negamax(depth - 1, -INF, INF, 1, true, 3);
          isExact = true;
        } else {
          // PVS scout relative to (iterBestScore - tieWindow).
          // Fail-low results are upper bounds only and are NEVER added to iterCandidates!
          const windowFloor = Math.max(-INF + 2, iterBestScore - tieWindow);
          score = -this.negamax(depth - 1, -windowFloor - 1, -windowFloor, 1, true, 3);
          if (!this.aborted && score > windowFloor) {
            score = -this.negamax(depth - 1, -INF, -windowFloor, 1, true, 3);
            isExact = true;
          }
        }

        this.fb.unmakeMove(m, 0);

        if (allowAbortThisDepth && this.aborted) {
          break;
        }
        // Reset aborted flag if it triggered during mandatory depth 1
        if (!allowAbortThisDepth) {
          this.aborted = false;
        }

        if (isExact) {
          iterCandidates.push({ move: m, score });
          if (score > iterBestScore) {
            iterBestScore = score;
            iterBestMove = m;
          }
        }
      }

      if (allowAbortThisDepth && this.aborted) {
        // Commit partial iteration ONLY if it found a forced mate better than prior depth
        if (iterCandidates.length > 0 && iterBestScore > MATE_BOUND && iterBestScore > bestScore) {
          bestMove = iterBestMove;
          bestScore = iterBestScore;
          bestCandidates = [{ move: iterBestMove, score: iterBestScore }];
        }
        break;
      }

      bestMove = iterBestMove;
      bestScore = iterBestScore;
      completedDepth = depth;
      bestCandidates = iterCandidates;

      // Stop early once a forced checkmate for side-to-move is confirmed
      if (bestScore >= MATE_SCORE - 32) {
        break;
      }
    }

    return {
      bestMove,
      bestScore,
      completedDepth,
      candidates: bestCandidates,
    };
  }
}

// ---------------------------------------------------------------------------
// Candidate Selection (Human-like noise for Beginner/Casual, crisp for Master)
// ---------------------------------------------------------------------------

function selectFromCandidates(
  candidates: RootCandidate[],
  bestMove: number,
  bestScore: number,
  cfg: SearchConfig,
  rng: () => number
): { move: number; score: number } {
  // Master plays strictly the strongest PV move without noise
  if (cfg.noiseCp === 0 && cfg.blunderChance === 0) {
    return { move: bestMove, score: bestScore };
  }

  if (candidates.length <= 1) {
    return { move: bestMove, score: bestScore };
  }

  // Sort exact-scored candidates descending by score
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const top = sorted[0];

  // Always deliver forced mate for casual+, and 80% of the time for beginner
  if (top.score > MATE_BOUND) {
    if (cfg.blunderChance === 0 || cfg.maxDepth >= 2 || rng() < 0.8) {
      return top;
    }
  }

  // Beginner / Casual occasional realistic inaccuracy/blunder
  if (cfg.blunderChance > 0 && sorted.length >= 2 && rng() < cfg.blunderChance) {
    const poolEnd = Math.min(sorted.length, cfg.maxDepth === 1 ? 6 : 4);
    const pool = sorted.slice(1, poolEnd).filter((c) => c.score > -MATE_BOUND);
    if (pool.length > 0) {
      const pick = pool[Math.floor(rng() * pool.length)];
      if (pick) return pick;
    }
  }

  // Calibrated noise around exact candidate scores (triangular noise in [-noiseCp, +noiseCp])
  let chosen = top;
  let chosenNoisy = -INF;
  for (const c of sorted) {
    if (top.score - c.score > cfg.candidateWindowCp) break;
    // Never walk into immediate forced mate unless all moves get mated
    if (c.score < -MATE_BOUND && top.score > -MATE_BOUND) continue;
    const noise = (rng() - rng()) * cfg.noiseCp;
    const noisyScore = c.score + noise;
    if (noisyScore > chosenNoisy) {
      chosenNoisy = noisyScore;
      chosen = c;
    }
  }

  return chosen;
}

// ---------------------------------------------------------------------------
// Public API: chooseAiMove
// ---------------------------------------------------------------------------

function buildFastBoardFromGame(game: FideChessGame, isFromFenOnly: boolean): FastBoard {
  const fb = new FastBoard();
  if (!isFromFenOnly) {
    const history = game.getHistory();
    if (history.length > 0) {
      const state = game.serialize();
      fb.loadFen(state.initialFen);
      const buf = new Int32Array(256);
      let ok = true;
      for (const rec of history) {
        if (!fb.applyMoveRecord(rec, buf)) {
          ok = false;
          break;
        }
      }
      if (ok && (fb.side === WHITE ? 'w' : 'b') === game.getTurn()) {
        return fb;
      }
    }
  }

  fb.loadFen(game.toFen(), game.getCastlingRookFiles());
  return fb;
}

function legalMoveToMoveInput(move: LegalMove, allLegalMoves: LegalMove[]): MoveInput {
  if (move.isCastling && move.castlingRookFrom) {
    const needsRookTarget =
      move.from === move.to ||
      allLegalMoves.some((m) => !m.isCastling && m.from === move.from && m.to === move.to);
    if (needsRookTarget) {
      return { from: move.from, to: move.castlingRookFrom };
    }
  }
  return move.promotion
    ? { from: move.from, to: move.to, promotion: move.promotion }
    : { from: move.from, to: move.to };
}

function fastMoveToVerifiedInput(fastMove: number, legalMoves: LegalMove[]): MoveInput {
  const from = indexToSquare(moveFrom(fastMove));
  const to = indexToSquare(moveTo(fastMove));
  const promotion = promoTypeToChar(movePromo(fastMove));
  const flag = moveFlag(fastMove);

  let verified: LegalMove | undefined;
  if (flag === FLAG_CASTLE_K) {
    verified = legalMoves.find((m) => m.from === from && m.isCastling === 'K');
  } else if (flag === FLAG_CASTLE_Q) {
    verified = legalMoves.find((m) => m.from === from && m.isCastling === 'Q');
  } else {
    verified = legalMoves.find(
      (m) =>
        m.from === from &&
        m.to === to &&
        !m.isCastling &&
        (m.promotion ?? undefined) === promotion
    );
  }

  if (verified) {
    return legalMoveToMoveInput(verified, legalMoves);
  }

  // Fallback safeguard: always return a 100% legal FIDE move
  return legalMoveToMoveInput(legalMoves[0], legalMoves);
}

export function chooseAiMove(
  gameOrFen: FideChessGame | string,
  difficulty: AiDifficulty,
  options?: { maxTimeMs?: number; rng?: () => number }
): AiMoveResult | null {
  const isFenString = typeof gameOrFen === 'string';
  const game = isFenString ? new FideChessGame(gameOrFen) : gameOrFen;

  if (game.isGameOver()) {
    return null;
  }

  const legalMoves = game.getLegalMoves();
  if (legalMoves.length === 0) {
    return null;
  }

  const cfg = DIFFICULTY_CONFIGS[difficulty] ?? DIFFICULTY_CONFIGS.intermediate;
  const rng = options?.rng ?? Math.random;
  const maxTimeMs = options?.maxTimeMs ?? cfg.defaultMaxTimeMs;

  const fb = buildFastBoardFromGame(game, isFenString);

  // Check curated opening book (standard chess only, early opening plies)
  const fenParts = game.toFen().split(/\s+/);
  const fullmoveNumber = Math.max(1, Number.parseInt(fenParts[5] ?? '1', 10) || 1);
  const fenPly = (fullmoveNumber - 1) * 2 + (fb.side === BLACK ? 1 : 0);
  const currentPly = Math.max(fb.histLen - 1, fenPly);
  if (
    game.getVariant() !== 'chess960' &&
    !fb.isChess960 &&
    cfg.bookChance > 0 &&
    currentPly <= cfg.bookMaxPly &&
    rng() < cfg.bookChance
  ) {
    const bookMove = probeOpeningBook(fb, legalMoves, rng);
    if (bookMove) {
      return {
        move: legalMoveToMoveInput(bookMove, legalMoves),
        scoreCp: 0,
        depth: 0,
        nodes: 1,
      };
    }
  }

  const ctx = new SearchContext(fb, cfg, maxTimeMs);
  const search = ctx.searchRoot();

  if (search.bestMove === 0) {
    return null;
  }

  const chosen = selectFromCandidates(
    search.candidates,
    search.bestMove,
    search.bestScore,
    cfg,
    rng
  );

  const verifiedMove = fastMoveToVerifiedInput(chosen.move, legalMoves);
  return {
    move: verifiedMove,
    scoreCp: chosen.score,
    depth: search.completedDepth,
    nodes: ctx.nodes,
  };
}
