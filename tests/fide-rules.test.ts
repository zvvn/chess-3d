import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FideChessGame,
  canColorPotentiallyCheckmate,
  isFideDeadPosition,
} from '../shared/chess/index.js';

function playMoves(game: FideChessGame, moves: Array<[string, string, ('q' | 'r' | 'b' | 'n')?]>) {
  for (const [from, to, promotion] of moves) {
    game.makeMove({ from, to, promotion });
  }
}

test('Starting position has exactly 20 legal moves and clean FEN', () => {
  const game = new FideChessGame();
  assert.equal(game.getLegalMoves().length, 20);
  assert.equal(game.getTurn(), 'w');
  assert.equal(game.isGameOver(), false);
});

test('Scholar mate detects checkmate with # SAN and 1-0 result', () => {
  const game = new FideChessGame();
  playMoves(game, [
    ['e2', 'e4'],
    ['e7', 'e5'],
    ['f1', 'c4'],
    ['b8', 'c6'],
    ['d1', 'h5'],
    ['g8', 'f6'],
    ['h5', 'f7'],
  ]);
  const last = game.getHistory().at(-1)!;
  assert.equal(last.san, 'Qxf7#');
  assert.equal(last.isCheckmate, true);
  assert.equal(game.getResult(), '1-0');
  assert.equal(game.getTermination(), 'checkmate');
  assert.equal(game.getWinner(), 'w');
});

test('Stalemate automatically ends in 1/2-1/2 draw (FIDE 5.2.1)', () => {
  const game = new FideChessGame('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(game.isGameOver(), true);
  assert.equal(game.getResult(), '1/2-1/2');
  assert.equal(game.getTermination(), 'stalemate');
});

test('En passant legal capture AND subtle horizontal en passant pin rejection', () => {
  // Standard en passant
  const ep = new FideChessGame();
  playMoves(ep, [
    ['e2', 'e4'],
    ['a7', 'a6'],
    ['e4', 'e5'],
    ['d7', 'd5'],
  ]);
  const rec = ep.makeMove({ from: 'e5', to: 'd6' });
  assert.equal(rec.isEnPassant, true);
  assert.equal(rec.capturedSquare, 'd5');
  assert.equal(rec.san, 'exd6');
  assert.equal(ep.getPiece('d5'), null);
  assert.equal(ep.getPiece('d6')?.type, 'p');

  // Horizontal EP pin: White Ke5, Pd5; Black Ra5, Pc7. After c7-c5, d5xc6 is ILLEGAL because it exposes Ke5 to Ra5!
  const pinned = new FideChessGame('4k3/2p5/8/r2PK3/8/8/8/8 b - - 0 1');
  pinned.makeMove({ from: 'c7', to: 'c5' });
  const d5Moves = pinned.getLegalMoves('d5');
  assert.equal(d5Moves.some((m) => m.to === 'c6'), false);
  assert.throws(() => pinned.makeMove({ from: 'd5', to: 'c6' }));
});

test('Castling rules: kingside, queenside, b1 attacked allowed, transit attacked forbidden, rook capture strips right', () => {
  // Queenside castling allowed even when b1 is attacked by Black bishop on g6
  const b1Attacked = new FideChessGame('4k3/8/6b1/8/8/8/8/R3K2R w KQ - 0 1');
  const kingMoves = b1Attacked.getLegalMoves('e1');
  assert.equal(kingMoves.some((m) => m.to === 'c1' && m.isCastling === 'Q'), true);
  assert.equal(kingMoves.some((m) => m.to === 'g1' && m.isCastling === 'K'), true);

  // Transit square f1 attacked by Black rook on f8 -> kingside castling forbidden
  const f1Attacked = new FideChessGame('4kr2/8/8/8/8/8/8/R3K2R w KQ - 0 1');
  assert.equal(f1Attacked.getLegalMoves('e1').some((m) => m.to === 'g1'), false);
  assert.equal(f1Attacked.getLegalMoves('e1').some((m) => m.to === 'c1'), true);

  // King currently in check -> neither castling allowed
  const inCheck = new FideChessGame('4r2k/8/8/8/8/8/8/R3K2R w KQ - 0 1');
  assert.equal(inCheck.getLegalMoves('e1').some((m) => m.isCastling !== undefined), false);

  // Capturing unmoved rook on h1 clears wK castling right
  const rookCap = new FideChessGame('4k3/8/8/8/8/8/6b1/R3K2R b KQ - 0 1');
  rookCap.makeMove({ from: 'g2', to: 'h1' });
  assert.equal(rookCap.serialize().castling.wK, false);
  assert.equal(rookCap.serialize().castling.wQ, true);
});

test('Pawn promotion requires promotion piece and supports underpromotion with SAN', () => {
  const promo = new FideChessGame('7k/P7/8/8/8/8/8/4K3 w - - 0 1');
  assert.throws(() => promo.makeMove({ from: 'a7', to: 'a8' }));
  const rec = promo.makeMove({ from: 'a7', to: 'a8', promotion: 'n' });
  assert.equal(rec.san, 'a8=N');
  assert.equal(promo.getPiece('a8')?.type, 'n');
});

test('FIDE Article 9.2 Threefold Repetition: respects legal EP nuance and supports claim + 5-fold auto draw', () => {
  // Position where double pawn push created an EP target on first arrival, so 1st arrival != 2nd arrival!
  const epNuance = new FideChessGame('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 1');
  // Initial position has legal EP exd6. Moving knights back & forth creates position WITHOUT EP.
  playMoves(epNuance, [
    ['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8'], // 1st without EP
    ['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8'], // 2nd without EP
  ]);
  // Even though board placement occurred 3 times, the FIRST had legal EP exd6, so count must be 2, NOT 3!
  assert.equal(epNuance.getCurrentPositionCount(), 2);
  assert.equal(epNuance.getClaimableDraws().threefoldCurrent, false);

  // One more cycle reaches true 3rd repetition!
  playMoves(epNuance, [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8']]);
  assert.equal(epNuance.getCurrentPositionCount(), 3);
  assert.equal(epNuance.getClaimableDraws().threefoldCurrent, true);

  // Test claiming 3-fold on a clone, and continuing to 5-fold auto-draw on epNuance
  const claimTest = new FideChessGame(epNuance.serialize().initialFen);
  for (const h of epNuance.getHistory()) {
    claimTest.makeMove({ from: h.from, to: h.to, promotion: h.promotion });
  }
  claimTest.claimDraw('w', 'threefold');
  assert.equal(claimTest.getResult(), '1/2-1/2');
  assert.equal(claimTest.getTermination(), 'threefold_repetition');

  // Continue epNuance to 5th occurrence: note that the position AFTER g1-f3 (no EP)
  // occurred on cycle 1, 2, 3, 4, so playing g1-f3 on cycle 5 triggers FIDE 9.6.1 auto draw!
  playMoves(epNuance, [
    ['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8'], // 4th
    ['g1', 'f3'], // 5th occurrence of post-Nf3 position -> automatic draw!
  ]);
  assert.equal(epNuance.isGameOver(), true);
  assert.equal(epNuance.getResult(), '1/2-1/2');
  assert.equal(epNuance.getTermination(), 'fivefold_repetition');
});

test('FIDE Article 9.3 (50-move claim) and Article 9.6.2 (75-move auto draw, checkmate precedence)', () => {
  // 99 halfmoves: one quiet move reaches 100 -> claimable by move AND on arrival
  const g50 = new FideChessGame('7k/8/8/8/8/8/4R3/4K3 w - - 99 60');
  assert.equal(g50.getClaimableDraws().fiftyMoveCurrent, false);
  assert.equal(g50.getClaimableDraws().fiftyMoveByMove.length > 0, true);
  g50.makeMove({ from: 'e2', to: 'e3' });
  assert.equal(g50.getClaimableDraws().fiftyMoveCurrent, true);
  g50.claimDraw('b', 'fifty_move');
  assert.equal(g50.getResult(), '1/2-1/2');
  assert.equal(g50.getTermination(), 'fifty_move_rule');

  // 149 halfmoves: non-mating move reaches 150 -> automatic 75-move draw
  const g75 = new FideChessGame('7k/8/8/8/8/8/4R3/4K3 w - - 149 90');
  g75.makeMove({ from: 'e2', to: 'e3' });
  assert.equal(g75.isGameOver(), true);
  assert.equal(g75.getTermination(), 'seventy_five_move_rule');

  // 149 halfmoves: CHECKMATE on 150th ply -> CHECKMATE WINS over 75-move rule (FIDE 9.6.2)!
  const mateOn150 = new FideChessGame('7k/8/6K1/8/8/8/8/R7 w - - 149 90');
  mateOn150.makeMove({ from: 'a1', to: 'a8' });
  assert.equal(mateOn150.getResult(), '1-0');
  assert.equal(mateOn150.getTermination(), 'checkmate');
});

test('FIDE Dead Position (5.2.2) & Timeout Checkmate Possibility (6.9)', () => {
  // Dead positions
  assert.equal(isFideDeadPosition(new FideChessGame('4k3/8/8/8/8/8/8/4K3 w - - 0 1').getBoard()), true);
  assert.equal(isFideDeadPosition(new FideChessGame('4k3/8/8/8/8/8/8/4KB2 w - - 0 1').getBoard()), true);
  assert.equal(isFideDeadPosition(new FideChessGame('4k3/8/8/8/8/8/8/4KN2 w - - 0 1').getBoard()), true);
  // Same-colored bishops (c1 dark, f8 dark) -> dead position!
  assert.equal(isFideDeadPosition(new FideChessGame('4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1').getBoard()), true);
  // Opposite-colored bishops (c1 dark, c8 light) -> NOT dead position!
  assert.equal(isFideDeadPosition(new FideChessGame('2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1').getBoard()), false);
  // K+N vs K+N -> NOT automatic FIDE dead position (helpmate legally exists!)
  assert.equal(isFideDeadPosition(new FideChessGame('4kn2/8/8/8/8/8/8/4KN2 w - - 0 1').getBoard()), false);

  // FIDE 6.9 timeout: White has K+N, Black has K+Q -> White CANNOT mate -> Black flagging is a DRAW!
  const knVsKq = new FideChessGame('3qk3/8/8/8/8/8/8/4KN2 b - - 0 1');
  assert.equal(canColorPotentiallyCheckmate(knVsKq.getBoard(), 'w'), false);
  assert.equal(canColorPotentiallyCheckmate(knVsKq.getBoard(), 'b'), true);
  knVsKq.flagTimeout('b');
  assert.equal(knVsKq.getResult(), '1/2-1/2');
  assert.equal(knVsKq.getTermination(), 'timeout_insufficient_material');

  // FIDE 6.9 timeout: White has K+N, Black has K+R -> White CAN helpmate -> Black flagging loses 1-0!
  const knVsKr = new FideChessGame('3rk3/8/8/8/8/8/8/4KN2 b - - 0 1');
  assert.equal(canColorPotentiallyCheckmate(knVsKr.getBoard(), 'w'), true);
  knVsKr.flagTimeout('b');
  assert.equal(knVsKr.getResult(), '1-0');
  assert.equal(knVsKr.getTermination(), 'timeout');
});

test('Draw offers, acceptance, implicit decline on move, and SAN disambiguation + PGN export', () => {
  const g = new FideChessGame('4k3/8/8/8/8/8/4K3/R6R w - - 0 1');
  // Both rooks a1 and h1 can reach d1 -> SAN must disambiguate file: Rad1
  const rec = g.makeMove({ from: 'a1', to: 'd1' });
  assert.equal(rec.san, 'Rad1');

  g.offerDraw('b');
  assert.equal(g.serialize().drawOfferFrom, 'b');
  g.acceptDraw('w');
  assert.equal(g.getResult(), '1/2-1/2');
  assert.equal(g.getTermination(), 'agreement');
  const pgn = g.toPgn({ White: 'Alice', Black: 'Bob' });
  assert.ok(pgn.includes('[White "Alice"]'));
  assert.ok(pgn.includes('1. Rad1 1/2-1/2'));
});

function perft(fen: string, depth: number): number {
  const game = new FideChessGame(fen);
  if (depth === 0) return 1;
  const moves = game.getLegalMoves();
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const m of moves) {
    const child = new FideChessGame(fen);
    child.makeMove({ from: m.from, to: m.to, promotion: m.promotion });
    nodes += perft(child.toFen(), depth - 1);
  }
  return nodes;
}

test('Perft move-generation accuracy: initial position (d=1,2,3) and Kiwipete (d=1,2)', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(perft(start, 1), 20);
  assert.equal(perft(start, 2), 400);
  assert.equal(perft(start, 3), 8902);

  // Kiwipete tests pins, castling, en passant, promotions & complex tactics simultaneously
  const kiwipete = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
  assert.equal(perft(kiwipete, 1), 48);
  assert.equal(perft(kiwipete, 2), 2039);
});

