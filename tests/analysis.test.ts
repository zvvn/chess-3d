import assert from 'node:assert/strict';
import test from 'node:test';
import { FideChessGame, INITIAL_FEN } from '../shared/chess/engine.js';
import {
  ECO_OPENINGS,
  detectOpening,
  getBookPlyCount,
} from '../shared/chess/openings.js';
import {
  classifyMove,
  computeAccuracy,
  evalToWinChanceWhite,
  evaluatePosition,
  formatEvalScore,
  reviewGame,
  type AnalyzedMove,
  type MoveClassification,
} from '../shared/chess/analysis.js';
import { AnalysisController } from '../src/ai/analysisClient.js';

function stripSanDecorators(san: string): string {
  return san.trim().replace(/[+#?!]+$/g, '');
}

/**
 * Replays a sequence of SAN moves on a fresh FideChessGame from INITIAL_FEN.
 * Throws if any SAN cannot be uniquely matched to a legal move.
 */
function playSanLine(sans: readonly string[], startFen: string = INITIAL_FEN): FideChessGame {
  const game = new FideChessGame(startFen);
  for (const targetSan of sans) {
    const normalizedTarget = stripSanDecorators(targetSan);
    const legal = game.getLegalMoves();
    let candidates = legal;
    if (normalizedTarget === 'O-O') {
      candidates = legal.filter((m) => m.isCastling === 'K');
    } else if (normalizedTarget === 'O-O-O') {
      candidates = legal.filter((m) => m.isCastling === 'Q');
    } else {
      const promoMatch = normalizedTarget.match(/=([QRBN])$/);
      const promo = promoMatch ? promoMatch[1].toLowerCase() : undefined;
      const withoutPromo = promoMatch ? normalizedTarget.slice(0, -2) : normalizedTarget;
      const destSq = withoutPromo.slice(-2);
      const firstCh = withoutPromo[0];
      const pieceType = firstCh >= 'A' && firstCh <= 'Z' ? firstCh.toLowerCase() : 'p';
      candidates = legal.filter(
        (m) => m.piece === pieceType && m.to === destSq && (m.promotion ?? undefined) === promo
      );
    }

    let matchedMove = null;
    for (const candidate of candidates) {
      const probe = new FideChessGame(game.toFen());
      const rec = probe.makeMove(
        candidate.promotion
          ? { from: candidate.from, to: candidate.to, promotion: candidate.promotion }
          : { from: candidate.from, to: candidate.to }
      );
      if (stripSanDecorators(rec.san) === normalizedTarget) {
        matchedMove = candidate;
        break;
      }
    }
    assert.ok(
      matchedMove !== null,
      `Illegal or unmatched SAN "${targetSan}" at FEN "${game.toFen()}" in line [${sans.join(' ')}]`
    );
    game.makeMove(
      matchedMove.promotion
        ? { from: matchedMove.from, to: matchedMove.to, promotion: matchedMove.promotion }
        : { from: matchedMove.from, to: matchedMove.to }
    );
  }
  return game;
}

function toHistory(sans: readonly string[]): { san: string }[] {
  return sans.map((san) => ({ san }));
}

// ===========================================================================
// 1. ECO Opening Database & Detection Tests
// ===========================================================================

test('ECO_OPENINGS has 120+ valid, duplicate-free FIDE-legal openings across A00–E99', () => {
  assert.ok(
    ECO_OPENINGS.length >= 120,
    `Expected at least 120 openings, found ${ECO_OPENINGS.length}`
  );

  const bands = new Set<string>();
  const seenKeys = new Set<string>();

  for (const opening of ECO_OPENINGS) {
    assert.match(opening.eco, /^[A-E][0-9]{2}$/, `Invalid ECO code: ${opening.eco}`);
    assert.ok(opening.name.length > 0, 'Opening name must be non-empty');
    assert.ok(opening.moves.length > 0, `Opening ${opening.eco} ${opening.name} has empty moves`);

    bands.add(opening.eco[0]);

    const key = opening.moves.map(stripSanDecorators).join(' ');
    assert.ok(
      !seenKeys.has(key),
      `Duplicate move sequence in ECO_OPENINGS: "${key}" (${opening.eco} ${opening.name})`
    );
    seenKeys.add(key);

    // Verify every single opening line is 100% FIDE-legal with exact matching SAN
    const replayed = playSanLine(opening.moves);
    assert.equal(replayed.getHistory().length, opening.moves.length);
  }

  for (const band of ['A', 'B', 'C', 'D', 'E']) {
    assert.ok(bands.has(band), `Missing ECO band ${band}`);
  }
});

test('detectOpening & getBookPlyCount accurately identify major openings and deepest variations', () => {
  // Ruy Lopez Morphy & Closed
  const ruyMorphy = detectOpening(toHistory(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1']));
  assert.ok(ruyMorphy);
  assert.equal(ruyMorphy.eco, 'C84');
  assert.equal(ruyMorphy.name, 'Ruy Lopez');
  assert.equal(ruyMorphy.variation, 'Closed Defense');
  assert.equal(
    getBookPlyCount(toHistory(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1'])),
    10
  );

  // Sicilian Najdorf
  const najdorf = toHistory(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'h3']);
  const najdorfInfo = detectOpening(najdorf);
  assert.ok(najdorfInfo);
  assert.equal(najdorfInfo.eco, 'B90');
  assert.equal(najdorfInfo.name, 'Sicilian Defense');
  assert.equal(najdorfInfo.variation, 'Najdorf Variation');
  assert.equal(getBookPlyCount(najdorf), 10);

  // Queen's Gambit Declined
  const qgd = detectOpening(toHistory(['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7']));
  assert.ok(qgd);
  assert.equal(qgd.eco, 'D53');
  assert.equal(qgd.name, "Queen's Gambit Declined");

  // Italian Game (Giuoco Piano)
  const italian = detectOpening(toHistory(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']));
  assert.ok(italian);
  assert.equal(italian.eco, 'C53');
  assert.equal(italian.name, 'Italian Game');
  assert.equal(italian.variation, 'Giuoco Piano');

  // London System (both common move orders)
  const london1 = detectOpening(toHistory(['d4', 'd5', 'Bf4', 'Nf6', 'e3']));
  assert.ok(london1);
  assert.equal(london1.name, 'London System');

  const london2 = detectOpening(toHistory(['d4', 'Nf6', 'Bf4', 'd5', 'e3']));
  assert.ok(london2);
  assert.equal(london2.name, 'London System');

  // SAN normalization: trailing '+' / '#' ignored during matching
  const bogoWithNoPlus = detectOpening(toHistory(['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'Bb4']));
  assert.ok(bogoWithNoPlus);
  assert.equal(bogoWithNoPlus.eco, 'E11');
  assert.equal(bogoWithNoPlus.name, 'Bogo-Indian Defense');

  const moscowWithExtraCheck = detectOpening(toHistory(['e4', 'c5', 'Nf3', 'd6', 'Bb5']));
  assert.ok(moscowWithExtraCheck);
  assert.equal(moscowWithExtraCheck.eco, 'B51');

  // Empty & unknown opening lines
  assert.equal(detectOpening([]), null);
  assert.equal(getBookPlyCount([]), 0);
  assert.equal(detectOpening(toHistory(['h4', 'a5'])), null);
  assert.equal(getBookPlyCount(toHistory(['h4', 'a5'])), 0);
});

// ===========================================================================
// 2. Win Probability & Formatting Helpers
// ===========================================================================

test('evalToWinChanceWhite & formatEvalScore produce accurate, well-bounded outputs', () => {
  assert.equal(evalToWinChanceWhite(0), 0.5);
  assert.equal(evalToWinChanceWhite(0, null), 0.5);
  assert.equal(evalToWinChanceWhite(29999, 1), 1);
  assert.equal(evalToWinChanceWhite(-29999, -1), 0);
  assert.equal(evalToWinChanceWhite(30000, 0), 1);
  assert.equal(evalToWinChanceWhite(-30000, 0), 0);

  const plus100 = evalToWinChanceWhite(100);
  const minus100 = evalToWinChanceWhite(-100);
  assert.ok(plus100 > 0.55 && plus100 < 0.65);
  assert.ok(Math.abs(plus100 + minus100 - 1) < 1e-12, 'Logistic curve must be symmetric');

  assert.equal(formatEvalScore({ scoreCp: 140, mateIn: null }), '+1.4');
  assert.equal(formatEvalScore({ scoreCp: -30, mateIn: null }), '-0.3');
  assert.equal(formatEvalScore({ scoreCp: 0, mateIn: null }), '0.0');
  assert.equal(formatEvalScore({ scoreCp: -2, mateIn: null }), '0.0');
  assert.equal(formatEvalScore({ scoreCp: 29997, mateIn: 2 }), 'M2');
  assert.equal(formatEvalScore({ scoreCp: -29995, mateIn: -3 }), '-M3');
});

// ===========================================================================
// 3. White-Perspective Evaluation & Mate/Terminal Detection
// ===========================================================================

test('evaluatePosition handles White mate-in-1, Black mate-in-1, checkmate terminal, and stalemate', () => {
  // White mate-in-1: Back-rank mate Rd8#
  const whiteMate1 = evaluatePosition('6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 1', { maxTimeMs: 120 });
  assert.ok(whiteMate1.scoreCp >= 29000, `Expected White mate score, got ${whiteMate1.scoreCp}`);
  assert.equal(whiteMate1.mateIn, 1);
  assert.equal(whiteMate1.winChanceWhite, 1);
  assert.deepEqual(whiteMate1.bestMove, { from: 'd1', to: 'd8' });
  assert.equal(whiteMate1.bestMoveSan, 'Rd8#');

  // Black mate-in-1: Fool's Mate Qh4# (MUST be negative from White's perspective!)
  const blackMate1 = evaluatePosition(
    'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
    { maxTimeMs: 120 }
  );
  assert.ok(blackMate1.scoreCp <= -29000, `Expected Black mate score (< -29000), got ${blackMate1.scoreCp}`);
  assert.equal(blackMate1.mateIn, -1);
  assert.equal(blackMate1.winChanceWhite, 0);
  assert.deepEqual(blackMate1.bestMove, { from: 'd8', to: 'h4' });
  assert.equal(blackMate1.bestMoveSan, 'Qh4#');

  // Terminal checkmate: White has checkmated Black
  const whiteCheckmatedBlack = evaluatePosition('3R2k1/5ppp/8/8/8/8/8/6K1 b - - 1 1');
  assert.equal(whiteCheckmatedBlack.scoreCp, 30000);
  assert.equal(whiteCheckmatedBlack.mateIn, 0);
  assert.equal(whiteCheckmatedBlack.winChanceWhite, 1);
  assert.equal(whiteCheckmatedBlack.bestMove, null);
  assert.equal(whiteCheckmatedBlack.bestMoveSan, null);

  // Terminal checkmate: Black has checkmated White (Fool's Mate final position)
  const blackCheckmatedWhite = evaluatePosition(
    'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'
  );
  assert.equal(blackCheckmatedWhite.scoreCp, -30000);
  assert.equal(blackCheckmatedWhite.mateIn, 0);
  assert.equal(blackCheckmatedWhite.winChanceWhite, 0);
  assert.equal(blackCheckmatedWhite.bestMove, null);
  assert.equal(blackCheckmatedWhite.bestMoveSan, null);

  // Terminal stalemate
  const stalemate = evaluatePosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(stalemate.scoreCp, 0);
  assert.equal(stalemate.mateIn, null);
  assert.equal(stalemate.winChanceWhite, 0.5);
  assert.equal(stalemate.bestMove, null);

  // Terminal dead position (K vs K)
  const deadPos = evaluatePosition('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.equal(deadPos.scoreCp, 0);
  assert.equal(deadPos.mateIn, null);
  assert.equal(deadPos.winChanceWhite, 0.5);
  assert.equal(deadPos.bestMove, null);
});

test('evaluatePosition always reports scores from White perspective regardless of side to move', () => {
  // White is up a full Queen, Black to move -> score MUST still be strongly positive for White!
  const whiteUpQueenBlackTurn = evaluatePosition(
    'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1',
    { maxTimeMs: 100 }
  );
  assert.ok(
    whiteUpQueenBlackTurn.scoreCp > 500,
    `Expected > +500 cp when White is up a queen (Black to move), got ${whiteUpQueenBlackTurn.scoreCp}`
  );
  assert.ok(whiteUpQueenBlackTurn.winChanceWhite > 0.85);
  assert.ok(whiteUpQueenBlackTurn.bestMove !== null);
  assert.ok(whiteUpQueenBlackTurn.bestMoveSan !== null);

  // Black is up a full Queen, White to move -> score MUST be strongly negative for White!
  const blackUpQueenWhiteTurn = evaluatePosition(
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1',
    { maxTimeMs: 100 }
  );
  assert.ok(
    blackUpQueenWhiteTurn.scoreCp < -500,
    `Expected < -500 cp when Black is up a queen (White to move), got ${blackUpQueenWhiteTurn.scoreCp}`
  );
  assert.ok(blackUpQueenWhiteTurn.winChanceWhite < 0.15);
});

// ===========================================================================
// 4. Move Classification & Accuracy Tests
// ===========================================================================

test('classifyMove distinguishes book, brilliant, best, good, inaccuracy, mistake, and blunder', () => {
  // Book move
  const bookRes = classifyMove({
    evalBeforeCp: 20,
    evalAfterCp: 10,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'e2', to: 'e4' },
    bestMove: { from: 'd2', to: 'd4' },
    color: 'w',
    isBook: true,
  });
  assert.equal(bookRes.classification, 'book');
  assert.equal(bookRes.cpLoss, 0);
  assert.equal(bookRes.winProbDrop, 0);

  // Engine best move
  const bestRes = classifyMove({
    evalBeforeCp: 35,
    evalAfterCp: 35,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'g1', to: 'f3' },
    bestMove: { from: 'g1', to: 'f3' },
    color: 'w',
    isBook: false,
  });
  assert.equal(bestRes.classification, 'best');
  assert.equal(bestRes.cpLoss, 0);
  assert.equal(bestRes.winProbDrop, 0);

  // Brilliant sacrifice
  const brilliantRes = classifyMove({
    evalBeforeCp: 80,
    evalAfterCp: 150,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'd3', to: 'h7' },
    bestMove: { from: 'd3', to: 'h7' },
    color: 'w',
    isBook: false,
    isSacrifice: true,
  });
  assert.equal(brilliantRes.classification, 'brilliant');

  // Good move (small drop)
  const goodRes = classifyMove({
    evalBeforeCp: 30,
    evalAfterCp: 0,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'a2', to: 'a3' },
    bestMove: { from: 'g1', to: 'f3' },
    color: 'w',
    isBook: false,
  });
  assert.equal(goodRes.classification, 'good');

  // Inaccuracy (~85 cp drop from equal)
  const inaccuracyRes = classifyMove({
    evalBeforeCp: 20,
    evalAfterCp: -65,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'h2', to: 'h4' },
    bestMove: { from: 'g1', to: 'f3' },
    color: 'w',
    isBook: false,
  });
  assert.equal(inaccuracyRes.classification, 'inaccuracy');

  // Mistake (~160 cp drop from equal)
  const mistakeRes = classifyMove({
    evalBeforeCp: 10,
    evalAfterCp: -155,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'f2', to: 'f3' },
    bestMove: { from: 'g1', to: 'f3' },
    color: 'w',
    isBook: false,
  });
  assert.equal(mistakeRes.classification, 'mistake');

  // Blunder dropping a queen (White)
  const whiteBlunder = classifyMove({
    evalBeforeCp: 30,
    evalAfterCp: -890,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'd1', to: 'h5' },
    bestMove: { from: 'g1', to: 'f3' },
    color: 'w',
    isBook: false,
  });
  assert.equal(whiteBlunder.classification, 'blunder');
  assert.equal(whiteBlunder.cpLoss, 920);
  assert.ok(whiteBlunder.winProbDrop > 0.4);

  // Blunder dropping a queen (Black — positive evalAfterCp is bad for Black!)
  const blackBlunder = classifyMove({
    evalBeforeCp: -20,
    evalAfterCp: 910,
    mateBefore: null,
    mateAfter: null,
    playedMove: { from: 'd8', to: 'h4' },
    bestMove: { from: 'g8', to: 'f6' },
    color: 'b',
    isBook: false,
  });
  assert.equal(blackBlunder.classification, 'blunder');
  assert.equal(blackBlunder.cpLoss, 930);
  assert.ok(blackBlunder.winProbDrop > 0.4);
});

test('computeAccuracy stays within [0, 100], rounded to 1 decimal, and rewards accurate play', () => {
  assert.equal(computeAccuracy([], 'w'), 100);
  assert.equal(computeAccuracy([], 'b'), 100);

  const makeAnalyzed = (color: 'w' | 'b', winProbDrop: number): AnalyzedMove => ({
    ply: 1,
    moveNumber: 1,
    color,
    san: 'e4',
    from: 'e2',
    to: 'e4',
    evalBeforeCp: 0,
    evalAfterCp: 0,
    mateBefore: null,
    mateAfter: null,
    cpLoss: 0,
    winProbDrop,
    bestMove: null,
    bestMoveSan: null,
    classification: 'best',
  });

  const perfect = computeAccuracy([makeAnalyzed('w', 0), makeAnalyzed('w', 0)], 'w');
  assert.equal(perfect, 100);

  const modest = computeAccuracy([makeAnalyzed('w', 0.03), makeAnalyzed('w', 0.02)], 'w');
  const poor = computeAccuracy([makeAnalyzed('b', 0.45), makeAnalyzed('b', 0.35)], 'b');
  const extreme = computeAccuracy([makeAnalyzed('w', 1.0), makeAnalyzed('w', 1.0)], 'w');

  assert.ok(modest > 70 && modest < 100, `Expected modest accuracy in (70, 100), got ${modest}`);
  assert.ok(poor >= 0 && poor < modest, `Expected poor accuracy < modest, got ${poor}`);
  assert.ok(extreme >= 0 && extreme <= 100);
  assert.equal(Math.round(modest * 10) / 10, modest);
});

// ===========================================================================
// 5. End-to-End Post-Game Review & onProgress
// ===========================================================================

test('reviewGame detects opening, classifies book moves and a queen blunder, and streams onProgress', () => {
  // Play Italian Game Giuoco Piano (6 book plies), then 4. Nc3 Qh4?? (Black hangs Queen) 5. Nxh4
  const game = playSanLine([
    'e4', 'e5',
    'Nf3', 'Nc6',
    'Bc4', 'Bc5',
    'Nc3', 'Qh4',
    'Nxh4',
  ]);
  const history = game.getHistory();

  const progressEvents: Array<[number, number]> = [];
  const summary = reviewGame(INITIAL_FEN, history, {
    perPlyTimeMs: 45,
    onProgress: (done, total) => {
      progressEvents.push([done, total]);
    },
  });

  // Opening detection
  assert.ok(summary.opening !== null);
  assert.equal(summary.opening.eco, 'C53');
  assert.equal(summary.opening.name, 'Italian Game');
  assert.equal(summary.opening.variation, 'Giuoco Piano');

  // Progress reporting
  assert.equal(progressEvents.length, history.length);
  for (let i = 0; i < history.length; i++) {
    assert.deepEqual(progressEvents[i], [i + 1, history.length]);
  }

  // Move list length & single-pass eval continuity (evalAfter[i] === evalBefore[i+1])
  assert.equal(summary.moves.length, history.length);
  for (let i = 0; i < summary.moves.length - 1; i++) {
    assert.equal(
      summary.moves[i].evalAfterCp,
      summary.moves[i + 1].evalBeforeCp,
      `Ply ${i + 1} evalAfterCp must be reused as ply ${i + 2} evalBeforeCp`
    );
  }

  // First 6 plies are book moves
  for (let i = 0; i < 6; i++) {
    assert.equal(summary.moves[i].classification, 'book');
  }

  // Ply 8 (index 7): Black hanging the Queen with Qh4?? MUST be classified as a blunder
  const queenBlunder = summary.moves[7];
  assert.equal(queenBlunder.san, 'Qh4');
  assert.equal(queenBlunder.classification, 'blunder');
  assert.ok(queenBlunder.cpLoss >= 500, `Expected large cpLoss for hanging queen, got ${queenBlunder.cpLoss}`);

  // Counts tally matches total moves per side
  const sumCounts = (rec: Record<MoveClassification, number>) =>
    Object.values(rec).reduce((a, b) => a + b, 0);
  assert.equal(sumCounts(summary.counts.w), 5);
  assert.equal(sumCounts(summary.counts.b), 4);
  assert.ok(summary.counts.b.blunder >= 1);

  // Accuracies bounded in [0, 100] and Black (who hung a queen) has lower accuracy than White
  assert.ok(summary.whiteAccuracy >= 0 && summary.whiteAccuracy <= 100);
  assert.ok(summary.blackAccuracy >= 0 && summary.blackAccuracy <= 100);
  assert.ok(
    summary.blackAccuracy < summary.whiteAccuracy,
    `Expected Black accuracy (${summary.blackAccuracy}) < White accuracy (${summary.whiteAccuracy})`
  );
});

test('reviewGame handles empty history and non-standard custom starting FENs cleanly', () => {
  const empty = reviewGame(INITIAL_FEN, []);
  assert.equal(empty.opening, null);
  assert.equal(empty.moves.length, 0);
  assert.equal(empty.whiteAccuracy, 100);
  assert.equal(empty.blackAccuracy, 100);

  // Custom endgame FEN where White mates in 1 with Rd8#
  const customFen = '6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 1';
  const customGame = playSanLine(['Rd8#'], customFen);
  const customSummary = reviewGame(customFen, customGame.getHistory(), { perPlyTimeMs: 40 });
  assert.equal(customSummary.opening, null);
  assert.equal(customSummary.moves.length, 1);
  assert.equal(customSummary.moves[0].mateAfter, 0);
  assert.equal(customSummary.moves[0].evalAfterCp, 30000);
  assert.equal(customSummary.whiteAccuracy, 100);
});

// ===========================================================================
// 6. AnalysisController Fallback & Cancellation Tests
// ===========================================================================

test('AnalysisController evaluates, streams review progress, supersedes stale calls, and cancels cleanly', async () => {
  const controller = new AnalysisController();

  // 1. Live position evaluation via async fallback in Node
  const evalResult = await controller.evaluatePosition('6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 1', {
    maxTimeMs: 80,
  });
  assert.ok(evalResult !== null);
  assert.equal(evalResult.mateIn, 1);
  assert.equal(evalResult.bestMoveSan, 'Rd8#');

  // 2. Superseding eval cancels prior request cleanly
  const firstEvalPromise = controller.evaluatePosition(INITIAL_FEN, { maxTimeMs: 40 });
  const secondEvalPromise = controller.evaluatePosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', {
    maxTimeMs: 40,
  });
  const [firstEval, secondEval] = await Promise.all([firstEvalPromise, secondEvalPromise]);
  assert.equal(firstEval, null, 'Superseded eval request must resolve to null');
  assert.ok(secondEval !== null);
  assert.equal(secondEval.scoreCp, 0);

  // 3. Explicit cancelEval
  const cancelledEvalPromise = controller.evaluatePosition(INITIAL_FEN, { maxTimeMs: 40 });
  controller.cancelEval();
  assert.equal(await cancelledEvalPromise, null);

  // 4. Async reviewGame with onProgress
  const game = playSanLine(['e4', 'e5', 'Nf3', 'Nc6']);
  const progress: Array<[number, number]> = [];
  const reviewRes = await controller.reviewGame(INITIAL_FEN, game.getHistory(), {
    perPlyTimeMs: 30,
    onProgress: (done, total) => progress.push([done, total]),
  });
  assert.ok(reviewRes !== null);
  assert.equal(reviewRes.moves.length, 4);
  assert.equal(progress.length, 4);
  assert.deepEqual(progress[progress.length - 1], [4, 4]);

  // 5. Explicit cancelReview
  const cancelledReviewPromise = controller.reviewGame(INITIAL_FEN, game.getHistory(), {
    perPlyTimeMs: 30,
  });
  controller.cancelReview();
  assert.equal(await cancelledReviewPromise, null);

  // 6. dispose() prevents future requests and cancels active ones
  const disposedEval = controller.evaluatePosition(INITIAL_FEN, { maxTimeMs: 30 });
  controller.dispose();
  assert.equal(await disposedEval, null);
  assert.equal(await controller.evaluatePosition(INITIAL_FEN), null);
  assert.equal(await controller.reviewGame(INITIAL_FEN, game.getHistory()), null);
});

test('AnalysisController terminates blocked worker review and recovers sibling requests on cancel/failure', async () => {
  const originalWorker = (globalThis as unknown as { Worker?: unknown }).Worker;

  interface MockMessage {
    kind: string;
    id: number;
    fen?: string;
  }

  const createdWorkers: MockWorker[] = [];
  let failOnPostCount = -1;

  class MockWorker {
    public onmessage: ((ev: { data: unknown }) => void) | null = null;
    public onerror: (() => void) | null = null;
    public terminated = false;
    public posted: MockMessage[] = [];

    constructor() {
      createdWorkers.push(this);
    }

    public postMessage(msg: MockMessage): void {
      this.posted.push(msg);
      if (failOnPostCount > 0) {
        failOnPostCount--;
        if (failOnPostCount === 0) {
          throw new Error('Simulated postMessage failure');
        }
      }
    }

    public terminate(): void {
      this.terminated = true;
    }
  }

  try {
    (globalThis as unknown as { Worker: unknown }).Worker = MockWorker;
    const game = playSanLine(['e4', 'e5']);

    // Scenario A: cancelReview while a live eval is queued behind the worker review
    const ctrl1 = new AnalysisController();
    const reviewPromise = ctrl1.reviewGame(INITIAL_FEN, game.getHistory(), { perPlyTimeMs: 25 });
    const evalPromise = ctrl1.evaluatePosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', { maxTimeMs: 25 });

    assert.equal(createdWorkers.length, 1);
    const worker1 = createdWorkers[0];
    assert.equal(worker1.posted.length, 2);
    const evalId = worker1.posted[1].id;

    // Cancel review -> MUST immediately terminate worker1 and re-dispatch pendingEval onto worker2
    ctrl1.cancelReview();
    assert.equal(await reviewPromise, null);
    assert.equal(worker1.terminated, true, 'Cancelled active worker review must terminate worker');
    assert.equal(createdWorkers.length, 2, 'Queued pendingEval must be re-dispatched on a fresh worker');

    const worker2 = createdWorkers[1];
    assert.equal(worker2.posted.length, 1);
    assert.equal(worker2.posted[0].kind, 'eval');
    assert.equal(worker2.posted[0].id, evalId);

    // Late message from terminated worker1 must be ignored
    worker1.onmessage?.({
      data: {
        kind: 'eval',
        id: evalId,
        eval: { scoreCp: 999, mateIn: null, bestMove: null, bestMoveSan: null, depth: 1, winChanceWhite: 0.9 },
      },
    });

    // Real response from fresh worker2 resolves evalPromise
    worker2.onmessage?.({
      data: {
        kind: 'eval',
        id: evalId,
        eval: { scoreCp: 0, mateIn: null, bestMove: null, bestMoveSan: null, depth: 0, winChanceWhite: 0.5 },
      },
    });
    const evalRes = await evalPromise;
    assert.ok(evalRes !== null);
    assert.equal(evalRes.scoreCp, 0);
    ctrl1.dispose();

    // Scenario B: postMessage throws on 2nd message (eval after review) -> BOTH recover via fallback!
    failOnPostCount = 2;
    const ctrl2 = new AnalysisController();
    const siblingReviewPromise = ctrl2.reviewGame(INITIAL_FEN, game.getHistory(), { perPlyTimeMs: 25 });
    const failingEvalPromise = ctrl2.evaluatePosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', { maxTimeMs: 25 });
    const [siblingReview, recoveredEval] = await Promise.all([siblingReviewPromise, failingEvalPromise]);
    assert.ok(siblingReview !== null, 'Sibling pendingReview must recover via fallback when eval postMessage throws');
    assert.equal(siblingReview.moves.length, 2);
    assert.ok(recoveredEval !== null, 'Failed eval must recover via fallback');
    assert.equal(recoveredEval.scoreCp, 0);
    ctrl2.dispose();

    // Scenario C: postMessage throws on 2nd message (review after eval) -> BOTH recover via fallback!
    failOnPostCount = 2;
    const ctrl3 = new AnalysisController();
    const siblingEvalPromise = ctrl3.evaluatePosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', { maxTimeMs: 25 });
    const failingReviewPromise = ctrl3.reviewGame(INITIAL_FEN, game.getHistory(), { perPlyTimeMs: 25 });
    const [recoveredSiblingEval, recoveredReview] = await Promise.all([
      siblingEvalPromise,
      failingReviewPromise,
    ]);
    assert.ok(recoveredSiblingEval !== null, 'Sibling pendingEval must recover via fallback when review postMessage throws');
    assert.equal(recoveredSiblingEval.scoreCp, 0);
    assert.ok(recoveredReview !== null, 'Failed review must recover via fallback');
    assert.equal(recoveredReview.moves.length, 2);
    ctrl3.dispose();
  } finally {
    if (originalWorker === undefined) {
      delete (globalThis as unknown as { Worker?: unknown }).Worker;
    } else {
      (globalThis as unknown as { Worker: unknown }).Worker = originalWorker;
    }
  }
});
