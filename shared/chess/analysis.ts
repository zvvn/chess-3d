import { chooseAiMove } from './ai.js';
import {
  FideChessGame,
  INITIAL_FEN,
  isSquareAttackedBy,
  squareToIndex,
} from './engine.js';
import { detectOpening, getBookPlyCount, type OpeningInfo } from './openings.js';
import type { Color, MoveInput, MoveRecord, PieceType } from './types.js';

export type MoveClassification =
  | 'book'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export interface PositionEval {
  scoreCp: number;
  mateIn: number | null;
  bestMove: MoveInput | null;
  bestMoveSan: string | null;
  depth: number;
  winChanceWhite: number;
}

export interface AnalyzedMove {
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  from: string;
  to: string;
  evalBeforeCp: number;
  evalAfterCp: number;
  mateBefore: number | null;
  mateAfter: number | null;
  cpLoss: number;
  winProbDrop: number;
  bestMove: MoveInput | null;
  bestMoveSan: string | null;
  classification: MoveClassification;
}

export interface GameReviewSummary {
  opening: OpeningInfo | null;
  whiteAccuracy: number;
  blackAccuracy: number;
  counts: Record<Color, Record<MoveClassification, number>>;
  moves: AnalyzedMove[];
}

// Mirrors shared/chess/ai.ts mate score encoding (+/-30000 - ply, threshold +/-29000)
const MATE_SCORE = 30000;
const MATE_BOUND = 29000;

// Lichess logistic win-probability slope
const WIN_PROB_K = 0.00368208;
const WIN_PROB_CP_CLAMP = 4000;
const CP_LOSS_CAP = 2000;

const STANDARD_START_KEY = INITIAL_FEN.split(/\s+/).slice(0, 4).join(' ');

const PIECE_MATERIAL: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

function extractMateIn(scoreCpWhite: number): number | null {
  const abs = Math.abs(scoreCpWhite);
  if (abs < MATE_BOUND) return null;
  const plies = Math.max(0, MATE_SCORE - abs);
  if (plies === 0) return 0;
  const fullMoves = Math.ceil(plies / 2);
  return scoreCpWhite > 0 ? fullMoves : -fullMoves;
}

function movesEqual(a: MoveInput, b: MoveInput | null): boolean {
  if (!b) return false;
  return (
    a.from === b.from &&
    a.to === b.to &&
    (a.promotion ?? undefined) === (b.promotion ?? undefined)
  );
}

function toBoundedMoverCp(scoreCp: number, mateIn: number | null, color: Color): number {
  const sign = color === 'w' ? 1 : -1;
  if (mateIn !== null) {
    if (mateIn > 0) return sign * CP_LOSS_CAP;
    if (mateIn < 0) return -sign * CP_LOSS_CAP;
    if (scoreCp > 0) return sign * CP_LOSS_CAP;
    if (scoreCp < 0) return -sign * CP_LOSS_CAP;
    return 0;
  }
  const moverCp = sign * scoreCp;
  return Math.max(-CP_LOSS_CAP, Math.min(CP_LOSS_CAP, moverCp));
}

function isStandardStartFen(fen: string): boolean {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ') === STANDARD_START_KEY;
}

function createEmptyCounts(): Record<MoveClassification, number> {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
}

/**
 * Detects whether a non-book move genuinely offers material (a non-pawn piece
 * placed on a square where the opponent can legally capture it for a net material gain).
 */
function detectSacrifice(gameAfter: FideChessGame, rec: MoveRecord): boolean {
  if (rec.piece === 'p' || rec.piece === 'k') return false;
  const movedVal = PIECE_MATERIAL[rec.piece];
  const capturedVal = rec.captured ? PIECE_MATERIAL[rec.captured] : 0;
  if (movedVal - capturedVal < 2) return false;

  if (gameAfter.isGameOver()) return false;
  const capturesOnTarget = gameAfter.getLegalMoves().filter((m) => m.to === rec.to);
  if (capturesOnTarget.length === 0) return false;

  // If the opponent king can legally capture, the square is guaranteed undefended
  if (capturesOnTarget.some((m) => m.piece === 'k')) {
    return true;
  }

  // Opponent has a lower-value piece that can legally capture the moved piece
  const minCapturerVal = Math.min(...capturesOnTarget.map((m) => PIECE_MATERIAL[m.piece]));
  if (minCapturerVal < movedVal) {
    return true;
  }

  // Or the moved piece is left completely undefended
  const targetIdx = squareToIndex(rec.to);
  if (targetIdx >= 0 && !isSquareAttackedBy(gameAfter.getBoard(), targetIdx, rec.color)) {
    return true;
  }

  return false;
}

/**
 * Converts a White-perspective centipawn score (or forced mate) to White's win probability in [0, 1]
 * using the Lichess logistic curve.
 */
export function evalToWinChanceWhite(scoreCp: number, mateIn?: number | null): number {
  if (mateIn !== null && mateIn !== undefined) {
    if (mateIn > 0) return 1;
    if (mateIn < 0) return 0;
    if (scoreCp > 0) return 1;
    if (scoreCp < 0) return 0;
    return 0.5;
  }
  if (scoreCp >= MATE_BOUND) return 1;
  if (scoreCp <= -MATE_BOUND) return 0;
  const clampedCp = Math.max(-WIN_PROB_CP_CLAMP, Math.min(WIN_PROB_CP_CLAMP, scoreCp));
  return 1 / (1 + Math.exp(-WIN_PROB_K * clampedCp));
}

/**
 * Formats a White-perspective evaluation score for UI display
 * (e.g. "+1.4", "-0.3", "0.0", "M2", "-M3").
 */
export function formatEvalScore(evalData: Pick<PositionEval, 'scoreCp' | 'mateIn'>): string {
  const { scoreCp, mateIn } = evalData;
  if (mateIn !== null) {
    if (mateIn > 0) return `M${mateIn}`;
    if (mateIn < 0) return `-M${Math.abs(mateIn)}`;
    if (scoreCp > 0) return 'M0';
    if (scoreCp < 0) return '-M0';
    return '0.0';
  }
  const rounded = Math.round((scoreCp / 100) * 10) / 10;
  if (Math.abs(rounded) < 0.05) {
    return '0.0';
  }
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1);
}

/**
 * Evaluates a chess position from White's perspective using the master search engine.
 * Handles terminal positions (checkmate, stalemate, dead position, automatic draws) directly.
 */
export function evaluatePosition(fen: string, options?: { maxTimeMs?: number }): PositionEval {
  const game = new FideChessGame(fen);

  if (game.isGameOver()) {
    if (game.getTermination() === 'checkmate') {
      const winner = game.getWinner();
      const scoreCp = winner === 'w' ? MATE_SCORE : -MATE_SCORE;
      return {
        scoreCp,
        mateIn: 0,
        bestMove: null,
        bestMoveSan: null,
        depth: 0,
        winChanceWhite: winner === 'w' ? 1 : 0,
      };
    }

    return {
      scoreCp: 0,
      mateIn: null,
      bestMove: null,
      bestMoveSan: null,
      depth: 0,
      winChanceWhite: 0.5,
    };
  }

  const turn = game.getTurn();
  const maxTimeMs = options?.maxTimeMs ?? 120;
  // Pass deterministic rng returning 1 to bypass random opening-book shortcut so search always evaluates
  const aiResult = chooseAiMove(game, 'master', { maxTimeMs, rng: () => 1 });

  if (!aiResult) {
    if (game.isInCheck()) {
      const scoreCp = turn === 'w' ? -MATE_SCORE : MATE_SCORE;
      return {
        scoreCp,
        mateIn: 0,
        bestMove: null,
        bestMoveSan: null,
        depth: 0,
        winChanceWhite: scoreCp > 0 ? 1 : 0,
      };
    }
    return {
      scoreCp: 0,
      mateIn: null,
      bestMove: null,
      bestMoveSan: null,
      depth: 0,
      winChanceWhite: 0.5,
    };
  }

  const scoreCp = turn === 'w' ? aiResult.scoreCp : -aiResult.scoreCp;
  const mateIn = extractMateIn(scoreCp);
  const winChanceWhite = evalToWinChanceWhite(scoreCp, mateIn);

  let bestMoveSan: string | null = null;
  try {
    const rec = game.makeMove(aiResult.move);
    bestMoveSan = rec.san;
  } catch {
    bestMoveSan = null;
  }

  return {
    scoreCp,
    mateIn,
    bestMove: aiResult.move,
    bestMoveSan,
    depth: aiResult.depth,
    winChanceWhite,
  };
}

/**
 * Classifies a played move into one of 8 quality categories using win-probability drop,
 * centipawn loss, opening book membership, engine best-move match, and sacrifice status.
 */
export function classifyMove(params: {
  evalBeforeCp: number;
  evalAfterCp: number;
  mateBefore: number | null;
  mateAfter: number | null;
  playedMove: MoveInput;
  bestMove: MoveInput | null;
  color: Color;
  isBook: boolean;
  isSacrifice?: boolean;
}): {
  classification: MoveClassification;
  cpLoss: number;
  winProbDrop: number;
} {
  const {
    evalBeforeCp,
    evalAfterCp,
    mateBefore,
    mateAfter,
    playedMove,
    bestMove,
    color,
    isBook,
    isSacrifice = false,
  } = params;

  if (isBook) {
    return {
      classification: 'book',
      cpLoss: 0,
      winProbDrop: 0,
    };
  }

  const winBeforeWhite = evalToWinChanceWhite(evalBeforeCp, mateBefore);
  const winAfterWhite = evalToWinChanceWhite(evalAfterCp, mateAfter);

  const winBefore = color === 'w' ? winBeforeWhite : 1 - winBeforeWhite;
  const winAfter = color === 'w' ? winAfterWhite : 1 - winAfterWhite;

  const isEngineBest = movesEqual(playedMove, bestMove);
  const rawWinProbDrop = Math.max(0, winBefore - winAfter);
  const winProbDrop = isEngineBest ? 0 : rawWinProbDrop;

  const moverBeforeCp = toBoundedMoverCp(evalBeforeCp, mateBefore, color);
  const moverAfterCp = toBoundedMoverCp(evalAfterCp, mateAfter, color);
  const cpLoss = isEngineBest ? 0 : Math.max(0, Math.round(moverBeforeCp - moverAfterCp));

  // Mover-perspective mate status (positive = mover mating, negative = opponent mating)
  const sign = color === 'w' ? 1 : -1;
  const moverMateBefore =
    mateBefore === null
      ? null
      : mateBefore === 0
        ? Math.sign(evalBeforeCp) * sign
        : mateBefore * sign;
  const moverMateAfter =
    mateAfter === null
      ? null
      : mateAfter === 0
        ? Math.sign(evalAfterCp) * sign
        : mateAfter * sign;

  // Brilliant: genuine sacrifice that matches best play and keeps mover in a fighting/winning position
  if (isSacrifice && (isEngineBest || (winProbDrop <= 0.02 && cpLoss <= 25)) && winAfter >= 0.45) {
    return { classification: 'brilliant', cpLoss, winProbDrop };
  }

  // Engine best move (or zero-loss tactical turnaround)
  if (isEngineBest) {
    const winGain = winAfter - winBefore;
    if (winGain >= 0.12 && winAfter >= 0.55) {
      return { classification: 'great', cpLoss: 0, winProbDrop: 0 };
    }
    return { classification: 'best', cpLoss: 0, winProbDrop: 0 };
  }

  // Walking into opponent forced mate from a non-mated position
  if ((moverMateBefore === null || moverMateBefore >= 0) && moverMateAfter !== null && moverMateAfter < 0) {
    if (winBefore >= 0.15) {
      return { classification: 'blunder', cpLoss, winProbDrop };
    }
    if (winBefore >= 0.05) {
      return { classification: 'mistake', cpLoss, winProbDrop };
    }
  }

  // Standard win-probability drop thresholds (Lichess-calibrated)
  if (winProbDrop >= 0.2) {
    return { classification: 'blunder', cpLoss, winProbDrop };
  }

  if (winProbDrop >= 0.12) {
    return { classification: 'mistake', cpLoss, winProbDrop };
  }

  if (winProbDrop >= 0.06) {
    return { classification: 'inaccuracy', cpLoss, winProbDrop };
  }

  if (winProbDrop >= 0.015 || cpLoss > 15) {
    return { classification: 'good', cpLoss, winProbDrop };
  }

  return { classification: 'best', cpLoss, winProbDrop };
}

/**
 * Computes Lichess-style move accuracy in [0, 100] rounded to 1 decimal place
 * for the specified side (`'w'` or `'b'`).
 */
export function computeAccuracy(moves: readonly AnalyzedMove[], color: Color): number {
  const sideMoves = moves.filter((m) => m.color === color);
  if (sideMoves.length === 0) return 100;

  let totalDropPct = 0;
  for (let i = 0; i < sideMoves.length; i++) {
    totalDropPct += Math.max(0, sideMoves[i].winProbDrop) * 100;
  }

  const avgWinDropPct = totalDropPct / sideMoves.length;
  const raw = 103.1668 * Math.exp(-0.04354 * avgWinDropPct) - 3.1669;
  const clamped = Math.max(0, Math.min(100, raw));
  return Math.round(clamped * 10) / 10;
}

/**
 * Runs a full post-game review from `initialFen` and `history`.
 * Evaluates each position only once (reusing ply `i`'s `evalAfter` as ply `i+1`'s `evalBefore`).
 */
export function reviewGame(
  initialFen: string,
  history: readonly MoveRecord[],
  options?: { perPlyTimeMs?: number; onProgress?: (done: number, total: number) => void }
): GameReviewSummary {
  const counts: Record<Color, Record<MoveClassification, number>> = {
    w: createEmptyCounts(),
    b: createEmptyCounts(),
  };

  const standardStart = isStandardStartFen(initialFen);
  const opening = standardStart ? detectOpening(history) : null;
  const bookPlies = standardStart ? getBookPlyCount(history) : 0;

  const total = history.length;
  if (total === 0) {
    options?.onProgress?.(0, 0);
    return {
      opening: null,
      whiteAccuracy: 100,
      blackAccuracy: 100,
      counts,
      moves: [],
    };
  }

  const perPlyTimeMs = options?.perPlyTimeMs ?? 60;
  const replay = new FideChessGame(initialFen);
  let evalBefore = evaluatePosition(initialFen, { maxTimeMs: perPlyTimeMs });

  const moves: AnalyzedMove[] = [];

  for (let i = 0; i < total; i++) {
    const rec = history[i];
    const playedMove: MoveInput = rec.promotion
      ? { from: rec.from, to: rec.to, promotion: rec.promotion }
      : { from: rec.from, to: rec.to };

    let gameAfter: FideChessGame;
    try {
      replay.makeMove(playedMove);
      gameAfter = replay;
    } catch {
      gameAfter = new FideChessGame(rec.fenAfter);
    }

    const fenAfter = rec.fenAfter || gameAfter.toFen();
    const evalAfter = evaluatePosition(fenAfter, { maxTimeMs: perPlyTimeMs });

    const isBook = i < bookPlies;
    const isSacrifice = !isBook && detectSacrifice(gameAfter, rec);

    const { classification, cpLoss, winProbDrop } = classifyMove({
      evalBeforeCp: evalBefore.scoreCp,
      evalAfterCp: evalAfter.scoreCp,
      mateBefore: evalBefore.mateIn,
      mateAfter: evalAfter.mateIn,
      playedMove,
      bestMove: evalBefore.bestMove,
      color: rec.color,
      isBook,
      isSacrifice,
    });

    counts[rec.color][classification]++;
    moves.push({
      ply: rec.ply,
      moveNumber: rec.moveNumber,
      color: rec.color,
      san: rec.san,
      from: rec.from,
      to: rec.to,
      evalBeforeCp: evalBefore.scoreCp,
      evalAfterCp: evalAfter.scoreCp,
      mateBefore: evalBefore.mateIn,
      mateAfter: evalAfter.mateIn,
      cpLoss,
      winProbDrop,
      bestMove: evalBefore.bestMove,
      bestMoveSan: evalBefore.bestMoveSan,
      classification,
    });

    evalBefore = evalAfter;
    options?.onProgress?.(i + 1, total);
  }

  return {
    opening,
    whiteAccuracy: computeAccuracy(moves, 'w'),
    blackAccuracy: computeAccuracy(moves, 'b'),
    counts,
    moves,
  };
}
