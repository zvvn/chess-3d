import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FideChessGame,
  squareToIndex,
  type CastlingRights,
} from '../shared/chess/index.js';
import {
  MAX_PREMOVE_QUEUE,
  getChainedPremoveTargets,
  getPremoveTargets,
  isChainedPremovePromotion,
  isPremovePromotion,
  popNextPremove,
  resolveQueuedPremove,
  simulatePremoveBoard,
  type QueuedPremove,
} from '../shared/chess/premove.js';

const ALL_CASTLING: CastlingRights = { wK: true, wQ: true, bK: true, bQ: true };
const NO_CASTLING: CastlingRights = { wK: false, wQ: false, bK: false, bQ: false };

function sorted(squares: string[]): string[] {
  return [...squares].sort();
}

test('getPremoveTargets rejects invalid squares, empty squares, and opponent pieces', () => {
  const game = new FideChessGame();
  const board = game.getBoard();

  assert.deepEqual(getPremoveTargets(board, ALL_CASTLING, '', 'w'), []);
  assert.deepEqual(getPremoveTargets(board, ALL_CASTLING, 'z9', 'w'), []);
  assert.deepEqual(getPremoveTargets(board, ALL_CASTLING, 'e0', 'w'), []);
  assert.deepEqual(getPremoveTargets(board, ALL_CASTLING, 'e9', 'w'), []);
  assert.deepEqual(getPremoveTargets(board, ALL_CASTLING, 'e4', 'w'), []); // empty
  assert.deepEqual(getPremoveTargets(board, ALL_CASTLING, 'e7', 'w'), []); // black piece for white
  assert.deepEqual(getPremoveTargets(board, ALL_CASTLING, 'e2', 'b'), []); // white piece for black
});

test('Pawn premove targets: start ranks 2/7, non-start ranks, empty diagonals, edges, and never own king', () => {
  // White pawn on e2 (starting rank) — includes e3, e4, and empty diagonals d3, f3
  const start = new FideChessGame();
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), ALL_CASTLING, 'e2', 'w')),
    ['d3', 'e3', 'e4', 'f3']
  );

  // White pawn on a-file edge starting rank (a2) — no off-board wrap
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), ALL_CASTLING, 'a2', 'w')),
    ['a3', 'a4', 'b3']
  );

  // Black pawn on d7 (starting rank) — includes d6, d5, and empty diagonals c6, e6
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), ALL_CASTLING, 'd7', 'b')),
    ['c6', 'd5', 'd6', 'e6']
  );

  // Black pawn on h-file edge starting rank (h7) — no off-board wrap
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), ALL_CASTLING, 'h7', 'b')),
    ['g6', 'h5', 'h6']
  );

  // Non-starting ranks: no double push
  const advanced = new FideChessGame('4k3/8/8/3p4/4P3/8/8/4K3 b - - 0 1');
  assert.deepEqual(
    sorted(getPremoveTargets(advanced.getBoard(), NO_CASTLING, 'e4', 'w')),
    ['d5', 'e5', 'f5']
  );
  assert.deepEqual(
    sorted(getPremoveTargets(advanced.getBoard(), NO_CASTLING, 'd5', 'b')),
    ['c4', 'd4', 'e4']
  );

  // Pawn includes friendly non-king piece on diagonal (recapture) & enemy piece ahead, but NEVER own king
  const ownKingDiagonal = new FideChessGame('4k3/8/8/8/4n3/3K1N2/4P3/8 b - - 0 1');
  assert.deepEqual(
    sorted(getPremoveTargets(ownKingDiagonal.getBoard(), NO_CASTLING, 'e2', 'w')),
    ['e3', 'e4', 'f3'] // d3 excluded (own king), f3 included (own knight recapture), e4 included (enemy knight)
  );

  const ownKingForward = new FideChessGame('4k3/8/8/8/8/4K3/4P3/8 b - - 0 1');
  assert.deepEqual(
    sorted(getPremoveTargets(ownKingForward.getBoard(), NO_CASTLING, 'e2', 'w')),
    ['d3', 'e4', 'f3'] // e3 excluded (own king)
  );
});

test('Knight premove targets: corners, center, recaptures on friendly pieces, excluding own king', () => {
  const cornerGame = new FideChessGame('4k2n/8/8/8/8/8/8/N3K3 b - - 0 1');
  assert.deepEqual(
    sorted(getPremoveTargets(cornerGame.getBoard(), NO_CASTLING, 'a1', 'w')),
    ['b3', 'c2']
  );
  assert.deepEqual(
    sorted(getPremoveTargets(cornerGame.getBoard(), NO_CASTLING, 'h8', 'b')),
    ['f7', 'g6']
  );

  // Center knight d4 with friendly pawn on c2 (recapture allowed) and own king on e6 (excluded)
  const centerGame = new FideChessGame('4k3/8/4K3/8/3N4/8/2P5/8 b - - 0 1');
  const targets = getPremoveTargets(centerGame.getBoard(), NO_CASTLING, 'd4', 'w');
  assert.equal(new Set(targets).size, targets.length);
  assert.deepEqual(sorted(targets), ['b3', 'b5', 'c2', 'c6', 'e2', 'f3', 'f5']);
  assert.equal(targets.includes('e6'), false);
  assert.equal(targets.includes('c2'), true);
});

test('Sliding piece premove targets (Bishop, Rook, Queen): pass through blockers, include friendly recaptures, exclude self and own king', () => {
  // Starting position: Bishop on c1 passes through friendly pawns on b2 & d2
  const start = new FideChessGame();
  const c1Targets = getPremoveTargets(start.getBoard(), ALL_CASTLING, 'c1', 'w');
  assert.deepEqual(sorted(c1Targets), ['a3', 'b2', 'd2', 'e3', 'f4', 'g5', 'h6']);
  assert.equal(c1Targets.includes('c1'), false);

  // Starting position: Rook on a1 passes through friendly pieces on a2, b1..d1, h1, but excludes own king on e1
  const a1Targets = getPremoveTargets(start.getBoard(), ALL_CASTLING, 'a1', 'w');
  assert.equal(a1Targets.length, 13); // 7 on a-file + 6 on rank 1 (excluding a1 and e1)
  assert.equal(a1Targets.includes('a1'), false);
  assert.equal(a1Targets.includes('e1'), false);
  assert.equal(a1Targets.includes('a2'), true);
  assert.equal(a1Targets.includes('a8'), true);
  assert.equal(a1Targets.includes('b1'), true);
  assert.equal(a1Targets.includes('h1'), true);

  // Queen on d4 with own king on d1 and blockers on d5, f6, b4
  const queenGame = new FideChessGame('4k3/8/5P2/3p4/1P1Q4/8/8/3K4 b - - 0 1');
  const qTargets = getPremoveTargets(queenGame.getBoard(), NO_CASTLING, 'd4', 'w');
  assert.equal(new Set(qTargets).size, qTargets.length);
  assert.equal(qTargets.length, 26); // 27 total queen rays from d4 minus d1 (own king)
  assert.equal(qTargets.includes('d4'), false);
  assert.equal(qTargets.includes('d1'), false);
  assert.equal(qTargets.includes('d5'), true); // enemy blocker
  assert.equal(qTargets.includes('d8'), true); // past enemy blocker
  assert.equal(qTargets.includes('f6'), true); // friendly blocker (recapture)
  assert.equal(qTargets.includes('g7'), true); // past friendly blocker
  assert.equal(qTargets.includes('b4'), true); // friendly blocker
  assert.equal(qTargets.includes('a4'), true); // past friendly blocker
});

test('King premove targets: 8 adjacent squares, castling rights (with/without), and home square checks', () => {
  // White king on e1 with both castling rights (even with pieces between king and rooks)
  const start = new FideChessGame();
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), ALL_CASTLING, 'e1', 'w')),
    ['c1', 'd1', 'd2', 'e2', 'f1', 'f2', 'g1']
  );

  // White king on e1 with kingside only
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), { wK: true, wQ: false, bK: false, bQ: false }, 'e1', 'w')),
    ['d1', 'd2', 'e2', 'f1', 'f2', 'g1']
  );

  // White king on e1 with queenside only
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), { wK: false, wQ: true, bK: false, bQ: false }, 'e1', 'w')),
    ['c1', 'd1', 'd2', 'e2', 'f1', 'f2']
  );

  // White king on e1 with no castling rights
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), NO_CASTLING, 'e1', 'w')),
    ['d1', 'd2', 'e2', 'f1', 'f2']
  );

  // Black king on e8 with both castling rights vs none
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), ALL_CASTLING, 'e8', 'b')),
    ['c8', 'd7', 'd8', 'e7', 'f7', 'f8', 'g8']
  );
  assert.deepEqual(
    sorted(getPremoveTargets(start.getBoard(), NO_CASTLING, 'e8', 'b')),
    ['d7', 'd8', 'e7', 'f7', 'f8']
  );

  // King off home square (e2) does NOT receive castling squares even if castling flags are true
  const offHome = new FideChessGame('4k3/8/8/8/8/8/4K3/R6R b KQ - 0 1');
  const e2KingTargets = getPremoveTargets(offHome.getBoard(), ALL_CASTLING, 'e2', 'w');
  assert.deepEqual(sorted(e2KingTargets), ['d1', 'd2', 'd3', 'e1', 'e3', 'f1', 'f2', 'f3']);
  assert.equal(e2KingTargets.includes('g1'), false);
  assert.equal(e2KingTargets.includes('c1'), false);

  // Black king standing on e1 does NOT gain White's castling squares
  const blackKingOnE1 = new FideChessGame('4K3/8/8/8/8/8/8/4k3 w - - 0 1');
  assert.deepEqual(
    sorted(getPremoveTargets(blackKingOnE1.getBoard(), ALL_CASTLING, 'e1', 'b')),
    ['d1', 'd2', 'e2', 'f1', 'f2']
  );
});

test('isPremovePromotion detects White 7th->8th and Black 2nd->1st pawn promotions and rejects non-promotions', () => {
  // White pawn on e7, Black pawn on d2, White rook on a7, Black bishop on b2, White pawn on h6
  const game = new FideChessGame('7k/R3P3/7P/8/8/8/1b1p4/7K b - - 0 1');
  const board = game.getBoard();

  // White pawn on e7 -> d8, e8, f8 are promotion premoves
  assert.equal(isPremovePromotion(board, 'e7', 'e8', 'w'), true);
  assert.equal(isPremovePromotion(board, 'e7', 'd8', 'w'), true);
  assert.equal(isPremovePromotion(board, 'e7', 'f8', 'w'), true);
  // Unreachable rank 8 square
  assert.equal(isPremovePromotion(board, 'e7', 'a8', 'w'), false);
  // Wrong color for white pawn
  assert.equal(isPremovePromotion(board, 'e7', 'e8', 'b'), false);

  // Black pawn on d2 -> c1, d1, e1 are promotion premoves
  assert.equal(isPremovePromotion(board, 'd2', 'd1', 'b'), true);
  assert.equal(isPremovePromotion(board, 'd2', 'c1', 'b'), true);
  assert.equal(isPremovePromotion(board, 'd2', 'e1', 'b'), true);
  // Unreachable rank 1 square
  assert.equal(isPremovePromotion(board, 'd2', 'h1', 'b'), false);

  // Non-pawns reaching rank 8 / rank 1 are NOT promotions
  assert.equal(isPremovePromotion(board, 'a7', 'a8', 'w'), false);
  assert.equal(isPremovePromotion(board, 'b2', 'a1', 'b'), false);

  // Pawn not on promotion penultimate rank
  assert.equal(isPremovePromotion(board, 'h6', 'h7', 'w'), false);
  assert.equal(isPremovePromotion(board, 'h6', 'h8', 'w'), false);

  // Own king on promotion square excludes that target from being a valid premove promotion
  const blockedByOwnKing = new FideChessGame('4K2k/4P3/8/8/8/8/8/8 b - - 0 1');
  assert.equal(isPremovePromotion(blockedByOwnKing.getBoard(), 'e7', 'e8', 'w'), false);
  assert.equal(isPremovePromotion(blockedByOwnKing.getBoard(), 'e7', 'd8', 'w'), true);

  // Invalid squares
  assert.equal(isPremovePromotion(board, 'z9', 'e8', 'w'), false);
  assert.equal(isPremovePromotion(board, 'e7', 'z9', 'w'), false);
});

test('resolveQueuedPremove: valid normal, recapture, en-passant, castling, and promotion premoves', () => {
  // 1. Valid normal premove (also verify null before opponent finishes turn)
  const normal = new FideChessGame();
  normal.makeMove({ from: 'e2', to: 'e4' });
  const premoveNormal: QueuedPremove = { from: 'g1', to: 'f3' };
  assert.equal(resolveQueuedPremove(normal, premoveNormal), null); // still Black's turn
  normal.makeMove({ from: 'e7', to: 'e5' });
  const resolvedNormal = resolveQueuedPremove(normal, premoveNormal);
  assert.ok(resolvedNormal);
  assert.equal(resolvedNormal.from, 'g1');
  assert.equal(resolvedNormal.to, 'f3');
  assert.equal(resolvedNormal.piece, 'n');
  const normalRec = normal.makeMove({ from: resolvedNormal.from, to: resolvedNormal.to });
  assert.equal(normalRec.san, 'Nf3');

  // 2. Valid recapture premove (Queen on d1 premoves to friendly Knight's square d4)
  const recapture = new FideChessGame('4k3/8/8/4p3/3N4/8/8/3QK3 b - - 0 1');
  assert.ok(getPremoveTargets(recapture.getBoard(), NO_CASTLING, 'd1', 'w').includes('d4'));
  recapture.makeMove({ from: 'e5', to: 'd4' });
  const resolvedRecap = resolveQueuedPremove(recapture, { from: 'd1', to: 'd4' });
  assert.ok(resolvedRecap);
  assert.equal(resolvedRecap.captured, 'p');
  assert.equal(resolvedRecap.capturedSquare, 'd4');
  assert.equal(recapture.makeMove({ from: resolvedRecap.from, to: resolvedRecap.to }).san, 'Qxd4');

  // 3. Valid en-passant premove (White pawn e5 premoves diagonal empty d6; Black plays d7-d5)
  const ep = new FideChessGame('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1');
  assert.ok(getPremoveTargets(ep.getBoard(), NO_CASTLING, 'e5', 'w').includes('d6'));
  ep.makeMove({ from: 'd7', to: 'd5' });
  const resolvedEp = resolveQueuedPremove(ep, { from: 'e5', to: 'd6' });
  assert.ok(resolvedEp);
  assert.equal(resolvedEp.isEnPassant, true);
  assert.equal(resolvedEp.captured, 'p');
  assert.equal(resolvedEp.capturedSquare, 'd5');
  assert.equal(ep.makeMove({ from: resolvedEp.from, to: resolvedEp.to }).san, 'exd6');

  // 4. Valid castling premove (Black rook on f8 initially attacks f1; moves away to h8, allowing O-O)
  const castle = new FideChessGame('4kr2/8/8/8/8/8/8/R3K2R b KQ - 0 1');
  assert.ok(getPremoveTargets(castle.getBoard(), castle.serialize().castling, 'e1', 'w').includes('g1'));
  castle.makeMove({ from: 'f8', to: 'h8' });
  const resolvedCastle = resolveQueuedPremove(castle, { from: 'e1', to: 'g1' });
  assert.ok(resolvedCastle);
  assert.equal(resolvedCastle.isCastling, 'K');
  assert.equal(castle.makeMove({ from: resolvedCastle.from, to: resolvedCastle.to }).san, 'O-O');

  // 5. Valid queenside castling premove
  const castleQ = new FideChessGame('4k3/8/8/8/8/8/8/R3K2R b KQ - 0 1');
  castleQ.makeMove({ from: 'e8', to: 'd8' });
  const resolvedCastleQ = resolveQueuedPremove(castleQ, { from: 'e1', to: 'c1' });
  assert.ok(resolvedCastleQ);
  assert.equal(resolvedCastleQ.isCastling, 'Q');

  // 6. Valid promotion premove — default ('q') and explicit underpromotion ('n')
  const promoDefault = new FideChessGame('7k/P7/8/8/8/8/8/4K3 b - - 0 1');
  promoDefault.makeMove({ from: 'h8', to: 'g8' });
  const resolvedDefaultPromo = resolveQueuedPremove(promoDefault, { from: 'a7', to: 'a8' });
  assert.ok(resolvedDefaultPromo);
  assert.equal(resolvedDefaultPromo.promotion, 'q');

  const resolvedExplicitPromo = resolveQueuedPremove(promoDefault, {
    from: 'a7',
    to: 'a8',
    promotion: 'n',
  });
  assert.ok(resolvedExplicitPromo);
  assert.equal(resolvedExplicitPromo.promotion, 'n');
  const promoRec = promoDefault.makeMove({
    from: resolvedExplicitPromo.from,
    to: resolvedExplicitPromo.to,
    promotion: resolvedExplicitPromo.promotion,
  });
  assert.equal(promoRec.san, 'a8=N');
});

test('resolveQueuedPremove: cancels illegal premoves (check, pin, captured piece, blocked ray, castling through check, game over)', () => {
  // 1. King placed in check by opponent -> unrelated premove must be cancelled
  const inCheck = new FideChessGame('5r1k/8/8/8/8/8/P7/4K3 b - - 0 1');
  inCheck.makeMove({ from: 'f8', to: 'e8' }); // Rook checks White king on e1
  assert.equal(inCheck.isInCheck('w'), true);
  assert.equal(resolveQueuedPremove(inCheck, { from: 'a2', to: 'a3' }), null);

  // 1b. Piece newly pinned to own king -> premove leaving king in check must be cancelled
  const pinned = new FideChessGame('4k3/8/8/b7/8/8/3N4/4K3 b - - 0 1');
  pinned.makeMove({ from: 'a5', to: 'b4' }); // Bishop pins White knight on d2 to king on e1
  assert.equal(resolveQueuedPremove(pinned, { from: 'd2', to: 'f3' }), null);

  // 2. Premoved piece captured by opponent -> cancelled
  const captured = new FideChessGame('4k3/8/8/4p3/3N4/8/8/4K3 b - - 0 1');
  captured.makeMove({ from: 'e5', to: 'd4' }); // captures White knight on d4
  assert.equal(resolveQueuedPremove(captured, { from: 'd4', to: 'f5' }), null);

  // 3. Sliding ray still blocked after opponent move -> cancelled
  const blocked = new FideChessGame('4k3/7p/8/8/8/8/P7/R3K3 b - - 0 1');
  assert.ok(getPremoveTargets(blocked.getBoard(), NO_CASTLING, 'a1', 'w').includes('a7'));
  blocked.makeMove({ from: 'h7', to: 'h6' }); // a2 pawn still blocks a1-a7
  assert.equal(resolveQueuedPremove(blocked, { from: 'a1', to: 'a7' }), null);

  // 4. Castling through check -> cancelled
  const castleThroughCheck = new FideChessGame('4k2r/8/8/8/8/8/8/R3K2R b KQ - 0 1');
  castleThroughCheck.makeMove({ from: 'h8', to: 'f8' }); // now attacks f1
  assert.equal(resolveQueuedPremove(castleThroughCheck, { from: 'e1', to: 'g1' }), null);

  // 5. Castling when rook was captured on h1 -> cancelled
  const rookCaptured = new FideChessGame('4k3/8/8/8/8/8/6b1/R3K2R b KQ - 0 1');
  rookCaptured.makeMove({ from: 'g2', to: 'h1' });
  assert.equal(resolveQueuedPremove(rookCaptured, { from: 'e1', to: 'g1' }), null);

  // 6. Empty diagonal pawn capture premove when opponent did not occupy target or allow EP -> cancelled
  const emptyDiag = new FideChessGame('4k3/7p/8/8/4P3/8/8/4K3 b - - 0 1');
  emptyDiag.makeMove({ from: 'h7', to: 'h6' });
  assert.equal(resolveQueuedPremove(emptyDiag, { from: 'e4', to: 'd5' }), null);

  // 7. Game already over (checkmate) -> cancelled
  const mate = new FideChessGame('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2');
  mate.makeMove({ from: 'd8', to: 'h4' }); // Fool's mate!
  assert.equal(mate.isGameOver(), true);
  assert.equal(resolveQueuedPremove(mate, { from: 'a2', to: 'a3' }), null);

  // 8. Game already over (resignation) -> cancelled
  const resigned = new FideChessGame();
  resigned.resign('b');
  assert.equal(resigned.isGameOver(), true);
  assert.equal(resolveQueuedPremove(resigned, { from: 'e2', to: 'e4' }), null);
});

test('MAX_PREMOVE_QUEUE and popNextPremove dequeue immutably without mutating input queue', () => {
  assert.equal(MAX_PREMOVE_QUEUE, 5);

  assert.deepEqual(popNextPremove([]), { next: null, rest: [] });

  const m1: QueuedPremove = { from: 'g1', to: 'f3' };
  const m2: QueuedPremove = { from: 'f3', to: 'e5' };
  const m3: QueuedPremove = { from: 'e7', to: 'e8', promotion: 'n' };
  const queue: readonly QueuedPremove[] = [m1, m2, m3];

  const step1 = popNextPremove(queue);
  assert.deepEqual(step1.next, m1);
  assert.deepEqual(step1.rest, [m2, m3]);
  // Original queue is completely untouched
  assert.equal(queue.length, 3);
  assert.deepEqual(queue, [m1, m2, m3]);

  const step2 = popNextPremove(step1.rest);
  assert.deepEqual(step2.next, m2);
  assert.deepEqual(step2.rest, [m3]);

  const step3 = popNextPremove(step2.rest);
  assert.deepEqual(step3.next, m3);
  assert.deepEqual(step3.rest, []);

  const step4 = popNextPremove(step3.rest);
  assert.deepEqual(step4, { next: null, rest: [] });
});

test('simulatePremoveBoard & getChainedPremoveTargets: 2-step and 3-step knight and queen chains', () => {
  const start = new FideChessGame();
  const board = start.getBoard();

  // 2-step & 3-step knight chain: Ng1 -> f3 -> e5 -> f7
  const q1: QueuedPremove[] = [{ from: 'g1', to: 'f3' }];
  assert.deepEqual(getChainedPremoveTargets(board, ALL_CASTLING, q1, 'g1', 'w'), []);
  // e1 is excluded because White's own king sits on e1
  assert.deepEqual(
    sorted(getChainedPremoveTargets(board, ALL_CASTLING, q1, 'f3', 'w')),
    ['d2', 'd4', 'e5', 'g1', 'g5', 'h2', 'h4']
  );

  const q2: QueuedPremove[] = [...q1, { from: 'f3', to: 'e5' }];
  assert.deepEqual(getChainedPremoveTargets(board, ALL_CASTLING, q2, 'f3', 'w'), []);
  assert.deepEqual(
    sorted(getChainedPremoveTargets(board, ALL_CASTLING, q2, 'e5', 'w')),
    ['c4', 'c6', 'd3', 'd7', 'f3', 'f7', 'g4', 'g6']
  );

  const q3: QueuedPremove[] = [...q2, { from: 'e5', to: 'f7' }];
  const simKnight = simulatePremoveBoard(board, ALL_CASTLING, q3, 'w');
  assert.equal(simKnight.board[squareToIndex('g1')], null);
  assert.equal(simKnight.board[squareToIndex('f3')], null);
  assert.equal(simKnight.board[squareToIndex('e5')], null);
  assert.deepEqual(simKnight.board[squareToIndex('f7')], { color: 'w', type: 'n' });
  assert.deepEqual(
    sorted(getChainedPremoveTargets(board, ALL_CASTLING, q3, 'f7', 'w')),
    ['d6', 'd8', 'e5', 'g5', 'h6', 'h8']
  );

  // 3-step queen chain: Qd1 -> h5 -> f7 -> e8
  const qQueen1: QueuedPremove[] = [{ from: 'd1', to: 'h5' }];
  assert.deepEqual(getChainedPremoveTargets(board, ALL_CASTLING, qQueen1, 'd1', 'w'), []);
  const h5Targets = getChainedPremoveTargets(board, ALL_CASTLING, qQueen1, 'h5', 'w');
  assert.equal(h5Targets.includes('f7'), true);
  assert.equal(h5Targets.includes('h8'), true);
  assert.equal(h5Targets.includes('d5'), true);

  const qQueen2: QueuedPremove[] = [...qQueen1, { from: 'h5', to: 'f7' }];
  const f7Targets = getChainedPremoveTargets(board, ALL_CASTLING, qQueen2, 'f7', 'w');
  assert.equal(f7Targets.includes('e8'), true);
  assert.equal(f7Targets.includes('f1'), true);
  assert.equal(f7Targets.includes('a7'), true);

  const qQueen3: QueuedPremove[] = [...qQueen2, { from: 'f7', to: 'e8' }];
  const simQueen = simulatePremoveBoard(board, ALL_CASTLING, qQueen3, 'w');
  assert.deepEqual(simQueen.board[squareToIndex('e8')], { color: 'w', type: 'q' });
  const e8Targets = getChainedPremoveTargets(board, ALL_CASTLING, qQueen3, 'e8', 'w');
  assert.equal(e8Targets.includes('a8'), true);
  assert.equal(e8Targets.includes('h8'), true);
  assert.equal(e8Targets.includes('e2'), true);
  assert.equal(e8Targets.includes('e1'), false); // own king still on e1
});

test('simulatePremoveBoard & getChainedPremoveTargets: castling premoves move rook and strip castling rights', () => {
  // White kingside castling premove (e1 -> g1 moves h1 rook to f1)
  const castleGame = new FideChessGame('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
  const board = castleGame.getBoard();

  const wCastleK = simulatePremoveBoard(board, ALL_CASTLING, [{ from: 'e1', to: 'g1' }], 'w');
  assert.equal(wCastleK.board[squareToIndex('e1')], null);
  assert.equal(wCastleK.board[squareToIndex('h1')], null);
  assert.deepEqual(wCastleK.board[squareToIndex('g1')], { color: 'w', type: 'k' });
  assert.deepEqual(wCastleK.board[squareToIndex('f1')], { color: 'w', type: 'r' });
  assert.deepEqual(wCastleK.castling, { wK: false, wQ: false, bK: true, bQ: true });

  // Castled rook on f1 can immediately queue a follow-up premove; h1 is empty; g1 holds own king
  const f1RookTargets = getChainedPremoveTargets(
    board,
    ALL_CASTLING,
    [{ from: 'e1', to: 'g1' }],
    'f1',
    'w'
  );
  assert.equal(f1RookTargets.includes('f8'), true);
  assert.equal(f1RookTargets.includes('e1'), true);
  assert.equal(f1RookTargets.includes('h1'), true);
  assert.equal(f1RookTargets.includes('g1'), false); // own king on g1
  assert.deepEqual(
    getChainedPremoveTargets(board, ALL_CASTLING, [{ from: 'e1', to: 'g1' }], 'h1', 'w'),
    []
  );

  // White queenside castling premove (e1 -> c1 moves a1 rook to d1)
  const wCastleQ = simulatePremoveBoard(board, ALL_CASTLING, [{ from: 'e1', to: 'c1' }], 'w');
  assert.equal(wCastleQ.board[squareToIndex('e1')], null);
  assert.equal(wCastleQ.board[squareToIndex('a1')], null);
  assert.deepEqual(wCastleQ.board[squareToIndex('c1')], { color: 'w', type: 'k' });
  assert.deepEqual(wCastleQ.board[squareToIndex('d1')], { color: 'w', type: 'r' });
  assert.deepEqual(wCastleQ.castling, { wK: false, wQ: false, bK: true, bQ: true });
  const d1RookTargets = getChainedPremoveTargets(
    board,
    ALL_CASTLING,
    [{ from: 'e1', to: 'c1' }],
    'd1',
    'w'
  );
  assert.equal(d1RookTargets.includes('d8'), true);
  assert.equal(d1RookTargets.includes('c1'), false); // own king on c1

  // Black kingside & queenside castling premoves
  const bCastleK = simulatePremoveBoard(board, ALL_CASTLING, [{ from: 'e8', to: 'g8' }], 'b');
  assert.deepEqual(bCastleK.board[squareToIndex('g8')], { color: 'b', type: 'k' });
  assert.deepEqual(bCastleK.board[squareToIndex('f8')], { color: 'b', type: 'r' });
  assert.equal(bCastleK.board[squareToIndex('h8')], null);
  assert.deepEqual(bCastleK.castling, { wK: true, wQ: true, bK: false, bQ: false });

  const bCastleQ = simulatePremoveBoard(board, ALL_CASTLING, [{ from: 'e8', to: 'c8' }], 'b');
  assert.deepEqual(bCastleQ.board[squareToIndex('c8')], { color: 'b', type: 'k' });
  assert.deepEqual(bCastleQ.board[squareToIndex('d8')], { color: 'b', type: 'r' });
  assert.equal(bCastleQ.board[squareToIndex('a8')], null);
  assert.deepEqual(bCastleQ.castling, { wK: true, wQ: true, bK: false, bQ: false });

  // King leaving home square and returning permanently strips both castling rights for subsequent premoves
  const kingBackAndForth: QueuedPremove[] = [
    { from: 'e1', to: 'e2' },
    { from: 'e2', to: 'e1' },
  ];
  const kingTargetsAfterReturn = getChainedPremoveTargets(
    board,
    ALL_CASTLING,
    kingBackAndForth,
    'e1',
    'w'
  );
  assert.equal(kingTargetsAfterReturn.includes('g1'), false);
  assert.equal(kingTargetsAfterReturn.includes('c1'), false);

  // Moving h1 rook strips wK while keeping wQ intact (even if rook returns to h1)
  const hRookReturn: QueuedPremove[] = [
    { from: 'h1', to: 'g1' },
    { from: 'g1', to: 'h1' },
  ];
  const afterHRook = simulatePremoveBoard(board, ALL_CASTLING, hRookReturn, 'w');
  assert.deepEqual(afterHRook.castling, { wK: false, wQ: true, bK: true, bQ: true });
  const e1TargetsAfterHRook = getChainedPremoveTargets(board, ALL_CASTLING, hRookReturn, 'e1', 'w');
  assert.equal(e1TargetsAfterHRook.includes('g1'), false);
  assert.equal(e1TargetsAfterHRook.includes('c1'), true);

  // Moving a1 rook strips wQ while keeping wK intact
  const afterARook = simulatePremoveBoard(board, ALL_CASTLING, [{ from: 'a1', to: 'b1' }], 'w');
  assert.deepEqual(afterARook.castling, { wK: true, wQ: false, bK: true, bQ: true });
  const e1TargetsAfterARook = getChainedPremoveTargets(
    board,
    ALL_CASTLING,
    [{ from: 'a1', to: 'b1' }],
    'e1',
    'w'
  );
  assert.equal(e1TargetsAfterARook.includes('c1'), false);
  assert.equal(e1TargetsAfterARook.includes('g1'), true);
});

test('isChainedPremovePromotion & simulatePremoveBoard: chained pawn promotion and promoted piece chaining', () => {
  // White pawn on e6 -> e7 -> e8 (default Queen) -> move Queen from e8
  const whitePromoGame = new FideChessGame('7k/8/4P3/8/8/8/8/4K3 b - - 0 1');
  const wBoard = whitePromoGame.getBoard();

  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, [], 'e6', 'e7', 'w'), false);
  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, [], 'e7', 'e8', 'w'), false);

  const qStep1: QueuedPremove[] = [{ from: 'e6', to: 'e7' }];
  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, qStep1, 'e7', 'e8', 'w'), true);
  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, qStep1, 'e7', 'd8', 'w'), true);
  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, qStep1, 'e7', 'f8', 'w'), true);
  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, qStep1, 'e7', 'a8', 'w'), false);
  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, qStep1, 'e7', 'e8', 'b'), false);

  // Default promotion promotes pawn to Queen on e8, unlocking full Queen rays from e8
  const qPromotedQueen: QueuedPremove[] = [...qStep1, { from: 'e7', to: 'e8' }];
  const simQueen = simulatePremoveBoard(wBoard, NO_CASTLING, qPromotedQueen, 'w');
  assert.deepEqual(simQueen.board[squareToIndex('e8')], { color: 'w', type: 'q' });
  assert.equal(simQueen.board[squareToIndex('e6')], null);
  assert.equal(simQueen.board[squareToIndex('e7')], null);

  const queenTargets = getChainedPremoveTargets(wBoard, NO_CASTLING, qPromotedQueen, 'e8', 'w');
  assert.equal(queenTargets.length, 20); // 21 queen ray squares from e8 minus e1 (own king)
  assert.equal(queenTargets.includes('a8'), true);
  assert.equal(queenTargets.includes('h8'), true);
  assert.equal(queenTargets.includes('a4'), true);
  assert.equal(queenTargets.includes('h5'), true);
  assert.equal(queenTargets.includes('e2'), true);
  assert.equal(queenTargets.includes('e1'), false); // own king
  // Once promoted to a queen, moving from e8 is no longer a pawn promotion
  assert.equal(isChainedPremovePromotion(wBoard, NO_CASTLING, qPromotedQueen, 'e8', 'a8', 'w'), false);

  // Explicit knight underpromotion gives Knight targets from e8
  const qPromotedKnight: QueuedPremove[] = [
    ...qStep1,
    { from: 'e7', to: 'e8', promotion: 'n' },
  ];
  const simKnight = simulatePremoveBoard(wBoard, NO_CASTLING, qPromotedKnight, 'w');
  assert.deepEqual(simKnight.board[squareToIndex('e8')], { color: 'w', type: 'n' });
  assert.deepEqual(
    sorted(getChainedPremoveTargets(wBoard, NO_CASTLING, qPromotedKnight, 'e8', 'w')),
    ['c7', 'd6', 'f6', 'g7']
  );

  // Black chained pawn promotion: d3 -> d2 -> d1=R -> rook moves from d1
  const blackPromoGame = new FideChessGame('4k3/8/8/8/8/3p4/8/7K w - - 0 1');
  const bBoard = blackPromoGame.getBoard();
  const bStep1: QueuedPremove[] = [{ from: 'd3', to: 'd2' }];
  assert.equal(isChainedPremovePromotion(bBoard, NO_CASTLING, bStep1, 'd2', 'd1', 'b'), true);
  assert.equal(isChainedPremovePromotion(bBoard, NO_CASTLING, bStep1, 'd2', 'c1', 'b'), true);
  assert.equal(isChainedPremovePromotion(bBoard, NO_CASTLING, bStep1, 'd2', 'e1', 'b'), true);

  const bPromotedRook: QueuedPremove[] = [...bStep1, { from: 'd2', to: 'd1', promotion: 'r' }];
  const bRookTargets = getChainedPremoveTargets(bBoard, NO_CASTLING, bPromotedRook, 'd1', 'b');
  assert.equal(bRookTargets.length, 14);
  assert.equal(bRookTargets.includes('a1'), true);
  assert.equal(bRookTargets.includes('h1'), true);
  assert.equal(bRookTargets.includes('d8'), true);
  assert.equal(bRookTargets.includes('c2'), false); // not a diagonal piece
});

test('simulatePremoveBoard & getChainedPremoveTargets: multi-piece chaining, invalid entries, and input immutability', () => {
  const start = new FideChessGame();
  const inputBoard = start.getBoard();
  const inputCastling: CastlingRights = { wK: true, wQ: true, bK: true, bQ: true };

  // Snapshot original inputs for strict immutability assertions
  const boardSnapshot = structuredClone(inputBoard);
  const castlingSnapshot = structuredClone(inputCastling);

  // Multi-piece Italian opening premove chain: e2->e4, Ng1->f3, Bf1->c4, O-O
  const multiPieceQueue: QueuedPremove[] = [
    { from: 'e2', to: 'e4' },
    { from: 'g1', to: 'f3' },
    { from: 'f1', to: 'c4' },
    { from: 'e1', to: 'g1' },
  ];

  const sim = simulatePremoveBoard(inputBoard, inputCastling, multiPieceQueue, 'w');
  assert.deepEqual(sim.board[squareToIndex('e4')], { color: 'w', type: 'p' });
  assert.deepEqual(sim.board[squareToIndex('f3')], { color: 'w', type: 'n' });
  assert.deepEqual(sim.board[squareToIndex('c4')], { color: 'w', type: 'b' });
  assert.deepEqual(sim.board[squareToIndex('g1')], { color: 'w', type: 'k' });
  assert.deepEqual(sim.board[squareToIndex('f1')], { color: 'w', type: 'r' });
  assert.equal(sim.board[squareToIndex('e2')], null);
  assert.equal(sim.board[squareToIndex('g1')]?.type, 'k');
  assert.equal(sim.board[squareToIndex('e1')], null);
  assert.equal(sim.board[squareToIndex('h1')], null);

  // Subsequent targets work across all moved and unmoved friendly pieces
  assert.equal(
    getChainedPremoveTargets(inputBoard, inputCastling, multiPieceQueue, 'c4', 'w').includes('f7'),
    true
  );
  assert.equal(
    getChainedPremoveTargets(inputBoard, inputCastling, multiPieceQueue, 'f3', 'w').includes('g5'),
    true
  );
  assert.equal(
    getChainedPremoveTargets(inputBoard, inputCastling, multiPieceQueue, 'f1', 'w').includes('e1'),
    true
  );
  assert.equal(
    getChainedPremoveTargets(inputBoard, inputCastling, multiPieceQueue, 'd2', 'w').includes('d4'),
    true
  );

  // Moving own king off e1 allows another friendly piece to target e1 while excluding king's new square e2
  const kingStepTargets = getChainedPremoveTargets(
    inputBoard,
    inputCastling,
    [{ from: 'e1', to: 'e2' }],
    'a1',
    'w'
  );
  assert.equal(kingStepTargets.includes('e1'), true);
  assert.equal(
    getChainedPremoveTargets(inputBoard, inputCastling, [{ from: 'e1', to: 'e2' }], 'g1', 'w').includes('e2'),
    false
  );

  // Stale / invalid / enemy / self-king entries are safely skipped
  const noisyQueue: QueuedPremove[] = [
    { from: 'z9', to: 'e4' }, // invalid square
    { from: 'e4', to: 'e5' }, // empty square
    { from: 'e7', to: 'e5' }, // enemy piece
    { from: 'e2', to: 'e2' }, // no-op
    { from: 'd1', to: 'e1' }, // onto own king
    { from: 'e2', to: 'e4' }, // valid
  ];
  const noisySim = simulatePremoveBoard(inputBoard, inputCastling, noisyQueue, 'w');
  assert.deepEqual(noisySim.board[squareToIndex('e1')], { color: 'w', type: 'k' });
  assert.deepEqual(noisySim.board[squareToIndex('e4')], { color: 'w', type: 'p' });
  assert.deepEqual(noisySim.board[squareToIndex('e7')], { color: 'b', type: 'p' });

  // Verify zero mutation of inputs and fresh object clones
  assert.deepEqual(inputBoard, boardSnapshot);
  assert.deepEqual(inputCastling, castlingSnapshot);
  assert.notEqual(sim.board, inputBoard);
  assert.notEqual(sim.castling, inputCastling);
  assert.notEqual(sim.board[squareToIndex('a1')], inputBoard[squareToIndex('a1')]);
});

test('FideChessGame.undoLastMoves: undo 1 ply, 2 plies, full undo, captures, promotions, and invalid counts', () => {
  const game = new FideChessGame();
  const fen0 = game.toFen();

  // Reject invalid counts on empty history without mutating state
  assert.equal(game.undoLastMoves(), false);
  assert.equal(game.undoLastMoves(1), false);
  assert.equal(game.undoLastMoves(0), false);
  assert.equal(game.undoLastMoves(-1), false);
  assert.equal(game.undoLastMoves(1.5), false);
  assert.equal(game.undoLastMoves(Number.NaN), false);
  assert.equal(game.toFen(), fen0);

  // Play 4 plies including two captures: 1. e4 d5 2. exd5 Qxd5
  game.makeMove({ from: 'e2', to: 'e4' });
  const fen1 = game.toFen();
  game.makeMove({ from: 'd7', to: 'd5' });
  const fen2 = game.toFen();
  game.makeMove({ from: 'e4', to: 'd5' });
  const fen3 = game.toFen();
  game.makeMove({ from: 'd8', to: 'd5' });
  const fen4 = game.toFen();

  assert.deepEqual(game.serialize().capturedByWhite, ['p']);
  assert.deepEqual(game.serialize().capturedByBlack, ['p']);

  // Reject invalid counts with non-empty history without mutating state
  assert.equal(game.undoLastMoves(0), false);
  assert.equal(game.undoLastMoves(-2), false);
  assert.equal(game.undoLastMoves(5), false);
  assert.equal(game.undoLastMoves(2.5), false);
  assert.equal(game.undoLastMoves(Number.POSITIVE_INFINITY), false);
  assert.equal(game.toFen(), fen4);
  assert.equal(game.getHistory().length, 4);

  // Undo 1 ply (default argument)
  assert.equal(game.undoLastMoves(), true);
  assert.equal(game.toFen(), fen3);
  assert.equal(game.getTurn(), 'b');
  assert.equal(game.getHistory().length, 3);
  assert.deepEqual(game.serialize().capturedByWhite, ['p']);
  assert.deepEqual(game.serialize().capturedByBlack, []);

  // Undo 2 plies (back to ply 1)
  assert.equal(game.undoLastMoves(2), true);
  assert.equal(game.toFen(), fen1);
  assert.equal(game.getTurn(), 'b');
  assert.equal(game.getHistory().length, 1);
  assert.deepEqual(game.serialize().capturedByWhite, []);
  assert.deepEqual(game.serialize().capturedByBlack, []);

  // Re-play and undo all moves back to initialFen
  game.makeMove({ from: 'd7', to: 'd5' });
  assert.equal(game.toFen(), fen2);
  assert.equal(game.undoLastMoves(2), true);
  assert.equal(game.toFen(), fen0);
  assert.equal(game.getHistory().length, 0);
  assert.equal(game.getTurn(), 'w');
  assert.equal(game.getCurrentPositionCount(), 1);

  // Custom initialFen with promotion move replay (keep a Black pawn so K+N vs K+P is not dead)
  const promoStartFen = '7k/P6p/8/8/8/8/8/4K3 w - - 12 40';
  const promoGame = new FideChessGame(promoStartFen);
  promoGame.makeMove({ from: 'a7', to: 'a8', promotion: 'n' });
  const afterPromoFen = promoGame.toFen();
  promoGame.makeMove({ from: 'h8', to: 'g8' });
  assert.equal(promoGame.undoLastMoves(1), true);
  assert.equal(promoGame.toFen(), afterPromoFen);
  assert.deepEqual(promoGame.getPiece('a8'), { color: 'w', type: 'n' });
  assert.equal(promoGame.undoLastMoves(1), true);
  assert.equal(promoGame.toFen(), promoStartFen);

  // Undoing an automatic dead_position draw (a7->a8=N yielding K+N vs K) reactivates the game
  const deadPromoFen = '7k/P7/8/8/8/8/8/4K3 w - - 0 1';
  const deadPromoGame = new FideChessGame(deadPromoFen);
  deadPromoGame.makeMove({ from: 'a7', to: 'a8', promotion: 'n' });
  assert.equal(deadPromoGame.isGameOver(), true);
  assert.equal(deadPromoGame.getTermination(), 'dead_position');
  assert.equal(deadPromoGame.undoLastMoves(1), true);
  assert.equal(deadPromoGame.isGameOver(), false);
  assert.equal(deadPromoGame.getResult(), '*');
  assert.equal(deadPromoGame.getTermination(), null);
  assert.equal(deadPromoGame.toFen(), deadPromoFen);
});

test('FideChessGame.undoLastMoves: restores castling rights, en-passant square, and resets checkmate/game-over state', () => {
  // 1. Castling rights restored after undoing castling, rook moves, and king moves
  const castleGame = new FideChessGame('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1');
  castleGame.makeMove({ from: 'e1', to: 'g1' }); // O-O
  assert.deepEqual(castleGame.serialize().castling, { wK: false, wQ: false, bK: false, bQ: false });
  assert.equal(castleGame.undoLastMoves(1), true);
  assert.deepEqual(castleGame.serialize().castling, { wK: true, wQ: true, bK: false, bQ: false });
  assert.deepEqual(castleGame.getPiece('e1'), { color: 'w', type: 'k' });
  assert.deepEqual(castleGame.getPiece('h1'), { color: 'w', type: 'r' });
  assert.equal(castleGame.getLegalMoves('e1').some((m) => m.isCastling === 'K'), true);
  assert.equal(castleGame.getLegalMoves('e1').some((m) => m.isCastling === 'Q'), true);

  // Rook moves stripping individual castling flags, then undone step by step
  castleGame.makeMove({ from: 'h1', to: 'g1' }); // strips wK
  castleGame.makeMove({ from: 'e8', to: 'd8' });
  castleGame.makeMove({ from: 'a1', to: 'b1' }); // strips wQ
  assert.deepEqual(castleGame.serialize().castling, { wK: false, wQ: false, bK: false, bQ: false });
  assert.equal(castleGame.undoLastMoves(1), true);
  assert.deepEqual(castleGame.serialize().castling, { wK: false, wQ: true, bK: false, bQ: false });
  assert.equal(castleGame.undoLastMoves(2), true);
  assert.deepEqual(castleGame.serialize().castling, { wK: true, wQ: true, bK: false, bQ: false });

  // King move stripping castling rights, then undone
  castleGame.makeMove({ from: 'e1', to: 'e2' });
  assert.deepEqual(castleGame.serialize().castling, { wK: false, wQ: false, bK: false, bQ: false });
  assert.equal(castleGame.undoLastMoves(1), true);
  assert.deepEqual(castleGame.serialize().castling, { wK: true, wQ: true, bK: false, bQ: false });

  // 2. En-passant target square restored after undoing the subsequent move
  const epGame = new FideChessGame();
  epGame.makeMove({ from: 'e2', to: 'e4' });
  epGame.makeMove({ from: 'a7', to: 'a6' });
  epGame.makeMove({ from: 'e4', to: 'e5' });
  epGame.makeMove({ from: 'd7', to: 'd5' });
  assert.equal(epGame.serialize().enPassantSquare, 'd6');

  epGame.makeMove({ from: 'g1', to: 'f3' }); // declines EP
  assert.equal(epGame.serialize().enPassantSquare, null);

  assert.equal(epGame.undoLastMoves(1), true);
  assert.equal(epGame.serialize().enPassantSquare, 'd6');
  const epMove = epGame.makeMove({ from: 'e5', to: 'd6' });
  assert.equal(epMove.isEnPassant, true);
  assert.equal(epMove.san, 'exd6');

  // 3. Resetting checkmate game-over back to active '*'
  const mateGame = new FideChessGame();
  mateGame.makeMove({ from: 'f2', to: 'f3' });
  mateGame.makeMove({ from: 'e7', to: 'e5' });
  mateGame.makeMove({ from: 'g2', to: 'g4' });
  mateGame.makeMove({ from: 'd8', to: 'h4' }); // Fool's mate!
  assert.equal(mateGame.isGameOver(), true);
  assert.equal(mateGame.getResult(), '0-1');
  assert.equal(mateGame.getTermination(), 'checkmate');
  assert.equal(mateGame.getWinner(), 'b');

  assert.equal(mateGame.undoLastMoves(1), true);
  assert.equal(mateGame.isGameOver(), false);
  assert.equal(mateGame.getResult(), '*');
  assert.equal(mateGame.getTermination(), null);
  assert.equal(mateGame.getWinner(), null);
  assert.equal(mateGame.getTurn(), 'b');
  assert.ok(mateGame.getLegalMoves().length > 0);
  const altMove = mateGame.makeMove({ from: 'd7', to: 'd5' });
  assert.equal(altMove.san, 'd5');

  // Pending draw offers & resignations are also cleanly cleared on undo
  mateGame.offerDraw('w');
  assert.equal(mateGame.serialize().drawOfferFrom, 'w');
  mateGame.resign('w');
  assert.equal(mateGame.isGameOver(), true);
  assert.equal(mateGame.undoLastMoves(1), true);
  assert.equal(mateGame.isGameOver(), false);
  assert.equal(mateGame.getResult(), '*');
  assert.equal(mateGame.serialize().drawOfferFrom, null);
});

test('FideChessGame.undoLastMoves: preserves exact positionCounts and prevents false threefold repetition', () => {
  const game = new FideChessGame();
  const playKnightCycle = () => {
    game.makeMove({ from: 'g1', to: 'f3' });
    game.makeMove({ from: 'g8', to: 'f6' });
    game.makeMove({ from: 'f3', to: 'g1' });
    game.makeMove({ from: 'f6', to: 'g8' });
  };

  assert.equal(game.getCurrentPositionCount(), 1);

  // Reach 3rd occurrence of starting position
  playKnightCycle();
  assert.equal(game.getCurrentPositionCount(), 2);
  assert.equal(game.getClaimableDraws().threefoldCurrent, false);

  playKnightCycle();
  assert.equal(game.getCurrentPositionCount(), 3);
  assert.equal(game.getClaimableDraws().threefoldCurrent, true);

  // Undo the 2nd cycle (4 plies) -> count drops cleanly back to 2, threefold no longer claimable
  assert.equal(game.undoLastMoves(4), true);
  assert.equal(game.getCurrentPositionCount(), 2);
  assert.equal(game.getClaimableDraws().threefoldCurrent, false);
  assert.throws(() => game.claimDraw('w', 'threefold'));

  // Undo the 1st cycle too -> count drops back to 1
  assert.equal(game.undoLastMoves(4), true);
  assert.equal(game.getCurrentPositionCount(), 1);
  assert.equal(game.getHistory().length, 0);

  // Replaying 1 cycle must yield count === 2 (NOT a false threefold!)
  playKnightCycle();
  assert.equal(game.getCurrentPositionCount(), 2);
  assert.equal(game.getClaimableDraws().threefoldCurrent, false);

  // Only a 2nd cycle produces a true 3rd occurrence
  playKnightCycle();
  assert.equal(game.getCurrentPositionCount(), 3);
  assert.equal(game.getClaimableDraws().threefoldCurrent, true);

  // Reach automatic fivefold repetition draw, then undo 1 ply to reactivate game accurately
  playKnightCycle(); // 4th
  playKnightCycle(); // 5th -> automatic draw!
  assert.equal(game.isGameOver(), true);
  assert.equal(game.getTermination(), 'fivefold_repetition');
  assert.equal(game.getResult(), '1/2-1/2');

  assert.equal(game.undoLastMoves(1), true);
  assert.equal(game.isGameOver(), false);
  assert.equal(game.getResult(), '*');
  assert.equal(game.getTermination(), null);
  assert.equal(game.getCurrentPositionCount(), 4);
});

