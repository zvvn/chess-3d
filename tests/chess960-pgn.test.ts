import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseAiMove } from '../shared/chess/ai.js';
import {
  CHESS960_STANDARD_INDEX,
  findChess960Index,
  generateChess960BackRank,
  getChess960Fen,
  randomChess960Index,
} from '../shared/chess/chess960.js';
import {
  FideChessGame,
  INITIAL_FEN,
  squareToIndex,
  validateCustomPosition,
} from '../shared/chess/engine.js';
import { parseFenInput, parsePgn } from '../shared/chess/pgn.js';
import {
  getChainedPremoveTargets,
  getPremoveTargets,
  resolveQueuedPremove,
  simulatePremoveBoard,
} from '../shared/chess/premove.js';
import type { CastlingRights, Piece } from '../shared/chess/types.js';

const ALL_CASTLING: CastlingRights = { wK: true, wQ: true, bK: true, bQ: true };
const NO_CASTLING: CastlingRights = { wK: false, wQ: false, bK: false, bQ: false };

function emptyBoard(): (Piece | null)[] {
  return new Array(64).fill(null);
}

function setPiece(board: (Piece | null)[], sq: string, piece: Piece): void {
  const idx = squareToIndex(sq);
  assert.ok(idx >= 0, `Invalid square ${sq}`);
  board[idx] = piece;
}

// ---------------------------------------------------------------------------
// 1. Official Scharnagl 0..959 Chess960 Numbering
// ---------------------------------------------------------------------------

test('generateChess960BackRank & getChess960Fen cover all 960 unique legal FIDE Chess960 positions', () => {
  const seen = new Set<string>();

  for (let i = 0; i < 960; i++) {
    const rank = generateChess960BackRank(i);
    assert.equal(rank.length, 8);
    const key = rank.join('');
    assert.equal(seen.has(key), false, `Duplicate back rank "${key}" at index ${i}`);
    seen.add(key);

    // Exact piece inventory
    const counts: Record<string, number> = {};
    for (const p of rank) counts[p] = (counts[p] ?? 0) + 1;
    assert.deepEqual(counts, { r: 2, n: 2, b: 2, q: 1, k: 1 });

    // Opposite-colored bishops
    const bishopFiles = rank
      .map((p, idx) => (p === 'b' ? idx : -1))
      .filter((idx) => idx >= 0);
    assert.equal(bishopFiles.length, 2);
    assert.notEqual(bishopFiles[0] % 2, bishopFiles[1] % 2, `Same-colored bishops at #${i}`);

    // King strictly between the two rooks
    const rookFiles = rank
      .map((p, idx) => (p === 'r' ? idx : -1))
      .filter((idx) => idx >= 0);
    const kingFile = rank.indexOf('k');
    assert.equal(rookFiles.length, 2);
    assert.ok(
      rookFiles[0] < kingFile && kingFile < rookFiles[1],
      `King not between rooks at #${i}: ${key}`
    );

    // Inverse Scharnagl index round-trip
    const fen = getChess960Fen(i);
    assert.equal(findChess960Index(fen), i);
  }

  assert.equal(seen.size, 960);

  // Official reference points
  assert.equal(CHESS960_STANDARD_INDEX, 518);
  assert.deepEqual(generateChess960BackRank(518), ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r']);
  assert.equal(getChess960Fen(518), INITIAL_FEN);
  assert.deepEqual(generateChess960BackRank(0), ['b', 'b', 'q', 'n', 'n', 'r', 'k', 'r']);
  assert.deepEqual(generateChess960BackRank(959), ['r', 'k', 'r', 'n', 'n', 'q', 'b', 'b']);

  // Bounds checks
  assert.throws(() => generateChess960BackRank(-1), RangeError);
  assert.throws(() => generateChess960BackRank(960), RangeError);
  assert.throws(() => generateChess960BackRank(1.5), RangeError);
  assert.throws(() => generateChess960BackRank(Number.NaN), RangeError);

  // randomChess960Index boundaries
  assert.equal(randomChess960Index(() => 0), 0);
  assert.equal(randomChess960Index(() => 0.999999), 959);
  assert.equal(randomChess960Index(() => 1), 959);
  assert.equal(randomChess960Index(() => -0.5), 0);
  assert.equal(randomChess960Index(() => 518 / 960 + 0.0001), 518);
});

// ---------------------------------------------------------------------------
// 2. Chess960 Castling Rules, Edge Cases, castlingRookFrom/To & Undo/PGN
// ---------------------------------------------------------------------------

test('Standard chess castling populates castlingRookFrom and castlingRookTo on LegalMove and MoveRecord', () => {
  const game = new FideChessGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const kingMoves = game.getLegalMoves('e1');
  const wK = kingMoves.find((m) => m.isCastling === 'K');
  const wQ = kingMoves.find((m) => m.isCastling === 'Q');
  assert.ok(wK);
  assert.equal(wK.castlingRookFrom, 'h1');
  assert.equal(wK.castlingRookTo, 'f1');
  assert.ok(wQ);
  assert.equal(wQ.castlingRookFrom, 'a1');
  assert.equal(wQ.castlingRookTo, 'd1');

  const recW = game.makeMove({ from: 'e1', to: 'g1' });
  assert.equal(recW.isCastling, 'K');
  assert.equal(recW.castlingRookFrom, 'h1');
  assert.equal(recW.castlingRookTo, 'f1');
  assert.equal(recW.san, 'O-O');

  const bKingMoves = game.getLegalMoves('e8');
  const bQ = bKingMoves.find((m) => m.isCastling === 'Q');
  assert.ok(bQ);
  assert.equal(bQ.castlingRookFrom, 'a8');
  assert.equal(bQ.castlingRookTo, 'd8');

  const recB = game.makeMove({ from: 'e8', to: 'c8' });
  assert.equal(recB.isCastling, 'Q');
  assert.equal(recB.castlingRookFrom, 'a8');
  assert.equal(recB.castlingRookTo, 'd8');
  assert.equal(recB.san, 'O-O-O');
});

test('Chess960 castling edge cases: stationary king (g1), stationary rook (f1), adjacent swap (d1/c1), and king-onto-rook input', () => {
  // Case A: King already on g1, Rook on h1 (O-O leaves king on g1, moves rook h1->f1)
  const stationaryKing = new FideChessGame('4k3/8/8/8/8/8/8/6KR w K - 0 1');
  assert.equal(stationaryKing.getVariant(), 'chess960');
  const g1Legal = stationaryKing.getLegalMoves('g1');
  const castleOO = g1Legal.find((m) => m.isCastling === 'K');
  assert.ok(castleOO);
  assert.equal(castleOO.from, 'g1');
  assert.equal(castleOO.to, 'g1');
  assert.equal(castleOO.castlingRookFrom, 'h1');
  assert.equal(castleOO.castlingRookTo, 'f1');

  // Execute via king-onto-rook target (g1 -> h1)
  const recA = stationaryKing.makeMove({ from: 'g1', to: 'h1' });
  assert.equal(recA.san, 'O-O');
  assert.equal(recA.from, 'g1');
  assert.equal(recA.to, 'g1');
  assert.equal(recA.castlingRookFrom, 'h1');
  assert.equal(recA.castlingRookTo, 'f1');
  assert.deepEqual(stationaryKing.getPiece('g1'), { color: 'w', type: 'k' });
  assert.deepEqual(stationaryKing.getPiece('f1'), { color: 'w', type: 'r' });
  assert.equal(stationaryKing.getPiece('h1'), null);

  // Also works via standard destination (g1 -> g1)
  const stationaryKingStd = new FideChessGame('4k3/8/8/8/8/8/8/6KR w K - 0 1');
  const recA2 = stationaryKingStd.makeMove({ from: 'g1', to: 'g1' });
  assert.equal(recA2.san, 'O-O');
  assert.deepEqual(stationaryKingStd.getPiece('f1'), { color: 'w', type: 'r' });

  // Case B: Stationary rook on f1, King on e1 (king jumps e1->g1, rook stays on f1)
  const stationaryRook = new FideChessGame('4k3/8/8/8/8/8/8/4KR2 w K - 0 1');
  const recB = stationaryRook.makeMove({ from: 'e1', to: 'f1' }); // king-onto-rook
  assert.equal(recB.san, 'O-O');
  assert.equal(recB.castlingRookFrom, 'f1');
  assert.equal(recB.castlingRookTo, 'f1');
  assert.deepEqual(stationaryRook.getPiece('g1'), { color: 'w', type: 'k' });
  assert.deepEqual(stationaryRook.getPiece('f1'), { color: 'w', type: 'r' });
  assert.equal(stationaryRook.getPiece('e1'), null);

  // Case C: King on d1, Rook on c1 (adjacent swap: K d1->c1, R c1->d1)
  const swapGame = new FideChessGame('4k3/8/8/8/8/8/8/2RK4 w Q - 0 1');
  const recC = swapGame.makeMove({ from: 'd1', to: 'c1' });
  assert.equal(recC.san, 'O-O-O');
  assert.equal(recC.castlingRookFrom, 'c1');
  assert.equal(recC.castlingRookTo, 'd1');
  assert.deepEqual(swapGame.getPiece('c1'), { color: 'w', type: 'k' });
  assert.deepEqual(swapGame.getPiece('d1'), { color: 'w', type: 'r' });

  // Case D: King on f1, Rook on h1 (g1 empty -> BOTH Kg1 and O-O are legal!)
  const adjGame = new FideChessGame('4k3/8/8/8/8/8/8/5K1R w K - 0 1');
  const adjClone = new FideChessGame('4k3/8/8/8/8/8/8/5K1R w K - 0 1');
  // Standard target f1->g1 executes normal king step Kg1
  const recStep = adjGame.makeMove({ from: 'f1', to: 'g1' });
  assert.equal(recStep.san, 'Kg1');
  assert.equal(recStep.isCastling, undefined);
  assert.deepEqual(adjGame.getPiece('h1'), { color: 'w', type: 'r' });
  // King-onto-rook f1->h1 executes O-O
  const recCastle = adjClone.makeMove({ from: 'f1', to: 'h1' });
  assert.equal(recCastle.san, 'O-O');
  assert.equal(recCastle.isCastling, 'K');
  assert.deepEqual(adjClone.getPiece('g1'), { color: 'w', type: 'k' });
  assert.deepEqual(adjClone.getPiece('f1'), { color: 'w', type: 'r' });
  assert.equal(adjClone.getPiece('h1'), null);

  // Undo restores exact Chess960 castling rights, rook files, and variant
  assert.equal(adjClone.undoLastMoves(1), true);
  assert.deepEqual(adjClone.getPiece('f1'), { color: 'w', type: 'k' });
  assert.deepEqual(adjClone.getPiece('h1'), { color: 'w', type: 'r' });
  assert.equal(adjClone.serialize().castling.wK, true);
  assert.equal(adjClone.serialize().castlingRookFiles?.wK, 7);
  assert.equal(adjClone.getVariant(), 'chess960');
});

test('Chess960 castling legality: transit attacks, rook-dest attack allowed, blockers, pinned-rook X-ray, and Shredder-FEN', () => {
  // King on b1, Rook on a1: King transits b1->c1, Rook transits a1->d1.
  // Attacking d1 (rook destination, NOT on king path!) MUST still allow O-O-O!
  const d1Attacked = new FideChessGame('3rk3/8/8/8/8/8/8/RK6 w Q - 0 1');
  assert.equal(
    d1Attacked.getLegalMoves('b1').some((m) => m.isCastling === 'Q'),
    true
  );

  // Attacking c1 (king destination) MUST forbid O-O-O
  const c1Attacked = new FideChessGame('2r1k3/8/8/8/8/8/8/RK6 w Q - 0 1');
  assert.equal(
    c1Attacked.getLegalMoves('b1').some((m) => m.isCastling === 'Q'),
    false
  );

  // Blocker on d1 (rook destination) MUST forbid O-O-O
  const d1Blocked = new FideChessGame('4k3/8/8/8/8/8/8/RK1N4 w Q - 0 1');
  assert.equal(
    d1Blocked.getLegalMoves('b1').some((m) => m.isCastling === 'Q'),
    false
  );

  // Subtle Chess960 X-ray pinned-rook check:
  // White King on c1, White Rook on b1, Black Rook on a1.
  // Before castling, c1 is shielded by b1. After O-O-O (R b1->d1, K stays c1), a1 checks c1 -> ILLEGAL!
  const xrayPinned = new FideChessGame('4k3/8/8/8/8/8/8/rRK5 w Q - 0 1');
  assert.equal(
    xrayPinned.getLegalMoves('c1').some((m) => m.isCastling === 'Q'),
    false
  );

  // Shredder-FEN with two rooks on same side of king (c1 king, f1 castling rook, h1 extra rook)
  const shredder = new FideChessGame('4k3/8/8/8/8/8/8/2K2R1R w F - 0 1');
  assert.equal(shredder.getVariant(), 'chess960');
  assert.equal(shredder.getCastlingRookFiles().wK, 5); // f-file (NOT outermost h-file!)
  assert.equal(shredder.toFen(), '4k3/8/8/8/8/8/8/2K2R1R w F - 0 1');

  // Moving the non-castling h1 rook preserves castling right on f1!
  shredder.makeMove({ from: 'h1', to: 'h2' });
  assert.equal(shredder.serialize().castling.wK, true);
  assert.equal(shredder.getCastlingRookFiles().wK, 5);
  shredder.makeMove({ from: 'e8', to: 'd8' });

  // Castling now uses the f1 rook (K c1->g1, R f1->f1)
  const castleRec = shredder.makeMove({ from: 'c1', to: 'f1' });
  assert.equal(castleRec.san, 'O-O');
  assert.equal(castleRec.castlingRookFrom, 'f1');
  assert.equal(castleRec.castlingRookTo, 'f1');
  assert.deepEqual(shredder.getPiece('g1'), { color: 'w', type: 'k' });
  assert.deepEqual(shredder.getPiece('f1'), { color: 'w', type: 'r' });
});

test('FideChessGame.createChess960 exposes metadata, PGN Variant/SetUp/FEN headers, and preserves them on undo', () => {
  const game = FideChessGame.createChess960(42);
  const state0 = game.serialize();
  assert.equal(state0.variant, 'chess960');
  assert.equal(state0.chess960Index, 42);
  assert.ok(state0.castlingRookFiles);
  assert.equal(state0.initialFen, getChess960Fen(42));

  const firstLegal = game.getLegalMoves()[0];
  game.makeMove({ from: firstLegal.from, to: firstLegal.to });
  const pgn = game.toPgn({ White: 'Alice', Black: 'Bob' });
  assert.ok(pgn.includes('[Variant "Chess960"]'));
  assert.ok(pgn.includes('[SetUp "1"]'));
  assert.ok(pgn.includes(`[FEN "${getChess960Fen(42)}"]`));

  assert.equal(game.undoLastMoves(1), true);
  const stateAfterUndo = game.serialize();
  assert.equal(stateAfterUndo.variant, 'chess960');
  assert.equal(stateAfterUndo.chess960Index, 42);
  assert.equal(stateAfterUndo.fen, getChess960Fen(42));
});

// ---------------------------------------------------------------------------
// 3. Chess960 AI Legal Move Generation & Search
// ---------------------------------------------------------------------------

test('chooseAiMove produces 100% FIDE-legal moves across Chess960 starting & castling positions', () => {
  const positions = [
    FideChessGame.createChess960(0),
    FideChessGame.createChess960(42),
    FideChessGame.createChess960(321),
    FideChessGame.createChess960(518),
    FideChessGame.createChess960(959),
    new FideChessGame('r3k2r/8/8/8/8/8/PPPPPPPP/5K1R w Kkq - 0 1'),
    new FideChessGame('4k3/pppppppp/8/8/8/8/8/6KR w K - 0 1'),
    new FideChessGame('4k3/8/8/8/8/8/PPPPPPPP/2RK4 w Q - 0 1'),
    new FideChessGame('1r2k1r1/pppppppp/8/8/8/8/PPPPPPPP/1R2K1R1 w KQkq - 0 1'),
  ];

  const difficulties = ['beginner', 'casual', 'intermediate', 'master'] as const;
  for (let i = 0; i < positions.length; i++) {
    const base = positions[i];
    const diff = difficulties[i % difficulties.length];
    const res = chooseAiMove(base, diff, { maxTimeMs: 45, rng: () => 0.42 });
    assert.ok(res, `Expected legal AI move for Chess960 test position #${i}`);

    // Applying the AI move to the live FideChessGame must succeed without throwing!
    const rec = base.makeMove(res.move);
    assert.ok(rec.san.length > 0);
  }

  // Multi-ply AI self-play on Chess960 #0 (where king starts on g1, rooks on f1/h1)
  const selfPlay = FideChessGame.createChess960(0);
  for (let ply = 0; ply < 8; ply++) {
    if (selfPlay.isGameOver()) break;
    const ai = chooseAiMove(selfPlay, 'casual', { maxTimeMs: 30, rng: () => 0.3 });
    assert.ok(ai);
    selfPlay.makeMove(ai.move);
  }
  assert.equal(selfPlay.getHistory().length, 8);
});

// ---------------------------------------------------------------------------
// 4. Chess960 Premoves (premove.ts)
// ---------------------------------------------------------------------------

test('premove.ts supports Chess960 castling targets, simulation, chaining, and resolution', () => {
  // White King on g1, White Rook on h1; Black to move
  const game = new FideChessGame('4k3/8/8/8/8/8/8/6KR b K - 0 1');
  const state = game.serialize();

  // Premove targets for g1 king must include king-onto-rook target 'h1'
  const targets = getPremoveTargets(
    game.getBoard(),
    state.castling,
    'g1',
    'w',
    state.castlingRookFiles
  );
  assert.ok(targets.includes('h1'), `Expected h1 in Chess960 premove targets: ${targets.join(',')}`);

  // Simulating queued Chess960 castling premove { from: 'g1', to: 'h1' } places K on g1 and R on f1
  const sim = simulatePremoveBoard(
    game.getBoard(),
    state.castling,
    [{ from: 'g1', to: 'h1' }],
    'w',
    state.castlingRookFiles
  );
  assert.deepEqual(sim.board[squareToIndex('g1')], { color: 'w', type: 'k' });
  assert.deepEqual(sim.board[squareToIndex('f1')], { color: 'w', type: 'r' });
  assert.equal(sim.board[squareToIndex('h1')], null);
  assert.equal(sim.castling.wK, false);

  // Chained follow-up premove from newly castled rook on f1 reaches f8
  const chained = getChainedPremoveTargets(
    game.getBoard(),
    state.castling,
    [{ from: 'g1', to: 'h1' }],
    'f1',
    'w',
    state.castlingRookFiles
  );
  assert.ok(chained.includes('f8'));

  // Opponent moves, then resolveQueuedPremove resolves { from: 'g1', to: 'h1' } to legal O-O
  game.makeMove({ from: 'e8', to: 'd8' });
  const resolved = resolveQueuedPremove(game, { from: 'g1', to: 'h1' });
  assert.ok(resolved);
  assert.equal(resolved.isCastling, 'K');
  assert.equal(resolved.castlingRookFrom, 'h1');
  assert.equal(resolved.castlingRookTo, 'f1');

  // King/Rook swap premove simulation (K on d1, R on c1 -> { from: 'd1', to: 'c1' })
  const swapGame = new FideChessGame('4k3/8/8/8/8/8/8/2RK4 b Q - 0 1');
  const swapSim = simulatePremoveBoard(
    swapGame.getBoard(),
    swapGame.serialize().castling,
    [{ from: 'd1', to: 'c1' }],
    'w',
    swapGame.serialize().castlingRookFiles
  );
  assert.deepEqual(swapSim.board[squareToIndex('c1')], { color: 'w', type: 'k' });
  assert.deepEqual(swapSim.board[squareToIndex('d1')], { color: 'w', type: 'r' });
});

// ---------------------------------------------------------------------------
// 5. FideChessGame.abort()
// ---------------------------------------------------------------------------

test('FideChessGame.abort() cleanly ends play with termination="aborted" and result="*"', () => {
  const game = new FideChessGame();
  game.offerDraw('w');
  game.abort();

  assert.equal(game.isGameOver(), true);
  assert.equal(game.getTermination(), 'aborted');
  assert.equal(game.getResult(), '*');
  assert.equal(game.getWinner(), null);
  assert.deepEqual(game.getLegalMoves(), []);
  assert.throws(() => game.makeMove({ from: 'e2', to: 'e4' }));

  const s = game.serialize();
  assert.equal(s.termination, 'aborted');
  assert.equal(s.result, '*');
  assert.equal(s.winner, null);
  assert.equal(s.drawOfferFrom, null);

  // Calling abort() after checkmate must NOT overwrite checkmate result
  const mated = new FideChessGame('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2');
  mated.makeMove({ from: 'd8', to: 'h4' });
  mated.abort();
  assert.equal(mated.getTermination(), 'checkmate');
  assert.equal(mated.getResult(), '0-1');
  assert.equal(mated.getWinner(), 'b');
});

// ---------------------------------------------------------------------------
// 6. Board Editor Validator: validateCustomPosition
// ---------------------------------------------------------------------------

test('validateCustomPosition validates legality, auto-sanitizes castling, and detects Chess960 vs standard', () => {
  // 1. Standard starting layout
  const startBoard = new FideChessGame().getBoard();
  const validStd = validateCustomPosition(startBoard, 'w', ALL_CASTLING);
  assert.equal(validStd.ok, true);
  if (validStd.ok) {
    assert.equal(validStd.variant, 'standard');
    assert.equal(validStd.fen, INITIAL_FEN);
  }

  // 2. Chess960 castling layout (White king on d1, rooks on a1 & g1)
  const b960 = emptyBoard();
  setPiece(b960, 'd1', { color: 'w', type: 'k' });
  setPiece(b960, 'a1', { color: 'w', type: 'r' });
  setPiece(b960, 'g1', { color: 'w', type: 'r' });
  setPiece(b960, 'e8', { color: 'b', type: 'k' });
  const valid960 = validateCustomPosition(b960, 'w', ALL_CASTLING);
  assert.equal(valid960.ok, true);
  if (valid960.ok) {
    assert.equal(valid960.variant, 'chess960');
    // Black has no rooks, so bK and bQ are auto-sanitized away -> only KQ remain!
    assert.equal(valid960.fen, '4k3/8/8/8/8/8/8/R2K2R1 w KQ - 0 1');
  }

  // 3. Auto-sanitizes impossible castling rights when king is not on rank 1
  const kingOffRank = emptyBoard();
  setPiece(kingOffRank, 'e2', { color: 'w', type: 'k' });
  setPiece(kingOffRank, 'a1', { color: 'w', type: 'r' });
  setPiece(kingOffRank, 'h1', { color: 'w', type: 'r' });
  setPiece(kingOffRank, 'e8', { color: 'b', type: 'k' });
  const sanitized = validateCustomPosition(kingOffRank, 'w', ALL_CASTLING);
  assert.equal(sanitized.ok, true);
  if (sanitized.ok) {
    assert.equal(sanitized.variant, 'standard');
    assert.equal(sanitized.fen, '4k3/8/8/8/8/8/4K3/R6R w - - 0 1');
  }

  // 4. Reject missing kings / duplicate kings
  const noWK = emptyBoard();
  setPiece(noWK, 'e8', { color: 'b', type: 'k' });
  assert.equal(validateCustomPosition(noWK, 'w', NO_CASTLING).ok, false);

  const twoWK = emptyBoard();
  setPiece(twoWK, 'e1', { color: 'w', type: 'k' });
  setPiece(twoWK, 'c1', { color: 'w', type: 'k' });
  setPiece(twoWK, 'e8', { color: 'b', type: 'k' });
  assert.equal(validateCustomPosition(twoWK, 'w', NO_CASTLING).ok, false);

  // 5. Reject adjacent kings
  const adjKings = emptyBoard();
  setPiece(adjKings, 'e4', { color: 'w', type: 'k' });
  setPiece(adjKings, 'f5', { color: 'b', type: 'k' });
  assert.equal(validateCustomPosition(adjKings, 'w', NO_CASTLING).ok, false);

  // 6. Reject pawns on rank 1 or rank 8
  const rank8Pawn = emptyBoard();
  setPiece(rank8Pawn, 'e1', { color: 'w', type: 'k' });
  setPiece(rank8Pawn, 'e8', { color: 'b', type: 'k' });
  setPiece(rank8Pawn, 'a8', { color: 'w', type: 'p' });
  assert.equal(validateCustomPosition(rank8Pawn, 'w', NO_CASTLING).ok, false);

  const rank1Pawn = emptyBoard();
  setPiece(rank1Pawn, 'e1', { color: 'w', type: 'k' });
  setPiece(rank1Pawn, 'e8', { color: 'b', type: 'k' });
  setPiece(rank1Pawn, 'h1', { color: 'b', type: 'p' });
  assert.equal(validateCustomPosition(rank1Pawn, 'b', NO_CASTLING).ok, false);

  // 7. Reject non-active side's king in check, while allowing active side's king in check
  const blackInCheck = emptyBoard();
  setPiece(blackInCheck, 'e1', { color: 'w', type: 'k' });
  setPiece(blackInCheck, 'e8', { color: 'b', type: 'k' });
  setPiece(blackInCheck, 'e5', { color: 'w', type: 'r' });
  // White to move while Black is already in check -> INVALID
  assert.equal(validateCustomPosition(blackInCheck, 'w', NO_CASTLING).ok, false);
  // Black to move while Black is in check -> VALID
  assert.equal(validateCustomPosition(blackInCheck, 'b', NO_CASTLING).ok, true);
});

// ---------------------------------------------------------------------------
// 7. PGN & FEN Import Parsers (shared/chess/pgn.ts)
// ---------------------------------------------------------------------------

test('parsePgn parses annotated PGNs with headers, comments, nested variations, NAGs, and 0-0 castling', () => {
  const annotatedPgn = `
[Event "Annotated Classic"]
[Site "World"]
[Date "2026.12.29"]
[Round "1"]
[White "Kasparov, Garry"]
[Black "Deep Thought"]
[Result "1-0"]

; Opening line comment before move 1
1. e4! {Best by test (with nested parens inside comment!)} 1... e5 $1
(1... c5 2. Nf3 (2. c3 Nf6) 2... d6)
2. Nf3$1 Nc6 ; Knight develops
3. Bb5 a6 4. Ba4 Nf6 5. 0-0!? Be7 6. Re1 b5 7. Bb3 0-0 1-0
`;

  const parsed = parsePgn(annotatedPgn);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.variant, 'standard');
  assert.equal(parsed.headers.Event, 'Annotated Classic');
  assert.equal(parsed.headers.White, 'Kasparov, Garry');
  assert.equal(parsed.result, '1-0');
  assert.equal(parsed.history.length, 14);
  assert.deepEqual(
    parsed.history.map((m) => m.san),
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'O-O']
  );
  assert.equal(parsed.history[8].isCastling, 'K');
  assert.equal(parsed.history[8].castlingRookFrom, 'h1');
  assert.equal(parsed.history[8].castlingRookTo, 'f1');
  assert.equal(parsed.history[13].isCastling, 'K');
  assert.equal(parsed.history[13].castlingRookFrom, 'h8');
  assert.equal(parsed.history[13].castlingRookTo, 'f8');
});

test('parsePgn handles custom FEN PGNs (Black to move, promotion, checkmate) and Chess960 round-trips', () => {
  // Custom FEN starting with Black to move, promotion & checkmate
  const customPgn = `
[Event "Endgame Study"]
[SetUp "1"]
[FEN "6k1/5ppp/8/8/8/8/1p4PP/4R2K b - - 0 40"]
[Result "0-1"]

40... b1=Q 41. Rxb1 *
`;
  const customRes = parsePgn(customPgn);
  assert.equal(customRes.ok, true);
  if (!customRes.ok) return;
  assert.equal(customRes.history.length, 2);
  assert.equal(customRes.history[0].san, 'b1=Q');
  assert.equal(customRes.history[0].promotion, 'q');
  assert.equal(customRes.history[1].san, 'Rxb1');

  // Chess960 round-trip: createChess960 -> play moves -> toPgn -> parsePgn
  const g960 = FideChessGame.createChess960(321);
  const startFen321 = g960.toFen();
  for (let i = 0; i < 4; i++) {
    const mv = g960.getLegalMoves()[0];
    g960.makeMove({ from: mv.from, to: mv.to, promotion: mv.promotion });
  }
  const exported = g960.toPgn({ Event: 'Chess960 Roundtrip' });
  const imported = parsePgn(exported);
  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  assert.equal(imported.variant, 'chess960');
  assert.equal(imported.chess960Index, 321);
  assert.equal(imported.initialFen, startFen321);
  assert.equal(imported.finalFen, g960.toFen());
  assert.equal(imported.history.length, 4);

  // Chess960 PGN disambiguating O-O vs Kg1 when king starts on f1 with rook on h1
  const castle960Pgn = `
[Event "960 Castling Test"]
[Variant "Chess960"]
[SetUp "1"]
[FEN "4k3/8/8/8/8/8/8/5K1R w H - 0 1"]

1. O-O Kd7 *
`;
  const resCastle960 = parsePgn(castle960Pgn);
  assert.equal(resCastle960.ok, true);
  if (!resCastle960.ok) return;
  assert.equal(resCastle960.variant, 'chess960');
  assert.equal(resCastle960.history[0].san, 'O-O');
  assert.equal(resCastle960.history[0].castlingRookFrom, 'h1');
  assert.equal(resCastle960.history[0].castlingRookTo, 'f1');
  assert.ok(resCastle960.finalFen.startsWith('8/3k4/8/8/8/8/8/5RK1 w'));
});

test('parsePgn and parseFenInput reject invalid inputs cleanly with descriptive errors', () => {
  // Invalid PGNs
  assert.equal(parsePgn('').ok, false);
  assert.equal(parsePgn('   \n  ').ok, false);
  assert.equal(parsePgn('{only a comment}').ok, false);
  assert.equal(parsePgn('1. e4 e5 2. Qh5 Nc6 3. Qxf7# Ke7').ok, false); // move after checkmate
  assert.equal(parsePgn('1. e4 e5 2. Nxe5').ok, false); // illegal move
  assert.equal(parsePgn('1. e4 {unclosed comment').ok, false);
  assert.equal(parsePgn('1. e4 (1. d4 d5').ok, false);
  assert.equal(parsePgn('1. e4 ) e5').ok, false);
  assert.equal(parsePgn('[FEN "invalid-fen"]\n\n1. e4').ok, false);

  // Valid FEN inputs
  const stdFen = parseFenInput(INITIAL_FEN);
  assert.equal(stdFen.ok, true);
  if (stdFen.ok) {
    assert.equal(stdFen.variant, 'standard');
    assert.equal(stdFen.fen, INITIAL_FEN);
  }

  const shredderFen = parseFenInput('1r2k1r1/pppppppp/8/8/8/8/PPPPPPPP/1R2K1R1 w BGbg - 0 1');
  assert.equal(shredderFen.ok, true);
  if (shredderFen.ok) {
    assert.equal(shredderFen.variant, 'chess960');
    assert.deepEqual(shredderFen.state.castlingRookFiles, { wK: 6, wQ: 1, bK: 6, bQ: 1 });
  }

  // Invalid FEN inputs
  assert.equal(parseFenInput('').ok, false);
  assert.equal(parseFenInput('8/8/8/8/8/8/8/8 w - - 0 1').ok, false); // missing kings
  assert.equal(parseFenInput('4k3/8/8/8/8/8/8/4K3 w - e4 0 1').ok, false); // invalid EP rank
  assert.equal(parseFenInput('4k3/8/8/8/8/8/8/4K3 w XYZ - 0 1').ok, false); // invalid castling field
  assert.equal(parseFenInput('4k3/8/8/4R3/8/8/8/4K3 w - - 0 1').ok, false); // non-active king in check
  assert.equal(parseFenInput('P3k3/8/8/8/8/8/8/4K3 w - - 0 1').ok, false); // pawn on rank 8
});
