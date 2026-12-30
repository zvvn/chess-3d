import type {
  CastlingRights,
  CastlingRookFiles,
  Color,
  LegalMove,
  Piece,
  PromotionPiece,
} from './types.js';
import {
  type FideChessGame,
  STANDARD_CASTLING_ROOK_FILES,
  indexToSquare,
  squareToIndex,
} from './engine.js';

export interface QueuedPremove {
  from: string;
  to: string;
  promotion?: PromotionPiece;
}

export const MAX_PREMOVE_QUEUE = 5;

const KNIGHT_DELTAS: readonly [number, number][] = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];

const KING_DELTAS: readonly [number, number][] = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

const BISHOP_DIRS: readonly [number, number][] = [
  [-1, -1], [-1, 1], [1, -1], [1, 1],
];

const ROOK_DIRS: readonly [number, number][] = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
];

const QUEEN_DIRS: readonly [number, number][] = [...BISHOP_DIRS, ...ROOK_DIRS];

const NO_CASTLING: CastlingRights = {
  wK: false,
  wQ: false,
  bK: false,
  bQ: false,
};

function inBounds(rank: number, file: number): boolean {
  return rank >= 0 && rank < 8 && file >= 0 && file < 8;
}

function isOwnKing(board: (Piece | null)[], idx: number, playerColor: Color): boolean {
  const piece = board[idx];
  return !!piece && piece.color === playerColor && piece.type === 'k';
}

/**
 * Computes all unique algebraic target squares a friendly piece at `fromSquare`
 * could plausibly move to after the opponent's next turn (Lichess / Chess.com premove rules).
 */
export function getPremoveTargets(
  board: (Piece | null)[],
  castling: CastlingRights,
  fromSquare: string,
  playerColor: Color,
  castlingRookFiles?: CastlingRookFiles
): string[] {
  const fromIdx = squareToIndex(fromSquare);
  if (fromIdx === -1) return [];

  const piece = board[fromIdx];
  if (!piece || piece.color !== playerColor) return [];

  const r = Math.floor(fromIdx / 8);
  const f = fromIdx % 8;
  const targets = new Set<string>();

  const addIfValid = (tr: number, tf: number): void => {
    if (!inBounds(tr, tf)) return;
    const targetIdx = tr * 8 + tf;
    if (targetIdx === fromIdx) return;
    if (isOwnKing(board, targetIdx, playerColor)) return;
    targets.add(indexToSquare(targetIdx));
  };

  if (piece.type === 'p') {
    const dir = playerColor === 'w' ? 1 : -1;
    const startRank = playerColor === 'w' ? 1 : 6;

    // 1 square forward
    addIfValid(r + dir, f);

    // 2 squares forward from starting rank
    if (r === startRank) {
      addIfValid(r + 2 * dir, f);
    }

    // Both diagonal capture squares (even if currently empty, for captures or en passant)
    addIfValid(r + dir, f - 1);
    addIfValid(r + dir, f + 1);
  } else if (piece.type === 'n') {
    for (const [dr, df] of KNIGHT_DELTAS) {
      addIfValid(r + dr, f + df);
    }
  } else if (piece.type === 'b' || piece.type === 'r' || piece.type === 'q') {
    const dirs =
      piece.type === 'b'
        ? BISHOP_DIRS
        : piece.type === 'r'
          ? ROOK_DIRS
          : QUEEN_DIRS;

    for (const [dr, df] of dirs) {
      let nr = r + dr;
      let nf = f + df;
      while (inBounds(nr, nf)) {
        addIfValid(nr, nf);
        nr += dr;
        nf += df;
      }
    }
  } else if (piece.type === 'k') {
    for (const [dr, df] of KING_DELTAS) {
      addIfValid(r + dr, f + df);
    }

    // Castling premove target squares (standard & Chess960)
    const homeRank = playerColor === 'w' ? 0 : 7;
    if (r === homeRank) {
      const canK = playerColor === 'w' ? castling.wK : castling.bK;
      const canQ = playerColor === 'w' ? castling.wQ : castling.bQ;

      if (!castlingRookFiles) {
        if (f === 4) {
          if (canK) addIfValid(homeRank, 6); // g1 / g8
          if (canQ) addIfValid(homeRank, 2); // c1 / c8
        }
      } else {
        const rookFileK = playerColor === 'w' ? castlingRookFiles.wK : castlingRookFiles.bK;
        const rookFileQ = playerColor === 'w' ? castlingRookFiles.wQ : castlingRookFiles.bQ;

        if (canK && rookFileK !== null && rookFileK > f) {
          addIfValid(homeRank, 6); // g1 / g8
          if (f !== 4 || rookFileK !== 7) {
            addIfValid(homeRank, rookFileK); // Chess960 king-onto-rook target
          }
        }
        if (canQ && rookFileQ !== null && rookFileQ < f) {
          addIfValid(homeRank, 2); // c1 / c8
          if (f !== 4 || rookFileQ !== 0) {
            addIfValid(homeRank, rookFileQ); // Chess960 king-onto-rook target
          }
        }
      }
    }
  }

  return Array.from(targets);
}

/**
 * Returns true iff premoving `fromSquare` -> `toSquare` by `playerColor`
 * moves a pawn onto its promotion rank via a valid premove target square.
 */
export function isPremovePromotion(
  board: (Piece | null)[],
  fromSquare: string,
  toSquare: string,
  playerColor: Color
): boolean {
  const fromIdx = squareToIndex(fromSquare);
  const toIdx = squareToIndex(toSquare);
  if (fromIdx === -1 || toIdx === -1) return false;

  const piece = board[fromIdx];
  if (!piece || piece.color !== playerColor || piece.type !== 'p') {
    return false;
  }

  const toRank = Math.floor(toIdx / 8);
  const promoRank = playerColor === 'w' ? 7 : 0;
  if (toRank !== promoRank) return false;

  const targets = getPremoveTargets(board, NO_CASTLING, fromSquare, playerColor);
  return targets.includes(toSquare);
}

/**
 * Validates a queued premove against `game.getLegalMoves(premove.from)` in the
 * live resulting FideChessGame state. Returns the matching LegalMove or null.
 */
export function resolveQueuedPremove(
  game: FideChessGame,
  premove: QueuedPremove
): LegalMove | null {
  if (game.isGameOver()) return null;

  const piece = game.getPiece(premove.from);
  if (!piece || piece.color !== game.getTurn()) return null;

  const legalMoves = game.getLegalMoves(premove.from);

  // Accept Chess960 king-onto-rook castling premoves
  const castlingByRook = legalMoves.find(
    (m) => m.isCastling !== undefined && m.castlingRookFrom === premove.to
  );
  if (castlingByRook) {
    return castlingByRook;
  }

  let matching = legalMoves.filter((m) => m.to === premove.to);
  if (matching.length > 1 && matching.some((m) => !m.isCastling)) {
    matching = matching.filter((m) => !m.isCastling);
  }
  if (matching.length === 0) return null;

  const requiresPromotion = matching.some((m) => m.promotion !== undefined);
  if (requiresPromotion) {
    const targetPromotion: PromotionPiece = premove.promotion ?? 'q';
    return matching.find((m) => m.promotion === targetPromotion) ?? null;
  }

  return matching[0];
}

/**
 * Simulates a sequence of queued premoves for `playerColor` on a cloned copy of
 * `board` and `castling` (without mutating the inputs), handling promotions,
 * castling rook movements (both standard and Chess960), and castling-right updates.
 */
export function simulatePremoveBoard(
  board: (Piece | null)[],
  castling: CastlingRights,
  queue: readonly QueuedPremove[],
  playerColor: Color,
  castlingRookFiles: CastlingRookFiles = STANDARD_CASTLING_ROOK_FILES
): { board: (Piece | null)[]; castling: CastlingRights } {
  const simBoard: (Piece | null)[] = board.map((p) =>
    p ? { color: p.color, type: p.type } : null
  );
  const simCastling: CastlingRights = { ...castling };
  const simRookFiles: CastlingRookFiles = { ...castlingRookFiles };
  const promoRank = playerColor === 'w' ? 7 : 0;
  const homeRank = playerColor === 'w' ? 0 : 7;

  for (const pm of queue) {
    const fromIdx = squareToIndex(pm.from);
    const toIdx = squareToIndex(pm.to);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) continue;

    const moving = simBoard[fromIdx];
    if (!moving || moving.color !== playerColor) continue;
    if (isOwnKing(simBoard, toIdx, playerColor)) continue;

    // Handle castling rook movement when the king castles from its home rank (standard & Chess960)
    if (moving.type === 'k' && Math.floor(fromIdx / 8) === homeRank) {
      const fromFile = fromIdx % 8;
      const canK = playerColor === 'w' ? simCastling.wK : simCastling.bK;
      const canQ = playerColor === 'w' ? simCastling.wQ : simCastling.bQ;
      const rookFileK = playerColor === 'w' ? simRookFiles.wK : simRookFiles.bK;
      const rookFileQ = playerColor === 'w' ? simRookFiles.wQ : simRookFiles.bQ;

      let castleSide: 'K' | 'Q' | null = null;
      if (canK && rookFileK !== null && rookFileK > fromFile) {
        const rookIdxK = homeRank * 8 + rookFileK;
        const gIdx = homeRank * 8 + 6;
        if (toIdx === rookIdxK || (toIdx === gIdx && Math.abs(6 - fromFile) !== 1)) {
          castleSide = 'K';
        }
      }
      if (!castleSide && canQ && rookFileQ !== null && rookFileQ < fromFile) {
        const rookIdxQ = homeRank * 8 + rookFileQ;
        const cIdx = homeRank * 8 + 2;
        if (toIdx === rookIdxQ || (toIdx === cIdx && Math.abs(2 - fromFile) !== 1)) {
          castleSide = 'Q';
        }
      }

      if (castleSide) {
        const rookFile = castleSide === 'K' ? rookFileK! : rookFileQ!;
        const rookFromIdx = homeRank * 8 + rookFile;
        const kingDestIdx = homeRank * 8 + (castleSide === 'K' ? 6 : 2);
        const rookDestIdx = homeRank * 8 + (castleSide === 'K' ? 5 : 3);
        const rook = simBoard[rookFromIdx];
        const hasRook = !!rook && rook.color === playerColor && rook.type === 'r';

        // Clear both starting squares before placing destinations (handles Chess960 swaps)
        simBoard[fromIdx] = null;
        if (hasRook) simBoard[rookFromIdx] = null;
        simBoard[kingDestIdx] = { color: playerColor, type: 'k' };
        if (hasRook) simBoard[rookDestIdx] = { color: playerColor, type: 'r' };

        if (playerColor === 'w') {
          simCastling.wK = false;
          simCastling.wQ = false;
          simRookFiles.wK = null;
          simRookFiles.wQ = null;
        } else {
          simCastling.bK = false;
          simCastling.bQ = false;
          simRookFiles.bK = null;
          simRookFiles.bQ = null;
        }
        continue;
      }
    }

    const toRank = Math.floor(toIdx / 8);
    const nextType =
      moving.type === 'p' && toRank === promoRank
        ? (pm.promotion ?? 'q')
        : moving.type;

    simBoard[fromIdx] = null;
    simBoard[toIdx] = { color: playerColor, type: nextType };

    // Update castling rights whenever king or castling rook squares are vacated/occupied
    if (moving.type === 'k') {
      if (playerColor === 'w') {
        simCastling.wK = false;
        simCastling.wQ = false;
        simRookFiles.wK = null;
        simRookFiles.wQ = null;
      } else {
        simCastling.bK = false;
        simCastling.bQ = false;
        simRookFiles.bK = null;
        simRookFiles.bQ = null;
      }
    }

    const wQSq = simRookFiles.wQ !== null ? indexToSquare(simRookFiles.wQ) : 'a1';
    const wKSq = simRookFiles.wK !== null ? indexToSquare(simRookFiles.wK) : 'h1';
    const bQSq = simRookFiles.bQ !== null ? indexToSquare(56 + simRookFiles.bQ) : 'a8';
    const bKSq = simRookFiles.bK !== null ? indexToSquare(56 + simRookFiles.bK) : 'h8';

    if (pm.from === wQSq || pm.to === wQSq) {
      simCastling.wQ = false;
      simRookFiles.wQ = null;
    }
    if (pm.from === wKSq || pm.to === wKSq) {
      simCastling.wK = false;
      simRookFiles.wK = null;
    }
    if (pm.from === bQSq || pm.to === bQSq) {
      simCastling.bQ = false;
      simRookFiles.bQ = null;
    }
    if (pm.from === bKSq || pm.to === bKSq) {
      simCastling.bK = false;
      simRookFiles.bK = null;
    }
  }

  return { board: simBoard, castling: simCastling };
}

/**
 * Computes premove targets for `fromSquare` after simulating all already-queued
 * premoves in `queue`, enabling chained multi-step premoves with the same piece
 * or across multiple friendly pieces.
 */
export function getChainedPremoveTargets(
  board: (Piece | null)[],
  castling: CastlingRights,
  queue: readonly QueuedPremove[],
  fromSquare: string,
  playerColor: Color,
  castlingRookFiles?: CastlingRookFiles
): string[] {
  const sim = simulatePremoveBoard(board, castling, queue, playerColor, castlingRookFiles);
  return getPremoveTargets(sim.board, sim.castling, fromSquare, playerColor, castlingRookFiles);
}

/**
 * Returns true iff premoving `fromSquare` -> `toSquare` by `playerColor` after
 * simulating all already-queued premoves in `queue` promotes a pawn.
 */
export function isChainedPremovePromotion(
  board: (Piece | null)[],
  castling: CastlingRights,
  queue: readonly QueuedPremove[],
  fromSquare: string,
  toSquare: string,
  playerColor: Color,
  castlingRookFiles?: CastlingRookFiles
): boolean {
  const sim = simulatePremoveBoard(board, castling, queue, playerColor, castlingRookFiles);
  return isPremovePromotion(sim.board, fromSquare, toSquare, playerColor);
}

/**
 * Pops the head premove from `queue` without mutating the input array.
 */
export function popNextPremove(
  queue: readonly QueuedPremove[]
): { next: QueuedPremove | null; rest: QueuedPremove[] } {
  if (queue.length === 0) {
    return { next: null, rest: [] };
  }
  const [next, ...rest] = queue;
  return { next, rest };
}

