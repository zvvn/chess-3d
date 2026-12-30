import type {
  CastlingRights,
  CastlingRookFiles,
  ChessVariant,
  ClaimableDraws,
  Color,
  GameResult,
  LegalMove,
  MoveInput,
  MoveRecord,
  Piece,
  PieceType,
  PromotionPiece,
  SerializedGameState,
  TerminationReason,
} from './types.js';
import { getChess960Fen, randomChess960Index } from './chess960.js';

export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const STANDARD_CASTLING_ROOK_FILES: CastlingRookFiles = {
  wK: 7,
  wQ: 0,
  bK: 7,
  bQ: 0,
};

const FILES = 'abcdefgh';
const PROMOTION_PIECES: readonly PromotionPiece[] = ['q', 'r', 'b', 'n'];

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

export function oppositeColor(color: Color): Color {
  return color === 'w' ? 'b' : 'w';
}

export function squareToIndex(sq: string): number {
  if (sq.length !== 2) return -1;
  const file = FILES.indexOf(sq[0]);
  const rank = Number(sq[1]) - 1;
  if (file < 0 || file > 7 || !Number.isInteger(rank) || rank < 0 || rank > 7) return -1;
  return rank * 8 + file;
}

export function indexToSquare(idx: number): string {
  const rank = Math.floor(idx / 8);
  const file = idx % 8;
  return `${FILES[file]}${rank + 1}`;
}

export function squareColor(idx: number): 0 | 1 {
  const rank = Math.floor(idx / 8);
  const file = idx % 8;
  // a1 (0,0) is dark (0); b1 (1,0) is light (1)
  return ((rank + file) % 2) as 0 | 1;
}

function inBounds(rank: number, file: number): boolean {
  return rank >= 0 && rank < 8 && file >= 0 && file < 8;
}

function cloneBoard(board: (Piece | null)[]): (Piece | null)[] {
  return board.map((p) => (p ? { color: p.color, type: p.type } : null));
}

function pieceToFenChar(p: Piece): string {
  return p.color === 'w' ? p.type.toUpperCase() : p.type;
}

function fenCharToPiece(ch: string): Piece | null {
  const lower = ch.toLowerCase();
  if (!'pnbrqk'.includes(lower)) return null;
  return {
    color: ch === ch.toUpperCase() ? 'w' : 'b',
    type: lower as PieceType,
  };
}

function findKingIndex(board: (Piece | null)[], color: Color): number {
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && p.color === color && p.type === 'k') return i;
  }
  return -1;
}

export function isSquareAttackedBy(
  board: (Piece | null)[],
  targetIdx: number,
  attackerColor: Color
): boolean {
  const tr = Math.floor(targetIdx / 8);
  const tf = targetIdx % 8;

  // Pawn attacks: white pawns attack upward (+1 rank), black pawns downward (-1 rank)
  const pawnSourceRank = attackerColor === 'w' ? tr - 1 : tr + 1;
  if (pawnSourceRank >= 0 && pawnSourceRank < 8) {
    for (const df of [-1, 1]) {
      const pf = tf + df;
      if (pf >= 0 && pf < 8) {
        const p = board[pawnSourceRank * 8 + pf];
        if (p && p.color === attackerColor && p.type === 'p') return true;
      }
    }
  }

  // Knight attacks
  for (const [dr, df] of KNIGHT_DELTAS) {
    const nr = tr + dr;
    const nf = tf + df;
    if (inBounds(nr, nf)) {
      const p = board[nr * 8 + nf];
      if (p && p.color === attackerColor && p.type === 'n') return true;
    }
  }

  // King attacks
  for (const [dr, df] of KING_DELTAS) {
    const kr = tr + dr;
    const kf = tf + df;
    if (inBounds(kr, kf)) {
      const p = board[kr * 8 + kf];
      if (p && p.color === attackerColor && p.type === 'k') return true;
    }
  }

  // Diagonal rays (Bishop / Queen)
  for (const [dr, df] of BISHOP_DIRS) {
    let r = tr + dr;
    let f = tf + df;
    while (inBounds(r, f)) {
      const p = board[r * 8 + f];
      if (p) {
        if (p.color === attackerColor && (p.type === 'b' || p.type === 'q')) return true;
        break;
      }
      r += dr;
      f += df;
    }
  }

  // Orthogonal rays (Rook / Queen)
  for (const [dr, df] of ROOK_DIRS) {
    let r = tr + dr;
    let f = tf + df;
    while (inBounds(r, f)) {
      const p = board[r * 8 + f];
      if (p) {
        if (p.color === attackerColor && (p.type === 'r' || p.type === 'q')) return true;
        break;
      }
      r += dr;
      f += df;
    }
  }

  return false;
}

export function isKingInCheck(board: (Piece | null)[], color: Color): boolean {
  const kingIdx = findKingIndex(board, color);
  if (kingIdx === -1) return false;
  return isSquareAttackedBy(board, kingIdx, oppositeColor(color));
}

function applyMoveToBoardCopy(board: (Piece | null)[], move: LegalMove): (Piece | null)[] {
  const next = cloneBoard(board);
  const moving = next[move.fromIndex];

  if (move.isCastling) {
    const rank = move.color === 'w' ? 0 : 7;
    const rookFromIdx = move.castlingRookFrom
      ? squareToIndex(move.castlingRookFrom)
      : rank * 8 + (move.isCastling === 'K' ? 7 : 0);
    const rookToIdx = move.castlingRookTo
      ? squareToIndex(move.castlingRookTo)
      : rank * 8 + (move.isCastling === 'K' ? 5 : 3);
    // Clear both starting squares first (handles Chess960 swaps & stationary king/rook!)
    next[move.fromIndex] = null;
    if (rookFromIdx >= 0) next[rookFromIdx] = null;
    next[move.toIndex] = { color: move.color, type: 'k' };
    if (rookToIdx >= 0) next[rookToIdx] = { color: move.color, type: 'r' };
    return next;
  }

  next[move.fromIndex] = null;

  if (move.isEnPassant && move.capturedSquare) {
    next[squareToIndex(move.capturedSquare)] = null;
  }

  next[move.toIndex] = {
    color: move.color,
    type: move.promotion ?? moving!.type,
  };

  return next;
}

function generateLegalMovesForPosition(
  board: (Piece | null)[],
  turn: Color,
  castling: CastlingRights,
  enPassantIndex: number | null,
  castlingRookFiles: CastlingRookFiles = STANDARD_CASTLING_ROOK_FILES
): LegalMove[] {
  const pseudo: LegalMove[] = [];
  const enemy = oppositeColor(turn);

  for (let idx = 0; idx < 64; idx++) {
    const p = board[idx];
    if (!p || p.color !== turn) continue;

    const r = Math.floor(idx / 8);
    const f = idx % 8;
    const fromSq = indexToSquare(idx);

    if (p.type === 'p') {
      const dir = turn === 'w' ? 1 : -1;
      const startRank = turn === 'w' ? 1 : 6;
      const promoRank = turn === 'w' ? 7 : 0;

      // Single push
      const oneR = r + dir;
      if (inBounds(oneR, f)) {
        const oneIdx = oneR * 8 + f;
        if (!board[oneIdx]) {
          const toSq = indexToSquare(oneIdx);
          if (oneR === promoRank) {
            for (const promo of PROMOTION_PIECES) {
              pseudo.push({
                from: fromSq,
                to: toSq,
                fromIndex: idx,
                toIndex: oneIdx,
                piece: 'p',
                color: turn,
                promotion: promo,
              });
            }
          } else {
            pseudo.push({
              from: fromSq,
              to: toSq,
              fromIndex: idx,
              toIndex: oneIdx,
              piece: 'p',
              color: turn,
            });
            // Double push from starting rank
            if (r === startRank) {
              const twoR = r + 2 * dir;
              const twoIdx = twoR * 8 + f;
              if (!board[twoIdx]) {
                pseudo.push({
                  from: fromSq,
                  to: indexToSquare(twoIdx),
                  fromIndex: idx,
                  toIndex: twoIdx,
                  piece: 'p',
                  color: turn,
                  isDoublePawnPush: true,
                });
              }
            }
          }
        }
      }

      // Diagonal captures & En Passant (FIDE 3.7.3.1 & 3.7.3.2)
      for (const df of [-1, 1]) {
        const cf = f + df;
        const cr = r + dir;
        if (!inBounds(cr, cf)) continue;
        const targetIdx = cr * 8 + cf;
        const targetPiece = board[targetIdx];
        const toSq = indexToSquare(targetIdx);

        if (targetPiece && targetPiece.color === enemy) {
          if (cr === promoRank) {
            for (const promo of PROMOTION_PIECES) {
              pseudo.push({
                from: fromSq,
                to: toSq,
                fromIndex: idx,
                toIndex: targetIdx,
                piece: 'p',
                color: turn,
                captured: targetPiece.type,
                capturedSquare: toSq,
                promotion: promo,
              });
            }
          } else {
            pseudo.push({
              from: fromSq,
              to: toSq,
              fromIndex: idx,
              toIndex: targetIdx,
              piece: 'p',
              color: turn,
              captured: targetPiece.type,
              capturedSquare: toSq,
            });
          }
        } else if (enPassantIndex !== null && targetIdx === enPassantIndex) {
          const capIdx = r * 8 + cf;
          const capPiece = board[capIdx];
          if (capPiece && capPiece.color === enemy && capPiece.type === 'p') {
            pseudo.push({
              from: fromSq,
              to: toSq,
              fromIndex: idx,
              toIndex: targetIdx,
              piece: 'p',
              color: turn,
              captured: 'p',
              capturedSquare: indexToSquare(capIdx),
              isEnPassant: true,
            });
          }
        }
      }
    } else if (p.type === 'n') {
      for (const [dr, df] of KNIGHT_DELTAS) {
        const nr = r + dr;
        const nf = f + df;
        if (!inBounds(nr, nf)) continue;
        const targetIdx = nr * 8 + nf;
        const targetPiece = board[targetIdx];
        if (!targetPiece || targetPiece.color === enemy) {
          const toSq = indexToSquare(targetIdx);
          pseudo.push({
            from: fromSq,
            to: toSq,
            fromIndex: idx,
            toIndex: targetIdx,
            piece: 'n',
            color: turn,
            captured: targetPiece?.type,
            capturedSquare: targetPiece ? toSq : undefined,
          });
        }
      }
    } else if (p.type === 'b' || p.type === 'r' || p.type === 'q') {
      const dirs = p.type === 'b' ? BISHOP_DIRS : p.type === 'r' ? ROOK_DIRS : QUEEN_DIRS;
      for (const [dr, df] of dirs) {
        let nr = r + dr;
        let nf = f + df;
        while (inBounds(nr, nf)) {
          const targetIdx = nr * 8 + nf;
          const targetPiece = board[targetIdx];
          if (!targetPiece) {
            pseudo.push({
              from: fromSq,
              to: indexToSquare(targetIdx),
              fromIndex: idx,
              toIndex: targetIdx,
              piece: p.type,
              color: turn,
            });
          } else {
            if (targetPiece.color === enemy) {
              const toSq = indexToSquare(targetIdx);
              pseudo.push({
                from: fromSq,
                to: toSq,
                fromIndex: idx,
                toIndex: targetIdx,
                piece: p.type,
                color: turn,
                captured: targetPiece.type,
                capturedSquare: toSq,
              });
            }
            break;
          }
          nr += dr;
          nf += df;
        }
      }
    } else if (p.type === 'k') {
      for (const [dr, df] of KING_DELTAS) {
        const nr = r + dr;
        const nf = f + df;
        if (!inBounds(nr, nf)) continue;
        const targetIdx = nr * 8 + nf;
        const targetPiece = board[targetIdx];
        if (!targetPiece || targetPiece.color === enemy) {
          const toSq = indexToSquare(targetIdx);
          pseudo.push({
            from: fromSq,
            to: toSq,
            fromIndex: idx,
            toIndex: targetIdx,
            piece: 'k',
            color: turn,
            captured: targetPiece?.type,
            capturedSquare: targetPiece ? toSq : undefined,
          });
        }
      }

      // Castling (FIDE Article 3.8.2 & FIDE Guidelines II Chess960 Rules)
      const homeRank = turn === 'w' ? 0 : 7;
      if (r === homeRank) {
        const kingFile = f;
        const sides: readonly ('K' | 'Q')[] = ['K', 'Q'];
        for (const side of sides) {
          const hasRight =
            side === 'K'
              ? (turn === 'w' ? castling.wK : castling.bK)
              : (turn === 'w' ? castling.wQ : castling.bQ);
          if (!hasRight) continue;

          const rookFile =
            side === 'K'
              ? (turn === 'w' ? castlingRookFiles.wK : castlingRookFiles.bK)
              : (turn === 'w' ? castlingRookFiles.wQ : castlingRookFiles.bQ);
          if (rookFile === null) continue;
          if (side === 'K' && rookFile <= kingFile) continue;
          if (side === 'Q' && rookFile >= kingFile) continue;

          const rookStartIdx = homeRank * 8 + rookFile;
          const rook = board[rookStartIdx];
          if (!rook || rook.color !== turn || rook.type !== 'r') continue;

          const kingDestFile = side === 'K' ? 6 : 2;
          const rookDestFile = side === 'K' ? 5 : 3;

          // Every square between king start & dest AND rook start & dest must be empty
          // except the castling king and castling rook themselves.
          const minClear = Math.min(kingFile, kingDestFile, rookFile, rookDestFile);
          const maxClear = Math.max(kingFile, kingDestFile, rookFile, rookDestFile);
          let blocked = false;
          for (let sf = minClear; sf <= maxClear; sf++) {
            if (sf !== kingFile && sf !== rookFile && board[homeRank * 8 + sf] !== null) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;

          // King start, every transit square, and destination must not be attacked by enemy
          const minKing = Math.min(kingFile, kingDestFile);
          const maxKing = Math.max(kingFile, kingDestFile);
          let attacked = false;
          for (let sf = minKing; sf <= maxKing; sf++) {
            if (isSquareAttackedBy(board, homeRank * 8 + sf, enemy)) {
              attacked = true;
              break;
            }
          }
          if (attacked) continue;

          const kingDestIdx = homeRank * 8 + kingDestFile;
          const rookDestIdx = homeRank * 8 + rookDestFile;
          pseudo.push({
            from: fromSq,
            to: indexToSquare(kingDestIdx),
            fromIndex: idx,
            toIndex: kingDestIdx,
            piece: 'k',
            color: turn,
            isCastling: side,
            castlingRookFrom: indexToSquare(rookStartIdx),
            castlingRookTo: indexToSquare(rookDestIdx),
          });
        }
      }
    }
  }

  // Strictly filter out any move leaving mover's own king in check (FIDE 3.9),
  // which also rejects Chess960 castling if moving the castling rook exposes a rank X-ray check.
  return pseudo.filter((mv) => {
    const nextBoard = applyMoveToBoardCopy(board, mv);
    return !isKingInCheck(nextBoard, turn);
  });
}

function updateCastlingRights(
  rights: CastlingRights,
  rookFiles: CastlingRookFiles,
  move: LegalMove
): { castling: CastlingRights; castlingRookFiles: CastlingRookFiles } {
  const next = { ...rights };
  const nextFiles = { ...rookFiles };

  if (move.piece === 'k') {
    if (move.color === 'w') {
      next.wK = false;
      next.wQ = false;
      nextFiles.wK = null;
      nextFiles.wQ = null;
    } else {
      next.bK = false;
      next.bQ = false;
      nextFiles.bK = null;
      nextFiles.bQ = null;
    }
  }

  // Rook moved from its castling square OR opponent captured on that square
  if (next.wQ) {
    const sq = nextFiles.wQ !== null ? indexToSquare(nextFiles.wQ) : 'a1';
    if (move.from === sq || move.to === sq) {
      next.wQ = false;
      nextFiles.wQ = null;
    }
  }
  if (next.wK) {
    const sq = nextFiles.wK !== null ? indexToSquare(nextFiles.wK) : 'h1';
    if (move.from === sq || move.to === sq) {
      next.wK = false;
      nextFiles.wK = null;
    }
  }
  if (next.bQ) {
    const sq = nextFiles.bQ !== null ? indexToSquare(56 + nextFiles.bQ) : 'a8';
    if (move.from === sq || move.to === sq) {
      next.bQ = false;
      nextFiles.bQ = null;
    }
  }
  if (next.bK) {
    const sq = nextFiles.bK !== null ? indexToSquare(56 + nextFiles.bK) : 'h8';
    if (move.from === sq || move.to === sq) {
      next.bK = false;
      nextFiles.bK = null;
    }
  }

  return { castling: next, castlingRookFiles: nextFiles };
}

function findHomeRankKingFile(board: (Piece | null)[], color: Color): number {
  const rank = color === 'w' ? 0 : 7;
  for (let f = 0; f < 8; f++) {
    const p = board[rank * 8 + f];
    if (p && p.color === color && p.type === 'k') return f;
  }
  return -1;
}

function findHomeRankRookFiles(board: (Piece | null)[], color: Color): number[] {
  const rank = color === 'w' ? 0 : 7;
  const files: number[] = [];
  for (let f = 0; f < 8; f++) {
    const p = board[rank * 8 + f];
    if (p && p.color === color && p.type === 'r') files.push(f);
  }
  return files;
}

function parseCastlingField(
  board: (Piece | null)[],
  castlingStr: string
): {
  castling: CastlingRights;
  castlingRookFiles: CastlingRookFiles;
  isChess960Geometry: boolean;
} {
  if (castlingStr !== '-' && !/^[KQkqA-Ha-h]+$/.test(castlingStr)) {
    throw new Error(`Invalid castling field in FEN: "${castlingStr}"`);
  }

  const castling: CastlingRights = { wK: false, wQ: false, bK: false, bQ: false };
  const castlingRookFiles: CastlingRookFiles = { wK: null, wQ: null, bK: null, bQ: null };

  if (castlingStr === '-') {
    return { castling, castlingRookFiles, isChess960Geometry: false };
  }

  const wKingFile = findHomeRankKingFile(board, 'w');
  const bKingFile = findHomeRankKingFile(board, 'b');
  const wRooks = findHomeRankRookFiles(board, 'w');
  const bRooks = findHomeRankRookFiles(board, 'b');

  let usedShredder = false;

  if (castlingStr.includes('K')) {
    castling.wK = true;
    if (wKingFile !== -1) {
      const rightRooks = wRooks.filter((rf) => rf > wKingFile);
      castlingRookFiles.wK = rightRooks.length > 0 ? rightRooks[rightRooks.length - 1] : null;
    }
  }
  if (castlingStr.includes('Q')) {
    castling.wQ = true;
    if (wKingFile !== -1) {
      const leftRooks = wRooks.filter((rf) => rf < wKingFile);
      castlingRookFiles.wQ = leftRooks.length > 0 ? leftRooks[0] : null;
    }
  }
  if (castlingStr.includes('k')) {
    castling.bK = true;
    if (bKingFile !== -1) {
      const rightRooks = bRooks.filter((rf) => rf > bKingFile);
      castlingRookFiles.bK = rightRooks.length > 0 ? rightRooks[rightRooks.length - 1] : null;
    }
  }
  if (castlingStr.includes('q')) {
    castling.bQ = true;
    if (bKingFile !== -1) {
      const leftRooks = bRooks.filter((rf) => rf < bKingFile);
      castlingRookFiles.bQ = leftRooks.length > 0 ? leftRooks[0] : null;
    }
  }

  // Shredder-FEN / X-FEN file letters (A-H for White, a-h for Black)
  for (const ch of castlingStr) {
    if (ch >= 'A' && ch <= 'H') {
      usedShredder = true;
      const file = ch.charCodeAt(0) - 65;
      if (wKingFile !== -1) {
        if (file > wKingFile) {
          castling.wK = true;
          castlingRookFiles.wK = file;
        } else if (file < wKingFile) {
          castling.wQ = true;
          castlingRookFiles.wQ = file;
        }
      }
    } else if (ch >= 'a' && ch <= 'h') {
      usedShredder = true;
      const file = ch.charCodeAt(0) - 97;
      if (bKingFile !== -1) {
        if (file > bKingFile) {
          castling.bK = true;
          castlingRookFiles.bK = file;
        } else if (file < bKingFile) {
          castling.bQ = true;
          castlingRookFiles.bQ = file;
        }
      }
    }
  }

  const isChess960Geometry =
    usedShredder ||
    (castling.wK && castlingRookFiles.wK !== null && (wKingFile !== 4 || castlingRookFiles.wK !== 7)) ||
    (castling.wQ && castlingRookFiles.wQ !== null && (wKingFile !== 4 || castlingRookFiles.wQ !== 0)) ||
    (castling.bK && castlingRookFiles.bK !== null && (bKingFile !== 4 || castlingRookFiles.bK !== 7)) ||
    (castling.bQ && castlingRookFiles.bQ !== null && (bKingFile !== 4 || castlingRookFiles.bQ !== 0));

  return { castling, castlingRookFiles, isChess960Geometry };
}

function boardToPlacementFen(board: (Piece | null)[]): string {
  const ranks: string[] = [];
  for (let r = 7; r >= 0; r--) {
    let empty = 0;
    let row = '';
    for (let f = 0; f < 8; f++) {
      const p = board[r * 8 + f];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        row += pieceToFenChar(p);
      }
    }
    if (empty > 0) row += String(empty);
    ranks.push(row);
  }
  return ranks.join('/');
}

/**
 * Encodes castling rights in X-FEN format: uses standard `KQkq` whenever the castling rook
 * is the outermost friendly rook on its side of the king (which covers all standard chess and
 * all 960 Chess960 starting positions), falling back to Shredder-FEN file letters (`A-H`/`a-h`)
 * only when another friendly rook occupies a further-out square on the same side.
 */
function castlingToString(
  board: (Piece | null)[],
  c: CastlingRights,
  rookFiles: CastlingRookFiles
): string {
  const wKingFile = findHomeRankKingFile(board, 'w');
  const bKingFile = findHomeRankKingFile(board, 'b');
  const wRooks = findHomeRankRookFiles(board, 'w');
  const bRooks = findHomeRankRookFiles(board, 'b');

  let s = '';
  if (c.wK) {
    const rf = rookFiles.wK;
    const needsFile = rf !== null && wKingFile !== -1 && wRooks.some((r) => r > rf);
    s += needsFile ? FILES[rf].toUpperCase() : 'K';
  }
  if (c.wQ) {
    const rf = rookFiles.wQ;
    const needsFile = rf !== null && wKingFile !== -1 && wRooks.some((r) => r < rf);
    s += needsFile ? FILES[rf].toUpperCase() : 'Q';
  }
  if (c.bK) {
    const rf = rookFiles.bK;
    const needsFile = rf !== null && bKingFile !== -1 && bRooks.some((r) => r > rf);
    s += needsFile ? FILES[rf] : 'k';
  }
  if (c.bQ) {
    const rf = rookFiles.bQ;
    const needsFile = rf !== null && bKingFile !== -1 && bRooks.some((r) => r < rf);
    s += needsFile ? FILES[rf] : 'q';
  }
  return s || '-';
}

/**
 * FIDE Article 9.2.2 Position Identity Key:
 * Two positions are considered the same if and only if:
 *  1. Same piece placement on all 64 squares
 *  2. Same player has the move
 *  3. Same castling rights remain
 *  4. Same LEGAL en passant capture availability (an EP target square only distinguishes
 *     positions if at least one legal en passant capture actually exists!)
 */
function computeFidePositionKey(
  board: (Piece | null)[],
  turn: Color,
  castling: CastlingRights,
  enPassantIndex: number | null,
  castlingRookFiles: CastlingRookFiles = STANDARD_CASTLING_ROOK_FILES,
  legalMoves?: LegalMove[]
): string {
  const placement = boardToPlacementFen(board);
  const castleStr = castlingToString(board, castling, castlingRookFiles);
  let epStr = '-';
  if (enPassantIndex !== null) {
    const moves =
      legalMoves ??
      generateLegalMovesForPosition(board, turn, castling, enPassantIndex, castlingRookFiles);
    const hasLegalEp = moves.some((m) => m.isEnPassant);
    if (hasLegalEp) {
      epStr = indexToSquare(enPassantIndex);
    }
  }
  return `${placement} ${turn} ${castleStr} ${epStr}`;
}

interface MaterialSummary {
  pawns: number;
  rooks: number;
  queens: number;
  knights: number;
  lightBishops: number;
  darkBishops: number;
}

function summarizeMaterial(board: (Piece | null)[], color: Color): MaterialSummary {
  const m: MaterialSummary = {
    pawns: 0,
    rooks: 0,
    queens: 0,
    knights: 0,
    lightBishops: 0,
    darkBishops: 0,
  };
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p || p.color !== color) continue;
    if (p.type === 'p') m.pawns++;
    else if (p.type === 'r') m.rooks++;
    else if (p.type === 'q') m.queens++;
    else if (p.type === 'n') m.knights++;
    else if (p.type === 'b') {
      if (squareColor(i) === 1) m.lightBishops++;
      else m.darkBishops++;
    }
  }
  return m;
}

/**
 * FIDE Article 5.2.2 — Dead Position (Insufficient Mating Material):
 * Automatically drawn when neither player can checkmate the opponent's king
 * by ANY series of legal moves (including helpmate).
 *
 * Exact FIDE dead positions (unblocked standard material):
 *  - K vs K
 *  - K+B vs K (or multiple same-colored bishops vs K)
 *  - K+N vs K
 *  - K+B(s) vs K+B(s) where ALL bishops on the board share the exact same square color
 */
export function isFideDeadPosition(board: (Piece | null)[]): boolean {
  const w = summarizeMaterial(board, 'w');
  const b = summarizeMaterial(board, 'b');

  if (w.pawns + b.pawns + w.rooks + b.rooks + w.queens + b.queens > 0) {
    return false;
  }

  const wBishops = w.lightBishops + w.darkBishops;
  const bBishops = b.lightBishops + b.darkBishops;
  const wMinor = w.knights + wBishops;
  const bMinor = b.knights + bBishops;

  // K vs K
  if (wMinor === 0 && bMinor === 0) return true;

  // K+N vs K or K vs K+N
  if ((w.knights === 1 && wBishops === 0 && bMinor === 0) ||
      (b.knights === 1 && bBishops === 0 && wMinor === 0)) {
    return true;
  }

  // Only kings and bishops: dead iff all bishops across BOTH sides sit on the same square color
  if (w.knights === 0 && b.knights === 0) {
    const totalLight = w.lightBishops + b.lightBishops;
    const totalDark = w.darkBishops + b.darkBishops;
    if (totalLight === 0 || totalDark === 0) {
      return true;
    }
  }

  return false;
}

/**
 * FIDE Article 6.9 — Flag Fall / Timeout Checkmate Possibility Check:
 * Returns true if `attacker` can checkmate `defender` by ANY series of legal moves.
 * If false when `defender` runs out of time, the game is a DRAW under FIDE Article 6.9.
 *
 * Mathematically verified corner-helpmate analysis:
 *  - Any pawn, rook, queen, 2+ knights, bishop+knight, or opposite-colored bishop pair -> CAN mate.
 *  - Lone king -> CANNOT mate.
 *  - Lone K + single Knight -> CAN mate iff defender has any pawn, rook, bishop, or knight
 *    (lone King cannot be mated; K+Queen(s) cannot be mated because a Queen blocking any corner-adjacent
 *    square a7/b8/b7 always attacks both knight checking squares b6 and c7).
 *  - Lone K + Bishop(s) of a single square color C -> CAN mate iff defender has any pawn, knight,
 *    or bishop of opposite color (1 - C) (rooks/queens/same-color bishops cannot self-block without
 *    being able to capture or interpose against the mating bishop).
 */
export function canColorPotentiallyCheckmate(
  board: (Piece | null)[],
  attacker: Color
): boolean {
  const a = summarizeMaterial(board, attacker);
  const d = summarizeMaterial(board, oppositeColor(attacker));

  if (a.pawns > 0 || a.rooks > 0 || a.queens > 0) return true;
  if (a.knights >= 2) return true;
  if (a.lightBishops > 0 && a.darkBishops > 0) return true;
  if (a.knights >= 1 && (a.lightBishops > 0 || a.darkBishops > 0)) return true;

  // Lone King
  if (a.knights === 0 && a.lightBishops === 0 && a.darkBishops === 0) {
    return false;
  }

  // K + single Knight
  if (a.knights === 1 && a.lightBishops === 0 && a.darkBishops === 0) {
    return d.pawns > 0 || d.rooks > 0 || d.knights > 0 || d.lightBishops > 0 || d.darkBishops > 0;
  }

  // K + light-squared Bishop(s) only
  if (a.lightBishops > 0 && a.darkBishops === 0 && a.knights === 0) {
    return d.pawns > 0 || d.knights > 0 || d.darkBishops > 0;
  }

  // K + dark-squared Bishop(s) only
  if (a.darkBishops > 0 && a.lightBishops === 0 && a.knights === 0) {
    return d.pawns > 0 || d.knights > 0 || d.lightBishops > 0;
  }

  return false;
}

function formatSan(
  move: LegalMove,
  allLegalMoves: LegalMove[],
  isCheck: boolean,
  isCheckmate: boolean
): string {
  let san = '';
  if (move.isCastling === 'K') {
    san = 'O-O';
  } else if (move.isCastling === 'Q') {
    san = 'O-O-O';
  } else {
    if (move.piece !== 'p') {
      san += move.piece.toUpperCase();
      // Disambiguation per FIDE Appendix C.10
      const ambiguous = allLegalMoves.filter(
        (m) => m.piece === move.piece && m.to === move.to && m.from !== move.from
      );
      if (ambiguous.length > 0) {
        const sameFile = ambiguous.some((m) => m.from[0] === move.from[0]);
        const sameRank = ambiguous.some((m) => m.from[1] === move.from[1]);
        if (!sameFile) {
          san += move.from[0];
        } else if (!sameRank) {
          san += move.from[1];
        } else {
          san += move.from;
        }
      }
    } else if (move.captured) {
      san += move.from[0];
    }

    if (move.captured) {
      san += 'x';
    }
    san += move.to;

    if (move.promotion) {
      san += '=' + move.promotion.toUpperCase();
    }
  }

  if (isCheckmate) san += '#';
  else if (isCheck) san += '+';
  return san;
}

export class FideChessGame {
  private board: (Piece | null)[] = new Array(64).fill(null);
  private turn: Color = 'w';
  private castling: CastlingRights = { wK: true, wQ: true, bK: true, bQ: true };
  private castlingRookFiles: CastlingRookFiles = { ...STANDARD_CASTLING_ROOK_FILES };
  private variant: ChessVariant = 'standard';
  private chess960Index?: number;
  private enPassantIndex: number | null = null;
  private halfmoveClock = 0;
  private fullmoveNumber = 1;
  private initialFen: string = INITIAL_FEN;
  private history: MoveRecord[] = [];
  private positionCounts: Map<string, number> = new Map();
  private capturedByWhite: PieceType[] = [];
  private capturedByBlack: PieceType[] = [];
  private result: GameResult = '*';
  private termination: TerminationReason | null = null;
  private winner: Color | null = null;
  private drawOfferFrom: Color | null = null;

  constructor(
    fen: string = INITIAL_FEN,
    opts?: { variant?: ChessVariant; chess960Index?: number }
  ) {
    this.loadFen(fen, opts);
  }

  public static createChess960(index?: number): FideChessGame {
    const idx = index !== undefined ? index : randomChess960Index();
    const fen = getChess960Fen(idx);
    return new FideChessGame(fen, { variant: 'chess960', chess960Index: idx });
  }

  public loadFen(
    fen: string,
    opts?: { variant?: ChessVariant; chess960Index?: number }
  ): void {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) {
      throw new Error(`Invalid FEN: "${fen}"`);
    }
    const [placement, activeColor, castlingStr, epStr, halfStr = '0', fullStr = '1'] = parts;
    const ranks = placement.split('/');
    if (ranks.length !== 8) {
      throw new Error(`Invalid FEN board placement: "${placement}"`);
    }

    const nextBoard: (Piece | null)[] = new Array(64).fill(null);
    for (let fenRank = 0; fenRank < 8; fenRank++) {
      const r = 7 - fenRank;
      let f = 0;
      for (const ch of ranks[fenRank]) {
        if (ch >= '1' && ch <= '8') {
          f += Number(ch);
        } else {
          const piece = fenCharToPiece(ch);
          if (!piece || f > 7) {
            throw new Error(`Invalid FEN character "${ch}" in rank ${r + 1}`);
          }
          nextBoard[r * 8 + f] = piece;
          f++;
        }
      }
      if (f !== 8) {
        throw new Error(`Invalid FEN rank length on rank ${r + 1}`);
      }
    }

    if (activeColor !== 'w' && activeColor !== 'b') {
      throw new Error(`Invalid active color in FEN: "${activeColor}"`);
    }

    const epIdx = epStr === '-' ? null : squareToIndex(epStr);
    if (epStr !== '-' && epIdx === -1) {
      throw new Error(`Invalid en passant square in FEN: "${epStr}"`);
    }

    const parsedCastling = parseCastlingField(nextBoard, castlingStr);

    this.board = nextBoard;
    this.turn = activeColor;
    this.castling = parsedCastling.castling;
    this.castlingRookFiles = parsedCastling.castlingRookFiles;
    this.chess960Index = opts?.chess960Index;
    this.variant =
      opts?.variant ??
      (opts?.chess960Index !== undefined || parsedCastling.isChess960Geometry
        ? 'chess960'
        : 'standard');
    this.enPassantIndex = epIdx;
    this.halfmoveClock = Math.max(0, Number.parseInt(halfStr, 10) || 0);
    this.fullmoveNumber = Math.max(1, Number.parseInt(fullStr, 10) || 1);
    this.initialFen = this.toFen();
    this.history = [];
    this.capturedByWhite = [];
    this.capturedByBlack = [];
    this.result = '*';
    this.termination = null;
    this.winner = null;
    this.drawOfferFrom = null;
    this.positionCounts = new Map();

    const key = computeFidePositionKey(
      this.board,
      this.turn,
      this.castling,
      this.enPassantIndex,
      this.castlingRookFiles
    );
    this.positionCounts.set(key, 1);

    this.evaluateAutomaticTermination();
  }

  public toFen(): string {
    const placement = boardToPlacementFen(this.board);
    const castleStr = castlingToString(this.board, this.castling, this.castlingRookFiles);
    const epStr = this.enPassantIndex !== null ? indexToSquare(this.enPassantIndex) : '-';
    return `${placement} ${this.turn} ${castleStr} ${epStr} ${this.halfmoveClock} ${this.fullmoveNumber}`;
  }

  public getBoard(): (Piece | null)[] {
    return cloneBoard(this.board);
  }

  public getPiece(square: string): Piece | null {
    const idx = squareToIndex(square);
    if (idx === -1) return null;
    const p = this.board[idx];
    return p ? { ...p } : null;
  }

  public getTurn(): Color {
    return this.turn;
  }

  public getVariant(): ChessVariant {
    return this.variant;
  }

  public getChess960Index(): number | undefined {
    return this.chess960Index;
  }

  public getCastlingRookFiles(): CastlingRookFiles {
    return { ...this.castlingRookFiles };
  }

  public isGameOver(): boolean {
    return this.result !== '*' || this.termination !== null;
  }

  public getResult(): GameResult {
    return this.result;
  }

  public getTermination(): TerminationReason | null {
    return this.termination;
  }

  public getWinner(): Color | null {
    return this.winner;
  }

  public getHistory(): MoveRecord[] {
    return this.history.map((h) => ({ ...h }));
  }

  public isInCheck(color: Color = this.turn): boolean {
    return isKingInCheck(this.board, color);
  }

  public getLegalMoves(fromSquare?: string): LegalMove[] {
    if (this.isGameOver()) return [];
    const all = generateLegalMovesForPosition(
      this.board,
      this.turn,
      this.castling,
      this.enPassantIndex,
      this.castlingRookFiles
    );
    if (!fromSquare) return all;
    return all.filter((m) => m.from === fromSquare);
  }

  public getPositionKey(): string {
    return computeFidePositionKey(
      this.board,
      this.turn,
      this.castling,
      this.enPassantIndex,
      this.castlingRookFiles
    );
  }

  public getCurrentPositionCount(): number {
    return this.positionCounts.get(this.getPositionKey()) ?? 1;
  }

  public getClaimableDraws(): ClaimableDraws {
    if (this.isGameOver()) {
      return {
        threefoldCurrent: false,
        threefoldByMove: [],
        fiftyMoveCurrent: false,
        fiftyMoveByMove: [],
      };
    }

    const currentCount = this.getCurrentPositionCount();
    const threefoldCurrent = currentCount >= 3;
    const fiftyMoveCurrent = this.halfmoveClock >= 100;

    const threefoldByMove: MoveInput[] = [];
    const fiftyMoveByMove: MoveInput[] = [];

    const legalMoves = this.getLegalMoves();
    for (const mv of legalMoves) {
      const nextBoard = applyMoveToBoardCopy(this.board, mv);
      const nextTurn = oppositeColor(this.turn);
      const updatedCastle = updateCastlingRights(this.castling, this.castlingRookFiles, mv);
      const nextCastling = updatedCastle.castling;
      const nextRookFiles = updatedCastle.castlingRookFiles;
      const nextEp = mv.isDoublePawnPush
        ? (mv.fromIndex + mv.toIndex) / 2
        : null;
      const nextHalfmove = mv.piece === 'p' || mv.captured ? 0 : this.halfmoveClock + 1;

      const nextLegal = generateLegalMovesForPosition(
        nextBoard,
        nextTurn,
        nextCastling,
        nextEp,
        nextRookFiles
      );
      const isMate = nextLegal.length === 0 && isKingInCheck(nextBoard, nextTurn);
      if (isMate) continue; // Checkmate always takes precedence over draw claims

      const nextKey = computeFidePositionKey(
        nextBoard,
        nextTurn,
        nextCastling,
        nextEp,
        nextRookFiles,
        nextLegal
      );
      const hasConflict =
        mv.isCastling !== undefined &&
        legalMoves.some((other) => !other.isCastling && other.from === mv.from && other.to === mv.to);
      const moveTo = hasConflict && mv.castlingRookFrom ? mv.castlingRookFrom : mv.to;

      if ((this.positionCounts.get(nextKey) ?? 0) + 1 >= 3) {
        threefoldByMove.push({ from: mv.from, to: moveTo, promotion: mv.promotion });
      }
      if (nextHalfmove >= 100) {
        fiftyMoveByMove.push({ from: mv.from, to: moveTo, promotion: mv.promotion });
      }
    }

    return {
      threefoldCurrent,
      threefoldByMove,
      fiftyMoveCurrent,
      fiftyMoveByMove,
    };
  }

  public makeMove(input: MoveInput): MoveRecord {
    if (this.isGameOver()) {
      throw new Error(`Game is already over (${this.result}: ${this.termination})`);
    }

    const allLegal = generateLegalMovesForPosition(
      this.board,
      this.turn,
      this.castling,
      this.enPassantIndex,
      this.castlingRookFiles
    );

    // 1. Accept Chess960 king-onto-rook castling target (unambiguous since own rook occupies `to`)
    const castlingByRook = allLegal.find(
      (m) => m.from === input.from && m.isCastling !== undefined && m.castlingRookFrom === input.to
    );

    let matching: LegalMove[];
    if (castlingByRook) {
      matching = [castlingByRook];
    } else {
      matching = allLegal.filter((m) => m.from === input.from && m.to === input.to);
      // When a 1-square king step and a Chess960 castling share (from, to) (e.g. Kf1->g1 vs O-O with Rh1),
      // keep the normal king step for standard target and let king-onto-rook target select castling.
      if (matching.length > 1 && matching.some((m) => !m.isCastling)) {
        matching = matching.filter((m) => !m.isCastling);
      }
    }

    if (matching.length === 0) {
      throw new Error(`Illegal move: ${input.from} to ${input.to}`);
    }

    const isPromotionMove = matching.some((m) => m.promotion !== undefined);
    let chosen: LegalMove | undefined;
    if (isPromotionMove) {
      if (!input.promotion) {
        throw new Error('Pawn promotion requires specifying promotion piece (q, r, b, n)');
      }
      chosen = matching.find((m) => m.promotion === input.promotion);
      if (!chosen) {
        throw new Error(`Invalid promotion piece: ${input.promotion}`);
      }
    } else {
      if (input.promotion) {
        throw new Error('Promotion specified for a non-promotion move');
      }
      chosen = matching[0];
    }

    // Apply move
    this.board = applyMoveToBoardCopy(this.board, chosen);
    const updatedCastle = updateCastlingRights(this.castling, this.castlingRookFiles, chosen);
    this.castling = updatedCastle.castling;
    this.castlingRookFiles = updatedCastle.castlingRookFiles;
    this.enPassantIndex = chosen.isDoublePawnPush
      ? (chosen.fromIndex + chosen.toIndex) / 2
      : null;

    if (chosen.piece === 'p' || chosen.captured) {
      this.halfmoveClock = 0;
    } else {
      this.halfmoveClock++;
    }

    if (chosen.captured) {
      if (chosen.color === 'w') this.capturedByWhite.push(chosen.captured);
      else this.capturedByBlack.push(chosen.captured);
    }

    const moveNumberForRecord = this.fullmoveNumber;
    if (this.turn === 'b') {
      this.fullmoveNumber++;
    }

    // FIDE 9.1.2: Making a move implicitly declines any pending draw offer from the opponent
    if (this.drawOfferFrom && this.drawOfferFrom !== this.turn) {
      this.drawOfferFrom = null;
    }

    this.turn = oppositeColor(this.turn);

    const nextLegal = generateLegalMovesForPosition(
      this.board,
      this.turn,
      this.castling,
      this.enPassantIndex,
      this.castlingRookFiles
    );
    const inCheck = isKingInCheck(this.board, this.turn);
    const isCheckmate = nextLegal.length === 0 && inCheck;
    const isStalemate = nextLegal.length === 0 && !inCheck;

    const posKey = computeFidePositionKey(
      this.board,
      this.turn,
      this.castling,
      this.enPassantIndex,
      this.castlingRookFiles,
      nextLegal
    );
    this.positionCounts.set(posKey, (this.positionCounts.get(posKey) ?? 0) + 1);

    const san = formatSan(chosen, allLegal, inCheck, isCheckmate);
    const record: MoveRecord = {
      from: chosen.from,
      to: chosen.to,
      piece: chosen.piece,
      color: chosen.color,
      captured: chosen.captured,
      capturedSquare: chosen.capturedSquare,
      promotion: chosen.promotion,
      isCastling: chosen.isCastling,
      ...(chosen.castlingRookFrom ? { castlingRookFrom: chosen.castlingRookFrom } : {}),
      ...(chosen.castlingRookTo ? { castlingRookTo: chosen.castlingRookTo } : {}),
      isEnPassant: chosen.isEnPassant,
      san,
      fenAfter: this.toFen(),
      isCheck: inCheck,
      isCheckmate,
      isStalemate,
      ply: this.history.length + 1,
      moveNumber: moveNumberForRecord,
    };

    this.history.push(record);
    this.evaluateAutomaticTermination(nextLegal, inCheck);
    return record;
  }

  public undoLastMoves(count = 1): boolean {
    if (!Number.isInteger(count) || count < 1 || count > this.history.length) {
      return false;
    }

    const remaining = this.history.slice(0, this.history.length - count);
    const preservedVariant = this.variant;
    const preservedIndex = this.chess960Index;
    this.loadFen(this.initialFen, {
      variant: preservedVariant,
      chess960Index: preservedIndex,
    });

    for (const rec of remaining) {
      const targetTo = rec.isCastling && rec.castlingRookFrom ? rec.castlingRookFrom : rec.to;
      this.makeMove(
        rec.promotion
          ? { from: rec.from, to: targetTo, promotion: rec.promotion }
          : { from: rec.from, to: targetTo }
      );
    }

    return true;
  }

  private evaluateAutomaticTermination(
    precomputedLegal?: LegalMove[],
    precomputedInCheck?: boolean
  ): void {
    if (this.isGameOver()) return;

    const legal =
      precomputedLegal ??
      generateLegalMovesForPosition(
        this.board,
        this.turn,
        this.castling,
        this.enPassantIndex,
        this.castlingRookFiles
      );
    const inCheck = precomputedInCheck ?? isKingInCheck(this.board, this.turn);

    // 1. FIDE Article 5.1.1 — Checkmate (always takes precedence, even over 75-move & 5-fold!)
    if (legal.length === 0 && inCheck) {
      const winner = oppositeColor(this.turn);
      this.result = winner === 'w' ? '1-0' : '0-1';
      this.winner = winner;
      this.termination = 'checkmate';
      this.drawOfferFrom = null;
      return;
    }

    // 2. FIDE Article 5.2.1 — Stalemate
    if (legal.length === 0 && !inCheck) {
      this.result = '1/2-1/2';
      this.winner = null;
      this.termination = 'stalemate';
      this.drawOfferFrom = null;
      return;
    }

    // 3. FIDE Article 5.2.2 — Dead position (neither side can checkmate by any legal sequence)
    if (isFideDeadPosition(this.board)) {
      this.result = '1/2-1/2';
      this.winner = null;
      this.termination = 'dead_position';
      this.drawOfferFrom = null;
      return;
    }

    // 4. FIDE Article 9.6.1 — Fivefold repetition (automatic draw)
    const posKey = computeFidePositionKey(
      this.board,
      this.turn,
      this.castling,
      this.enPassantIndex,
      this.castlingRookFiles,
      legal
    );
    if ((this.positionCounts.get(posKey) ?? 0) >= 5) {
      this.result = '1/2-1/2';
      this.winner = null;
      this.termination = 'fivefold_repetition';
      this.drawOfferFrom = null;
      return;
    }

    // 5. FIDE Article 9.6.2 — 75-move rule (150 half-moves without pawn move or capture -> automatic draw)
    if (this.halfmoveClock >= 150) {
      this.result = '1/2-1/2';
      this.winner = null;
      this.termination = 'seventy_five_move_rule';
      this.drawOfferFrom = null;
      return;
    }
  }

  /** Abort an active game cleanly without awarding a win, loss, or draw */
  public abort(): void {
    if (this.isGameOver()) return;
    this.termination = 'aborted';
    this.winner = null;
    this.drawOfferFrom = null;
    this.result = '*';
  }

  /** FIDE Article 5.1.2 — Resignation */
  public resign(color: Color): void {
    if (this.isGameOver()) throw new Error('Game is already over');
    const winner = oppositeColor(color);
    this.winner = winner;
    this.result = winner === 'w' ? '1-0' : '0-1';
    this.termination = 'resignation';
    this.drawOfferFrom = null;
  }

  /**
   * FIDE Article 6.9 — Flag Fall / Timeout
   * If the opponent cannot checkmate the flagged player by ANY series of legal moves,
   * the game is declared a DRAW (`timeout_insufficient_material`).
   */
  public flagTimeout(flaggedColor: Color): void {
    if (this.isGameOver()) return;
    const opponent = oppositeColor(flaggedColor);
    if (canColorPotentiallyCheckmate(this.board, opponent)) {
      this.winner = opponent;
      this.result = opponent === 'w' ? '1-0' : '0-1';
      this.termination = 'timeout';
    } else {
      this.winner = null;
      this.result = '1/2-1/2';
      this.termination = 'timeout_insufficient_material';
    }
    this.drawOfferFrom = null;
  }

  /** Online disconnect / abandonment */
  public forfeitAbandonment(abandonedColor: Color): void {
    if (this.isGameOver()) return;
    const opponent = oppositeColor(abandonedColor);
    this.winner = opponent;
    this.result = opponent === 'w' ? '1-0' : '0-1';
    this.termination = 'abandonment';
    this.drawOfferFrom = null;
  }

  /** FIDE Article 9.1 — Draw Offer */
  public offerDraw(color: Color): void {
    if (this.isGameOver()) throw new Error('Game is already over');
    if (this.drawOfferFrom === oppositeColor(color)) {
      // Offering draw when opponent already offered accepts the draw
      this.acceptDraw(color);
      return;
    }
    this.drawOfferFrom = color;
  }

  public acceptDraw(color: Color): void {
    if (this.isGameOver()) throw new Error('Game is already over');
    if (this.drawOfferFrom !== oppositeColor(color)) {
      throw new Error('No pending draw offer from opponent');
    }
    this.result = '1/2-1/2';
    this.winner = null;
    this.termination = 'agreement';
    this.drawOfferFrom = null;
  }

  public declineDraw(color: Color): void {
    if (this.drawOfferFrom === oppositeColor(color)) {
      this.drawOfferFrom = null;
    }
  }

  /**
   * FIDE Articles 9.2 (Threefold Repetition) & 9.3 (50-Move Rule) Draw Claims.
   * Supports BOTH:
   *  - Claiming immediately on the current position (when count >= 3 or halfmoveClock >= 100)
   *  - Claiming WITH an intended legal move (FIDE 9.2.1 / 9.3.1) that produces the 3rd occurrence or 100th ply.
   */
  public claimDraw(
    claimer: Color,
    reason: 'threefold' | 'fifty_move',
    intendedMove?: MoveInput
  ): void {
    if (this.isGameOver()) throw new Error('Game is already over');
    if (claimer !== this.turn) {
      throw new Error('Only the player on the move may claim a draw under FIDE Articles 9.2 / 9.3');
    }

    if (intendedMove) {
      const claims = this.getClaimableDraws();
      const validList = reason === 'threefold' ? claims.threefoldByMove : claims.fiftyMoveByMove;
      const ok = validList.some(
        (m) =>
          m.from === intendedMove.from &&
          m.to === intendedMove.to &&
          (m.promotion ?? undefined) === (intendedMove.promotion ?? undefined)
      );
      if (!ok) {
        throw new Error(`Intended move does not satisfy FIDE ${reason} draw claim`);
      }
      this.makeMove(intendedMove);
      if (!this.isGameOver()) {
        this.result = '1/2-1/2';
        this.winner = null;
        this.termination = reason === 'threefold' ? 'threefold_repetition' : 'fifty_move_rule';
        this.drawOfferFrom = null;
      }
      return;
    }

    if (reason === 'threefold') {
      if (this.getCurrentPositionCount() < 3) {
        throw new Error('Current position has not occurred three times (FIDE 9.2)');
      }
      this.result = '1/2-1/2';
      this.winner = null;
      this.termination = 'threefold_repetition';
      this.drawOfferFrom = null;
    } else {
      if (this.halfmoveClock < 100) {
        throw new Error('50 moves without pawn move or capture have not elapsed (FIDE 9.3)');
      }
      this.result = '1/2-1/2';
      this.winner = null;
      this.termination = 'fifty_move_rule';
      this.drawOfferFrom = null;
    }
  }

  public toPgn(headers: Partial<Record<string, string>> = {}): string {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
    const needsSetup = this.variant === 'chess960' || this.initialFen !== INITIAL_FEN;
    const merged: Record<string, string> = {
      Event: headers.Event ?? '3D FIDE Chess Lobby',
      Site: headers.Site ?? 'Browser 3D Chess',
      Date: headers.Date ?? today,
      Round: headers.Round ?? '1',
      White: headers.White ?? 'White',
      Black: headers.Black ?? 'Black',
      Result: this.result,
      ...(this.termination ? { Termination: this.termination } : {}),
      ...(this.variant === 'chess960' ? { Variant: 'Chess960' } : {}),
      ...(needsSetup ? { SetUp: '1', FEN: this.initialFen } : {}),
      ...headers,
    };
    merged.Result = this.result;

    const headerLines = Object.entries(merged).map(([k, v]) => `[${k} "${v}"]`);
    const moveTokens: string[] = [];
    for (const rec of this.history) {
      if (rec.color === 'w') {
        moveTokens.push(`${rec.moveNumber}. ${rec.san}`);
      } else {
        if (moveTokens.length === 0) {
          moveTokens.push(`${rec.moveNumber}... ${rec.san}`);
        } else {
          moveTokens.push(rec.san);
        }
      }
    }
    moveTokens.push(this.result);
    return `${headerLines.join('\n')}\n\n${moveTokens.join(' ')}\n`;
  }

  public serialize(): SerializedGameState {
    const inCheck = isKingInCheck(this.board, this.turn);
    const kingIdx = inCheck ? findKingIndex(this.board, this.turn) : -1;
    return {
      fen: this.toFen(),
      initialFen: this.initialFen,
      turn: this.turn,
      castling: { ...this.castling },
      enPassantSquare: this.enPassantIndex !== null ? indexToSquare(this.enPassantIndex) : null,
      halfmoveClock: this.halfmoveClock,
      fullmoveNumber: this.fullmoveNumber,
      inCheck,
      checkedKingSquare: kingIdx >= 0 ? indexToSquare(kingIdx) : null,
      result: this.result,
      termination: this.termination,
      winner: this.winner,
      history: this.getHistory(),
      capturedByWhite: [...this.capturedByWhite],
      capturedByBlack: [...this.capturedByBlack],
      claimableDraws: this.getClaimableDraws(),
      drawOfferFrom: this.drawOfferFrom,
      positionCount: this.getCurrentPositionCount(),
      variant: this.variant,
      ...(this.chess960Index !== undefined ? { chess960Index: this.chess960Index } : {}),
      castlingRookFiles: { ...this.castlingRookFiles },
    };
  }
}

/**
 * Validates a custom board setup for the interactive Board Editor:
 * - Exactly 1 White King and 1 Black King
 * - Kings are not adjacent
 * - No pawns on rank 1 or rank 8
 * - Non-active side's king is NOT in check
 * - Auto-sanitizes impossible castling rights if king/rooks aren't on valid back-rank squares
 * - Detects whether castling rook files require `'chess960'` or `'standard'`
 * - Constructs a valid FEN string
 */
export function validateCustomPosition(
  board: (Piece | null)[],
  turn: Color,
  castling: CastlingRights
): { ok: true; fen: string; variant: ChessVariant } | { ok: false; error: string } {
  if (!Array.isArray(board) || board.length !== 64) {
    return { ok: false, error: 'Board must contain exactly 64 squares.' };
  }

  let wKings = 0;
  let bKings = 0;
  let wKingIdx = -1;
  let bKingIdx = -1;

  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p) continue;
    const r = Math.floor(i / 8);

    if (p.type === 'k') {
      if (p.color === 'w') {
        wKings++;
        wKingIdx = i;
      } else {
        bKings++;
        bKingIdx = i;
      }
    } else if (p.type === 'p' && (r === 0 || r === 7)) {
      return { ok: false, error: 'Pawns cannot be placed on rank 1 or rank 8.' };
    }
  }

  if (wKings !== 1) {
    return {
      ok: false,
      error: wKings === 0 ? 'White must have a king on the board.' : 'White cannot have more than one king.',
    };
  }
  if (bKings !== 1) {
    return {
      ok: false,
      error: bKings === 0 ? 'Black must have a king on the board.' : 'Black cannot have more than one king.',
    };
  }

  const wr = Math.floor(wKingIdx / 8);
  const wf = wKingIdx % 8;
  const br = Math.floor(bKingIdx / 8);
  const bf = bKingIdx % 8;

  if (Math.abs(wr - br) <= 1 && Math.abs(wf - bf) <= 1) {
    return { ok: false, error: 'Kings cannot be placed on adjacent squares.' };
  }

  const nonActive = oppositeColor(turn);
  if (isKingInCheck(board, nonActive)) {
    const nonActiveLabel = nonActive === 'w' ? 'White' : 'Black';
    const turnLabel = turn === 'w' ? 'White' : 'Black';
    return {
      ok: false,
      error: `${nonActiveLabel}'s king cannot be in check when it is ${turnLabel}'s turn to move.`,
    };
  }

  // Auto-sanitize castling rights against actual back-rank king & rook positions
  const sanitized: CastlingRights = { wK: false, wQ: false, bK: false, bQ: false };
  const rookFiles: CastlingRookFiles = { wK: null, wQ: null, bK: null, bQ: null };
  let needsChess960 = false;

  if (wr === 0) {
    const wRooks = findHomeRankRookFiles(board, 'w');
    if (castling.wK) {
      const rightRooks = wRooks.filter((rf) => rf > wf);
      if (rightRooks.length > 0) {
        const rf = rightRooks[rightRooks.length - 1];
        sanitized.wK = true;
        rookFiles.wK = rf;
        if (wf !== 4 || rf !== 7) needsChess960 = true;
      }
    }
    if (castling.wQ) {
      const leftRooks = wRooks.filter((rf) => rf < wf);
      if (leftRooks.length > 0) {
        const rf = leftRooks[0];
        sanitized.wQ = true;
        rookFiles.wQ = rf;
        if (wf !== 4 || rf !== 0) needsChess960 = true;
      }
    }
  }

  if (br === 7) {
    const bRooks = findHomeRankRookFiles(board, 'b');
    if (castling.bK) {
      const rightRooks = bRooks.filter((rf) => rf > bf);
      if (rightRooks.length > 0) {
        const rf = rightRooks[rightRooks.length - 1];
        sanitized.bK = true;
        rookFiles.bK = rf;
        if (bf !== 4 || rf !== 7) needsChess960 = true;
      }
    }
    if (castling.bQ) {
      const leftRooks = bRooks.filter((rf) => rf < bf);
      if (leftRooks.length > 0) {
        const rf = leftRooks[0];
        sanitized.bQ = true;
        rookFiles.bQ = rf;
        if (bf !== 4 || rf !== 0) needsChess960 = true;
      }
    }
  }

  const placement = boardToPlacementFen(board);
  const castleStr = castlingToString(board, sanitized, rookFiles);
  const fen = `${placement} ${turn} ${castleStr} - 0 1`;
  const variant: ChessVariant = needsChess960 ? 'chess960' : 'standard';

  return { ok: true, fen, variant };
}

