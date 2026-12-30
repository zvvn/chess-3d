import assert from 'node:assert/strict';
import test from 'node:test';
import { FideChessGame } from '../shared/chess/engine.js';
import {
  PUZZLE_THEMES,
  TACTICS_PUZZLES,
  checkPuzzleMove,
  computeNextPuzzleRating,
  pickNextPuzzle,
  type ChessPuzzle,
  type PuzzleTheme,
} from '../shared/chess/puzzles.js';
import type { Color, MoveInput, PieceType } from '../shared/chess/types.js';
import {
  DEFAULT_USER_SETTINGS,
  MAX_SAVED_GAMES,
  clearSavedGames,
  deleteSavedGame,
  loadPuzzleProgress,
  loadSavedGames,
  loadUserSettings,
  saveCompletedGame,
  savePuzzleProgress,
  saveUserSettings,
  updateSavedGameAccuracy,
  type SavedGameRecord,
} from '../src/storage/gameArchive.js';
import { SoundEngine, type SoundKind } from '../src/audio/soundEngine.js';

const PIECE_VALUE: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

function materialScore(game: FideChessGame, color: Color): number {
  let score = 0;
  for (const piece of game.getBoard()) {
    if (!piece) continue;
    score += (piece.color === color ? 1 : -1) * PIECE_VALUE[piece.type];
  }
  return score;
}

function getMateInOneMoves(game: FideChessGame): MoveInput[] {
  const mates: MoveInput[] = [];
  for (const mv of game.getLegalMoves()) {
    const probe = new FideChessGame(game.toFen());
    const input: MoveInput = mv.promotion
      ? { from: mv.from, to: mv.to, promotion: mv.promotion }
      : { from: mv.from, to: mv.to };
    const rec = probe.makeMove(input);
    if (rec.isCheckmate) {
      mates.push(input);
    }
  }
  return mates;
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length(): number {
      return map.size;
    },
    clear(): void {
      map.clear();
    },
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number): string | null {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
  };
}

function withLocalStorage(mockStorage: Storage | undefined | (() => never), fn: () => void): void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    if (typeof mockStorage === 'function') {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get: mockStorage,
      });
    } else if (mockStorage === undefined) {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: undefined,
        writable: true,
      });
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: mockStorage,
        writable: true,
      });
    }
    fn();
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'localStorage', descriptor);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
}

// ============================================================================
// 1. TACTICS PUZZLE LIBRARY VALIDATION
// ============================================================================

test('TACTICS_PUZZLES contains >= 40 unique puzzles spanning 800-2100 across all themes and both colors', () => {
  assert.ok(
    TACTICS_PUZZLES.length >= 40,
    `Expected at least 40 puzzles, found ${TACTICS_PUZZLES.length}`
  );

  const ids = new Set<string>();
  let minRating = Infinity;
  let maxRating = -Infinity;
  let whiteToSolve = 0;
  let blackToSolve = 0;

  for (const puzzle of TACTICS_PUZZLES) {
    assert.ok(puzzle.id.length > 0, 'Puzzle id must be non-empty');
    assert.ok(!ids.has(puzzle.id), `Duplicate puzzle id: ${puzzle.id}`);
    ids.add(puzzle.id);

    assert.ok(puzzle.title.trim().length > 0, `Empty title on ${puzzle.id}`);
    assert.ok(puzzle.hintText.trim().length > 0, `Empty hintText on ${puzzle.id}`);
    assert.ok(puzzle.themes.length > 0, `No themes on ${puzzle.id}`);
    assert.ok(
      puzzle.rating >= 800 && puzzle.rating <= 2100,
      `Rating out of 800-2100 range on ${puzzle.id}: ${puzzle.rating}`
    );

    minRating = Math.min(minRating, puzzle.rating);
    maxRating = Math.max(maxRating, puzzle.rating);

    const game = new FideChessGame(puzzle.fen);
    game.makeMove(puzzle.setupMove);
    if (game.getTurn() === 'w') whiteToSolve++;
    else blackToSolve++;
  }

  assert.equal(minRating, 800, 'Expected minimum puzzle rating of 800');
  assert.equal(maxRating, 2100, 'Expected maximum puzzle rating of 2100');
  assert.ok(whiteToSolve >= 20, `Expected diverse White puzzles, got ${whiteToSolve}`);
  assert.ok(blackToSolve >= 10, `Expected diverse Black puzzles, got ${blackToSolve}`);

  const validThemeIds = new Set(PUZZLE_THEMES.map((t) => t.id));
  assert.equal(validThemeIds.size, 11, 'Expected all 11 puzzle themes in PUZZLE_THEMES');
  for (const theme of PUZZLE_THEMES) {
    const count = TACTICS_PUZZLES.filter((p) => p.themes.includes(theme.id)).length;
    assert.ok(count >= 4, `Theme "${theme.id}" should have at least 4 puzzles, found ${count}`);
  }
});

test('Every single puzzle in TACTICS_PUZZLES is 100% FIDE-legal and tactically sound', () => {
  for (const puzzle of TACTICS_PUZZLES) {
    const game = new FideChessGame(puzzle.fen);
    assert.equal(
      game.isGameOver(),
      false,
      `${puzzle.id}: position before setupMove must not be game over`
    );

    // Play opponent's setup blunder
    assert.doesNotThrow(
      () => game.makeMove(puzzle.setupMove),
      `${puzzle.id}: setupMove must be legal`
    );
    assert.equal(
      game.isGameOver(),
      false,
      `${puzzle.id}: position after setupMove must not be game over`
    );

    assert.ok(
      puzzle.solution.length >= 1 && puzzle.solution.length % 2 === 1,
      `${puzzle.id}: solution length must be odd and >= 1, got ${puzzle.solution.length}`
    );

    const solverColor = game.getTurn();
    const startFen = game.toFen();
    const startMaterial = materialScore(game, solverColor);

    if (puzzle.themes.includes('mateIn1')) {
      assert.equal(
        puzzle.solution.length,
        1,
        `${puzzle.id}: mateIn1 must have 1-ply solution`
      );
    }

    if (puzzle.themes.includes('mateIn2')) {
      assert.equal(
        puzzle.solution.length,
        3,
        `${puzzle.id}: mateIn2 must have 3-ply solution`
      );
      assert.equal(
        getMateInOneMoves(game).length,
        0,
        `${puzzle.id}: mateIn2 should not have an immediate mate in 1`
      );

      // Verify forced mate in 2 against EVERY legal opponent reply after solution[0]
      const probe = new FideChessGame(startFen);
      const firstRec = probe.makeMove(puzzle.solution[0]);
      assert.equal(firstRec.isCheckmate, false, `${puzzle.id}: mateIn2 first move should not already be mate`);
      const replies = probe.getLegalMoves();
      assert.ok(replies.length > 0, `${puzzle.id}: opponent must have legal replies`);
      for (const reply of replies) {
        const afterReply = new FideChessGame(probe.toFen());
        afterReply.makeMove(
          reply.promotion
            ? { from: reply.from, to: reply.to, promotion: reply.promotion }
            : { from: reply.from, to: reply.to }
        );
        assert.ok(
          getMateInOneMoves(afterReply).length > 0,
          `${puzzle.id}: opponent reply ${reply.from}-${reply.to} escapes mate in 2`
        );
      }
    }

    // Play full solution sequence and verify checkPuzzleMove matches every solver ply
    let lastRec = null;
    for (let i = 0; i < puzzle.solution.length; i++) {
      const mv = puzzle.solution[i];
      if (i % 2 === 0) {
        const expectedStatus = i === puzzle.solution.length - 1 ? 'solved' : 'correct_step';
        assert.equal(
          checkPuzzleMove(puzzle, game, i, mv),
          expectedStatus,
          `${puzzle.id}: checkPuzzleMove mismatch at step ${i}`
        );
      }
      lastRec = game.makeMove(mv);
    }

    assert.ok(lastRec !== null);
    const endedInCheckmate = lastRec.isCheckmate && game.getTermination() === 'checkmate';

    if (puzzle.themes.includes('mateIn1') || puzzle.themes.includes('mateIn2')) {
      assert.equal(
        endedInCheckmate,
        true,
        `${puzzle.id}: mate puzzle must end in actual FIDE checkmate`
      );
      assert.equal(game.getWinner(), solverColor, `${puzzle.id}: solver must win by checkmate`);
    } else if (!endedInCheckmate) {
      const endMaterial = materialScore(game, solverColor);
      assert.ok(
        endMaterial - startMaterial >= 2,
        `${puzzle.id}: tactical solution must gain decisive material (got ${endMaterial - startMaterial})`
      );

      // Ensure opponent has no immediate checkmate and solver retains net material advantage
      let worstNetMaterial = endMaterial;
      for (const oppMove of game.getLegalMoves()) {
        const afterOpp = new FideChessGame(game.toFen());
        const oppRec = afterOpp.makeMove(
          oppMove.promotion
            ? { from: oppMove.from, to: oppMove.to, promotion: oppMove.promotion }
            : { from: oppMove.from, to: oppMove.to }
        );
        assert.equal(
          oppRec.isCheckmate,
          false,
          `${puzzle.id}: solution allows opponent mate-in-1 via ${oppRec.san}`
        );
        worstNetMaterial = Math.min(worstNetMaterial, materialScore(afterOpp, solverColor));
      }
      assert.ok(
        worstNetMaterial - startMaterial >= 2,
        `${puzzle.id}: solver should retain >= +2 net material after best opponent reply (got ${worstNetMaterial - startMaterial})`
      );
    }
  }
});

// ============================================================================
// 2. checkPuzzleMove, computeNextPuzzleRating, pickNextPuzzle
// ============================================================================

test('checkPuzzleMove handles exact match, multi-step, underpromotion, alternate mate-in-1 grace, wrong and illegal moves', () => {
  // 1-step mate in 1
  const mate1 = TACTICS_PUZZLES.find((p) => p.id === 'puz-001')!;
  const g1 = new FideChessGame(mate1.fen);
  g1.makeMove(mate1.setupMove);
  const fenBefore = g1.toFen();

  assert.equal(checkPuzzleMove(mate1, g1, 0, { from: 'e1', to: 'e8' }), 'solved');
  assert.equal(g1.toFen(), fenBefore, 'checkPuzzleMove must not mutate currentGame');
  assert.equal(checkPuzzleMove(mate1, g1, 0, { from: 'e1', to: 'e7' }), 'wrong');
  assert.equal(checkPuzzleMove(mate1, g1, 0, { from: 'e1', to: 'd8' }), 'wrong'); // illegal move
  assert.equal(checkPuzzleMove(mate1, g1, -1, { from: 'e1', to: 'e8' }), 'wrong');
  assert.equal(checkPuzzleMove(mate1, g1, 5, { from: 'e1', to: 'e8' }), 'wrong');

  // Multi-step progression (5 plies)
  const smothered = TACTICS_PUZZLES.find((p) => p.id === 'puz-042')!;
  const g5 = new FideChessGame(smothered.fen);
  g5.makeMove(smothered.setupMove);
  assert.equal(checkPuzzleMove(smothered, g5, 0, { from: 'f7', to: 'h6' }), 'correct_step');
  g5.makeMove(smothered.solution[0]);
  g5.makeMove(smothered.solution[1]);
  assert.equal(checkPuzzleMove(smothered, g5, 2, { from: 'b3', to: 'g8' }), 'correct_step');
  g5.makeMove(smothered.solution[2]);
  g5.makeMove(smothered.solution[3]);
  assert.equal(checkPuzzleMove(smothered, g5, 4, { from: 'h6', to: 'f7' }), 'solved');

  // Underpromotion validation (puz-046: e8=N+ is required, e8=Q is wrong, missing promotion is wrong)
  const underPromo = TACTICS_PUZZLES.find((p) => p.id === 'puz-046')!;
  const gp = new FideChessGame(underPromo.fen);
  gp.makeMove(underPromo.setupMove);
  assert.equal(checkPuzzleMove(underPromo, gp, 0, { from: 'e7', to: 'e8' }), 'wrong');
  assert.equal(
    checkPuzzleMove(underPromo, gp, 0, { from: 'e7', to: 'e8', promotion: 'q' }),
    'wrong'
  );
  assert.equal(
    checkPuzzleMove(underPromo, gp, 0, { from: 'e7', to: 'e8', promotion: 'n' }),
    'correct_step'
  );

  // Smart checkmate grace: alternate mate-in-1 must be accepted as 'solved'
  const dualMatePuzzle: ChessPuzzle = {
    id: 'test-dual-mate',
    title: 'Dual Mate Grace Check',
    rating: 900,
    themes: ['mateIn1'],
    fen: '6k1/5ppp/8/8/8/8/1Q3PPP/4R1K1 b - - 0 1',
    setupMove: { from: 'g7', to: 'g6' },
    solution: [{ from: 'e1', to: 'e8' }],
    hintText: 'Back-rank mate.',
  };
  const gDual = new FideChessGame('7k/6pp/8/8/8/8/5Q2/4R1K1 w - - 0 1');
  // In this position, BOTH Re8# and Qf8# are legal immediate checkmates!
  const dualBeforeFen = gDual.toFen();
  assert.equal(checkPuzzleMove(dualMatePuzzle, gDual, 0, { from: 'f2', to: 'f8' }), 'solved');
  assert.equal(gDual.toFen(), dualBeforeFen, 'Smart checkmate probe must not mutate currentGame');

  // Already-over game always returns 'wrong'
  g1.makeMove({ from: 'e1', to: 'e8' });
  assert.equal(g1.isGameOver(), true);
  assert.equal(checkPuzzleMove(mate1, g1, 0, { from: 'e1', to: 'e8' }), 'wrong');
});

test('computeNextPuzzleRating implements Elo K=24 with integer rounding and [400, 2800] clamping', () => {
  assert.equal(computeNextPuzzleRating(1200, 1200, true), 1212);
  assert.equal(computeNextPuzzleRating(1200, 1200, false), 1188);

  // Beating a much higher-rated puzzle gives nearly full K=24
  const bigGain = computeNextPuzzleRating(1000, 1800, true) - 1000;
  const smallGain = computeNextPuzzleRating(1800, 1000, true) - 1800;
  assert.ok(bigGain >= 22 && bigGain <= 24, `Expected big gain near 24, got ${bigGain}`);
  assert.ok(smallGain >= 0 && smallGain <= 2, `Expected small gain near 0, got ${smallGain}`);

  // Clamping at boundaries
  assert.equal(computeNextPuzzleRating(400, 400, false), 400);
  assert.equal(computeNextPuzzleRating(2800, 2800, true), 2800);
  assert.equal(Number.isInteger(computeNextPuzzleRating(1345, 1610, true)), true);
});

test('pickNextPuzzle prefers unsolved puzzles closest to targetRating, filters by theme, and falls back gracefully', () => {
  const first = pickNextPuzzle({ solvedIds: new Set(), targetRating: 1200 });
  assert.ok(Math.abs(first.rating - 1200) <= 50);

  // Excluding first picks the next closest unsolved puzzle
  const second = pickNextPuzzle({
    solvedIds: new Set([first.id]),
    targetRating: 1200,
    excludeId: first.id,
  });
  assert.notEqual(second.id, first.id);

  // Theme filtering
  for (const theme of PUZZLE_THEMES) {
    const picked = pickNextPuzzle({
      solvedIds: new Set(),
      theme: theme.id,
      targetRating: 1400,
    });
    assert.ok(
      picked.themes.includes(theme.id),
      `Picked puzzle ${picked.id} does not contain requested theme ${theme.id}`
    );
  }

  // Fallback when ALL puzzles in a theme are already solved
  const theme: PuzzleTheme = 'promotion';
  const allPromoIds = new Set(
    TACTICS_PUZZLES.filter((p) => p.themes.includes(theme)).map((p) => p.id)
  );
  const excludeOne = Array.from(allPromoIds)[0];
  const fallback = pickNextPuzzle({
    solvedIds: allPromoIds,
    theme,
    targetRating: 1500,
    excludeId: excludeOne,
  });
  assert.ok(fallback.themes.includes(theme), 'Fallback must stay within theme');
  assert.notEqual(fallback.id, excludeOne, 'Fallback should avoid excludeId when other puzzles exist');
});

// ============================================================================
// 3. USER SETTINGS, SAVED GAME ARCHIVE & PUZZLE PROGRESS STORAGE
// ============================================================================

test('UserSettings load defaults, save/reload cleanly, and recover from malformed JSON', () => {
  const storage = createMemoryStorage();
  withLocalStorage(storage, () => {
    assert.deepEqual(loadUserSettings(), DEFAULT_USER_SETTINGS);

    const updated = {
      ...DEFAULT_USER_SETTINGS,
      autoQueen: true,
      moveConfirm: true,
      animationSpeed: 'fast' as const,
      blindfold: true,
    };
    saveUserSettings(updated);
    assert.deepEqual(loadUserSettings(), updated);

    // Corrupted JSON falls back cleanly to defaults
    storage.setItem('chess3d.userSettings.v1', '{not valid json');
    assert.deepEqual(loadUserSettings(), DEFAULT_USER_SETTINGS);

    // Invalid field values fall back per-field
    storage.setItem(
      'chess3d.userSettings.v1',
      JSON.stringify({ autoQueen: true, animationSpeed: 'hyper-warp', blindfold: 'nope' })
    );
    const partial = loadUserSettings();
    assert.equal(partial.autoQueen, true);
    assert.equal(partial.animationSpeed, DEFAULT_USER_SETTINGS.animationSpeed);
    assert.equal(partial.blindfold, DEFAULT_USER_SETTINGS.blindfold);
  });
});

test('SavedGameRecord archive persists newest-first, caps at 50 games, updates accuracy, deletes, and clears', () => {
  const storage = createMemoryStorage();
  withLocalStorage(storage, () => {
    assert.deepEqual(loadSavedGames(), []);

    const basePayload = {
      mode: 'ai' as const,
      variant: 'standard' as const,
      whiteName: 'Player',
      blackName: 'Master AI',
      playerColor: 'w' as const,
      result: '1-0' as const,
      termination: 'checkmate' as const,
      openingEco: 'C50',
      openingName: 'Italian Game',
      moveCount: 24,
      initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      pgn: '1. e4 e5 2. Nf3 Nc6 1-0',
      moves: [
        { from: 'e2', to: 'e4' },
        { from: 'e7', to: 'e5' },
      ],
    };

    const savedRecords: SavedGameRecord[] = [];
    const totalToSave = MAX_SAVED_GAMES + 7;
    for (let i = 0; i < totalToSave; i++) {
      savedRecords.push(
        saveCompletedGame({
          ...basePayload,
          whiteName: `Player-${i}`,
          playedAt: 1_700_000_000_000 + i * 1000,
        })
      );
    }

    const loaded = loadSavedGames();
    assert.equal(loaded.length, MAX_SAVED_GAMES, `Archive must cap at ${MAX_SAVED_GAMES}`);
    assert.equal(loaded[0].whiteName, `Player-${totalToSave - 1}`, 'Newest game must be first');
    assert.equal(
      loaded[MAX_SAVED_GAMES - 1].whiteName,
      `Player-${totalToSave - MAX_SAVED_GAMES}`,
      'Oldest retained game must match cap boundary'
    );

    // Update accuracy on top game
    const targetId = loaded[0].id;
    updateSavedGameAccuracy(targetId, 94.2, 81.7);
    const afterAccuracy = loadSavedGames();
    assert.equal(afterAccuracy[0].whiteAccuracy, 94.2);
    assert.equal(afterAccuracy[0].blackAccuracy, 81.7);
    assert.equal(afterAccuracy[0].openingEco, 'C50');

    // Update accuracy on unknown ID is a safe no-op
    updateSavedGameAccuracy('non-existent-id', 50, 50);
    assert.equal(loadSavedGames().length, MAX_SAVED_GAMES);

    // Delete a single game
    deleteSavedGame(targetId);
    const afterDelete = loadSavedGames();
    assert.equal(afterDelete.length, MAX_SAVED_GAMES - 1);
    assert.equal(afterDelete.some((g) => g.id === targetId), false);

    // Clear all games
    clearSavedGames();
    assert.deepEqual(loadSavedGames(), []);
  });
});

test('PuzzleProgress loads defaults and saves/reloads cleanly with solvedIds deduplication', () => {
  const storage = createMemoryStorage();
  withLocalStorage(storage, () => {
    assert.deepEqual(loadPuzzleProgress(), {
      rating: 1200,
      streak: 0,
      bestStreak: 0,
      solvedIds: [],
      attempted: 0,
      solved: 0,
    });

    savePuzzleProgress({
      rating: 1412,
      streak: 4,
      bestStreak: 7,
      solvedIds: ['puz-001', 'puz-002', 'puz-001'],
      attempted: 10,
      solved: 8,
    });

    assert.deepEqual(loadPuzzleProgress(), {
      rating: 1412,
      streak: 4,
      bestStreak: 7,
      solvedIds: ['puz-001', 'puz-002'],
      attempted: 10,
      solved: 8,
    });
  });
});

test('gameArchive functions never throw when localStorage is missing or throws SecurityError/QuotaExceededError', () => {
  // Missing localStorage
  withLocalStorage(undefined, () => {
    assert.deepEqual(loadUserSettings(), DEFAULT_USER_SETTINGS);
    assert.doesNotThrow(() => saveUserSettings(DEFAULT_USER_SETTINGS));
    assert.deepEqual(loadSavedGames(), []);
    const rec = saveCompletedGame({
      mode: 'local',
      variant: 'chess960',
      whiteName: 'W',
      blackName: 'B',
      playerColor: 'both',
      result: '1/2-1/2',
      termination: 'stalemate',
      moveCount: 10,
      initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      pgn: '*',
      moves: [],
    });
    assert.ok(rec.id.length > 0);
    assert.doesNotThrow(() => updateSavedGameAccuracy(rec.id, 80, 80));
    assert.doesNotThrow(() => deleteSavedGame(rec.id));
    assert.doesNotThrow(() => clearSavedGames());
    assert.equal(loadPuzzleProgress().rating, 1200);
    assert.doesNotThrow(() => savePuzzleProgress(loadPuzzleProgress()));
  });

  // Getter throws SecurityError
  withLocalStorage(() => {
    throw new Error('SecurityError: localStorage blocked');
  }, () => {
    assert.deepEqual(loadUserSettings(), DEFAULT_USER_SETTINGS);
    assert.doesNotThrow(() => saveUserSettings(DEFAULT_USER_SETTINGS));
    assert.deepEqual(loadSavedGames(), []);
    assert.doesNotThrow(() => clearSavedGames());
    assert.equal(loadPuzzleProgress().rating, 1200);
    assert.doesNotThrow(() => savePuzzleProgress(loadPuzzleProgress()));
  });

  // QuotaExceededError on setItem
  const failingStorage: Storage = {
    length: 0,
    clear() {
      throw new Error('QuotaExceededError');
    },
    getItem() {
      throw new Error('SecurityError');
    },
    key() {
      return null;
    },
    removeItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  withLocalStorage(failingStorage, () => {
    assert.deepEqual(loadUserSettings(), DEFAULT_USER_SETTINGS);
    assert.doesNotThrow(() => saveUserSettings(DEFAULT_USER_SETTINGS));
    assert.deepEqual(loadSavedGames(), []);
    assert.doesNotThrow(() =>
      saveCompletedGame({
        mode: 'online',
        variant: 'standard',
        whiteName: 'A',
        blackName: 'B',
        playerColor: 'w',
        result: '1-0',
        termination: 'resignation',
        moveCount: 5,
        initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        pgn: '1-0',
        moves: [],
      })
    );
    assert.doesNotThrow(() => clearSavedGames());
    assert.doesNotThrow(() => savePuzzleProgress(loadPuzzleProgress()));
  });
});

// ============================================================================
// 4. SOUND ENGINE NEW CUES SAFETY CHECK
// ============================================================================

test('SoundEngine supports all SoundKind cues including new puzzle/lowTime/abort cues with safe gain ramps >= 0.0001', () => {
  const allKinds: SoundKind[] = [
    'move',
    'capture',
    'castle',
    'check',
    'promote',
    'gameStart',
    'gameOver',
    'notify',
    'premove',
    'premoveCancel',
    'lowTime',
    'puzzleCorrect',
    'puzzleWrong',
    'puzzleSolved',
    'abort',
  ];

  // Safe no-op in headless Node (no window)
  const headless = new SoundEngine();
  for (const kind of allKinds) {
    assert.doesNotThrow(() => headless.play(kind));
  }

  // Mocked Web Audio context checking exponential ramps are strictly >= 0.0001
  const gainValues: number[] = [];
  const freqValues: number[] = [];
  class MockAudioContext {
    public currentTime = 1.0;
    public state = 'running';
    public destination = {};
    public resume() {
      return Promise.resolve();
    }
    public createOscillator() {
      return {
        type: 'sine',
        frequency: {
          setValueAtTime(v: number) {
            freqValues.push(v);
          },
          exponentialRampToValueAtTime(v: number) {
            freqValues.push(v);
          },
        },
        connect() {},
        start() {},
        stop() {},
      };
    }
    public createGain() {
      return {
        gain: {
          setValueAtTime(v: number) {
            gainValues.push(v);
          },
          linearRampToValueAtTime(v: number) {
            gainValues.push(v);
          },
          exponentialRampToValueAtTime(v: number) {
            gainValues.push(v);
          },
        },
        connect() {},
      };
    }
  }

  const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { AudioContext: MockAudioContext },
      writable: true,
    });
    const engine = new SoundEngine();
    for (const kind of allKinds) {
      engine.play(kind);
    }
    assert.ok(gainValues.length > 0, 'Expected gain scheduling calls');
    assert.ok(freqValues.length > 0, 'Expected frequency scheduling calls');
    for (const g of gainValues) {
      assert.ok(g >= 0.0001, `Unsafe Web Audio gain value: ${g}`);
    }
    for (const f of freqValues) {
      assert.ok(f > 0, `Unsafe Web Audio frequency value: ${f}`);
    }
  } finally {
    if (origWindow) {
      Object.defineProperty(globalThis, 'window', origWindow);
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  }
});
