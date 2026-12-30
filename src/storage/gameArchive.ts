import type {
  Color,
  GameResult,
  MoveInput,
  PromotionPiece,
  TerminationReason,
} from '../../shared/chess/types.js';

export type AnimationSpeed = 'instant' | 'fast' | 'normal';

export interface UserSettings {
  autoQueen: boolean;
  moveConfirm: boolean;
  animationSpeed: AnimationSpeed;
  lowTimeWarning: boolean;
  showCoordinates: boolean;
  showLegalMoves: boolean;
  blindfold: boolean;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  autoQueen: false,
  moveConfirm: false,
  animationSpeed: 'normal',
  lowTimeWarning: true,
  showCoordinates: true,
  showLegalMoves: true,
  blindfold: false,
};

export interface SavedGameRecord {
  id: string;
  playedAt: number;
  mode: 'online' | 'ai' | 'local';
  variant: 'standard' | 'chess960';
  whiteName: string;
  blackName: string;
  playerColor: Color | 'both' | 'spectator';
  result: GameResult;
  termination: TerminationReason | null;
  openingEco?: string;
  openingName?: string;
  moveCount: number;
  initialFen: string;
  pgn: string;
  moves: MoveInput[];
  whiteAccuracy?: number;
  blackAccuracy?: number;
}

export const MAX_SAVED_GAMES = 50;

export interface PuzzleProgress {
  rating: number;
  streak: number;
  bestStreak: number;
  solvedIds: string[];
  attempted: number;
  solved: number;
}

const DEFAULT_PUZZLE_PROGRESS: PuzzleProgress = {
  rating: 1200,
  streak: 0,
  bestStreak: 0,
  solvedIds: [],
  attempted: 0,
  solved: 0,
};

const USER_SETTINGS_KEY = 'chess3d.userSettings.v1';
const SAVED_GAMES_KEY = 'chess3d.savedGames.v1';
const PUZZLE_PROGRESS_KEY = 'chess3d.puzzleProgress.v1';

let fallbackIdCounter = 0;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getStorage(): StorageLike | null {
  try {
    const candidate = (globalThis as { localStorage?: unknown }).localStorage;
    if (
      candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as StorageLike).getItem === 'function' &&
      typeof (candidate as StorageLike).setItem === 'function' &&
      typeof (candidate as StorageLike).removeItem === 'function'
    ) {
      return candidate as StorageLike;
    }
    return null;
  } catch {
    return null;
  }
}

function safeReadJson(key: string): unknown {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or restricted-environment errors gracefully.
  }
}

function safeRemoveKey(key: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors gracefully.
  }
}

function isAnimationSpeed(value: unknown): value is AnimationSpeed {
  return value === 'instant' || value === 'fast' || value === 'normal';
}

function isPromotionPiece(value: unknown): value is PromotionPiece {
  return value === 'q' || value === 'r' || value === 'b' || value === 'n';
}

function sanitizeMoves(moves: unknown): MoveInput[] {
  if (!Array.isArray(moves)) return [];
  const out: MoveInput[] = [];
  for (const item of moves) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.from !== 'string' || typeof raw.to !== 'string') continue;
    if (isPromotionPiece(raw.promotion)) {
      out.push({ from: raw.from, to: raw.to, promotion: raw.promotion });
    } else {
      out.push({ from: raw.from, to: raw.to });
    }
  }
  return out;
}

function generateRecordId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // Fall back to monotonic timestamp-based ID.
  }
  fallbackIdCounter += 1;
  return `game-${Date.now().toString(36)}-${fallbackIdCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function sanitizeSavedGameRecord(raw: unknown): SavedGameRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    !obj.id ||
    typeof obj.playedAt !== 'number' ||
    !Number.isFinite(obj.playedAt) ||
    (obj.mode !== 'online' && obj.mode !== 'ai' && obj.mode !== 'local') ||
    (obj.variant !== 'standard' && obj.variant !== 'chess960') ||
    typeof obj.whiteName !== 'string' ||
    typeof obj.blackName !== 'string' ||
    (obj.playerColor !== 'w' &&
      obj.playerColor !== 'b' &&
      obj.playerColor !== 'both' &&
      obj.playerColor !== 'spectator') ||
    (obj.result !== '1-0' &&
      obj.result !== '0-1' &&
      obj.result !== '1/2-1/2' &&
      obj.result !== '*') ||
    (obj.termination !== null && typeof obj.termination !== 'string') ||
    typeof obj.moveCount !== 'number' ||
    !Number.isFinite(obj.moveCount) ||
    typeof obj.initialFen !== 'string' ||
    typeof obj.pgn !== 'string'
  ) {
    return null;
  }

  const record: SavedGameRecord = {
    id: obj.id,
    playedAt: obj.playedAt,
    mode: obj.mode,
    variant: obj.variant,
    whiteName: obj.whiteName,
    blackName: obj.blackName,
    playerColor: obj.playerColor,
    result: obj.result,
    termination: obj.termination as TerminationReason | null,
    moveCount: obj.moveCount,
    initialFen: obj.initialFen,
    pgn: obj.pgn,
    moves: sanitizeMoves(obj.moves),
  };

  if (typeof obj.openingEco === 'string') {
    record.openingEco = obj.openingEco;
  }
  if (typeof obj.openingName === 'string') {
    record.openingName = obj.openingName;
  }
  if (typeof obj.whiteAccuracy === 'number' && Number.isFinite(obj.whiteAccuracy)) {
    record.whiteAccuracy = obj.whiteAccuracy;
  }
  if (typeof obj.blackAccuracy === 'number' && Number.isFinite(obj.blackAccuracy)) {
    record.blackAccuracy = obj.blackAccuracy;
  }

  return record;
}

export function loadUserSettings(): UserSettings {
  const parsed = safeReadJson(USER_SETTINGS_KEY);
  if (!parsed || typeof parsed !== 'object') {
    return { ...DEFAULT_USER_SETTINGS };
  }
  const obj = parsed as Record<string, unknown>;
  return {
    autoQueen:
      typeof obj.autoQueen === 'boolean' ? obj.autoQueen : DEFAULT_USER_SETTINGS.autoQueen,
    moveConfirm:
      typeof obj.moveConfirm === 'boolean' ? obj.moveConfirm : DEFAULT_USER_SETTINGS.moveConfirm,
    animationSpeed: isAnimationSpeed(obj.animationSpeed)
      ? obj.animationSpeed
      : DEFAULT_USER_SETTINGS.animationSpeed,
    lowTimeWarning:
      typeof obj.lowTimeWarning === 'boolean'
        ? obj.lowTimeWarning
        : DEFAULT_USER_SETTINGS.lowTimeWarning,
    showCoordinates:
      typeof obj.showCoordinates === 'boolean'
        ? obj.showCoordinates
        : DEFAULT_USER_SETTINGS.showCoordinates,
    showLegalMoves:
      typeof obj.showLegalMoves === 'boolean'
        ? obj.showLegalMoves
        : DEFAULT_USER_SETTINGS.showLegalMoves,
    blindfold:
      typeof obj.blindfold === 'boolean' ? obj.blindfold : DEFAULT_USER_SETTINGS.blindfold,
  };
}

export function saveUserSettings(settings: UserSettings): void {
  const sanitized: UserSettings = {
    autoQueen: Boolean(settings.autoQueen),
    moveConfirm: Boolean(settings.moveConfirm),
    animationSpeed: isAnimationSpeed(settings.animationSpeed)
      ? settings.animationSpeed
      : DEFAULT_USER_SETTINGS.animationSpeed,
    lowTimeWarning: Boolean(settings.lowTimeWarning),
    showCoordinates: Boolean(settings.showCoordinates),
    showLegalMoves: Boolean(settings.showLegalMoves),
    blindfold: Boolean(settings.blindfold),
  };
  safeWriteJson(USER_SETTINGS_KEY, sanitized);
}

export function loadSavedGames(): SavedGameRecord[] {
  const parsed = safeReadJson(SAVED_GAMES_KEY);
  if (!Array.isArray(parsed)) return [];
  const records: SavedGameRecord[] = [];
  for (const item of parsed) {
    const clean = sanitizeSavedGameRecord(item);
    if (clean) records.push(clean);
  }
  return records.slice(0, MAX_SAVED_GAMES);
}

export function saveCompletedGame(
  record: Omit<SavedGameRecord, 'id' | 'playedAt'> & { id?: string; playedAt?: number }
): SavedGameRecord {
  const id = typeof record.id === 'string' && record.id.trim().length > 0
    ? record.id.trim()
    : generateRecordId();
  const playedAt =
    typeof record.playedAt === 'number' && Number.isFinite(record.playedAt)
      ? record.playedAt
      : Date.now();

  const saved: SavedGameRecord = {
    id,
    playedAt,
    mode: record.mode,
    variant: record.variant,
    whiteName: record.whiteName,
    blackName: record.blackName,
    playerColor: record.playerColor,
    result: record.result,
    termination: record.termination,
    moveCount: record.moveCount,
    initialFen: record.initialFen,
    pgn: record.pgn,
    moves: sanitizeMoves(record.moves),
    ...(record.openingEco !== undefined ? { openingEco: record.openingEco } : {}),
    ...(record.openingName !== undefined ? { openingName: record.openingName } : {}),
    ...(record.whiteAccuracy !== undefined ? { whiteAccuracy: record.whiteAccuracy } : {}),
    ...(record.blackAccuracy !== undefined ? { blackAccuracy: record.blackAccuracy } : {}),
  };

  const existing = loadSavedGames().filter((g) => g.id !== saved.id);
  const combined = [saved, ...existing];
  combined.sort((a, b) => b.playedAt - a.playedAt);
  const trimmed = combined.slice(0, MAX_SAVED_GAMES);
  safeWriteJson(SAVED_GAMES_KEY, trimmed);
  return {
    ...saved,
    moves: saved.moves.map((m) => ({ ...m })),
  };
}

export function updateSavedGameAccuracy(
  id: string,
  whiteAccuracy: number,
  blackAccuracy: number
): void {
  if (!Number.isFinite(whiteAccuracy) || !Number.isFinite(blackAccuracy)) return;
  const games = loadSavedGames();
  let updated = false;
  const next = games.map((g) => {
    if (g.id !== id) return g;
    updated = true;
    return {
      ...g,
      whiteAccuracy,
      blackAccuracy,
    };
  });
  if (updated) {
    safeWriteJson(SAVED_GAMES_KEY, next);
  }
}

export function deleteSavedGame(id: string): void {
  const games = loadSavedGames();
  const next = games.filter((g) => g.id !== id);
  if (next.length !== games.length) {
    safeWriteJson(SAVED_GAMES_KEY, next);
  }
}

export function clearSavedGames(): void {
  safeRemoveKey(SAVED_GAMES_KEY);
}

export function loadPuzzleProgress(): PuzzleProgress {
  const parsed = safeReadJson(PUZZLE_PROGRESS_KEY);
  if (!parsed || typeof parsed !== 'object') {
    return {
      ...DEFAULT_PUZZLE_PROGRESS,
      solvedIds: [],
    };
  }
  const obj = parsed as Record<string, unknown>;
  const solvedSet = new Set<string>();
  if (Array.isArray(obj.solvedIds)) {
    for (const id of obj.solvedIds) {
      if (typeof id === 'string' && id.length > 0) {
        solvedSet.add(id);
      }
    }
  }
  const rating =
    typeof obj.rating === 'number' && Number.isFinite(obj.rating)
      ? Math.round(obj.rating)
      : DEFAULT_PUZZLE_PROGRESS.rating;
  const streak =
    typeof obj.streak === 'number' && Number.isFinite(obj.streak) && obj.streak >= 0
      ? Math.floor(obj.streak)
      : DEFAULT_PUZZLE_PROGRESS.streak;
  const bestStreak =
    typeof obj.bestStreak === 'number' && Number.isFinite(obj.bestStreak) && obj.bestStreak >= 0
      ? Math.max(streak, Math.floor(obj.bestStreak))
      : Math.max(streak, DEFAULT_PUZZLE_PROGRESS.bestStreak);
  const attempted =
    typeof obj.attempted === 'number' && Number.isFinite(obj.attempted) && obj.attempted >= 0
      ? Math.floor(obj.attempted)
      : DEFAULT_PUZZLE_PROGRESS.attempted;
  const solved =
    typeof obj.solved === 'number' && Number.isFinite(obj.solved) && obj.solved >= 0
      ? Math.floor(obj.solved)
      : DEFAULT_PUZZLE_PROGRESS.solved;

  return {
    rating,
    streak,
    bestStreak,
    solvedIds: Array.from(solvedSet),
    attempted,
    solved,
  };
}

export function savePuzzleProgress(progress: PuzzleProgress): void {
  const uniqueIds = Array.from(
    new Set(
      Array.isArray(progress.solvedIds)
        ? progress.solvedIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : []
    )
  );
  const streak = Number.isFinite(progress.streak) ? Math.max(0, Math.floor(progress.streak)) : 0;
  const bestStreak = Number.isFinite(progress.bestStreak)
    ? Math.max(streak, Math.floor(progress.bestStreak))
    : streak;
  const sanitized: PuzzleProgress = {
    rating: Number.isFinite(progress.rating)
      ? Math.round(progress.rating)
      : DEFAULT_PUZZLE_PROGRESS.rating,
    streak,
    bestStreak,
    solvedIds: uniqueIds,
    attempted: Number.isFinite(progress.attempted)
      ? Math.max(0, Math.floor(progress.attempted))
      : 0,
    solved: Number.isFinite(progress.solved) ? Math.max(0, Math.floor(progress.solved)) : 0,
  };
  safeWriteJson(PUZZLE_PROGRESS_KEY, sanitized);
}
