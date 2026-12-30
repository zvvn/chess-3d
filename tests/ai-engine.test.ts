import assert from 'node:assert/strict';
import test from 'node:test';
import { FideChessGame, INITIAL_FEN } from '../shared/chess/engine.js';
import {
  AI_PROFILES,
  chooseAiMove,
  getAiProfile,
  type AiDifficulty,
} from '../shared/chess/ai.js';
import { AiController } from '../src/ai/aiClient.js';

const ALL_DIFFICULTIES: readonly AiDifficulty[] = [
  'beginner',
  'casual',
  'intermediate',
  'master',
];

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertMoveIsLegal(fen: string, difficulty: AiDifficulty, maxTimeMs = 150) {
  const game = new FideChessGame(fen);
  const res = chooseAiMove(game, difficulty, { maxTimeMs, rng: createSeededRng(42) });
  assert.ok(res !== null, `Expected non-null move for ${difficulty} on ${fen}`);
  assert.equal(game.toFen(), fen, 'chooseAiMove must not mutate caller FideChessGame');

  const copy = new FideChessGame(fen);
  const record = copy.makeMove(res.move);
  assert.ok(record.san.length > 0);
  return { res, record, after: copy };
}

test('AI_PROFILES and getAiProfile expose 4 calibrated bots with valid metadata', () => {
  assert.equal(AI_PROFILES.length, 4);
  const ids = AI_PROFILES.map((p) => p.id);
  assert.deepEqual(ids, ['beginner', 'casual', 'intermediate', 'master']);

  for (const diff of ALL_DIFFICULTIES) {
    const profile = getAiProfile(diff);
    assert.equal(profile.id, diff);
    assert.ok(profile.label.length > 0);
    assert.ok(profile.eloLabel.length > 0);
    assert.ok(profile.name.length > 0);
    assert.ok(profile.description.length > 0);
    assert.equal(profile.thinkDelayMs.length, 2);
    assert.ok(profile.thinkDelayMs[0] > 0);
    assert.ok(profile.thinkDelayMs[1] >= profile.thinkDelayMs[0]);
  }
});

test('All 4 difficulties return 100% FIDE-legal moves across start, midgame, check, EP, castling, and promotion positions', () => {
  const positions: Array<{ name: string; fen: string; requirePromotion?: boolean }> = [
    {
      name: 'starting position',
      fen: INITIAL_FEN,
    },
    {
      name: 'complex midgame (Kiwipete)',
      fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    },
    {
      name: 'in check (evasion required)',
      fen: 'rnbqkbnr/ppp2ppp/8/1B1pp3/4P3/8/PPPP1PPP/RNBQK1NR b KQkq - 1 3',
    },
    {
      name: 'en passant available',
      fen: 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3',
    },
    {
      name: 'horizontal en passant pin (EP illegal, must not choose d5xc6)',
      fen: '4k3/8/8/r1pPK3/8/8/8/8 w - c6 0 2',
    },
    {
      name: 'castling available both sides',
      fen: 'r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 4 8',
    },
    {
      name: 'forced pawn promotion',
      fen: '7k/P7/8/8/8/8/8/4K3 w - - 0 1',
    },
    {
      name: 'only legal moves are promotions',
      fen: '4k3/P7/8/8/8/6q1/8/7K w - - 0 1',
      requirePromotion: true,
    },
  ];

  for (const pos of positions) {
    for (const diff of ALL_DIFFICULTIES) {
      const { res } = assertMoveIsLegal(pos.fen, diff, 120);
      if (pos.requirePromotion) {
        assert.ok(
          res.move.promotion !== undefined,
          `Expected promotion piece for ${diff} on ${pos.name}`
        );
      }
      // Verify FEN-string overload also produces a legal move
      const fromFen = chooseAiMove(pos.fen, diff, { maxTimeMs: 80, rng: createSeededRng(7) });
      assert.ok(fromFen !== null);
      const verify = new FideChessGame(pos.fen);
      verify.makeMove(fromFen.move);
    }
  }
});

test('Master reliably finds Mate-in-1 for both White and Black', () => {
  // White back-rank mate-in-1: Rd8#
  const whiteMateFen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const wRes = chooseAiMove(whiteMateFen, 'master', { maxTimeMs: 400, rng: createSeededRng(1) });
  assert.ok(wRes !== null);
  const wGame = new FideChessGame(whiteMateFen);
  const wRec = wGame.makeMove(wRes.move);
  assert.equal(wRec.isCheckmate, true, `Expected mate-in-1, got ${wRec.san}`);
  assert.equal(wRes.move.from, 'd1');
  assert.equal(wRes.move.to, 'd8');
  assert.ok(wRes.scoreCp > 29000);

  // Black back-rank mate-in-1: Re1#
  const blackMateFen = '4r1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1';
  const bRes = chooseAiMove(blackMateFen, 'master', { maxTimeMs: 400, rng: createSeededRng(2) });
  assert.ok(bRes !== null);
  const bGame = new FideChessGame(blackMateFen);
  const bRec = bGame.makeMove(bRes.move);
  assert.equal(bRec.isCheckmate, true, `Expected Black mate-in-1, got ${bRec.san}`);
  assert.equal(bRes.move.from, 'e8');
  assert.equal(bRes.move.to, 'e1');
  assert.ok(bRes.scoreCp > 29000);
});

test('Master reliably finds Mate-in-2 (quiet mate-in-2 AND queen-sacrifice Anastasia mate-in-2)', () => {
  // Puzzle 1: Quiet mate-in-2 (1. Qh6! any 2. Qg7#)
  const quietMate2Fen = '5rk1/5p1p/5Pp1/7Q/8/8/5PPP/6K1 w - - 0 1';
  const qRes = chooseAiMove(quietMate2Fen, 'master', { maxTimeMs: 550, rng: createSeededRng(3) });
  assert.ok(qRes !== null);
  assert.equal(qRes.move.from, 'h5', `Expected Qh6, got ${qRes.move.from}->${qRes.move.to}`);
  assert.equal(qRes.move.to, 'h6', `Expected Qh6, got ${qRes.move.from}->${qRes.move.to}`);
  assert.ok(qRes.scoreCp > 29000, `Expected mate score, got ${qRes.scoreCp}`);

  // Verify every Black reply allows White mate-in-1 on the next move
  const g1 = new FideChessGame(quietMate2Fen);
  g1.makeMove(qRes.move);
  for (const reply of g1.getLegalMoves()) {
    const branch = new FideChessGame(g1.toFen());
    branch.makeMove({ from: reply.from, to: reply.to, promotion: reply.promotion });
    const mating = chooseAiMove(branch, 'master', { maxTimeMs: 250, rng: createSeededRng(4) });
    assert.ok(mating !== null);
    const rec = branch.makeMove(mating.move);
    assert.equal(rec.isCheckmate, true, `Expected mate after ${reply.from}-${reply.to}, got ${rec.san}`);
  }

  // Puzzle 2: Queen-sacrifice Anastasia's mate-in-2 (1. Qxh7+! Kxh7 2. Rh3#)
  const sacMate2Fen = '5r1k/4N1pp/8/7Q/8/3R4/5PPP/6K1 w - - 0 1';
  const sRes = chooseAiMove(sacMate2Fen, 'master', { maxTimeMs: 550, rng: createSeededRng(5) });
  assert.ok(sRes !== null);
  assert.equal(sRes.move.from, 'h5', `Expected Qxh7+, got ${sRes.move.from}->${sRes.move.to}`);
  assert.equal(sRes.move.to, 'h7', `Expected Qxh7+, got ${sRes.move.from}->${sRes.move.to}`);
  assert.ok(sRes.scoreCp > 29000, `Expected mate score, got ${sRes.scoreCp}`);

  const g2 = new FideChessGame(sacMate2Fen);
  g2.makeMove(sRes.move);
  g2.makeMove({ from: 'h8', to: 'h7' }); // Forced Kxh7
  const finish = chooseAiMove(g2, 'master', { maxTimeMs: 250, rng: createSeededRng(6) });
  assert.ok(finish !== null);
  const finRec = g2.makeMove(finish.move);
  assert.equal(finRec.isCheckmate, true, `Expected Rh3#, got ${finRec.san}`);
  assert.equal(finish.move.from, 'd3');
  assert.equal(finish.move.to, 'h3');

  // Puzzle 3: Morphy's Opera Game mate-in-2 (1. Qb8+! Nxb8 2. Rd8#)
  const operaFen = '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 1 16';
  const oRes = chooseAiMove(operaFen, 'master', { maxTimeMs: 550, rng: createSeededRng(7) });
  assert.ok(oRes !== null);
  assert.equal(oRes.move.from, 'b3');
  assert.equal(oRes.move.to, 'b8');
  assert.ok(oRes.scoreCp > 29000);

  // Puzzle 4: Smothered mate-in-2 (1. Qg8+! Rxg8 2. Nf7#)
  const smotheredFen = '5r1k/6pp/7N/8/2Q5/8/5PPP/6K1 w - - 0 1';
  const smRes = chooseAiMove(smotheredFen, 'master', { maxTimeMs: 550, rng: createSeededRng(8) });
  assert.ok(smRes !== null);
  assert.equal(smRes.move.from, 'c4');
  assert.equal(smRes.move.to, 'g8');
  assert.ok(smRes.scoreCp > 29000);
});

test('Master and Intermediate reliably capture a hanging queen', () => {
  // White Knight on c3 captures undefended Black Queen on d5
  const whiteCapFen = 'r1b1kbnr/ppp2ppp/2n5/3q4/8/2N5/PPP1PPPP/R1BQKBNR w KQkq - 0 5';
  for (const diff of ['intermediate', 'master'] as const) {
    const res = chooseAiMove(whiteCapFen, diff, { maxTimeMs: 450, rng: createSeededRng(11) });
    assert.ok(res !== null);
    assert.equal(res.move.from, 'c3', `${diff} should capture hanging queen with Nxd5`);
    assert.equal(res.move.to, 'd5', `${diff} should capture hanging queen with Nxd5`);
    assert.ok(res.scoreCp > 600, `Expected strong winning score after capturing queen, got ${res.scoreCp}`);
  }

  // Black Knight on f6 captures undefended White Queen on e4
  const blackCapFen = 'rnbqkb1r/pppp1ppp/5n2/4p3/4Q3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 4';
  const bRes = chooseAiMove(blackCapFen, 'master', { maxTimeMs: 450, rng: createSeededRng(12) });
  assert.ok(bRes !== null);
  assert.equal(bRes.move.from, 'f6');
  assert.equal(bRes.move.to, 'e4');
  assert.ok(bRes.scoreCp > 600);
});

test('Returns null on checkmate, stalemate, and FIDE dead positions', () => {
  // Checkmate (Scholar's mate position, Black to move)
  const checkmateFen = 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4';
  // Stalemate (Black to move)
  const stalemateFen = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
  // Dead position (K vs K)
  const deadFen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';

  for (const diff of ALL_DIFFICULTIES) {
    assert.equal(chooseAiMove(checkmateFen, diff), null);
    assert.equal(chooseAiMove(stalemateFen, diff), null);
    assert.equal(chooseAiMove(deadFen, diff), null);
    assert.equal(chooseAiMove(new FideChessGame(checkmateFen), diff), null);
  }
});

test('Master avoids threefold repetition when winning', () => {
  // White is up a Queen and Rook vs lone King; play two legal repetition cycles
  const winningFen = '7k/8/8/8/8/Q7/8/R3K3 w - - 0 40';
  const game = new FideChessGame(winningFen);
  game.makeMove({ from: 'e1', to: 'd1' });
  game.makeMove({ from: 'h8', to: 'g8' });
  game.makeMove({ from: 'd1', to: 'e1' });
  game.makeMove({ from: 'g8', to: 'h8' });
  game.makeMove({ from: 'e1', to: 'd1' });
  game.makeMove({ from: 'h8', to: 'g8' });
  game.makeMove({ from: 'd1', to: 'e1' });
  game.makeMove({ from: 'g8', to: 'h8' });

  // Playing e1->d1 would immediately create a 3rd repetition of that position.
  // Master must avoid repeating and instead convert its winning material advantage.
  const res = chooseAiMove(game, 'master', { maxTimeMs: 450, rng: createSeededRng(19) });
  assert.ok(res !== null);
  const next = new FideChessGame(winningFen);
  for (const h of game.getHistory()) {
    next.makeMove({ from: h.from, to: h.to, promotion: h.promotion });
  }
  next.makeMove(res.move);
  assert.ok(next.getCurrentPositionCount() < 3, 'Winning AI should avoid creating a threefold repetition');
});

test('AI plays a full multi-ply FIDE-legal game without errors across mixed difficulties', () => {
  const game = new FideChessGame();
  const rng = createSeededRng(12345);
  for (let ply = 0; ply < 24 && !game.isGameOver(); ply++) {
    const diff: AiDifficulty = ply % 2 === 0 ? 'intermediate' : 'casual';
    const res = chooseAiMove(game, diff, { maxTimeMs: 80, rng });
    assert.ok(res !== null, `Expected move at ply ${ply}`);
    game.makeMove(res.move);
  }
  assert.ok(game.getHistory().length > 0);
});

test('Respects maxTimeMs budget without stalling', () => {
  const complexFen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
  const budgetMs = 60;
  const start = Date.now();
  const res = chooseAiMove(complexFen, 'master', { maxTimeMs: budgetMs, rng: createSeededRng(99) });
  const elapsed = Date.now() - start;

  assert.ok(res !== null);
  assert.ok(res.depth >= 1);
  assert.ok(res.nodes >= 1);
  // Allow modest JS scheduling headroom above 60ms, well below any stall
  assert.ok(elapsed < 220, `Expected search to respect maxTimeMs=${budgetMs}ms, took ${elapsed}ms`);
});

test('AiController falls back cleanly without Web Worker, supports cancellation and dispose', async () => {
  const controller = new AiController();

  // Start a request and immediately cancel it via a second request
  const p1 = controller.requestMove(INITIAL_FEN, 'beginner', { maxTimeMs: 40 });
  const p2 = controller.requestMove(INITIAL_FEN, 'beginner', { maxTimeMs: 40 });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, null, 'Superseded request must resolve to null');
  assert.ok(r2 !== null, 'Active request must resolve with a valid AI move');
  const check = new FideChessGame(INITIAL_FEN);
  check.makeMove(r2.move);

  // Explicit cancelPending
  const p3 = controller.requestMove(INITIAL_FEN, 'casual', { maxTimeMs: 40 });
  controller.cancelPending();
  assert.equal(await p3, null, 'Cancelled request must resolve to null');

  // Dispose prevents subsequent requests
  controller.dispose();
  const rAfterDispose = await controller.requestMove(INITIAL_FEN, 'master', { maxTimeMs: 40 });
  assert.equal(rAfterDispose, null, 'Disposed controller must return null');
});
