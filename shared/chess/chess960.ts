import type { PieceType } from './types.js';

export const CHESS960_STANDARD_INDEX = 518;

// Official Scharnagl 2-knight placement table among the 5 remaining empty squares (0..4)
const KNIGHT_POSITIONS: readonly [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 3],
  [0, 4],
  [1, 2],
  [1, 3],
  [1, 4],
  [2, 3],
  [2, 4],
  [3, 4],
];

/**
 * Generates the official FIDE / Scharnagl Chess960 back-rank piece array (files a..h)
 * for position index `0..959`.
 *
 * Guarantees:
 * - Bishops occupy opposite-colored squares (one on b/d/f/h, one on a/c/e/g).
 * - King sits strictly between the two rooks.
 * - Index `518` produces the classical chess starting back rank `['r','n','b','q','k','b','n','r']`.
 */
export function generateChess960BackRank(index: number): PieceType[] {
  if (!Number.isInteger(index) || index < 0 || index > 959) {
    throw new RangeError(`Chess960 index must be an integer between 0 and 959 (got ${index})`);
  }

  const rank: (PieceType | null)[] = new Array(8).fill(null);

  // 1. Light-squared bishop on rank 1 (files b=1, d=3, f=5, h=7)
  const b1 = index % 4;
  rank[2 * b1 + 1] = 'b';
  const n2 = Math.floor(index / 4);

  // 2. Dark-squared bishop on rank 1 (files a=0, c=2, e=4, g=6)
  const b2 = n2 % 4;
  rank[2 * b2] = 'b';
  const n3 = Math.floor(n2 / 4);

  // 3. Queen on the q-th remaining empty square (0..5)
  const q = n3 % 6;
  const n4 = Math.floor(n3 / 6);
  let emptyIdx = 0;
  for (let f = 0; f < 8; f++) {
    if (rank[f] === null) {
      if (emptyIdx === q) {
        rank[f] = 'q';
        break;
      }
      emptyIdx++;
    }
  }

  // 4. Two knights among the 5 remaining empty squares (0..9)
  const [kn1, kn2] = KNIGHT_POSITIONS[n4];
  emptyIdx = 0;
  for (let f = 0; f < 8; f++) {
    if (rank[f] === null) {
      if (emptyIdx === kn1 || emptyIdx === kn2) {
        rank[f] = 'n';
      }
      emptyIdx++;
    }
  }

  // 5. Remaining 3 empty squares from left to right: Rook, King, Rook
  const rkr: readonly PieceType[] = ['r', 'k', 'r'];
  let rkrIdx = 0;
  for (let f = 0; f < 8; f++) {
    if (rank[f] === null) {
      rank[f] = rkr[rkrIdx++];
    }
  }

  return rank as PieceType[];
}

/**
 * Returns the standard starting FEN for Chess960 position `index` (`0..959`).
 * Uses `KQkq` castling rights since both rooks are outermost relative to the king.
 */
export function getChess960Fen(index: number): string {
  const backRank = generateChess960BackRank(index);
  const blackRank = backRank.join('');
  const whiteRank = blackRank.toUpperCase();
  return `${blackRank}/pppppppp/8/8/8/8/PPPPPPPP/${whiteRank} w KQkq - 0 1`;
}

/**
 * Returns a uniformly random Chess960 starting position index in `0..959`.
 */
export function randomChess960Index(rng: () => number = Math.random): number {
  const r = rng();
  if (!Number.isFinite(r) || r <= 0) return 0;
  return Math.min(959, Math.floor(r * 960));
}

/**
 * If `fen` matches one of the 960 official FIDE Chess960 starting positions,
 * returns its Scharnagl index (`0..959`); otherwise returns `undefined`.
 */
export function findChess960Index(fen: string): number | undefined {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return undefined;
  const [placement, turn, castling, ep] = parts;
  if (turn !== 'w' || ep !== '-') return undefined;
  if (castling !== 'KQkq' && !/^[A-H]{2}[a-h]{2}$/.test(castling)) return undefined;

  const ranks = placement.split('/');
  if (ranks.length !== 8) return undefined;
  if (
    ranks[1] !== 'pppppppp' ||
    ranks[2] !== '8' ||
    ranks[3] !== '8' ||
    ranks[4] !== '8' ||
    ranks[5] !== '8' ||
    ranks[6] !== 'PPPPPPPP'
  ) {
    return undefined;
  }

  const blackRank = ranks[0];
  const whiteRank = ranks[7];
  if (blackRank.length !== 8 || whiteRank.length !== 8) return undefined;
  if (whiteRank.toLowerCase() !== blackRank) return undefined;

  const pieces = blackRank.split('') as PieceType[];
  let lightBishopFile = -1;
  let darkBishopFile = -1;
  for (let f = 0; f < 8; f++) {
    if (pieces[f] === 'b') {
      if (f % 2 === 1) {
        if (lightBishopFile !== -1) return undefined;
        lightBishopFile = f;
      } else {
        if (darkBishopFile !== -1) return undefined;
        darkBishopFile = f;
      }
    }
  }
  if (lightBishopFile === -1 || darkBishopFile === -1) return undefined;

  const b1 = (lightBishopFile - 1) / 2;
  const b2 = darkBishopFile / 2;

  const afterBishops: PieceType[] = [];
  for (let f = 0; f < 8; f++) {
    if (f !== lightBishopFile && f !== darkBishopFile) {
      afterBishops.push(pieces[f]);
    }
  }
  const q = afterBishops.indexOf('q');
  if (q === -1 || afterBishops.lastIndexOf('q') !== q) return undefined;

  const afterQueen = afterBishops.filter((_, i) => i !== q);
  const knightIndices: number[] = [];
  const remaining: PieceType[] = [];
  for (let i = 0; i < afterQueen.length; i++) {
    if (afterQueen[i] === 'n') knightIndices.push(i);
    else remaining.push(afterQueen[i]);
  }
  if (knightIndices.length !== 2) return undefined;
  if (remaining.length !== 3 || remaining[0] !== 'r' || remaining[1] !== 'k' || remaining[2] !== 'r') {
    return undefined;
  }

  const n4 = KNIGHT_POSITIONS.findIndex(
    ([k1, k2]) => k1 === knightIndices[0] && k2 === knightIndices[1]
  );
  if (n4 === -1) return undefined;

  return b1 + 4 * (b2 + 4 * (q + 6 * n4));
}
