import './styles.css';
import {
  AI_PROFILES,
  FideChessGame,
  INITIAL_FEN,
  MAX_PREMOVE_QUEUE,
  PUZZLE_THEMES,
  TACTICS_PUZZLES,
  checkPuzzleMove,
  computeNextPuzzleRating,
  detectOpening,
  evalToWinChanceWhite,
  formatEvalScore,
  getAiProfile,
  getChainedPremoveTargets,
  indexToSquare,
  isChainedPremovePromotion,
  oppositeColor,
  parseFenInput,
  parsePgn,
  pickNextPuzzle,
  popNextPremove,
  resolveQueuedPremove,
  simulatePremoveBoard,
  squareToIndex,
  type AiDifficulty,
  type AnalyzedMove,
  type ChessPuzzle,
  type ChessVariant,
  type Color,
  type GameResult,
  type GameReviewSummary,
  type LegalMove,
  type MoveClassification,
  type MoveInput,
  type MoveRecord,
  type Piece,
  type PieceType,
  type PositionEval,
  type PromotionPiece,
  type PuzzleTheme,
  type QueuedPremove,
  type SerializedGameState,
  type TerminationReason,
} from '../shared/chess/index.js';
import {
  TIME_CONTROLS,
  getTimeControlById,
  type ChatMessage,
  type LobbySummary,
  type ParticipantRole,
  type RoomSnapshot,
  type ServerMessage,
  type TimeControl,
} from '../shared/protocol.js';
import { AiController } from './ai/aiClient.js';
import { AnalysisController } from './ai/analysisClient.js';
import { SoundEngine } from './audio/soundEngine.js';
import { MultiplayerClient, isStandaloneBrowserBuild } from './network/multiplayerClient.js';
import { ChessScene, type AnimationSpeed, type GameOverEffect } from './scene/chessScene.js';
import { ModelRegistry, type TintMode } from './scene/modelRegistry.js';
import {
  clearSavedGames,
  deleteSavedGame,
  loadPuzzleProgress,
  loadSavedGames,
  loadUserSettings,
  saveCompletedGame,
  savePuzzleProgress,
  saveUserSettings,
  updateSavedGameAccuracy,
  type PuzzleProgress,
  type SavedGameRecord,
  type UserSettings,
} from './storage/gameArchive.js';
import { BoardEditor } from './ui/boardEditor.js';

const PREMOVES_STORAGE_KEY = 'chess3d_premoves_enabled';
const AI_DIFFICULTY_STORAGE_KEY = 'chess3d_ai_difficulty';
const EVAL_BAR_STORAGE_KEY = 'chess3d_eval_bar_enabled';
const STANDARD_START_KEY = INITIAL_FEN.split(/\s+/).slice(0, 4).join(' ');

const SAMPLE_OPERA_PGN = `[Event "Paris Opera"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const SAMPLE_LUCENA_FEN = '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1';

const LOW_TIME_THRESHOLDS_MS: readonly number[] = [10_000, 5_000, 3_000, 2_000, 1_000];

const PUZZLE_THEME_LABEL: Record<PuzzleTheme, string> = Object.fromEntries(
  PUZZLE_THEMES.map((t) => [t.id, t.label])
) as Record<PuzzleTheme, string>;

const CLASSIFICATION_META: Record<
  MoveClassification,
  { glyph: string; label: string; cls: string }
> = {
  brilliant: { glyph: '!!', label: 'Brilliant', cls: 'cls-brilliant' },
  great: { glyph: '!', label: 'Great', cls: 'cls-great' },
  best: { glyph: '★', label: 'Best', cls: 'cls-best' },
  book: { glyph: '📖', label: 'Book', cls: 'cls-book' },
  good: { glyph: '', label: 'Good', cls: 'cls-good' },
  inaccuracy: { glyph: '?!', label: 'Inaccuracy', cls: 'cls-inaccuracy' },
  mistake: { glyph: '?', label: 'Mistake', cls: 'cls-mistake' },
  blunder: { glyph: '??', label: 'Blunder', cls: 'cls-blunder' },
};

const REVIEW_BADGE_ORDER: readonly MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'inaccuracy',
  'mistake',
  'blunder',
];

const PIECE_UNICODE: Record<Color, Record<PieceType, string>> = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

const PIECE_VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

interface AnalysisMeta {
  title: string;
  whiteName: string;
  blackName: string;
  savedGameId?: string;
  resultOverride?: GameResult;
  terminationOverride?: TerminationReason | null;
  sourceMoveCount: number;
}

function formatClock(ms: number, enabled: boolean): string {
  if (!enabled) return '∞';
  const clamped = Math.max(0, ms);
  const totalSec = Math.ceil(clamped / 1000);
  if (clamped < 10_000 && clamped > 0) {
    return `${(clamped / 1000).toFixed(1)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function findKingSquareOnBoard(board: (Piece | null)[], color: Color): string | null {
  for (let i = 0; i < board.length; i++) {
    const p = board[i];
    if (p && p.color === color && p.type === 'k') {
      return indexToSquare(i);
    }
  }
  return null;
}

function formatSavedDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return new Date(timestamp).toISOString().slice(0, 10);
  }
}

class ChessApp {
  private sound = new SoundEngine();
  private registry = new ModelRegistry();
  private aiController = new AiController();
  private analysisController = new AnalysisController();
  private scene!: ChessScene;
  private client!: MultiplayerClient;
  private boardEditor: BoardEditor | null = null;

  // Mode: 'lobby' | 'online' | 'local' | 'ai' | 'puzzle' | 'analysis'
  private mode: 'lobby' | 'online' | 'local' | 'ai' | 'puzzle' | 'analysis' = 'lobby';
  private room: RoomSnapshot | null = null;
  private localGame: FideChessGame | null = null;
  private localVariant: ChessVariant = 'standard';
  private lastKnownPly = 0;
  private lastStatus: string | null = null;

  // Player QoL persisted settings & modifier key tracking
  private settings: UserSettings = loadUserSettings();
  private modifierKeys = { alt: false, shift: false };
  private pendingConfirmMove: {
    from: string;
    to: string;
    promotion?: PromotionPiece;
    label: string;
  } | null = null;
  private lowTimePrevMs: number | null = null;
  private lowTimeTrackKey: string | null = null;
  private baseStatusSubText = '';
  private baseCompactStatusText = '';

  // AI match state
  private aiGame: FideChessGame | null = null;
  private aiVariant: ChessVariant = 'standard';
  private aiCustomInitialFen: string | null = null;
  private aiDifficulty: AiDifficulty = 'intermediate';
  private aiHumanColor: Color = 'w';
  private aiTimeControl: TimeControl = getTimeControlById('10+5');
  private aiClocks = {
    enabled: false,
    whiteMs: 0,
    blackMs: 0,
    incrementMs: 0,
    running: false,
    lastTickMs: 0,
  };
  private aiThinking = false;
  private aiSessionToken = 0;
  private aiLastScoreCp: number | null = null;
  private aiChatLog: ChatMessage[] = [];

  // Study / Analysis mode state
  private analysisGame: FideChessGame | null = null;
  private analysisMeta: AnalysisMeta | null = null;

  // 3D Tactics Puzzles state
  private puzzleProgress: PuzzleProgress = loadPuzzleProgress();
  private puzzleTheme: PuzzleTheme | 'all' = 'all';
  private currentPuzzle: ChessPuzzle | null = null;
  private puzzleGame: FideChessGame | null = null;
  private puzzlePlayerColor: Color = 'w';
  private puzzleStepIndex = 0;
  private puzzlePhase: 'setup' | 'solving' | 'solved' | 'revealed' = 'setup';
  private puzzleHintLevel = 0;
  private puzzleHintSquare: string | null = null;
  private puzzleHintArrow: { from: string; to: string } | null = null;
  private puzzleRatedThisAttempt = false;
  private puzzleUsedSolution = false;
  private puzzleTimers: number[] = [];

  // Saved Game Archive & Result Summary Modal state
  private currentMatchSavedGameId: string | null = null;
  private resultModalShownKey: string | null = null;
  private resultModalTimer: number | null = null;
  private clearArchiveConfirmArmed = false;
  private clearArchiveConfirmTimer: number | null = null;

  // Selection, multi-premove queue & promotion
  private selectedSquare: string | null = null;
  private selectedLegalMoves: LegalMove[] = [];
  private selectedPremoveTargets: string[] = [];
  private premovesEnabled = true;
  private premoveQueue: QueuedPremove[] = [];
  private premoveAutoExecTimer: number | null = null;
  private lastOnlinePremoveSentFen: string | null = null;
  private pendingPromotion: { from: string; to: string; color: Color; isPremove?: boolean } | null = null;
  private resignConfirmArmed = false;
  private resignConfirmTimer: number | null = null;

  // Live evaluation bar & post-game review
  private boardPerspective: Color = 'w';
  private evalBarUserOverride: boolean | null = null;
  private evalRequestToken = 0;
  private lastEvaluatedFen: string | null = null;
  private currentEval: PositionEval | null = null;
  private reviewSummary: GameReviewSummary | null = null;
  private reviewSummaryHidden = false;
  private reviewInProgress = false;
  private reviewSessionToken = 0;
  private reviewForHistoryLen = 0;

  // Replay scrubbing (null = live)
  private replayPly: number | null = null;

  private pendingRoomJoinFromUrl: string | null = null;
  private hudCollapsed = false;

  // Cached DOM references
  private el = {
    canvasWrap: document.getElementById('canvas-wrap')!,
    lobbyOverlay: document.getElementById('lobby-overlay')!,
    gameHud: document.getElementById('game-hud')!,
    cameraBar: document.getElementById('camera-bar')!,
    evalBarWrap: document.getElementById('eval-bar-wrap')!,
    evalBarScore: document.getElementById('eval-bar-score')!,
    confirmMoveBar: document.getElementById('confirm-move-bar')!,
    confirmMoveLabel: document.getElementById('confirm-move-label')!,
    btnConfirmMove: document.getElementById('btn-confirm-move')!,
    btnCancelConfirm: document.getElementById('btn-cancel-confirm')!,
    roomPillWrap: document.getElementById('room-pill-wrap')!,
    roleBadge: document.getElementById('role-badge')!,
    variantBadge: document.getElementById('variant-badge')!,
    roomNameLabel: document.getElementById('room-name-label')!,
    roomCodeLabel: document.getElementById('room-code-label')!,
    spectatorCountPill: document.getElementById('spectator-count-pill')!,
    btnCopyInvite: document.getElementById('btn-copy-invite')!,
    btnLeaveRoom: document.getElementById('btn-leave-room')!,
    themeSelect: document.getElementById('theme-select') as HTMLSelectElement,
    themeSelectMobile: document.getElementById('theme-select-mobile') as HTMLSelectElement,
    btnModels: document.getElementById('btn-models')!,
    btnModelsMobile: document.getElementById('btn-models-mobile')!,
    btnSettings: document.getElementById('btn-settings')!,
    btnSettingsMobile: document.getElementById('btn-settings-mobile')!,
    btnToggleHud: document.getElementById('btn-toggle-hud')!,
    btnMute: document.getElementById('btn-mute')!,
    btnCamPlayer: document.querySelector<HTMLButtonElement>('[data-cam="player"]')!,
    btnLockCam: document.getElementById('btn-lock-cam')!,
    premovePill: document.getElementById('premove-pill')!,
    premovePillLabel: document.getElementById('premove-pill-label')!,
    compactTopBar: document.getElementById('compact-top-bar')!,
    compactBar: document.getElementById('compact-bar')!,
    hudBackdrop: document.getElementById('hud-backdrop')!,
    btnCloseHudSheet: document.getElementById('btn-close-hud-sheet')!,
    compactTopDot: document.getElementById('compact-top-dot')!,
    compactTopName: document.getElementById('compact-top-name')!,
    compactTopCap: document.getElementById('compact-top-cap')!,
    compactTopClock: document.getElementById('compact-top-clock')!,
    compactStatus: document.getElementById('compact-status')!,
    compactBottomDot: document.getElementById('compact-bottom-dot')!,
    compactBottomName: document.getElementById('compact-bottom-name')!,
    compactBottomCap: document.getElementById('compact-bottom-cap')!,
    compactBottomClock: document.getElementById('compact-bottom-clock')!,
    btnCompactAction: document.getElementById('btn-compact-action')!,
    btnExpandHud: document.getElementById('btn-expand-hud')!,
    connStatus: document.getElementById('conn-status')!,
    connLabel: document.getElementById('conn-label')!,
    inputPlayerName: document.getElementById('input-player-name') as HTMLInputElement,
    joinCodeForm: document.getElementById('join-code-form') as HTMLFormElement,
    inputJoinCode: document.getElementById('input-join-code') as HTMLInputElement,
    btnOpenPuzzles: document.getElementById('btn-open-puzzles')!,
    lobbyPuzzleRatingBadge: document.getElementById('lobby-puzzle-rating-badge')!,
    btnOpenStudy: document.getElementById('btn-open-study')!,
    btnOpenArchive: document.getElementById('btn-open-archive')!,
    lobbyArchiveCountBadge: document.getElementById('lobby-archive-count-badge')!,
    selectAiDifficulty: document.getElementById('select-ai-difficulty') as HTMLSelectElement,
    checkAiOnline: document.getElementById('check-ai-online') as HTMLInputElement,
    aiProfileDesc: document.getElementById('ai-profile-desc')!,
    aiSettingsPill: document.getElementById('ai-settings-pill')!,
    btnPlayAi: document.getElementById('btn-play-ai')!,
    createLobbyForm: document.getElementById('create-lobby-form') as HTMLFormElement,
    inputRoomName: document.getElementById('input-room-name') as HTMLInputElement,
    selectVariant: document.getElementById('select-variant') as HTMLSelectElement,
    selectTimeControl: document.getElementById('select-time-control') as HTMLSelectElement,
    selectColor: document.getElementById('select-color') as HTMLSelectElement,
    checkPublic: document.getElementById('check-public') as HTMLInputElement,
    checkSpecChat: document.getElementById('check-spec-chat') as HTMLInputElement,
    btnLocalGame: document.getElementById('btn-local-game')!,
    btnRefreshLobbies: document.getElementById('btn-refresh-lobbies')!,
    lobbyList: document.getElementById('lobby-list')!,
    // Puzzle panel elements
    puzzlePanel: document.getElementById('puzzle-panel')!,
    puzzleRatingVal: document.getElementById('puzzle-rating-val')!,
    puzzleRatingDelta: document.getElementById('puzzle-rating-delta')!,
    puzzleStreakVal: document.getElementById('puzzle-streak-val')!,
    puzzleBestStreakVal: document.getElementById('puzzle-best-streak-val')!,
    selectPuzzleTheme: document.getElementById('select-puzzle-theme') as HTMLSelectElement,
    puzzleTitle: document.getElementById('puzzle-title')!,
    puzzleTargetRating: document.getElementById('puzzle-target-rating')!,
    puzzleTurnBadge: document.getElementById('puzzle-turn-badge')!,
    puzzleTags: document.getElementById('puzzle-tags')!,
    puzzleFeedback: document.getElementById('puzzle-feedback')!,
    btnPuzzleHint: document.getElementById('btn-puzzle-hint') as HTMLButtonElement,
    btnPuzzleSolution: document.getElementById('btn-puzzle-solution') as HTMLButtonElement,
    btnPuzzleRetry: document.getElementById('btn-puzzle-retry') as HTMLButtonElement,
    btnPuzzleNext: document.getElementById('btn-puzzle-next') as HTMLButtonElement,
    btnPuzzleAnalyze: document.getElementById('btn-puzzle-analyze') as HTMLButtonElement,
    // Match HUD elements
    cardTop: document.getElementById('player-card-top')!,
    cardBottom: document.getElementById('player-card-bottom')!,
    topDot: document.getElementById('top-dot')!,
    bottomDot: document.getElementById('bottom-dot')!,
    topName: document.getElementById('top-name')!,
    bottomName: document.getElementById('bottom-name')!,
    topCaptured: document.getElementById('top-captured')!,
    bottomCaptured: document.getElementById('bottom-captured')!,
    topClock: document.getElementById('top-clock')!,
    bottomClock: document.getElementById('bottom-clock')!,
    statusBanner: document.getElementById('status-banner')!,
    statusMain: document.getElementById('status-main')!,
    statusSub: document.getElementById('status-sub')!,
    drawAlertBar: document.getElementById('draw-alert-bar')!,
    takebackAlertBar: document.getElementById('takeback-alert-bar')!,
    spectatorCta: document.getElementById('spectator-cta')!,
    btnTakeSeat: document.getElementById('btn-take-seat')!,
    waitingAiCta: document.getElementById('waiting-ai-cta')!,
    selectWaitingAi: document.getElementById('select-waiting-ai') as HTMLSelectElement,
    btnAddWaitingAi: document.getElementById('btn-add-waiting-ai')!,
    reviewPanel: document.getElementById('review-panel')!,
    reviewProgressWrap: document.getElementById('review-progress-wrap')!,
    reviewProgressLabel: document.getElementById('review-progress-label')!,
    reviewProgressFill: document.getElementById('review-progress-fill')!,
    btnCancelReview: document.getElementById('btn-cancel-review')!,
    reviewSummaryBody: document.getElementById('review-summary-body')!,
    reviewWhiteAcc: document.getElementById('review-white-acc')!,
    reviewBlackAcc: document.getElementById('review-black-acc')!,
    btnCloseReview: document.getElementById('btn-close-review')!,
    reviewBadges: document.getElementById('review-badges')!,
    moveReviewCallout: document.getElementById('move-review-callout')!,
    openingBanner: document.getElementById('opening-banner')!,
    openingEco: document.getElementById('opening-eco')!,
    openingName: document.getElementById('opening-name')!,
    moveList: document.getElementById('move-list')!,
    movesCtaRow: document.getElementById('moves-cta-row')!,
    btnAnalyzeGame: document.getElementById('btn-analyze-game') as HTMLButtonElement,
    btnPracticeHere: document.getElementById('btn-practice-here') as HTMLButtonElement,
    replayBanner: document.getElementById('replay-banner')!,
    replayPlyLabel: document.getElementById('replay-ply-label')!,
    btnBackLive: document.getElementById('btn-back-live')!,
    btnNavStart: document.getElementById('btn-nav-start')!,
    btnNavPrev: document.getElementById('btn-nav-prev')!,
    btnNavNext: document.getElementById('btn-nav-next')!,
    btnNavEnd: document.getElementById('btn-nav-end')!,
    btnCopyFen: document.getElementById('btn-copy-fen')!,
    btnCopyPgn: document.getElementById('btn-copy-pgn')!,
    btnDownloadPgn: document.getElementById('btn-download-pgn')!,
    playerActions: document.getElementById('player-actions')!,
    btnTakeback: document.getElementById('btn-takeback') as HTMLButtonElement,
    btnOfferDraw: document.getElementById('btn-offer-draw')!,
    btnClaim3Fold: document.getElementById('btn-claim-3fold')!,
    btnClaim50: document.getElementById('btn-claim-50')!,
    btnAbort: document.getElementById('btn-abort')!,
    btnResign: document.getElementById('btn-resign')!,
    btnRematch: document.getElementById('btn-rematch')!,
    premoveToggleRow: document.getElementById('premove-toggle-row')!,
    premoveToggleWrap: document.getElementById('premove-toggle-wrap')!,
    checkPremoves: document.getElementById('check-premoves') as HTMLInputElement,
    checkEvalBar: document.getElementById('check-eval-bar') as HTMLInputElement,
    btnHudArchive: document.getElementById('btn-hud-archive')!,
    specTabCount: document.getElementById('spec-tab-count')!,
    spectatorList: document.getElementById('spectator-list')!,
    chatLog: document.getElementById('chat-log')!,
    chatForm: document.getElementById('chat-form') as HTMLFormElement,
    chatInput: document.getElementById('chat-input') as HTMLInputElement,
    // Modals
    promoModal: document.getElementById('promotion-modal')!,
    promoModalTitle: document.getElementById('promo-modal-title')!,
    promoModalSub: document.getElementById('promo-modal-sub')!,
    btnCancelPromo: document.getElementById('btn-cancel-promo')!,
    modelsModal: document.getElementById('models-modal')!,
    btnCloseModels: document.getElementById('btn-close-models')!,
    selectTintMode: document.getElementById('select-tint-mode') as HTMLSelectElement,
    checkAutoNormalize: document.getElementById('check-auto-normalize') as HTMLInputElement,
    btnResetModels: document.getElementById('btn-reset-models')!,
    modelSlotList: document.getElementById('model-slot-list')!,
    settingsModal: document.getElementById('settings-modal')!,
    btnCloseSettings: document.getElementById('btn-close-settings')!,
    settingAutoQueen: document.getElementById('setting-auto-queen') as HTMLInputElement,
    settingMoveConfirm: document.getElementById('setting-move-confirm') as HTMLInputElement,
    settingAnimSpeed: document.getElementById('setting-anim-speed') as HTMLSelectElement,
    settingLowTime: document.getElementById('setting-low-time') as HTMLInputElement,
    settingShowCoords: document.getElementById('setting-show-coords') as HTMLInputElement,
    settingShowLegal: document.getElementById('setting-show-legal') as HTMLInputElement,
    settingBlindfold: document.getElementById('setting-blindfold') as HTMLInputElement,
    studyModal: document.getElementById('study-modal')!,
    btnCloseStudy: document.getElementById('btn-close-study')!,
    btnStudySamplePgn: document.getElementById('btn-study-sample-pgn')!,
    btnStudySampleFen: document.getElementById('btn-study-sample-fen')!,
    btnStudyClear: document.getElementById('btn-study-clear')!,
    studyImportInput: document.getElementById('study-import-input') as HTMLTextAreaElement,
    studyImportStatus: document.getElementById('study-import-status')!,
    btnStudyLoadAnalysis: document.getElementById('btn-study-load-analysis')!,
    btnStudyPlayAi: document.getElementById('btn-study-play-ai')!,
    boardEditorMount: document.getElementById('board-editor-mount')!,
    archiveModal: document.getElementById('archive-modal')!,
    archiveCountPill: document.getElementById('archive-count-pill')!,
    btnClearArchive: document.getElementById('btn-clear-archive')!,
    btnCloseArchive: document.getElementById('btn-close-archive')!,
    archiveList: document.getElementById('archive-list')!,
    resultModal: document.getElementById('result-modal')!,
    btnCloseResult: document.getElementById('btn-close-result')!,
    resultModalIcon: document.getElementById('result-modal-icon')!,
    resultModalTitle: document.getElementById('result-modal-title')!,
    resultModalSub: document.getElementById('result-modal-sub')!,
    resultWhiteName: document.getElementById('result-white-name')!,
    resultBlackName: document.getElementById('result-black-name')!,
    resultScorePill: document.getElementById('result-score-pill')!,
    resultMetaBadges: document.getElementById('result-meta-badges')!,
    btnResultAnalyze: document.getElementById('btn-result-analyze')!,
    btnResultRematch: document.getElementById('btn-result-rematch')!,
    btnResultCopyPgn: document.getElementById('btn-result-copy-pgn')!,
    btnResultExportPgn: document.getElementById('btn-result-export-pgn')!,
    btnResultViewBoard: document.getElementById('btn-result-view-board')!,
    toastContainer: document.getElementById('toast-container')!,
  };

  public async init(): Promise<void> {
    // Load persisted user settings & puzzle progress
    this.settings = loadUserSettings();
    this.puzzleProgress = loadPuzzleProgress();
    this.syncSettingsControls();
    this.updateLobbyToolBadges();

    // Load persisted premove preference (default ON)
    try {
      const savedPremoves = window.localStorage.getItem(PREMOVES_STORAGE_KEY);
      this.premovesEnabled = savedPremoves === null ? true : savedPremoves !== 'false';
    } catch {
      this.premovesEnabled = true;
    }
    this.el.checkPremoves.checked = this.premovesEnabled;

    // Load persisted Eval Bar preference (null = smart default per mode)
    try {
      const savedEval = window.localStorage.getItem(EVAL_BAR_STORAGE_KEY);
      if (savedEval === 'true') this.evalBarUserOverride = true;
      else if (savedEval === 'false') this.evalBarUserOverride = false;
      else this.evalBarUserOverride = null;
    } catch {
      this.evalBarUserOverride = null;
    }
    this.el.checkEvalBar.checked = this.evalBarUserOverride ?? true;

    // Populate time control options
    for (const tc of TIME_CONTROLS) {
      const opt = document.createElement('option');
      opt.value = tc.id;
      opt.textContent = tc.label;
      if (tc.id === '10+5') opt.selected = true;
      this.el.selectTimeControl.appendChild(opt);
    }

    // Populate puzzle theme filter options
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = `All Themes (${TACTICS_PUZZLES.length})`;
    this.el.selectPuzzleTheme.appendChild(allOpt);
    for (const theme of PUZZLE_THEMES) {
      const count = TACTICS_PUZZLES.filter((p) => p.themes.includes(theme.id)).length;
      const opt = document.createElement('option');
      opt.value = theme.id;
      opt.textContent = `${theme.label} (${count})`;
      this.el.selectPuzzleTheme.appendChild(opt);
    }

    // Populate AI opponent profiles (both Lobby & Waiting Room CTA)
    let savedDifficulty: AiDifficulty = 'intermediate';
    try {
      const raw = window.localStorage.getItem(AI_DIFFICULTY_STORAGE_KEY);
      if (raw && AI_PROFILES.some((p) => p.id === raw)) {
        savedDifficulty = raw as AiDifficulty;
      }
    } catch {
      // ignore storage access issues
    }
    this.aiDifficulty = savedDifficulty;

    for (const profile of AI_PROFILES) {
      const opt = document.createElement('option');
      opt.value = profile.id;
      opt.textContent = `${profile.name} · ${profile.label} (${profile.eloLabel})`;
      if (profile.id === savedDifficulty) opt.selected = true;
      this.el.selectAiDifficulty.appendChild(opt);

      const waitOpt = document.createElement('option');
      waitOpt.value = profile.id;
      waitOpt.textContent = `${profile.name} (${profile.eloLabel})`;
      if (profile.id === savedDifficulty) waitOpt.selected = true;
      this.el.selectWaitingAi.appendChild(waitOpt);
    }
    this.updateAiLobbyPreview();

    // Mount modular interactive 2D Board Editor inside Study modal
    this.boardEditor = new BoardEditor(this.el.boardEditorMount, {
      onAnalyze: (fen, variant) => {
        this.el.studyModal.classList.add('hidden');
        this.startAnalysisFromFen(fen, variant, 'Custom Position');
      },
      onPlayAi: (fen, variant) => {
        this.el.studyModal.classList.add('hidden');
        this.launchPracticeVsAi(fen, variant);
      },
      onCopyFen: () => {
        this.toast('Board Editor FEN copied to clipboard!');
      },
    });

    // Check URL for direct room join (?room=CODE or #room=CODE)
    const params = new URLSearchParams(window.location.search);
    const hashMatch = window.location.hash.match(/room=([A-Za-z0-9]+)/i);
    this.pendingRoomJoinFromUrl = (params.get('room') || hashMatch?.[1] || '').trim().toUpperCase() || null;

    // Initialize Three.js scene and load Blender GLB models
    this.scene = new ChessScene(this.el.canvasWrap, this.registry, (sq) => this.handleSquareClick(sq));
    this.scene.setDragHandler({
      canDrag: (sq) => this.handleCanDrag(sq),
      onDragStart: (sq) => this.handleDragStart(sq),
      onDragDrop: (fromSq, toSq) => this.handleDragDrop(fromSq, toSq),
      onDragCancel: () => this.handleDragCancel(),
    });
    this.scene.setOnRightClick(() => {
      if (this.pendingConfirmMove) {
        this.clearPendingConfirmMove(true);
        return true;
      }
      if (this.premoveQueue.length > 0) {
        this.cancelPremove(true);
        return true;
      }
      return false;
    });
    this.applySettingsToScene();
    await this.registry.loadInitialAssets();
    this.scene.rebuildBoardAndPieces();

    // Display default starting board for ambient lobby view
    const demoGame = new FideChessGame();
    this.scene.syncBoard(demoGame.getBoard(), null);
    this.scene.setCapturedPieces([], []);
    this.scene.setGameOverEffect(null);
    this.scene.setCameraPreset('lobby', true);

    // Initialize WebSocket client
    this.client = new MultiplayerClient(
      (msg) => this.handleServerMessage(msg),
      (state) => this.updateConnectionBadge(state)
    );
    this.el.inputPlayerName.value = this.client.getDisplayName();
    this.bindUiEvents();
    this.renderModelSlots();
    this.client.connect();

    window.addEventListener('beforeunload', () => {
      this.boardEditor?.dispose();
      this.aiController.dispose();
      this.analysisController.dispose();
    });
    window.setInterval(() => this.tickClientClocks(), 100);
  }

  private updateAiLobbyPreview(): void {
    const profile = getAiProfile(this.el.selectAiDifficulty.value as AiDifficulty);
    this.el.aiProfileDesc.textContent = profile.description;
    const tc = getTimeControlById(this.el.selectTimeControl.value);
    const sideVal = this.el.selectColor.value;
    const sideLabel = sideVal === 'w' ? 'White' : sideVal === 'b' ? 'Black' : 'Random Side';
    const variant = this.el.selectVariant.value as ChessVariant;
    const variantSuffix = variant === 'chess960' ? ' · Chess960' : '';
    this.el.aiSettingsPill.textContent = `${tc.label} · ${sideLabel}${variantSuffix}`;
  }

  private updateLobbyToolBadges(): void {
    this.el.lobbyPuzzleRatingBadge.textContent = String(this.puzzleProgress.rating);
    this.el.lobbyArchiveCountBadge.textContent = String(loadSavedGames().length);
  }

  private syncSettingsControls(): void {
    this.el.settingAutoQueen.checked = this.settings.autoQueen;
    this.el.settingMoveConfirm.checked = this.settings.moveConfirm;
    this.el.settingAnimSpeed.value = this.settings.animationSpeed;
    this.el.settingLowTime.checked = this.settings.lowTimeWarning;
    this.el.settingShowCoords.checked = this.settings.showCoordinates;
    this.el.settingShowLegal.checked = this.settings.showLegalMoves;
    this.el.settingBlindfold.checked = this.settings.blindfold;
  }

  private applySettingsToScene(): void {
    this.scene.setAnimationSpeed(this.settings.animationSpeed);
    this.scene.setShowCoordinates(this.settings.showCoordinates);
    this.scene.setShowLegalMoves(this.settings.showLegalMoves);
    this.scene.setBlindfold(this.settings.blindfold);
  }

  private updateUserSetting<K extends keyof UserSettings>(key: K, value: UserSettings[K]): void {
    this.settings = { ...this.settings, [key]: value };
    saveUserSettings(this.settings);
    this.applySettingsToScene();
    if (key === 'moveConfirm' && !value && this.pendingConfirmMove) {
      this.clearPendingConfirmMove(true);
    }
  }

  private bindUiEvents(): void {
    // Track Alt/Shift modifiers in capture phase so Auto-Queen underpromotion override is exact
    const syncModifiers = (e: KeyboardEvent | PointerEvent) => {
      this.modifierKeys.alt = e.altKey;
      this.modifierKeys.shift = e.shiftKey;
    };
    window.addEventListener('keydown', syncModifiers, true);
    window.addEventListener('keyup', syncModifiers, true);
    window.addEventListener('pointerdown', syncModifiers, true);
    window.addEventListener('pointerup', syncModifiers, true);
    window.addEventListener('blur', () => {
      this.modifierKeys.alt = false;
      this.modifierKeys.shift = false;
    });

    // Profile name sync
    this.el.inputPlayerName.addEventListener('change', () => {
      this.client.setDisplayName(this.el.inputPlayerName.value);
    });

    // Lobby Tools Strip
    this.el.btnOpenPuzzles.addEventListener('click', () => this.startPuzzleMode());
    this.el.btnOpenStudy.addEventListener('click', () => this.openStudyModal('import'));
    this.el.btnOpenArchive.addEventListener('click', () => this.openArchiveModal());
    this.el.btnHudArchive.addEventListener('click', () => this.openArchiveModal());

    // Play vs AI lobby controls
    this.el.selectAiDifficulty.addEventListener('change', () => {
      this.aiDifficulty = this.el.selectAiDifficulty.value as AiDifficulty;
      this.el.selectWaitingAi.value = this.aiDifficulty;
      try {
        window.localStorage.setItem(AI_DIFFICULTY_STORAGE_KEY, this.aiDifficulty);
      } catch {
        // ignore storage errors
      }
      this.updateAiLobbyPreview();
    });
    this.el.selectTimeControl.addEventListener('change', () => this.updateAiLobbyPreview());
    this.el.selectColor.addEventListener('change', () => this.updateAiLobbyPreview());
    this.el.selectVariant.addEventListener('change', () => this.updateAiLobbyPreview());

    this.el.btnPlayAi.addEventListener('click', () => {
      const variant = this.el.selectVariant.value as ChessVariant;
      if (this.el.checkAiOnline.checked) {
        this.client.setDisplayName(this.el.inputPlayerName.value);
        const ok = this.client.send({
          type: 'create_lobby',
          name: this.el.inputRoomName.value.trim() || undefined,
          timeControlId: this.el.selectTimeControl.value,
          preferredColor: this.el.selectColor.value as 'random' | Color,
          isPublic: this.el.checkPublic.checked,
          spectatorChat: this.el.checkSpecChat.checked,
          aiDifficulty: this.el.selectAiDifficulty.value as AiDifficulty,
          variant,
        });
        if (!ok) {
          this.toast('Not connected to multiplayer server yet.', true);
        }
        return;
      }
      this.startAiGame({ variant });
    });

    // Waiting Room: Add AI Opponent CTA
    this.el.btnAddWaitingAi.addEventListener('click', () => {
      if (this.mode !== 'online' || !this.room || this.room.status !== 'waiting') return;
      const difficulty = this.el.selectWaitingAi.value as AiDifficulty;
      const ok = this.client.send({ type: 'add_ai_opponent', difficulty });
      if (!ok) {
        this.toast('Not connected to multiplayer server.', true);
      }
    });

    // Join by room code
    this.el.joinCodeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.client.setDisplayName(this.el.inputPlayerName.value);
      const code = this.el.inputJoinCode.value.trim().toUpperCase();
      if (!code) return;
      this.client.send({ type: 'join_lobby', code });
    });

    // Create online lobby
    this.el.createLobbyForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.client.setDisplayName(this.el.inputPlayerName.value);
      const variant = this.el.selectVariant.value as ChessVariant;
      const ok = this.client.send({
        type: 'create_lobby',
        name: this.el.inputRoomName.value.trim() || undefined,
        timeControlId: this.el.selectTimeControl.value,
        preferredColor: this.el.selectColor.value as 'random' | Color,
        isPublic: this.el.checkPublic.checked,
        spectatorChat: this.el.checkSpecChat.checked,
        variant,
      });
      if (!ok) {
        this.toast('Not connected to multiplayer server yet.', true);
      }
    });

    // Local pass & play mode
    this.el.btnLocalGame.addEventListener('click', () => {
      this.startLocalGame({ variant: this.el.selectVariant.value as ChessVariant });
    });

    this.el.btnRefreshLobbies.addEventListener('click', () => {
      this.client.send({ type: 'list_lobbies' });
    });

    // Top bar & mobile sheet theme sync
    const applyTheme = (themeId: string) => {
      this.el.themeSelect.value = themeId;
      this.el.themeSelectMobile.value = themeId;
      this.scene.setTheme(themeId);
    };
    this.el.themeSelect.addEventListener('change', () => applyTheme(this.el.themeSelect.value));
    this.el.themeSelectMobile.addEventListener('change', () => applyTheme(this.el.themeSelectMobile.value));

    // Unlock iOS/Android Web Audio on first user touch
    window.addEventListener('pointerdown', () => this.sound.unlock(), { once: true });

    // Re-fit 3D board and HUD overlay backdrop cleanly on mobile orientation or viewport resize
    let resizeRefitTimer: number | null = null;
    let lastLayoutCompact = window.innerWidth <= 980;
    const handleViewportChange = () => {
      const nowCompact = window.innerWidth <= 980;
      if (this.mode !== 'lobby') {
        if (nowCompact !== lastLayoutCompact) {
          lastLayoutCompact = nowCompact;
          if (nowCompact && !this.hudCollapsed) {
            this.setHudCollapsed(true);
          } else {
            const showBackdrop = !this.hudCollapsed && nowCompact;
            this.el.hudBackdrop.classList.toggle('hidden', !showBackdrop);
          }
        } else {
          const showBackdrop = !this.hudCollapsed && nowCompact;
          this.el.hudBackdrop.classList.toggle('hidden', !showBackdrop);
        }
        if (resizeRefitTimer !== null) window.clearTimeout(resizeRefitTimer);
        resizeRefitTimer = window.setTimeout(() => {
          resizeRefitTimer = null;
          if (this.mode !== 'lobby') this.snapCameraToRole();
        }, 220);
      } else {
        lastLayoutCompact = nowCompact;
      }
    };
    window.addEventListener('orientationchange', handleViewportChange);
    window.addEventListener('resize', handleViewportChange);

    this.el.btnMute.addEventListener('click', () => {
      this.sound.muted = !this.sound.muted;
      this.el.btnMute.textContent = this.sound.muted ? '🔇' : '🔊';
    });

    this.el.btnLockCam.addEventListener('click', () => {
      const nextLocked = !this.scene.isCameraLocked();
      this.scene.setCameraLocked(nextLocked);
      this.el.btnLockCam.textContent = nextLocked ? '🔒 Locked' : '🔓 Orbit';
      this.el.btnLockCam.classList.toggle('btn-locked', nextLocked);
    });

    // Move confirmation bar actions
    this.el.btnConfirmMove.addEventListener('click', () => this.confirmPendingMove());
    this.el.btnCancelConfirm.addEventListener('click', () => this.clearPendingConfirmMove(true));

    // Dedicated premove cancel pill (works effortlessly on desktop & mobile touch)
    this.el.premovePill.addEventListener('click', () => {
      this.cancelPremove(true);
    });

    // Persisted premoves toggle
    this.el.checkPremoves.addEventListener('change', () => {
      this.premovesEnabled = this.el.checkPremoves.checked;
      try {
        window.localStorage.setItem(PREMOVES_STORAGE_KEY, String(this.premovesEnabled));
      } catch {
        // ignore storage errors
      }
      if (!this.premovesEnabled) {
        if (this.premoveQueue.length > 0) {
          this.cancelPremove(true);
        } else {
          this.clearPremoveAutoTimer();
          if (this.selectedPremoveTargets.length > 0) {
            this.clearSelection();
          }
          if (this.pendingPromotion?.isPremove) {
            this.hidePromotionModal();
          }
        }
      }
      this.refreshCurrentStatusBanner();
    });

    // Persisted Eval Bar toggle
    this.el.checkEvalBar.addEventListener('change', () => {
      this.evalBarUserOverride = this.el.checkEvalBar.checked;
      try {
        window.localStorage.setItem(EVAL_BAR_STORAGE_KEY, String(this.evalBarUserOverride));
      } catch {
        // ignore storage errors
      }
      this.syncEvalBarVisibility();
      if (this.isEvalBarEffectivelyEnabled()) {
        this.requestLiveEvaluation(true);
      } else {
        this.evalRequestToken++;
        this.analysisController.cancelEval();
        this.refreshHighlights();
      }
    });

    // Post-game review & Practice From Here controls
    this.el.btnAnalyzeGame.addEventListener('click', () => this.startGameReview());
    this.el.btnPracticeHere.addEventListener('click', () => this.handlePracticeFromHereClick());
    this.el.btnCancelReview.addEventListener('click', () => this.cancelInFlightReview());
    this.el.btnCloseReview.addEventListener('click', () => {
      this.reviewSummaryHidden = true;
      const state = this.getActiveGameState();
      if (state) {
        this.renderReviewPanel(state);
        this.syncAnalyzeButton(state);
      }
    });

    this.el.btnToggleHud.addEventListener('click', () => {
      this.setHudCollapsed(!this.hudCollapsed);
    });
    this.el.btnExpandHud.addEventListener('click', () => {
      this.setHudCollapsed(false);
    });
    this.el.btnCloseHudSheet.addEventListener('click', () => {
      this.setHudCollapsed(true);
    });
    this.el.hudBackdrop.addEventListener('click', () => {
      this.setHudCollapsed(true);
    });

    this.el.btnCopyInvite.addEventListener('click', () => {
      if (!this.room) return;
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.room.code);
      navigator.clipboard?.writeText(url.toString()).catch(() => {});
      this.toast(`Invite link copied for room ${this.room.code}!`);
    });

    this.el.btnLeaveRoom.addEventListener('click', () => {
      if (this.mode === 'online') {
        this.client.setActiveRoomCode(null);
        this.client.send({ type: 'leave_lobby' });
      }
      this.returnToLobby();
    });

    // Camera controls
    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cam = btn.dataset.cam;
        if (cam === 'flip') {
          this.scene.flipCamera();
          this.boardPerspective = oppositeColor(this.boardPerspective);
          this.syncEvalBarOrientation();
        } else if (cam === 'broadcast') {
          this.scene.setCameraPreset('broadcast');
        } else if (cam === 'top') {
          this.scene.setCameraPreset('top');
        } else if (cam === 'player') {
          this.snapCameraToRole();
        }
      });
    });

    // Replay navigation
    this.el.btnNavStart.addEventListener('click', () => this.setReplayPly(0));
    this.el.btnNavPrev.addEventListener('click', () => {
      const total = this.getActiveGameState()?.history.length ?? 0;
      const cur = this.replayPly ?? total;
      this.setReplayPly(Math.max(0, cur - 1));
    });
    this.el.btnNavNext.addEventListener('click', () => {
      const total = this.getActiveGameState()?.history.length ?? 0;
      if (this.replayPly === null) return;
      const next = this.replayPly + 1;
      this.setReplayPly(next >= total ? null : next);
    });
    this.el.btnNavEnd.addEventListener('click', () => this.setReplayPly(null));
    this.el.btnBackLive.addEventListener('click', () => this.setReplayPly(null));

    // Global keyboard shortcuts (Move confirm Enter/Esc, Modals Esc, Replay Left/Right)
    window.addEventListener('keydown', (e) => {
      const activeTag = document.activeElement?.tagName;
      const typingInField =
        activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';

      if (e.key === 'Escape') {
        if (!this.el.resultModal.classList.contains('hidden')) {
          this.hideResultModal();
          return;
        }
        if (!this.el.settingsModal.classList.contains('hidden')) {
          this.el.settingsModal.classList.add('hidden');
          return;
        }
        if (!this.el.studyModal.classList.contains('hidden')) {
          this.el.studyModal.classList.add('hidden');
          return;
        }
        if (!this.el.archiveModal.classList.contains('hidden')) {
          this.el.archiveModal.classList.add('hidden');
          return;
        }
        if (!this.el.modelsModal.classList.contains('hidden')) {
          this.el.modelsModal.classList.add('hidden');
          return;
        }
        if (!this.el.promoModal.classList.contains('hidden')) {
          this.hidePromotionModal();
          return;
        }
        if (this.pendingConfirmMove) {
          this.clearPendingConfirmMove(true);
          return;
        }
        if (this.mode !== 'lobby') {
          if (this.premoveQueue.length > 0) {
            this.cancelPremove(true);
          } else {
            this.clearPremoveAutoTimer();
            this.clearSelection();
          }
        }
        return;
      }

      if (typingInField) return;

      if (e.key === 'Enter' && this.pendingConfirmMove) {
        e.preventDefault();
        this.confirmPendingMove();
        return;
      }

      if (this.mode === 'lobby' || this.mode === 'puzzle') return;
      if (e.key === 'ArrowLeft') this.el.btnNavPrev.click();
      else if (e.key === 'ArrowRight') this.el.btnNavNext.click();
    });

    // FEN & PGN export
    this.el.btnCopyFen.addEventListener('click', () => {
      const fen = this.getDisplayedFen();
      if (!fen) return;
      navigator.clipboard?.writeText(fen).catch(() => {});
      this.toast('FEN copied to clipboard!');
    });
    this.el.btnCopyPgn.addEventListener('click', () => {
      const pgn = this.buildCurrentPgn();
      if (!pgn) return;
      navigator.clipboard?.writeText(pgn).catch(() => {});
      this.toast('FIDE PGN copied to clipboard!');
    });
    this.el.btnDownloadPgn.addEventListener('click', () => {
      const pgn = this.buildCurrentPgn();
      if (!pgn) return;
      const slug =
        this.mode === 'online'
          ? this.room?.code ?? 'online'
          : this.mode === 'ai'
            ? `vs-${getAiProfile(this.aiDifficulty).name.toLowerCase()}`
            : this.mode === 'analysis'
              ? 'study'
              : 'local';
      this.downloadPgnFile(pgn, `chess-${slug}.pgn`);
    });

    // Player FIDE action buttons
    this.el.btnTakeback.addEventListener('click', () => this.handleTakebackClick());

    this.el.btnOfferDraw.addEventListener('click', () => {
      if (this.mode === 'online') {
        this.client.send({ type: 'offer_draw' });
      } else if (this.mode === 'ai') {
        this.handleAiDrawOffer();
      } else if (this.localGame && !this.localGame.isGameOver()) {
        this.localGame.offerDraw(this.localGame.getTurn());
        this.localGame.acceptDraw(this.localGame.getTurn() === 'w' ? 'b' : 'w');
        this.sound.play('gameOver');
        this.renderLocalGame(null);
        this.maybeFinalizeMatchUi(true);
      }
    });

    this.el.btnClaim3Fold.addEventListener('click', () => this.triggerDrawClaim('threefold'));
    this.el.btnClaim50.addEventListener('click', () => this.triggerDrawClaim('fifty_move'));

    this.el.btnAbort.addEventListener('click', () => {
      if (this.mode === 'online' && this.room?.canAbort) {
        this.clearPendingConfirmMove(false);
        this.client.send({ type: 'abort_game' });
      }
    });

    this.el.btnResign.addEventListener('click', () => {
      if (!this.resignConfirmArmed) {
        this.resignConfirmArmed = true;
        this.el.btnResign.textContent = 'Confirm Resign?';
        this.resignConfirmTimer = window.setTimeout(() => this.resetResignButton(), 3500);
        return;
      }
      this.resetResignButton();
      this.clearPendingConfirmMove(false);
      if (this.mode === 'online') {
        this.client.send({ type: 'resign' });
      } else if (this.mode === 'ai') {
        this.handleAiResign();
      } else if (this.localGame && !this.localGame.isGameOver()) {
        this.localGame.resign(this.localGame.getTurn());
        this.sound.play('gameOver');
        this.renderLocalGame(null);
        this.maybeFinalizeMatchUi(true);
      }
    });

    this.el.btnRematch.addEventListener('click', () => {
      this.hideResultModal();
      if (this.mode === 'online') {
        this.client.send({ type: 'request_rematch' });
      } else if (this.mode === 'ai') {
        this.startAiGame({
          difficulty: this.aiDifficulty,
          humanColor: oppositeColor(this.aiHumanColor),
          timeControl: this.aiTimeControl,
          variant: this.aiVariant,
          customFen: this.aiCustomInitialFen ?? undefined,
          isRematch: true,
        });
      } else if (this.mode === 'local') {
        this.startLocalGame({ variant: this.localVariant });
      }
    });

    this.el.btnTakeSeat.addEventListener('click', () => {
      if (this.mode === 'online') {
        this.client.send({ type: 'take_open_seat' });
      }
    });

    // Chat & Spectator tabs
    document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.dataset.tab}`)?.classList.add('active');
      });
    });

    this.el.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.el.chatInput.value.trim();
      if (!text) return;
      this.el.chatInput.value = '';
      if (this.mode === 'online') {
        this.client.send({ type: 'chat', text });
      }
    });

    // Promotion modal buttons
    document.querySelectorAll<HTMLButtonElement>('[data-promo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const promo = btn.dataset.promo as PromotionPiece;
        if (this.pendingPromotion) {
          const { from, to, isPremove } = this.pendingPromotion;
          this.hidePromotionModal();
          if (isPremove) {
            if (this.canQueuePremove()) {
              this.queuePremove({ from, to, promotion: promo });
            } else {
              this.clearSelection();
            }
          } else {
            this.stageOrCommitMove(from, to, promo);
          }
        }
      });
    });
    this.el.btnCancelPromo.addEventListener('click', () => this.hidePromotionModal());

    // Custom 3D Models Drawer
    const openModels = () => {
      this.renderModelSlots();
      this.el.modelsModal.classList.remove('hidden');
    };
    this.el.btnModels.addEventListener('click', openModels);
    this.el.btnModelsMobile.addEventListener('click', openModels);
    this.el.btnCloseModels.addEventListener('click', () => {
      this.el.modelsModal.classList.add('hidden');
    });
    this.el.selectTintMode.addEventListener('change', () => {
      this.registry.setGlobalModelOptions(
        this.el.selectTintMode.value as TintMode,
        this.el.checkAutoNormalize.checked
      );
      this.scene.rebuildBoardAndPieces();
    });
    this.el.checkAutoNormalize.addEventListener('change', () => {
      this.registry.setGlobalModelOptions(
        this.el.selectTintMode.value as TintMode,
        this.el.checkAutoNormalize.checked
      );
    });
    this.el.btnResetModels.addEventListener('click', async () => {
      await this.registry.resetToDefaults();
      this.el.selectTintMode.value = 'recolor';
      this.el.checkAutoNormalize.checked = true;
      this.scene.rebuildBoardAndPieces();
      this.renderModelSlots();
      this.toast('Restored generic Blender Staunton 3D models.');
    });

    // Player Settings Modal
    const openSettings = () => {
      this.syncSettingsControls();
      this.el.settingsModal.classList.remove('hidden');
    };
    this.el.btnSettings.addEventListener('click', openSettings);
    this.el.btnSettingsMobile.addEventListener('click', openSettings);
    this.el.btnCloseSettings.addEventListener('click', () => {
      this.el.settingsModal.classList.add('hidden');
    });
    this.el.settingsModal.addEventListener('click', (e) => {
      if (e.target === this.el.settingsModal) {
        this.el.settingsModal.classList.add('hidden');
      }
    });
    this.el.settingAutoQueen.addEventListener('change', () => {
      this.updateUserSetting('autoQueen', this.el.settingAutoQueen.checked);
    });
    this.el.settingMoveConfirm.addEventListener('change', () => {
      this.updateUserSetting('moveConfirm', this.el.settingMoveConfirm.checked);
    });
    this.el.settingAnimSpeed.addEventListener('change', () => {
      this.updateUserSetting('animationSpeed', this.el.settingAnimSpeed.value as AnimationSpeed);
    });
    this.el.settingLowTime.addEventListener('change', () => {
      this.updateUserSetting('lowTimeWarning', this.el.settingLowTime.checked);
    });
    this.el.settingShowCoords.addEventListener('change', () => {
      this.updateUserSetting('showCoordinates', this.el.settingShowCoords.checked);
    });
    this.el.settingShowLegal.addEventListener('change', () => {
      this.updateUserSetting('showLegalMoves', this.el.settingShowLegal.checked);
    });
    this.el.settingBlindfold.addEventListener('change', () => {
      this.updateUserSetting('blindfold', this.el.settingBlindfold.checked);
    });

    // Study / Import FEN & PGN + Board Editor Modal
    this.el.btnCloseStudy.addEventListener('click', () => {
      this.el.studyModal.classList.add('hidden');
    });
    this.el.studyModal.addEventListener('click', (e) => {
      if (e.target === this.el.studyModal) {
        this.el.studyModal.classList.add('hidden');
      }
    });
    document.querySelectorAll<HTMLButtonElement>('[data-study-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setStudyModalTab(btn.dataset.studyTab === 'editor' ? 'editor' : 'import');
      });
    });
    this.el.btnStudySamplePgn.addEventListener('click', () => {
      this.el.studyImportInput.value = SAMPLE_OPERA_PGN;
      this.setStudyImportStatus('Loaded sample PGN (Morphy Opera Game).', false);
    });
    this.el.btnStudySampleFen.addEventListener('click', () => {
      this.el.studyImportInput.value = SAMPLE_LUCENA_FEN;
      this.setStudyImportStatus('Loaded sample Lucena endgame FEN.', false);
    });
    this.el.btnStudyClear.addEventListener('click', () => {
      this.el.studyImportInput.value = '';
      this.el.studyImportStatus.classList.add('hidden');
    });
    this.el.btnStudyLoadAnalysis.addEventListener('click', () => this.handleStudyImport('analysis'));
    this.el.btnStudyPlayAi.addEventListener('click', () => this.handleStudyImport('ai'));

    // Saved Game History Archive Modal
    this.el.btnCloseArchive.addEventListener('click', () => {
      this.resetClearArchiveButton();
      this.el.archiveModal.classList.add('hidden');
    });
    this.el.archiveModal.addEventListener('click', (e) => {
      if (e.target === this.el.archiveModal) {
        this.resetClearArchiveButton();
        this.el.archiveModal.classList.add('hidden');
      }
    });
    this.el.btnClearArchive.addEventListener('click', () => {
      if (!this.clearArchiveConfirmArmed) {
        this.clearArchiveConfirmArmed = true;
        this.el.btnClearArchive.textContent = 'Confirm Clear All?';
        this.clearArchiveConfirmTimer = window.setTimeout(() => this.resetClearArchiveButton(), 3500);
        return;
      }
      this.resetClearArchiveButton();
      clearSavedGames();
      this.updateLobbyToolBadges();
      this.renderArchiveList();
      this.toast('Cleared all saved games from history.');
    });

    // Checkmate / Result Summary Modal
    this.el.btnCloseResult.addEventListener('click', () => this.hideResultModal());
    this.el.btnResultViewBoard.addEventListener('click', () => this.hideResultModal());
    this.el.resultModal.addEventListener('click', (e) => {
      if (e.target === this.el.resultModal) {
        this.hideResultModal();
      }
    });
    this.el.btnResultAnalyze.addEventListener('click', () => {
      this.hideResultModal();
      if (this.hudCollapsed) {
        this.setHudCollapsed(false);
      }
      this.startGameReview();
    });
    this.el.btnResultRematch.addEventListener('click', () => {
      this.hideResultModal();
      this.el.btnRematch.click();
    });
    this.el.btnResultCopyPgn.addEventListener('click', () => this.el.btnCopyPgn.click());
    this.el.btnResultExportPgn.addEventListener('click', () => this.el.btnDownloadPgn.click());

    // 3D Tactics Puzzles controls
    this.el.selectPuzzleTheme.addEventListener('change', () => {
      this.puzzleTheme = this.el.selectPuzzleTheme.value as PuzzleTheme | 'all';
      if (this.mode === 'puzzle') {
        this.loadNextPuzzle(this.currentPuzzle?.id);
      }
    });
    this.el.btnPuzzleHint.addEventListener('click', () => this.handlePuzzleHint());
    this.el.btnPuzzleSolution.addEventListener('click', () => this.handlePuzzleSolution());
    this.el.btnPuzzleRetry.addEventListener('click', () => {
      if (this.currentPuzzle) {
        this.loadPuzzle(this.currentPuzzle, true);
      }
    });
    this.el.btnPuzzleNext.addEventListener('click', () => {
      this.loadNextPuzzle(this.currentPuzzle?.id);
    });
    this.el.btnPuzzleAnalyze.addEventListener('click', () => this.handlePuzzleAnalyzePosition());
  }

  private renderModelSlots(): void {
    const summaries = this.registry.getSlotSummaries();
    this.el.modelSlotList.innerHTML = '';

    for (const item of summaries) {
      const card = document.createElement('div');
      card.className = 'model-slot';
      const badge = item.isCustomOverride
        ? '<span class="badge badge-gold">Custom</span>'
        : '<span class="badge badge-muted">Default</span>';

      card.innerHTML = `
        <div class="model-slot-top">
          <span>${escapeHtml(item.label)}</span>
          ${badge}
        </div>
        <div class="model-slot-src" title="${escapeHtml(item.sourceLabel)}">${escapeHtml(item.sourceLabel)}</div>
        <div class="model-slot-actions">
          <label class="btn btn-xs btn-ghost file-btn file-btn-primary">
            ${item.slot === 'board' ? 'Load Board .glb' : 'Both (.glb)'}
            <input type="file" accept=".glb,.gltf" data-slot="${item.slot}" data-side="shared" />
          </label>
          ${
            item.slot !== 'board'
              ? `<label class="btn btn-xs btn-ghost file-btn">
                  White
                  <input type="file" accept=".glb,.gltf" data-slot="${item.slot}" data-side="w" />
                </label>
                <label class="btn btn-xs btn-ghost file-btn">
                  Black
                  <input type="file" accept=".glb,.gltf" data-slot="${item.slot}" data-side="b" />
                </label>`
              : ''
          }
        </div>
      `;

      card.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach((inp) => {
        inp.addEventListener('change', async () => {
          const file = inp.files?.[0];
          if (!file) return;
          try {
            await this.registry.overrideSlotFromFile(
              inp.dataset.slot as PieceType | 'board',
              file,
              {
                side: (inp.dataset.side as 'shared' | Color) ?? 'shared',
                tintMode: this.el.selectTintMode.value as TintMode,
                autoNormalize: this.el.checkAutoNormalize.checked,
              }
            );
            this.scene.rebuildBoardAndPieces();
            this.renderModelSlots();
            this.toast(`Loaded custom 3D model "${file.name}" into ${item.label} slot!`);
          } catch (err) {
            this.toast(`Failed to load GLB: ${err instanceof Error ? err.message : 'invalid file'}`, true);
          }
        });
      });

      this.el.modelSlotList.appendChild(card);
    }
  }

  private safeSyncRoomUrlParam(roomCode: string | null): void {
    if (isStandaloneBrowserBuild()) return;
    try {
      const url = new URL(window.location.href);
      if (roomCode) {
        if (url.searchParams.get('room') !== roomCode) {
          url.searchParams.set('room', roomCode);
          window.history.replaceState({}, '', url.toString());
        }
      } else if (url.searchParams.has('room')) {
        url.searchParams.delete('room');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // Ignore history/URL errors in sandboxed iframes or local file contexts
    }
  }

  private updateConnectionBadge(state: 'connecting' | 'connected' | 'offline'): void {
    const standalone = isStandaloneBrowserBuild();
    this.el.connStatus.className = `connection-pill ${state}`;
    this.el.connLabel.textContent =
      state === 'connected'
        ? 'Server Online'
        : state === 'connecting'
          ? 'Connecting...'
          : standalone
            ? 'Standalone Mode'
            : 'Reconnecting...';

    if (standalone && state === 'offline') {
      this.el.checkAiOnline.checked = false;
      const aiOnlineWrap = this.el.checkAiOnline.closest('.ai-online-toggle');
      if (aiOnlineWrap) aiOnlineWrap.classList.add('hidden');
      this.el.lobbyList.innerHTML =
        '<div class="empty-state">Static browser mode — Play vs AI, Local Pass &amp; Play, 48 Tactics Puzzles, Study/Editor, Chess960, History &amp; 3D Models all work immediately. Live online rooms require a multiplayer server.</div>';
    }
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'welcome':
        this.renderLobbyList(msg.lobbies);
        if (this.pendingRoomJoinFromUrl) {
          const code = this.pendingRoomJoinFromUrl;
          this.pendingRoomJoinFromUrl = null;
          this.client.send({ type: 'join_lobby', code });
        }
        break;
      case 'lobby_list':
        this.renderLobbyList(msg.lobbies);
        break;
      case 'room_state':
        this.applyOnlineRoomSnapshot(msg.room);
        break;
      case 'left_lobby':
        this.renderLobbyList(msg.lobbies);
        this.returnToLobby();
        break;
      case 'chat_message':
        this.appendChatMessage(msg.message);
        break;
      case 'error':
        this.toast(msg.message, true);
        break;
    }
  }

  private renderLobbyList(lobbies: LobbySummary[]): void {
    if (lobbies.length === 0) {
      this.el.lobbyList.innerHTML =
        '<div class="empty-state">No open lobbies yet. Create one to start playing!</div>';
      return;
    }

    this.el.lobbyList.innerHTML = '';
    for (const lobby of lobbies) {
      const row = document.createElement('div');
      row.className = 'lobby-row';
      const isJoinablePlayer = lobby.status === 'waiting' && lobby.playerCount < 2;
      const actionLabel = isJoinablePlayer ? 'Join & Play' : 'Watch Live';
      const actionCls = isJoinablePlayer ? 'btn btn-sm btn-gold' : 'btn btn-sm btn-ghost';
      const aiBadge = lobby.hasAi ? '<span class="badge badge-ai">🤖 AI</span>' : '';
      const variantBadge =
        lobby.variant === 'chess960'
          ? `<span class="badge badge-gold">${lobby.chess960Index !== undefined ? `960 #${lobby.chess960Index}` : '960'}</span>`
          : '';
      const statusBadge =
        lobby.status === 'waiting'
          ? '<span class="badge badge-gold">Open Seat (1/2)</span>'
          : lobby.status === 'playing'
            ? `<span class="badge badge-spec">Live · 👁 ${lobby.spectatorCount}</span>`
            : `<span class="badge badge-muted">Finished · 👁 ${lobby.spectatorCount}</span>`;

      const vsLine =
        lobby.whiteName && lobby.blackName
          ? `${lobby.whiteName} vs ${lobby.blackName}`
          : `${lobby.whiteName ?? lobby.blackName ?? 'Host'} — waiting for challenger`;

      row.innerHTML = `
        <div class="lobby-row-info">
          <div class="lobby-row-title">
            <span>${escapeHtml(lobby.name)}</span>
            ${aiBadge}
            ${variantBadge}
            <span class="lobby-row-code">#${lobby.code}</span>
          </div>
          <div class="lobby-row-meta">
            ${escapeHtml(vsLine)} · ${escapeHtml(lobby.timeControl.label)} · ${statusBadge}
          </div>
        </div>
        <button class="${actionCls}">${actionLabel}</button>
      `;

      row.querySelector('button')!.addEventListener('click', () => {
        this.client.setDisplayName(this.el.inputPlayerName.value);
        this.client.send({ type: 'join_lobby', code: lobby.code });
      });

      this.el.lobbyList.appendChild(row);
    }
  }

  private applyOnlineRoomSnapshot(room: RoomSnapshot): void {
    const enteringNewRoom = this.mode !== 'online' || this.room?.code !== room.code;
    const prevFen = this.room?.game.fen ?? null;
    const prevRole = this.room?.yourRole;
    const prevPly = this.lastKnownPly;
    const prevStatus = this.lastStatus;

    // Ensure no AI, puzzle, or study sessions linger when entering/updating online mode
    this.stopAiMatchPending();
    this.clearPuzzleTimers();
    this.aiGame = null;
    this.aiClocks.running = false;
    this.aiLastScoreCp = null;
    this.analysisGame = null;
    this.analysisMeta = null;
    this.currentPuzzle = null;
    this.puzzleGame = null;
    document.body.classList.remove('puzzle-mode');
    this.el.puzzlePanel.classList.add('hidden');

    this.mode = 'online';
    this.room = room;
    this.localGame = null;
    this.client.setActiveRoomCode(room.code);
    this.lastKnownPly = room.game.history.length;
    this.lastStatus = room.status;

    const gameOver = this.isStateGameOver(room.game);
    const historyShrank = !enteringNewRoom && room.game.history.length < prevPly;
    const rematchStarted = !enteringNewRoom && prevStatus === 'finished' && room.status === 'playing';

    if (enteringNewRoom || historyShrank || rematchStarted) {
      this.currentMatchSavedGameId = null;
      this.resultModalShownKey = null;
      this.hideResultModal();
      this.resetLowTimeTracker();
    }

    if (enteringNewRoom || room.game.fen !== prevFen || room.status !== 'playing' || gameOver || historyShrank) {
      this.clearPendingConfirmMove(false);
    }

    if (
      enteringNewRoom ||
      historyShrank ||
      rematchStarted ||
      room.game.fen !== this.lastOnlinePremoveSentFen
    ) {
      this.lastOnlinePremoveSentFen = null;
    }

    // Clear annotations & cached analysis on new room, rematch, takeback, or stale review
    if (enteringNewRoom || historyShrank || rematchStarted) {
      this.scene.clearAnnotations();
      this.resetAnalysisState();
    } else if (this.reviewSummary && room.game.history.length !== this.reviewForHistoryLen) {
      this.clearGameReview();
    }

    // Reset queued premoves when entering new room, switching role, rematching, takeback, or finishing game
    const shouldClearPremove =
      enteringNewRoom ||
      prevRole !== room.yourRole ||
      room.status !== 'playing' ||
      gameOver ||
      historyShrank;
    if (shouldClearPremove) {
      this.cancelPremove(false);
    }

    if (this.replayPly !== null && this.replayPly > room.game.history.length) {
      this.replayPly = null;
      this.el.replayBanner.classList.add('hidden');
    }

    if (
      this.pendingPromotion?.isPremove &&
      (room.game.turn === room.yourRole || gameOver || room.status !== 'playing')
    ) {
      this.hidePromotionModal();
    }

    // Update URL shareable query param cleanly without reloading
    this.safeSyncRoomUrlParam(room.code);

    // Show game UI
    document.body.classList.add('in-game');
    this.el.lobbyOverlay.classList.add('hidden');
    this.el.gameHud.classList.remove('hidden');
    this.el.cameraBar.classList.remove('hidden');
    this.el.roomPillWrap.classList.remove('hidden');
    this.el.btnLeaveRoom.classList.remove('hidden');
    this.el.btnToggleHud.classList.remove('hidden');
    if (enteringNewRoom) {
      // Auto-collapse side panel on narrower / mobile screens (< 980px) so the board is 100% unobstructed
      const isCompactScreen = window.innerWidth <= 980;
      this.setHudCollapsed(isCompactScreen);
      // Auto-lock camera orbit on touch phones so finger taps never accidentally spin the board
      const isTouch = window.matchMedia?.('(pointer: coarse)').matches;
      if (isTouch && room.yourRole !== 'spectator') {
        this.scene.setCameraLocked(true);
        this.el.btnLockCam.textContent = '🔒 Locked';
        this.el.btnLockCam.classList.add('btn-locked');
      }
    }
    this.scene.setAmbientOrbit(false);

    if (enteringNewRoom || prevRole !== room.yourRole) {
      this.replayPly = null;
      this.el.replayBanner.classList.add('hidden');
      this.snapCameraToRole();
      if (enteringNewRoom && room.yourRole === 'spectator') {
        this.toast('Both seats are filled — you joined live as a Spectator!');
      }
    }

    if ((prevStatus === 'waiting' && room.status === 'playing') || rematchStarted) {
      this.sound.play('gameStart');
      this.snapCameraToRole();
    }

    // Sound cue for new moves, abort, or game over
    const isNewMove = !enteringNewRoom && room.game.history.length === prevPly + 1 && room.lastMove;
    if (isNewMove && room.lastMove) {
      this.playSoundForMove(room.lastMove);
    }
    const justFinished = !enteringNewRoom && prevStatus === 'playing' && room.status === 'finished';
    if (justFinished) {
      if (room.game.termination === 'aborted') {
        this.sound.play('abort');
      } else {
        this.sound.play('gameOver');
      }
    }

    // Sync 3D board (unless user is actively scrubbing past moves)
    if (this.replayPly === null) {
      const temp = new FideChessGame(room.game.fen, {
        variant: room.variant,
        chess960Index: room.chess960Index,
      });
      this.scene.syncBoard(temp.getBoard(), isNewMove ? room.lastMove : null);
    }

    if (enteringNewRoom || room.game.fen !== prevFen || room.status !== 'playing' || gameOver) {
      this.selectedSquare = null;
      this.selectedLegalMoves = [];
      this.selectedPremoveTargets = [];
    }

    this.renderRoomHud();
    this.renderChatHistory(room.chat);
    this.updatePremovePill();
    this.syncSceneCapturedPieces(room.game);
    this.syncGameOverEffect();
    this.refreshHighlights();
    this.requestLiveEvaluation();

    if (room.status === 'finished') {
      this.maybeFinalizeMatchUi(justFinished);
    }

    // Auto-execute head of queued premove chain immediately when it becomes our turn in live play
    if (
      this.premoveQueue.length > 0 &&
      this.replayPly === null &&
      room.status === 'playing' &&
      !gameOver &&
      (room.yourRole === 'w' || room.yourRole === 'b') &&
      room.game.turn === room.yourRole &&
      room.game.fen !== this.lastOnlinePremoveSentFen
    ) {
      this.tryExecuteQueuedPremove('online', room.game.fen);
    }
  }

  private getHumanDisplayName(): string {
    const typed = this.el.inputPlayerName.value.trim();
    if (typed) return typed;
    return this.client.getDisplayName() || 'You';
  }

  private stopAiMatchPending(): void {
    this.aiSessionToken++;
    this.aiThinking = false;
    this.aiController.cancelPending();
    this.clearPremoveAutoTimer();
  }

  private startAiGame(opts?: {
    difficulty?: AiDifficulty;
    humanColor?: Color;
    timeControl?: TimeControl;
    variant?: ChessVariant;
    customFen?: string;
    isRematch?: boolean;
  }): void {
    this.client.setDisplayName(this.el.inputPlayerName.value);
    this.stopAiMatchPending();
    this.clearPuzzleTimers();
    this.cancelPremove(false);
    this.clearPendingConfirmMove(false);
    this.resetAnalysisState();
    this.scene.clearAnnotations();
    this.resetResignButton();
    this.hidePromotionModal();
    this.hideResultModal();
    this.resetLowTimeTracker();
    this.currentMatchSavedGameId = null;
    this.resultModalShownKey = null;

    document.body.classList.remove('puzzle-mode');
    this.el.puzzlePanel.classList.add('hidden');
    this.analysisGame = null;
    this.analysisMeta = null;
    this.currentPuzzle = null;
    this.puzzleGame = null;

    const difficulty = opts?.difficulty ?? (this.el.selectAiDifficulty.value as AiDifficulty);
    const tc = opts?.timeControl ?? getTimeControlById(this.el.selectTimeControl.value);
    const requestedVariant = opts?.variant ?? (this.el.selectVariant.value as ChessVariant);

    if (opts?.customFen) {
      this.aiGame = new FideChessGame(opts.customFen, { variant: requestedVariant });
      this.aiCustomInitialFen = this.aiGame.toFen();
    } else if (requestedVariant === 'chess960') {
      this.aiGame = FideChessGame.createChess960();
      this.aiCustomInitialFen = null;
    } else {
      this.aiGame = new FideChessGame();
      this.aiCustomInitialFen = null;
    }

    this.aiVariant = this.aiGame.getVariant();
    const pref = this.el.selectColor.value as 'random' | Color;
    const humanColor: Color =
      opts?.humanColor ?? (pref === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : pref);

    this.mode = 'ai';
    this.room = null;
    this.localGame = null;
    this.client.setActiveRoomCode(null);

    this.aiDifficulty = difficulty;
    this.aiHumanColor = humanColor;
    this.aiTimeControl = tc;
    this.aiLastScoreCp = null;
    this.aiThinking = false;
    this.replayPly = null;
    this.lastKnownPly = 0;

    const clocksEnabled = tc.initialMs > 0;
    this.aiClocks = {
      enabled: clocksEnabled,
      whiteMs: tc.initialMs,
      blackMs: tc.initialMs,
      incrementMs: tc.incrementMs,
      running: clocksEnabled,
      lastTickMs: Date.now(),
    };

    const bot = getAiProfile(difficulty);
    const sideLabel = humanColor === 'w' ? 'White' : 'Black';
    const variantTag =
      this.aiVariant === 'chess960'
        ? ` · Chess960${this.aiGame.getChess960Index() !== undefined ? ` #${this.aiGame.getChess960Index()}` : ''}`
        : '';
    this.aiChatLog = [];
    this.pushAiSystemChat(
      opts?.customFen
        ? `Practice from custom position: ${this.getHumanDisplayName()} (${sideLabel}) vs ${bot.name} (${bot.label} ${bot.eloLabel})${variantTag}.`
        : opts?.isRematch
          ? `Rematch started (sides swapped)! You are playing ${sideLabel} vs ${bot.name} (${bot.label} ${bot.eloLabel}) · ${tc.label}${variantTag}.`
          : `Match started: ${this.getHumanDisplayName()} (${sideLabel}) vs ${bot.name} (${bot.label} ${bot.eloLabel}) · ${tc.label}${variantTag}.`
    );

    this.safeSyncRoomUrlParam(null);

    document.body.classList.add('in-game');
    this.el.lobbyOverlay.classList.add('hidden');
    this.el.gameHud.classList.remove('hidden');
    this.el.cameraBar.classList.remove('hidden');
    this.el.roomPillWrap.classList.remove('hidden');
    this.el.btnLeaveRoom.classList.remove('hidden');
    this.el.btnToggleHud.classList.remove('hidden');
    this.el.replayBanner.classList.add('hidden');

    if (!opts?.isRematch) {
      this.setHudCollapsed(window.innerWidth <= 980);
      const isTouch = window.matchMedia?.('(pointer: coarse)').matches;
      if (isTouch) {
        this.scene.setCameraLocked(true);
        this.el.btnLockCam.textContent = '🔒 Locked';
        this.el.btnLockCam.classList.add('btn-locked');
      }
    }

    this.scene.setAmbientOrbit(false);
    this.snapCameraToRole();
    this.sound.play('gameStart');

    this.renderAiGame(null, true);

    // If AI plays the side to move, kick off its opening move immediately
    if (!this.aiGame.isGameOver() && this.aiGame.getTurn() !== this.aiHumanColor) {
      this.triggerAiTurn();
    }
  }

  private renderAiGame(animatedMove: MoveRecord | null, syncScene = true): void {
    if (!this.aiGame) return;
    const state = this.aiGame.serialize();
    const bot = getAiProfile(this.aiDifficulty);
    const aiColor = oppositeColor(this.aiHumanColor);
    const humanName = this.getHumanDisplayName();

    if (syncScene && this.replayPly === null) {
      this.scene.syncBoard(this.aiGame.getBoard(), animatedMove);
    }

    // Top bar badges & labels
    if (this.aiHumanColor === 'w') {
      this.el.roleBadge.className = 'badge badge-white';
      this.el.roleBadge.textContent = 'Playing White';
    } else {
      this.el.roleBadge.className = 'badge badge-black';
      this.el.roleBadge.textContent = 'Playing Black';
    }
    this.updateVariantBadge(state.variant, state.chess960Index);
    this.el.btnCamPlayer.textContent = 'My Side';
    this.el.roomNameLabel.textContent = `vs ${bot.name} (${bot.eloLabel})`;
    this.el.btnCopyInvite.classList.add('hidden');
    this.el.spectatorCountPill.classList.add('hidden');

    const aiMs = aiColor === 'w' ? this.aiClocks.whiteMs : this.aiClocks.blackMs;
    const humanMs = this.aiHumanColor === 'w' ? this.aiClocks.whiteMs : this.aiClocks.blackMs;

    this.renderPlayerCards(
      {
        name: `${bot.name} (${bot.label} ${bot.eloLabel})`,
        compactName: `${bot.name} (${bot.eloLabel})`,
        color: aiColor,
        connected: true,
        clockMs: aiMs,
        clockEnabled: this.aiClocks.enabled,
      },
      {
        name: humanName,
        compactName: humanName,
        color: this.aiHumanColor,
        connected: true,
        clockMs: humanMs,
        clockEnabled: this.aiClocks.enabled,
      },
      state
    );

    this.renderStatusAndFideAlerts(
      state,
      this.isStateGameOver(state) ? 'finished' : 'playing',
      this.aiHumanColor,
      [],
      null
    );
    this.el.waitingAiCta.classList.add('hidden');
    this.el.spectatorCta.classList.add('hidden');
    this.updateOpeningBanner(state);
    this.renderMoveList(state.history);
    this.syncAnalyzeButton(state);
    this.renderReviewPanel(state);
    this.syncEvalBarVisibility();
    if (this.replayPly !== null) {
      this.el.replayPlyLabel.textContent = `${this.replayPly} / ${state.history.length}`;
    }
    this.el.specTabCount.textContent = '0';
    this.el.spectatorList.innerHTML = '<li>Single-player match vs AI</li>';
    this.renderChatHistory(this.aiChatLog);
    this.el.chatInput.disabled = true;
    this.el.chatInput.placeholder = `Match log vs ${bot.name}`;
    this.updatePremovePill();
    this.syncSceneCapturedPieces(state);
    this.syncGameOverEffect();
    this.refreshHighlights();
    this.requestLiveEvaluation();
  }

  private pushAiSystemChat(text: string): void {
    const msg: ChatMessage = {
      id: `ai-sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderName: 'Arbiter',
      role: 'system',
      text,
      timestamp: Date.now(),
    };
    this.aiChatLog.push(msg);
    if (this.aiChatLog.length > 80) this.aiChatLog.shift();
  }

  /**
   * Advances the active AI match clock and enforces FIDE Art. 6.9 flag-fall if time reaches 0.
   * Returns true if the game just terminated due to timeout.
   */
  private syncAiClock(): boolean {
    if (
      this.mode !== 'ai' ||
      !this.aiGame ||
      !this.aiClocks.enabled ||
      !this.aiClocks.running ||
      this.aiGame.isGameOver()
    ) {
      return false;
    }

    const now = Date.now();
    const elapsed = Math.max(0, now - this.aiClocks.lastTickMs);
    this.aiClocks.lastTickMs = now;

    const active = this.aiGame.getTurn();
    if (active === 'w') {
      this.aiClocks.whiteMs = Math.max(0, this.aiClocks.whiteMs - elapsed);
      if (this.aiClocks.whiteMs === 0) {
        this.handleAiFlagFall('w');
        return true;
      }
    } else {
      this.aiClocks.blackMs = Math.max(0, this.aiClocks.blackMs - elapsed);
      if (this.aiClocks.blackMs === 0) {
        this.handleAiFlagFall('b');
        return true;
      }
    }

    return false;
  }

  private handleAiFlagFall(flaggedColor: Color): void {
    if (!this.aiGame || this.aiGame.isGameOver()) return;
    this.aiClocks.running = false;
    this.stopAiMatchPending();
    this.cancelPremove(false);
    this.clearPendingConfirmMove(false);
    this.hidePromotionModal();
    this.aiGame.flagTimeout(flaggedColor);
    this.sound.play('gameOver');
    const state = this.aiGame.serialize();
    this.pushAiSystemChat(this.prettyTermination(state.termination, state.winner));
    this.renderAiGame(null, false);
    this.maybeFinalizeMatchUi(true);
  }

  private triggerAiTurn(): void {
    if (this.mode !== 'ai' || !this.aiGame || this.aiGame.isGameOver()) return;
    const aiColor = oppositeColor(this.aiHumanColor);
    if (this.aiGame.getTurn() !== aiColor) return;

    const token = ++this.aiSessionToken;
    const fen = this.aiGame.toFen();
    const difficulty = this.aiDifficulty;

    this.aiThinking = true;
    this.renderAiGame(null, false);

    // Keep AI responsive in severe bullet time trouble
    let maxTimeMs: number | undefined;
    if (this.aiClocks.enabled) {
      const aiRemainingMs = aiColor === 'w' ? this.aiClocks.whiteMs : this.aiClocks.blackMs;
      if (aiRemainingMs < 3_000) {
        maxTimeMs = Math.max(80, Math.floor(aiRemainingMs * 0.25));
      }
    }

    void this.aiController
      .requestMove(fen, difficulty, maxTimeMs !== undefined ? { maxTimeMs } : undefined)
      .then((result) => {
        if (token !== this.aiSessionToken) return;
        if (this.mode !== 'ai' || !this.aiGame || this.aiGame.isGameOver()) return;
        if (this.aiGame.getTurn() !== aiColor) return;

        this.aiThinking = false;

        // Check if AI flagged before completing its move
        if (this.syncAiClock()) {
          return;
        }

        if (!result) {
          this.renderAiGame(null, false);
          return;
        }

        this.aiLastScoreCp = result.scoreCp;

        if (this.pendingPromotion?.isPremove) {
          this.hidePromotionModal();
        }
        if (this.reviewSummary) {
          this.clearGameReview();
        }

        let rec: MoveRecord;
        try {
          rec = this.aiGame.makeMove(result.move);
        } catch {
          const fallback = this.aiGame.getLegalMoves()[0];
          if (!fallback) {
            this.renderAiGame(null, false);
            return;
          }
          rec = this.aiGame.makeMove({
            from: fallback.from,
            to: fallback.isCastling && fallback.castlingRookFrom ? fallback.castlingRookFrom : fallback.to,
            promotion: fallback.promotion,
          });
        }

        // Apply FIDE Fischer increment to AI after completing its move
        if (this.aiClocks.enabled) {
          if (aiColor === 'w') this.aiClocks.whiteMs += this.aiClocks.incrementMs;
          else this.aiClocks.blackMs += this.aiClocks.incrementMs;
          this.aiClocks.lastTickMs = Date.now();
        }

        this.playSoundForMove(rec);

        this.selectedSquare = null;
        this.selectedLegalMoves = [];
        this.selectedPremoveTargets = [];

        if (this.aiGame.isGameOver()) {
          this.aiClocks.running = false;
          this.stopAiMatchPending();
          this.cancelPremove(false);
          this.clearPendingConfirmMove(false);
          this.sound.play('gameOver');
          const endState = this.aiGame.serialize();
          this.pushAiSystemChat(this.prettyTermination(endState.termination, endState.winner));
          this.renderAiGame(rec, true);
          this.maybeFinalizeMatchUi(true);
          return;
        }

        this.renderAiGame(rec, true);

        // Auto-execute head of queued premove chain once the AI's move is visibly registered
        if (this.premoveQueue.length > 0 && this.replayPly === null) {
          this.tryExecuteQueuedPremove('ai', this.aiGame.toFen());
        }
      });
  }

  private handleAiDrawOffer(): void {
    if (this.mode !== 'ai' || !this.aiGame || this.aiGame.isGameOver()) return;
    if (this.syncAiClock()) return;

    const bot = getAiProfile(this.aiDifficulty);
    const aiColor = oppositeColor(this.aiHumanColor);

    if (this.shouldAiAcceptDraw(this.aiGame, aiColor)) {
      this.aiClocks.running = false;
      this.stopAiMatchPending();
      this.cancelPremove(false);
      this.clearPendingConfirmMove(false);
      this.hidePromotionModal();
      this.aiGame.offerDraw(this.aiHumanColor);
      this.aiGame.acceptDraw(aiColor);
      this.sound.play('gameOver');
      this.pushAiSystemChat(`${bot.name} accepted your draw offer (FIDE Art. 9.1).`);
      this.toast(`${bot.name} accepted your draw offer!`);
      this.renderAiGame(null, false);
      this.maybeFinalizeMatchUi(true);
    } else {
      this.pushAiSystemChat(`${bot.name} politely declined your draw offer.`);
      this.renderChatHistory(this.aiChatLog);
      this.toast(`${bot.name} declined your draw offer.`);
    }
  }

  private shouldAiAcceptDraw(game: FideChessGame, aiColor: Color): boolean {
    const state = game.serialize();

    // Accept if AI's last evaluation from its own perspective was <= -20 cp
    if (this.aiLastScoreCp !== null && this.aiLastScoreCp <= -20) {
      return true;
    }

    // Accept if threefold or 50-move draw is already claimable
    if (state.claimableDraws.threefoldCurrent || state.claimableDraws.fiftyMoveCurrent) {
      return true;
    }

    // Evaluate board material balance
    const board = game.getBoard();
    let aiPawns = 0;
    let humanPawns = 0;
    let aiNonPawn = 0;
    let humanNonPawn = 0;
    for (const piece of board) {
      if (!piece || piece.type === 'k') continue;
      if (piece.type === 'p') {
        if (piece.color === aiColor) aiPawns++;
        else humanPawns++;
      } else {
        const val = PIECE_VALUE[piece.type];
        if (piece.color === aiColor) aiNonPawn += val;
        else humanNonPawn += val;
      }
    }
    const aiTotal = aiPawns + aiNonPawn;
    const humanTotal = humanPawns + humanNonPawn;

    // Repeated position where AI is not clearly winning
    if (state.positionCount >= 2) {
      const aiNotWinning =
        this.aiLastScoreCp !== null ? this.aiLastScoreCp <= 30 : aiTotal <= humanTotal;
      if (aiNotWinning) return true;
    }

    // Clearly drawn pawnless endgames
    if (aiPawns === 0 && humanPawns === 0) {
      if (aiNonPawn <= 3 && humanNonPawn <= 3) return true;
      if (aiNonPawn === 5 && humanNonPawn === 5) return true;
      if (aiNonPawn <= humanNonPawn && aiNonPawn + humanNonPawn <= 8) return true;
    }

    // Stagnant 30+ move endgame where AI is not ahead
    if (state.halfmoveClock >= 60 && aiTotal <= humanTotal) {
      return true;
    }

    return false;
  }

  private handleAiResign(): void {
    if (this.mode !== 'ai' || !this.aiGame || this.aiGame.isGameOver()) return;
    if (this.syncAiClock()) return;

    const bot = getAiProfile(this.aiDifficulty);
    this.aiClocks.running = false;
    this.stopAiMatchPending();
    this.cancelPremove(false);
    this.clearPendingConfirmMove(false);
    this.hidePromotionModal();
    this.aiGame.resign(this.aiHumanColor);
    this.sound.play('gameOver');
    this.pushAiSystemChat(`${this.getHumanDisplayName()} resigned. ${bot.name} wins!`);
    this.renderAiGame(null, false);
    this.maybeFinalizeMatchUi(true);
  }

  private startLocalGame(opts?: { variant?: ChessVariant }): void {
    this.stopAiMatchPending();
    this.clearPuzzleTimers();
    this.cancelPremove(false);
    this.clearPendingConfirmMove(false);
    this.resetAnalysisState();
    this.scene.clearAnnotations();
    this.resetResignButton();
    this.hidePromotionModal();
    this.hideResultModal();
    this.resetLowTimeTracker();
    this.currentMatchSavedGameId = null;
    this.resultModalShownKey = null;

    document.body.classList.remove('puzzle-mode');
    this.el.puzzlePanel.classList.add('hidden');
    this.analysisGame = null;
    this.analysisMeta = null;
    this.currentPuzzle = null;
    this.puzzleGame = null;

    const variant = opts?.variant ?? (this.el.selectVariant.value as ChessVariant);
    this.mode = 'local';
    this.room = null;
    this.aiGame = null;
    this.aiClocks.running = false;
    this.localVariant = variant;
    this.localGame = variant === 'chess960' ? FideChessGame.createChess960() : new FideChessGame();
    this.replayPly = null;
    this.lastKnownPly = 0;

    document.body.classList.add('in-game');
    this.el.lobbyOverlay.classList.add('hidden');
    this.el.gameHud.classList.remove('hidden');
    this.el.cameraBar.classList.remove('hidden');
    this.el.roomPillWrap.classList.remove('hidden');
    this.el.btnLeaveRoom.classList.remove('hidden');
    this.el.btnToggleHud.classList.remove('hidden');
    this.el.replayBanner.classList.add('hidden');
    this.setHudCollapsed(window.innerWidth <= 980);
    this.scene.setAmbientOrbit(false);
    this.boardPerspective = 'w';
    this.syncEvalBarOrientation();
    this.scene.setCameraPreset('white');
    this.sound.play('gameStart');

    this.renderLocalGame(null);
  }

  private renderLocalGame(animatedMove: MoveRecord | null): void {
    if (!this.localGame) return;
    const state = this.localGame.serialize();

    if (this.replayPly === null) {
      this.scene.syncBoard(this.localGame.getBoard(), animatedMove);
    }

    // Top pill
    this.el.roleBadge.className = 'badge badge-gold';
    this.el.roleBadge.textContent = 'Local 2P FIDE';
    this.updateVariantBadge(state.variant, state.chess960Index);
    this.el.btnCamPlayer.textContent = 'My Side';
    this.el.roomNameLabel.textContent = 'Pass & Play Table';
    this.el.roomCodeLabel.textContent = 'LOCAL';
    this.el.btnCopyInvite.classList.add('hidden');
    this.el.spectatorCountPill.classList.add('hidden');

    this.renderPlayerCards(
      { name: 'Black (Local)', color: 'b', connected: true, clockMs: 0, clockEnabled: false },
      { name: 'White (Local)', color: 'w', connected: true, clockMs: 0, clockEnabled: false },
      state
    );
    this.renderStatusAndFideAlerts(
      state,
      this.isStateGameOver(state) ? 'finished' : 'playing',
      state.turn,
      [],
      null
    );
    this.el.waitingAiCta.classList.add('hidden');
    this.el.spectatorCta.classList.add('hidden');
    this.updateOpeningBanner(state);
    this.renderMoveList(state.history);
    this.syncAnalyzeButton(state);
    this.renderReviewPanel(state);
    this.syncEvalBarVisibility();
    this.el.specTabCount.textContent = '0';
    this.el.spectatorList.innerHTML = '<li>Local offline mode</li>';
    this.el.chatLog.innerHTML =
      state.variant === 'chess960'
        ? `<div class="chat-item role-system">Local Pass &amp; Play · Chess960${state.chess960Index !== undefined ? ` #${state.chess960Index}` : ''} — all FIDE rules active.</div>`
        : '<div class="chat-item role-system">Local Pass &amp; Play — all FIDE rules active.</div>';
    this.el.chatInput.disabled = true;
    this.el.chatInput.placeholder = 'Local Pass & Play mode';
    this.updatePremovePill();
    this.syncSceneCapturedPieces(state);
    this.syncGameOverEffect();
    this.refreshHighlights();
    this.requestLiveEvaluation();
  }

  private returnToLobby(): void {
    this.stopAiMatchPending();
    this.clearPuzzleTimers();
    this.cancelPremove(false);
    this.clearPendingConfirmMove(false);
    this.resetAnalysisState();
    this.scene.clearAnnotations();
    this.hideResultModal();
    this.resetLowTimeTracker();

    this.mode = 'lobby';
    this.room = null;
    this.localGame = null;
    this.aiGame = null;
    this.aiCustomInitialFen = null;
    this.aiClocks.running = false;
    this.aiLastScoreCp = null;
    this.aiChatLog = [];
    this.analysisGame = null;
    this.analysisMeta = null;
    this.currentPuzzle = null;
    this.puzzleGame = null;
    this.puzzleHintLevel = 0;
    this.puzzleHintSquare = null;
    this.puzzleHintArrow = null;
    this.currentMatchSavedGameId = null;
    this.resultModalShownKey = null;
    this.replayPly = null;
    this.selectedSquare = null;
    this.selectedLegalMoves = [];
    this.selectedPremoveTargets = [];
    this.boardPerspective = 'w';
    this.resetResignButton();
    this.hidePromotionModal();

    this.safeSyncRoomUrlParam(null);

    document.body.classList.remove('in-game', 'hud-collapsed', 'eval-bar-visible', 'puzzle-mode');
    this.hudCollapsed = false;
    this.el.lobbyOverlay.classList.remove('hidden');
    this.el.gameHud.classList.add('hidden');
    this.el.puzzlePanel.classList.add('hidden');
    this.el.cameraBar.classList.add('hidden');
    this.el.evalBarWrap.classList.add('hidden');
    this.el.confirmMoveBar.classList.add('hidden');
    this.el.compactTopBar.classList.add('hidden');
    this.el.compactBar.classList.add('hidden');
    this.el.hudBackdrop.classList.add('hidden');
    this.el.roomPillWrap.classList.add('hidden');
    this.el.variantBadge.classList.add('hidden');
    this.el.btnLeaveRoom.classList.add('hidden');
    this.el.btnToggleHud.classList.add('hidden');
    this.el.replayBanner.classList.add('hidden');
    this.el.premovePill.classList.add('hidden');
    this.el.premoveToggleWrap.classList.add('hidden');
    this.el.waitingAiCta.classList.add('hidden');
    this.el.takebackAlertBar.classList.add('hidden');
    this.el.openingBanner.classList.add('hidden');
    this.el.movesCtaRow.classList.add('hidden');
    this.el.btnAnalyzeGame.classList.add('hidden');
    this.el.btnPracticeHere.classList.add('hidden');
    this.el.btnAbort.classList.add('hidden');
    this.el.statusBanner.classList.remove('ai-thinking');
    this.el.compactStatus.classList.remove('ai-thinking');

    const fresh = new FideChessGame();
    this.scene.syncBoard(fresh.getBoard(), null);
    this.scene.setCapturedPieces([], []);
    this.scene.setGameOverEffect(null);
    this.scene.setHighlights({
      selectedSquare: null,
      legalMoves: [],
      lastMove: null,
      checkedKingSquare: null,
      premove: null,
      premoves: [],
      premoveTargets: [],
      pendingConfirm: null,
      bestMoveArrow: null,
    });
    this.scene.setAmbientOrbit(true);
    this.updateLobbyToolBadges();
    this.client.send({ type: 'list_lobbies' });
  }

  private setHudCollapsed(collapsed: boolean): void {
    this.hudCollapsed = collapsed;
    document.body.classList.toggle('hud-collapsed', collapsed);
    this.el.btnToggleHud.textContent = collapsed ? 'Show Panel' : 'Hide Panel';
    const showCompact = collapsed && this.mode !== 'lobby';
    this.el.compactTopBar.classList.toggle('hidden', !showCompact);
    this.el.compactBar.classList.toggle('hidden', !showCompact);
    const showBackdrop = !collapsed && this.mode !== 'lobby' && window.innerWidth <= 980;
    this.el.hudBackdrop.classList.toggle('hidden', !showBackdrop);
    // Re-fit camera smoothly after layout transition settles
    window.setTimeout(() => {
      if (this.mode !== 'lobby') this.snapCameraToRole();
    }, 240);
  }

  private snapCameraToRole(): void {
    if (this.mode === 'online' && this.room) {
      if (this.room.yourRole === 'w') {
        this.boardPerspective = 'w';
        this.scene.setCameraPreset('white');
      } else if (this.room.yourRole === 'b') {
        this.boardPerspective = 'b';
        this.scene.setCameraPreset('black');
      } else {
        this.boardPerspective = 'w';
        this.scene.setCameraPreset('broadcast');
      }
    } else if (this.mode === 'ai') {
      this.boardPerspective = this.aiHumanColor;
      this.scene.setCameraPreset(this.aiHumanColor === 'b' ? 'black' : 'white');
    } else if (this.mode === 'puzzle') {
      this.boardPerspective = this.puzzlePlayerColor;
      this.scene.setCameraPreset(this.puzzlePlayerColor === 'b' ? 'black' : 'white');
    } else {
      this.boardPerspective = 'w';
      this.scene.setCameraPreset('white');
    }
    this.syncEvalBarOrientation();
  }

  private isStateGameOver(state: SerializedGameState): boolean {
    return state.result !== '*' || state.termination !== null;
  }

  private updateVariantBadge(variant?: ChessVariant, chess960Index?: number): void {
    if (variant === 'chess960') {
      this.el.variantBadge.textContent =
        chess960Index !== undefined ? `960 #${chess960Index}` : '960';
      this.el.variantBadge.title =
        chess960Index !== undefined
          ? `Chess960 (Fischer Random Position #${chess960Index})`
          : 'Chess960 (Fischer Random)';
      this.el.variantBadge.classList.remove('hidden');
    } else {
      this.el.variantBadge.classList.add('hidden');
    }
  }

  private getActiveGameState(): SerializedGameState | null {
    if (this.mode === 'online' && this.room) return this.room.game;
    if (this.mode === 'ai' && this.aiGame) return this.aiGame.serialize();
    if (this.mode === 'local' && this.localGame) return this.localGame.serialize();
    if (this.mode === 'analysis' && this.analysisGame) return this.analysisGame.serialize();
    if (this.mode === 'puzzle' && this.puzzleGame) return this.puzzleGame.serialize();
    return null;
  }

  private getDisplayedFen(): string | null {
    const state = this.getActiveGameState();
    if (!state) return null;
    if (this.replayPly === null) return state.fen;
    if (this.replayPly === 0) return state.initialFen;
    return state.history[this.replayPly - 1]?.fenAfter ?? state.fen;
  }

  private getDisplayedCapturedPieces(state: SerializedGameState): {
    byWhite: PieceType[];
    byBlack: PieceType[];
  } {
    if (this.replayPly === null) {
      return {
        byWhite: state.capturedByWhite,
        byBlack: state.capturedByBlack,
      };
    }
    const byWhite: PieceType[] = [];
    const byBlack: PieceType[] = [];
    const limit = Math.max(0, Math.min(this.replayPly, state.history.length));
    for (let i = 0; i < limit; i++) {
      const mv = state.history[i];
      if (!mv.captured) continue;
      if (mv.color === 'w') byWhite.push(mv.captured);
      else byBlack.push(mv.captured);
    }
    return { byWhite, byBlack };
  }

  private syncSceneCapturedPieces(state: SerializedGameState | null): void {
    if (!state) {
      this.scene.setCapturedPieces([], []);
      return;
    }
    const { byWhite, byBlack } = this.getDisplayedCapturedPieces(state);
    this.scene.setCapturedPieces(byWhite, byBlack);
  }

  private syncGameOverEffect(): void {
    if (this.mode === 'lobby') {
      this.scene.setGameOverEffect(null);
      return;
    }

    if (this.mode === 'puzzle') {
      if (this.puzzlePhase === 'solved' && this.puzzleGame) {
        const state = this.puzzleGame.serialize();
        const board = this.puzzleGame.getBoard();
        const winnerKingSquare = findKingSquareOnBoard(board, this.puzzlePlayerColor);
        if (state.termination === 'checkmate') {
          const loserKingSquare = findKingSquareOnBoard(
            board,
            oppositeColor(this.puzzlePlayerColor)
          );
          this.scene.setGameOverEffect({
            type: 'checkmate',
            loserKingSquare,
            winnerKingSquare,
          });
        } else {
          this.scene.setGameOverEffect({
            type: 'victory',
            winnerKingSquare,
          });
        }
      } else {
        this.scene.setGameOverEffect(null);
      }
      return;
    }

    // Never show game-over FX while scrubbing past moves
    if (this.replayPly !== null) {
      this.scene.setGameOverEffect(null);
      return;
    }

    const state = this.getActiveGameState();
    if (!state) {
      this.scene.setGameOverEffect(null);
      return;
    }

    if (this.mode === 'online' && this.room?.status !== 'finished') {
      this.scene.setGameOverEffect(null);
      return;
    }

    const effectiveTermination =
      state.termination ??
      (this.mode === 'analysis' &&
      this.analysisMeta &&
      state.history.length === this.analysisMeta.sourceMoveCount
        ? this.analysisMeta.terminationOverride ?? null
        : null);
    const effectiveResult =
      state.result !== '*'
        ? state.result
        : this.mode === 'analysis' &&
            this.analysisMeta &&
            state.history.length === this.analysisMeta.sourceMoveCount
          ? this.analysisMeta.resultOverride ?? '*'
          : '*';

    if (effectiveTermination === 'aborted' || (effectiveResult === '*' && !effectiveTermination)) {
      this.scene.setGameOverEffect(null);
      return;
    }

    const temp = new FideChessGame(state.fen, {
      variant: state.variant,
      chess960Index: state.chess960Index,
    });
    const board = temp.getBoard();
    const winner: Color | null =
      state.winner ?? (effectiveResult === '1-0' ? 'w' : effectiveResult === '0-1' ? 'b' : null);

    let effect: GameOverEffect | null = null;
    if (effectiveTermination === 'checkmate' && winner) {
      effect = {
        type: 'checkmate',
        loserKingSquare: findKingSquareOnBoard(board, oppositeColor(winner)),
        winnerKingSquare: findKingSquareOnBoard(board, winner),
      };
    } else if (winner) {
      effect = {
        type: 'victory',
        winnerKingSquare: findKingSquareOnBoard(board, winner),
      };
    } else if (effectiveResult === '1/2-1/2') {
      effect = { type: 'draw' };
    }
    this.scene.setGameOverEffect(effect);
  }

  private getSeatedPlayerColor(): Color | null {
    if (this.mode === 'online' && this.room) {
      return this.room.yourRole === 'w' || this.room.yourRole === 'b' ? this.room.yourRole : null;
    }
    if (this.mode === 'ai') {
      return this.aiHumanColor;
    }
    return null;
  }

  private canInteractWithBoard(): boolean {
    if (this.mode === 'puzzle') {
      return (
        this.puzzlePhase === 'solving' &&
        Boolean(
          this.puzzleGame &&
            !this.puzzleGame.isGameOver() &&
            this.puzzleGame.getTurn() === this.puzzlePlayerColor
        )
      );
    }
    if (this.replayPly !== null) return false;
    const state = this.getActiveGameState();
    if (!state || this.isStateGameOver(state)) return false;
    if (this.mode === 'online') {
      if (!this.room || this.room.status !== 'playing') return false;
      return this.room.yourRole === state.turn;
    }
    if (this.mode === 'ai') {
      return !this.aiThinking && this.aiHumanColor === state.turn;
    }
    return this.mode === 'local' || this.mode === 'analysis';
  }

  private canQueuePremove(): boolean {
    if (!this.premovesEnabled) return false;
    if (this.replayPly !== null) return false;
    const yourColor = this.getSeatedPlayerColor();
    if (!yourColor) return false;
    const state = this.getActiveGameState();
    if (!state || this.isStateGameOver(state)) return false;
    if (this.mode === 'online' && (!this.room || this.room.status !== 'playing')) return false;
    return yourColor !== state.turn;
  }

  private shouldAutoQueen(): boolean {
    return this.settings.autoQueen && !this.modifierKeys.alt && !this.modifierKeys.shift;
  }

  private clearPendingConfirmMove(refresh = true): void {
    const had = this.pendingConfirmMove !== null;
    this.pendingConfirmMove = null;
    this.el.confirmMoveBar.classList.add('hidden');
    if (had && refresh) {
      this.refreshHighlights();
    }
  }

  private confirmPendingMove(): void {
    if (!this.pendingConfirmMove) return;
    const { from, to, promotion } = this.pendingConfirmMove;
    this.clearPendingConfirmMove(false);
    this.commitMove(from, to, promotion);
  }

  private stageOrCommitMove(
    from: string,
    to: string,
    promotion?: PromotionPiece,
    labelOverride?: string
  ): void {
    if (this.mode === 'puzzle') {
      this.submitPuzzleMove({ from, to, promotion });
      return;
    }
    if (
      this.settings.moveConfirm &&
      (this.mode === 'online' || this.mode === 'ai' || this.mode === 'local')
    ) {
      const label =
        labelOverride ?? `${from}→${to}${promotion ? `=${promotion.toUpperCase()}` : ''}`;
      this.selectedSquare = null;
      this.selectedLegalMoves = [];
      this.selectedPremoveTargets = [];
      this.pendingConfirmMove = { from, to, promotion, label };
      this.el.confirmMoveLabel.textContent = `Confirm ${label}`;
      this.el.confirmMoveBar.classList.remove('hidden');
      this.refreshHighlights();
      return;
    }
    this.commitMove(from, to, promotion);
  }

  private resolveInteractiveMoveMatch(
    legalMovesForPiece: LegalMove[],
    targetSquare: string
  ): { moveToSend: string; isPromotion: boolean; labelOverride?: string } | null {
    // 1. Chess960 king-onto-rook castling click/drop
    const castlingByRook = legalMovesForPiece.find(
      (m) => m.isCastling !== undefined && m.castlingRookFrom === targetSquare
    );
    if (castlingByRook) {
      return {
        moveToSend: targetSquare,
        isPromotion: false,
        labelOverride: castlingByRook.isCastling === 'K' ? 'O-O' : 'O-O-O',
      };
    }

    // 2. Standard target square matching (when 1-square king step & 960 castling share `to`, keep normal step)
    let matching = legalMovesForPiece.filter((m) => m.to === targetSquare);
    if (matching.length === 0) return null;
    if (matching.length > 1 && matching.some((m) => !m.isCastling)) {
      matching = matching.filter((m) => !m.isCastling);
    }

    const isPromotion = matching.some((m) => m.promotion !== undefined);
    const first = matching[0];
    return {
      moveToSend: targetSquare,
      isPromotion,
      labelOverride: first.isCastling ? (first.isCastling === 'K' ? 'O-O' : 'O-O-O') : undefined,
    };
  }

  private formatPremoveLabel(pm: QueuedPremove): string {
    return `${pm.from}→${pm.to}${pm.promotion ? `=${pm.promotion.toUpperCase()}` : ''}`;
  }

  private formatPremoveChain(queue: readonly QueuedPremove[]): string {
    const parts: string[] = [];
    for (let i = 0; i < queue.length; i++) {
      const pm = queue[i];
      const promo = pm.promotion ? `=${pm.promotion.toUpperCase()}` : '';
      if (i > 0 && queue[i - 1].to === pm.from) {
        parts.push(`→ ${pm.to}${promo}`);
      } else {
        parts.push(`${i > 0 ? ', ' : ''}${pm.from}→${pm.to}${promo}`);
      }
    }
    return parts.join(' ').replace(/\s+,/g, ',');
  }

  private updatePremovePill(): void {
    if (this.premoveQueue.length > 0 && this.mode !== 'lobby' && this.replayPly === null) {
      if (this.premoveQueue.length === 1) {
        this.el.premovePillLabel.textContent = `Premove: ${this.formatPremoveLabel(this.premoveQueue[0])}`;
      } else {
        const chain = escapeHtml(this.formatPremoveChain(this.premoveQueue));
        this.el.premovePillLabel.innerHTML = `Premoves (${this.premoveQueue.length})<span class="hide-xs">: ${chain}</span>`;
      }
      this.el.premovePill.classList.remove('hidden');
    } else {
      this.el.premovePill.classList.add('hidden');
    }
  }

  private clearPremoveAutoTimer(): void {
    if (this.premoveAutoExecTimer !== null) {
      window.clearTimeout(this.premoveAutoExecTimer);
      this.premoveAutoExecTimer = null;
    }
  }

  private queuePremove(pm: QueuedPremove): void {
    if (this.premoveQueue.length >= MAX_PREMOVE_QUEUE) {
      this.toast(`Maximum ${MAX_PREMOVE_QUEUE} premoves queued`);
      this.clearSelection();
      return;
    }
    this.premoveQueue = [...this.premoveQueue, pm];
    this.selectedSquare = null;
    this.selectedLegalMoves = [];
    this.selectedPremoveTargets = [];
    this.sound.play('premove');
    this.updatePremovePill();
    this.refreshCurrentStatusBanner();
    this.refreshHighlights();
  }

  private cancelPremove(playSound: boolean): void {
    this.clearPremoveAutoTimer();
    this.lastOnlinePremoveSentFen = null;
    const hadQueued = this.premoveQueue.length > 0;
    const hadSelection = this.selectedSquare !== null || this.selectedPremoveTargets.length > 0;
    const hadPromoPremove = Boolean(this.pendingPromotion?.isPremove);

    this.premoveQueue = [];
    this.selectedSquare = null;
    this.selectedLegalMoves = [];
    this.selectedPremoveTargets = [];

    if (hadPromoPremove) {
      this.hidePromotionModal();
    }

    this.updatePremovePill();

    if (hadQueued && playSound) {
      this.sound.play('premoveCancel');
    }
    if (hadQueued) {
      this.refreshCurrentStatusBanner();
    }
    if (hadQueued || hadSelection) {
      this.refreshHighlights();
    }
  }

  private tryExecuteQueuedPremove(sourceMode: 'online' | 'ai', fen: string): void {
    if (this.premoveQueue.length === 0) return;
    // Pop head immediately so the head premove can never double-fire; keep rest queued
    const { next, rest } = popNextPremove(this.premoveQueue);
    if (!next) return;

    const activeState = this.getActiveGameState();
    const probeGame = new FideChessGame(fen, {
      variant: activeState?.variant,
      chess960Index: activeState?.chess960Index,
    });
    const resolved = resolveQueuedPremove(probeGame, next);
    if (!resolved) {
      // Head premove is illegal in the new position -> clear the entire remaining queue
      this.premoveQueue = [];
      this.lastOnlinePremoveSentFen = null;
      this.updatePremovePill();
      this.sound.play('premoveCancel');
      this.refreshCurrentStatusBanner();
      this.refreshHighlights();
      this.toast('Premove cancelled (illegal in new position)');
      return;
    }

    this.premoveQueue = rest;
    this.updatePremovePill();
    this.refreshHighlights();

    const targetTo =
      resolved.isCastling && resolved.castlingRookFrom ? resolved.castlingRookFrom : resolved.to;

    if (sourceMode === 'online') {
      this.lastOnlinePremoveSentFen = fen;
      this.commitMove(resolved.from, targetTo, resolved.promotion, true);
      return;
    }

    // AI mode: short delay (~110ms) so the AI's move animation visibly registers first
    this.clearPremoveAutoTimer();
    this.premoveAutoExecTimer = window.setTimeout(() => {
      this.premoveAutoExecTimer = null;
      if (
        this.mode !== 'ai' ||
        !this.aiGame ||
        this.aiGame.isGameOver() ||
        this.replayPly !== null ||
        this.aiGame.getTurn() !== this.aiHumanColor
      ) {
        return;
      }
      const stillValid = resolveQueuedPremove(this.aiGame, next);
      if (!stillValid) {
        this.premoveQueue = [];
        this.updatePremovePill();
        this.sound.play('premoveCancel');
        this.refreshCurrentStatusBanner();
        this.refreshHighlights();
        this.toast('Premove cancelled (illegal in new position)');
        return;
      }
      const stillTo =
        stillValid.isCastling && stillValid.castlingRookFrom
          ? stillValid.castlingRookFrom
          : stillValid.to;
      this.commitMove(stillValid.from, stillTo, stillValid.promotion, true);
    }, 110);
  }

  private refreshCurrentStatusBanner(): void {
    if (this.mode === 'online' && this.room) {
      this.renderStatusAndFideAlerts(
        this.room.game,
        this.room.status,
        this.room.yourRole,
        this.room.rematchRequests,
        this.room.takebackRequestFrom
      );
    } else if (this.mode === 'ai' && this.aiGame) {
      const state = this.aiGame.serialize();
      this.renderStatusAndFideAlerts(
        state,
        this.isStateGameOver(state) ? 'finished' : 'playing',
        this.aiHumanColor,
        [],
        null
      );
    }
  }

  private handleCanDrag(square: string): boolean {
    const state = this.getActiveGameState();
    if (!state) return false;

    if (this.canInteractWithBoard()) {
      const engine = new FideChessGame(state.fen, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });
      const piece = engine.getPiece(square);
      return !!piece && piece.color === state.turn;
    }

    if (this.canQueuePremove() && this.premoveQueue.length < MAX_PREMOVE_QUEUE) {
      const yourColor = this.getSeatedPlayerColor();
      if (!yourColor) return false;
      const engine = new FideChessGame(state.fen, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });
      const sim = simulatePremoveBoard(
        engine.getBoard(),
        state.castling,
        this.premoveQueue,
        yourColor,
        state.castlingRookFiles
      );
      const idx = squareToIndex(square);
      const simPiece = idx >= 0 ? sim.board[idx] : null;
      return !!simPiece && simPiece.color === yourColor;
    }

    return false;
  }

  private handleDragStart(square: string): void {
    const state = this.getActiveGameState();
    if (!state) return;

    if (this.canInteractWithBoard()) {
      this.clearPendingConfirmMove(false);
      this.clearPremoveAutoTimer();
      if (this.premoveQueue.length > 0) {
        this.premoveQueue = [];
        this.updatePremovePill();
      }
      const engine = new FideChessGame(state.fen, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });
      const piece = engine.getPiece(square);
      if (piece && piece.color === state.turn) {
        this.selectedSquare = square;
        this.selectedLegalMoves = engine.getLegalMoves(square);
        this.selectedPremoveTargets = [];
        this.refreshHighlights();
      }
      return;
    }

    if (this.canQueuePremove() && this.premoveQueue.length < MAX_PREMOVE_QUEUE) {
      const yourColor = this.getSeatedPlayerColor();
      if (!yourColor) return;
      const engine = new FideChessGame(state.fen, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });
      const targets = getChainedPremoveTargets(
        engine.getBoard(),
        state.castling,
        this.premoveQueue,
        square,
        yourColor,
        state.castlingRookFiles
      );
      this.selectedSquare = square;
      this.selectedLegalMoves = [];
      this.selectedPremoveTargets = targets;
      this.refreshHighlights();
    }
  }

  private handleDragDrop(fromSquare: string, toSquare: string | null): void {
    if (!toSquare || toSquare === fromSquare) {
      this.clearSelection();
      return;
    }

    const state = this.getActiveGameState();
    if (!state) {
      this.clearSelection();
      return;
    }

    if (this.canInteractWithBoard()) {
      this.clearPremoveAutoTimer();
      const engine = new FideChessGame(state.fen, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });
      const resolved = this.resolveInteractiveMoveMatch(engine.getLegalMoves(fromSquare), toSquare);
      if (resolved) {
        if (resolved.isPromotion) {
          if (this.shouldAutoQueen()) {
            this.stageOrCommitMove(fromSquare, resolved.moveToSend, 'q');
          } else {
            this.openPromotionModal(fromSquare, resolved.moveToSend, state.turn, false);
          }
          return;
        }
        this.stageOrCommitMove(fromSquare, resolved.moveToSend, undefined, resolved.labelOverride);
        return;
      }
      this.clearSelection();
      return;
    }

    if (this.canQueuePremove()) {
      if (this.premoveQueue.length >= MAX_PREMOVE_QUEUE) {
        this.toast(`Maximum ${MAX_PREMOVE_QUEUE} premoves queued`);
        this.clearSelection();
        return;
      }
      const yourColor = this.getSeatedPlayerColor();
      if (!yourColor) {
        this.clearSelection();
        return;
      }
      const engine = new FideChessGame(state.fen, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });
      const board = engine.getBoard();
      const targets = getChainedPremoveTargets(
        board,
        state.castling,
        this.premoveQueue,
        fromSquare,
        yourColor,
        state.castlingRookFiles
      );
      if (targets.includes(toSquare)) {
        if (
          isChainedPremovePromotion(
            board,
            state.castling,
            this.premoveQueue,
            fromSquare,
            toSquare,
            yourColor,
            state.castlingRookFiles
          )
        ) {
          if (this.shouldAutoQueen()) {
            this.queuePremove({ from: fromSquare, to: toSquare, promotion: 'q' });
          } else {
            this.openPromotionModal(fromSquare, toSquare, yourColor, true);
          }
          return;
        }
        this.queuePremove({ from: fromSquare, to: toSquare });
        return;
      }
      this.clearSelection();
      return;
    }

    this.clearSelection();
  }

  private handleDragCancel(): void {
    this.clearSelection();
  }

  private handleSquareClick(square: string): void {
    const state = this.getActiveGameState();
    if (!state) return;

    // 1. Active player's own turn (Online / AI / Local / Analysis / Puzzles)
    if (this.canInteractWithBoard()) {
      this.clearPremoveAutoTimer();
      if (this.premoveQueue.length > 0) {
        this.premoveQueue = [];
        this.updatePremovePill();
      }
      if (this.pendingConfirmMove) {
        this.clearPendingConfirmMove(false);
      }

      const engine = new FideChessGame(state.fen, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });

      // If a square is already selected, check legal destinations (including Chess960 king-onto-rook castling!)
      if (this.selectedSquare) {
        const resolved = this.resolveInteractiveMoveMatch(this.selectedLegalMoves, square);
        if (resolved) {
          const fromSq = this.selectedSquare;
          if (resolved.isPromotion) {
            if (this.shouldAutoQueen()) {
              this.stageOrCommitMove(fromSq, resolved.moveToSend, 'q');
            } else {
              this.openPromotionModal(fromSq, resolved.moveToSend, state.turn, false);
            }
            return;
          }
          this.stageOrCommitMove(fromSq, resolved.moveToSend, undefined, resolved.labelOverride);
          return;
        }
        if (square === this.selectedSquare) {
          this.clearSelection();
          return;
        }
      }

      // Select a friendly piece on `square`
      const piece = engine.getPiece(square);
      if (piece && piece.color === state.turn) {
        this.selectedSquare = square;
        this.selectedLegalMoves = engine.getLegalMoves(square);
        this.selectedPremoveTargets = [];
        this.refreshHighlights();
      } else {
        this.clearSelection();
      }
      return;
    }

    // 2. Opponent's turn in Online or AI mode -> Multi-premove queueing & cancellation
    if (!this.canQueuePremove()) return;
    const yourColor = this.getSeatedPlayerColor();
    if (!yourColor) return;

    const engine = new FideChessGame(state.fen, {
      variant: state.variant,
      chess960Index: state.chess960Index,
    });
    const board = engine.getBoard();

    // If a premove piece is already selected, check target squares first (supports recaptures & chaining!)
    if (this.selectedSquare) {
      if (this.selectedPremoveTargets.includes(square)) {
        if (this.premoveQueue.length >= MAX_PREMOVE_QUEUE) {
          this.toast(`Maximum ${MAX_PREMOVE_QUEUE} premoves queued`);
          this.clearSelection();
          return;
        }
        if (
          isChainedPremovePromotion(
            board,
            state.castling,
            this.premoveQueue,
            this.selectedSquare,
            square,
            yourColor,
            state.castlingRookFiles
          )
        ) {
          if (this.shouldAutoQueen()) {
            this.queuePremove({ from: this.selectedSquare, to: square, promotion: 'q' });
          } else {
            this.openPromotionModal(this.selectedSquare, square, yourColor, true);
          }
          return;
        }
        this.queuePremove({ from: this.selectedSquare, to: square });
        return;
      }
      if (square === this.selectedSquare) {
        this.clearSelection();
        return;
      }
    }

    // Select a friendly piece on the projected (post-premove) board to preview chained premove targets
    const sim = simulatePremoveBoard(
      board,
      state.castling,
      this.premoveQueue,
      yourColor,
      state.castlingRookFiles
    );
    const idx = squareToIndex(square);
    const simPiece = idx >= 0 ? sim.board[idx] : null;
    if (simPiece && simPiece.color === yourColor) {
      if (this.premoveQueue.length >= MAX_PREMOVE_QUEUE) {
        this.toast(`Maximum ${MAX_PREMOVE_QUEUE} premoves queued (right-click or Esc to cancel)`);
        this.clearSelection();
        return;
      }
      this.selectedSquare = square;
      this.selectedLegalMoves = [];
      this.selectedPremoveTargets = getChainedPremoveTargets(
        board,
        state.castling,
        this.premoveQueue,
        square,
        yourColor,
        state.castlingRookFiles
      );
      this.refreshHighlights();
      return;
    }

    // Clicking an invalid/empty square cancels any queued premoves (or clears selection)
    if (this.premoveQueue.length > 0) {
      this.cancelPremove(true);
    } else {
      this.clearSelection();
    }
  }

  private commitMove(
    from: string,
    to: string,
    promotion?: PromotionPiece,
    fromPremove = false
  ): void {
    this.clearPremoveAutoTimer();
    this.clearPendingConfirmMove(false);
    if (!fromPremove && this.premoveQueue.length > 0) {
      this.premoveQueue = [];
      this.updatePremovePill();
    }
    this.clearSelection();
    if (this.reviewSummary) {
      this.clearGameReview();
    }
    if (this.mode === 'online') {
      this.client.send({ type: 'make_move', from, to, promotion });
    } else if (this.mode === 'ai' && this.aiGame) {
      if (this.aiGame.isGameOver() || this.aiGame.getTurn() !== this.aiHumanColor) return;
      if (this.syncAiClock()) return;
      try {
        const rec = this.aiGame.makeMove({ from, to, promotion });
        if (this.aiClocks.enabled) {
          if (this.aiHumanColor === 'w') this.aiClocks.whiteMs += this.aiClocks.incrementMs;
          else this.aiClocks.blackMs += this.aiClocks.incrementMs;
          this.aiClocks.lastTickMs = Date.now();
        }
        this.playSoundForMove(rec);
        if (this.aiGame.isGameOver()) {
          this.aiClocks.running = false;
          this.stopAiMatchPending();
          this.cancelPremove(false);
          this.sound.play('gameOver');
          const endState = this.aiGame.serialize();
          this.pushAiSystemChat(this.prettyTermination(endState.termination, endState.winner));
          this.renderAiGame(rec, true);
          this.maybeFinalizeMatchUi(true);
        } else {
          this.renderAiGame(rec, true);
          this.triggerAiTurn();
        }
      } catch (err) {
        this.toast(err instanceof Error ? err.message : 'Illegal move', true);
      }
    } else if (this.mode === 'local' && this.localGame) {
      try {
        const rec = this.localGame.makeMove({ from, to, promotion });
        this.playSoundForMove(rec);
        const ended = this.localGame.isGameOver();
        if (ended) this.sound.play('gameOver');
        this.renderLocalGame(rec);
        if (ended) this.maybeFinalizeMatchUi(true);
      } catch (err) {
        this.toast(err instanceof Error ? err.message : 'Illegal move', true);
      }
    } else if (this.mode === 'analysis' && this.analysisGame) {
      try {
        const rec = this.analysisGame.makeMove({ from, to, promotion });
        this.playSoundForMove(rec);
        this.renderAnalysisMode(rec);
      } catch (err) {
        this.toast(err instanceof Error ? err.message : 'Illegal move', true);
      }
    }
  }

  private playSoundForMove(rec: MoveRecord): void {
    if (rec.promotion) this.sound.play('promote');
    else if (rec.isCheck || rec.isCheckmate) this.sound.play('check');
    else if (rec.isCastling) this.sound.play('castle');
    else if (rec.captured) this.sound.play('capture');
    else this.sound.play('move');
  }

  private clearSelection(): void {
    this.selectedSquare = null;
    this.selectedLegalMoves = [];
    this.selectedPremoveTargets = [];
    this.refreshHighlights();
  }

  private refreshHighlights(): void {
    const state = this.getActiveGameState();
    if (!state) return;

    const bestMoveArrow =
      this.mode === 'puzzle'
        ? this.puzzleHintArrow
        : this.getActiveBestMoveArrow(state);

    if (this.replayPly !== null && this.mode !== 'puzzle') {
      const prevMove = this.replayPly > 0 ? state.history[this.replayPly - 1] : null;
      const g = new FideChessGame(this.getDisplayedFen()!, {
        variant: state.variant,
        chess960Index: state.chess960Index,
      });
      const s = g.serialize();
      this.scene.setHighlights({
        selectedSquare: null,
        legalMoves: [],
        lastMove: prevMove ? { from: prevMove.from, to: prevMove.to } : null,
        checkedKingSquare: s.checkedKingSquare,
        premove: null,
        premoves: [],
        premoveTargets: [],
        pendingConfirm: null,
        bestMoveArrow,
      });
      return;
    }

    const last = state.history.at(-1);
    const activeSelectedSq =
      this.selectedSquare ?? (this.mode === 'puzzle' ? this.puzzleHintSquare : null);
    this.scene.setHighlights({
      selectedSquare: activeSelectedSq,
      legalMoves: this.selectedLegalMoves,
      lastMove: last ? { from: last.from, to: last.to } : null,
      checkedKingSquare: state.checkedKingSquare,
      premove: null,
      premoves: this.premoveQueue,
      premoveTargets: this.selectedPremoveTargets,
      pendingConfirm: this.pendingConfirmMove
        ? { from: this.pendingConfirmMove.from, to: this.pendingConfirmMove.to }
        : null,
      bestMoveArrow,
    });
  }

  private setReplayPly(ply: number | null): void {
    if (this.mode === 'puzzle') return;
    const state = this.getActiveGameState();
    if (!state) return;
    if (ply !== null && ply >= state.history.length) {
      ply = null;
    }
    this.replayPly = ply;
    this.clearPendingConfirmMove(false);

    if (this.replayPly !== null) {
      this.clearPremoveAutoTimer();
      if (this.premoveQueue.length > 0) {
        this.cancelPremove(true);
      } else {
        this.selectedSquare = null;
        this.selectedLegalMoves = [];
        this.selectedPremoveTargets = [];
        if (this.pendingPromotion?.isPremove) {
          this.hidePromotionModal();
        }
      }
    } else {
      this.selectedSquare = null;
      this.selectedLegalMoves = [];
      this.selectedPremoveTargets = [];
    }

    const fen = this.getDisplayedFen()!;
    const temp = new FideChessGame(fen, {
      variant: state.variant,
      chess960Index: state.chess960Index,
    });
    this.scene.syncBoard(temp.getBoard(), null);

    if (this.replayPly === null) {
      this.el.replayBanner.classList.add('hidden');
    } else {
      this.el.replayBanner.classList.remove('hidden');
      this.el.replayPlyLabel.textContent = `${this.replayPly} / ${state.history.length}`;
    }

    this.updatePremovePill();
    this.updateOpeningBanner(state);
    this.renderMoveList(state.history);
    this.syncAnalyzeButton(state);
    this.renderReviewPanel(state);
    const bottomColor: Color =
      this.mode === 'online' && this.room?.yourRole === 'b'
        ? 'b'
        : this.mode === 'ai'
          ? this.aiHumanColor
          : 'w';
    this.updateCapturedTextDisplays(oppositeColor(bottomColor), bottomColor, state);
    this.syncSceneCapturedPieces(state);
    this.syncGameOverEffect();
    this.refreshHighlights();
    this.requestLiveEvaluation();
  }

  private renderRoomHud(): void {
    if (!this.room) return;
    const r = this.room;

    // Top bar room pills
    this.el.btnCopyInvite.classList.remove('hidden');
    this.el.spectatorCountPill.classList.remove('hidden');
    this.el.roomNameLabel.textContent = r.name;
    this.el.roomCodeLabel.textContent = r.code;
    this.el.spectatorCountPill.textContent = `👁 ${r.spectators.length}`;
    this.updateVariantBadge(r.variant, r.chess960Index);

    if (r.yourRole === 'w') {
      this.el.roleBadge.className = 'badge badge-white';
      this.el.roleBadge.textContent = 'Playing White';
      this.el.btnCamPlayer.textContent = 'My Side';
    } else if (r.yourRole === 'b') {
      this.el.roleBadge.className = 'badge badge-black';
      this.el.roleBadge.textContent = 'Playing Black';
      this.el.btnCamPlayer.textContent = 'My Side';
    } else {
      this.el.roleBadge.className = 'badge badge-spec';
      this.el.roleBadge.textContent = 'Spectating Live';
      this.el.btnCamPlayer.textContent = 'Broadcast';
    }

    // Bottom card = your color (or White if spectating), Top card = opponent (or Black)
    const bottomColor: Color = r.yourRole === 'b' ? 'b' : 'w';
    const topColor: Color = bottomColor === 'w' ? 'b' : 'w';
    const seatOf = (c: Color) => (c === 'w' ? r.white : r.black);

    this.renderPlayerCards(
      {
        name: seatOf(topColor)?.name ?? 'Waiting for player...',
        compactName: seatOf(topColor)?.name ?? 'Waiting...',
        color: topColor,
        connected: seatOf(topColor)?.connected ?? true,
        clockMs: topColor === 'w' ? r.clocks.whiteMs : r.clocks.blackMs,
        clockEnabled: r.clocks.enabled,
      },
      {
        name: seatOf(bottomColor)?.name ?? 'Waiting for player...',
        compactName: seatOf(bottomColor)?.name ?? 'Waiting...',
        color: bottomColor,
        connected: seatOf(bottomColor)?.connected ?? true,
        clockMs: bottomColor === 'w' ? r.clocks.whiteMs : r.clocks.blackMs,
        clockEnabled: r.clocks.enabled,
      },
      r.game
    );

    this.renderStatusAndFideAlerts(
      r.game,
      r.status,
      r.yourRole,
      r.rematchRequests,
      r.takebackRequestFrom
    );
    this.updateOpeningBanner(r.game);
    this.renderMoveList(r.game.history);
    this.syncAnalyzeButton(r.game);
    this.renderReviewPanel(r.game);
    this.syncEvalBarVisibility();
    if (this.replayPly !== null) {
      this.el.replayPlyLabel.textContent = `${this.replayPly} / ${r.game.history.length}`;
    }

    // Spectator open seat button (only when not playing and a seat is open)
    const canTakeSeat =
      r.yourRole === 'spectator' && r.status !== 'playing' && (!r.white || !r.black);
    this.el.spectatorCta.classList.toggle('hidden', !canTakeSeat);

    // Waiting Room "Add AI Opponent" CTA for seated host while waiting for challenger
    const showWaitingAiCta =
      r.status === 'waiting' && (r.yourRole === 'w' || r.yourRole === 'b');
    this.el.waitingAiCta.classList.toggle('hidden', !showWaitingAiCta);

    // Spectators roster
    this.el.specTabCount.textContent = String(r.spectators.length);
    if (r.spectators.length === 0) {
      this.el.spectatorList.innerHTML = '<li>No spectators currently watching.</li>';
    } else {
      this.el.spectatorList.innerHTML = r.spectators
        .map((s) => `<li><span>👁</span><span>${escapeHtml(s.name)}</span></li>`)
        .join('');
    }

    // Chat permissions
    const chatDisabled = r.yourRole === 'spectator' && !r.spectatorChat;
    this.el.chatInput.disabled = chatDisabled;
    this.el.chatInput.placeholder = chatDisabled
      ? 'Spectator chat disabled by host'
      : 'Say something to the table...';
  }

  private updateCapturedTextDisplays(
    topColor: Color,
    bottomColor: Color,
    state: SerializedGameState
  ): void {
    const { byWhite, byBlack } = this.getDisplayedCapturedPieces(state);
    const wScore = byWhite.reduce((acc, t) => acc + PIECE_VALUE[t], 0);
    const bScore = byBlack.reduce((acc, t) => acc + PIECE_VALUE[t], 0);
    const renderCaps = (capturer: Color) => {
      const list = capturer === 'w' ? byWhite : byBlack;
      const victimColor: Color = capturer === 'w' ? 'b' : 'w';
      const sorted = [...list].sort((a, b) => PIECE_VALUE[b] - PIECE_VALUE[a]);
      const icons = sorted.map((t) => PIECE_UNICODE[victimColor][t]).join('');
      const diff = capturer === 'w' ? wScore - bScore : bScore - wScore;
      return diff > 0 ? `${icons} +${diff}` : icons;
    };
    this.el.topCaptured.textContent = renderCaps(topColor);
    this.el.bottomCaptured.textContent = renderCaps(bottomColor);
    this.el.compactTopCap.textContent = this.el.topCaptured.textContent ?? '';
    this.el.compactBottomCap.textContent = this.el.bottomCaptured.textContent ?? '';
  }

  private renderPlayerCards(
    top: {
      name: string;
      compactName?: string;
      color: Color;
      connected: boolean;
      clockMs: number;
      clockEnabled: boolean;
    },
    bottom: {
      name: string;
      compactName?: string;
      color: Color;
      connected: boolean;
      clockMs: number;
      clockEnabled: boolean;
    },
    state: SerializedGameState
  ): void {
    const activeGame =
      !this.isStateGameOver(state) &&
      (this.mode === 'local' ||
        this.mode === 'ai' ||
        this.mode === 'analysis' ||
        this.room?.status === 'playing');

    this.el.topDot.className = `piece-dot ${top.color === 'w' ? 'dot-white' : 'dot-black'}`;
    this.el.bottomDot.className = `piece-dot ${bottom.color === 'w' ? 'dot-white' : 'dot-black'}`;

    this.el.topName.textContent = top.connected ? top.name : `${top.name} (reconnecting...)`;
    this.el.bottomName.textContent = bottom.connected ? bottom.name : `${bottom.name} (reconnecting...)`;

    const topTurn = activeGame && state.turn === top.color;
    const bottomTurn = activeGame && state.turn === bottom.color;
    this.el.cardTop.classList.toggle('active-turn', topTurn);
    this.el.cardBottom.classList.toggle('active-turn', bottomTurn);

    // Material & captured pieces (synchronized with replay ply & 3D trays)
    this.updateCapturedTextDisplays(top.color, bottom.color, state);

    this.el.topClock.textContent = formatClock(top.clockMs, top.clockEnabled);
    this.el.bottomClock.textContent = formatClock(bottom.clockMs, bottom.clockEnabled);

    const topClockActive = top.clockEnabled && topTurn;
    const bottomClockActive = bottom.clockEnabled && bottomTurn;
    const topLow = top.clockEnabled && top.clockMs > 0 && top.clockMs <= 15_000;
    const bottomLow = bottom.clockEnabled && bottom.clockMs > 0 && bottom.clockMs <= 15_000;

    this.el.topClock.classList.toggle('clock-active', topClockActive);
    this.el.bottomClock.classList.toggle('clock-active', bottomClockActive);
    this.el.topClock.classList.toggle('clock-low', topLow);
    this.el.bottomClock.classList.toggle('clock-low', bottomLow);

    // Sync compact bars too
    this.el.compactTopDot.className = this.el.topDot.className;
    this.el.compactBottomDot.className = this.el.bottomDot.className;
    this.el.compactTopName.textContent = top.compactName ?? top.name;
    this.el.compactBottomName.textContent = bottom.compactName ?? bottom.name;
    this.el.compactTopClock.textContent = this.el.topClock.textContent;
    this.el.compactBottomClock.textContent = this.el.bottomClock.textContent;
    this.el.compactTopClock.classList.toggle('clock-active', topTurn);
    this.el.compactBottomClock.classList.toggle('clock-active', bottomTurn);
    this.el.compactTopClock.classList.toggle('clock-low', topLow);
    this.el.compactBottomClock.classList.toggle('clock-low', bottomLow);
  }

  private getOnlineAiSeatInfo(): { name: string; label: string } | null {
    if (this.mode !== 'online' || !this.room) return null;
    const aiSeat = this.room.white?.isAi
      ? this.room.white
      : this.room.black?.isAi
        ? this.room.black
        : null;
    if (!aiSeat) return null;
    if (aiSeat.aiDifficulty) {
      const profile = getAiProfile(aiSeat.aiDifficulty);
      return { name: profile.name, label: `${profile.label} (${profile.eloLabel})` };
    }
    return { name: aiSeat.name, label: 'AI Bot' };
  }

  private renderStatusAndFideAlerts(
    state: SerializedGameState,
    status: 'waiting' | 'playing' | 'finished',
    role: ParticipantRole,
    rematchRequests: Color[],
    takebackRequestFrom: Color | null
  ): void {
    this.el.statusBanner.classList.remove('in-check', 'game-over', 'ai-thinking');
    this.el.compactStatus.classList.remove('ai-thinking');
    const isPlayer = role === 'w' || role === 'b';
    const isOnlineAiRoom = this.mode === 'online' && Boolean(this.room?.white?.isAi || this.room?.black?.isAi);
    const isOnlineAiThinking = this.mode === 'online' && Boolean(this.room?.aiThinking);
    const isAnyAiThinking = (this.mode === 'ai' && this.aiThinking) || isOnlineAiThinking;
    const isGameOver = this.isStateGameOver(state);

    const premoveSubText = (): string => {
      if (this.premoveQueue.length === 1) {
        return `Premove queued (${this.formatPremoveLabel(this.premoveQueue[0])}) · Right-click or Esc to cancel`;
      }
      return `${this.premoveQueue.length} premoves queued (${this.formatPremoveChain(this.premoveQueue)}) · Right-click or Esc to cancel`;
    };

    if (status === 'waiting') {
      this.el.statusMain.textContent = 'Waiting for Opponent';
      this.el.statusSub.textContent = 'Share the room code — first challenger plays, everyone after spectates.';
    } else if (state.termination === 'aborted') {
      this.el.statusBanner.classList.add('game-over');
      this.el.statusMain.textContent = 'Game Aborted';
      this.el.statusSub.textContent = this.prettyTermination('aborted', null);
    } else if (isGameOver) {
      this.el.statusBanner.classList.add('game-over');
      this.el.statusMain.textContent = `Game Over · ${state.result}`;
      this.el.statusSub.textContent = this.prettyTermination(state.termination, state.winner);
    } else if (this.mode === 'analysis') {
      const turnLabel = state.turn === 'w' ? 'White to move' : 'Black to move';
      if (state.inCheck) {
        this.el.statusBanner.classList.add('in-check');
        this.el.statusMain.textContent = `Study · ${turnLabel} — CHECK!`;
      } else {
        this.el.statusMain.textContent = `Study · ${turnLabel}`;
      }
      const overrideRes =
        this.analysisMeta &&
        state.history.length === this.analysisMeta.sourceMoveCount &&
        this.analysisMeta.resultOverride &&
        this.analysisMeta.resultOverride !== '*'
          ? `Recorded result: ${this.analysisMeta.resultOverride} · `
          : '';
      this.el.statusSub.textContent = `${overrideRes}Move pieces freely or scrub moves to analyze`;
    } else if (isAnyAiThinking) {
      const botInfo =
        this.mode === 'ai'
          ? (() => {
              const b = getAiProfile(this.aiDifficulty);
              return { name: b.name, label: `${b.label} (${b.eloLabel})` };
            })()
          : (this.getOnlineAiSeatInfo() ?? { name: 'AI', label: 'AI Bot' });

      this.el.statusBanner.classList.add('ai-thinking');
      this.el.compactStatus.classList.add('ai-thinking');
      if (state.inCheck) {
        this.el.statusBanner.classList.add('in-check');
        this.el.statusMain.textContent = `${botInfo.name} is thinking... (Check!)`;
      } else {
        this.el.statusMain.textContent = `${botInfo.name} is thinking...`;
      }
      if (role === 'spectator') {
        this.el.statusSub.textContent = `Spectating live · ${botInfo.label} · Move ${state.fullmoveNumber}`;
      } else if (this.premoveQueue.length > 0) {
        this.el.statusSub.textContent = premoveSubText();
      } else if (this.premovesEnabled) {
        this.el.statusSub.textContent = `${botInfo.label} · Click or drag a piece to queue premoves`;
      } else {
        this.el.statusSub.textContent = `${botInfo.label} · 50-move clock: ${Math.floor(state.halfmoveClock / 2)}/50`;
      }
    } else {
      const turnLabel = state.turn === 'w' ? 'White to move' : 'Black to move';
      if (state.inCheck) {
        this.el.statusBanner.classList.add('in-check');
        this.el.statusMain.textContent = `${turnLabel} — CHECK!`;
      } else {
        this.el.statusMain.textContent = turnLabel;
      }

      if (role === 'spectator') {
        this.el.statusSub.textContent = `Spectating live · Move ${state.fullmoveNumber} · 50-move clock: ${Math.floor(state.halfmoveClock / 2)}/50`;
      } else if (role === state.turn) {
        this.el.statusSub.textContent = `Your turn · Click or drag a piece to move`;
      } else if (this.premoveQueue.length > 0) {
        this.el.statusSub.textContent = premoveSubText();
      } else if (this.premovesEnabled && (this.mode === 'online' || this.mode === 'ai')) {
        this.el.statusSub.textContent = `Opponent's turn · Click or drag a piece to queue premoves`;
      } else {
        this.el.statusSub.textContent = `Opponent's turn · 50-move clock: ${Math.floor(state.halfmoveClock / 2)}/50`;
      }
    }

    this.baseStatusSubText = this.el.statusSub.textContent ?? '';
    this.baseCompactStatusText = this.el.statusMain.textContent ?? '';
    this.el.compactStatus.textContent = this.baseCompactStatusText;
    this.el.compactTopBar.classList.toggle('in-check', state.inCheck && !isGameOver);
    this.updateFirstMoveAbortCountdown();

    // Premoves toggle shown for seated players in Online & AI modes; Eval Bar toggle always visible in-game
    const showPremoveToggle = (this.mode === 'online' && isPlayer) || this.mode === 'ai';
    this.el.premoveToggleWrap.classList.toggle('hidden', !showPremoveToggle);

    // Surface high-priority FIDE actions right on the mobile compact bar (Rematch / Draw / Undo / Claim)
    const compactBtn = this.el.btnCompactAction as HTMLButtonElement;
    compactBtn.onclick = null;
    if (this.mode === 'analysis') {
      compactBtn.classList.remove('hidden');
      compactBtn.textContent = 'Practice AI';
      compactBtn.onclick = () => this.handlePracticeFromHereClick();
    } else if (isPlayer && isGameOver) {
      compactBtn.classList.remove('hidden');
      compactBtn.textContent = this.mode === 'local' ? 'New Game' : 'Rematch';
      compactBtn.onclick = () => this.el.btnRematch.click();
    } else if (isPlayer && status === 'playing' && state.drawOfferFrom && state.drawOfferFrom !== role) {
      compactBtn.classList.remove('hidden');
      compactBtn.textContent = 'Accept Draw';
      compactBtn.onclick = () => this.client.send({ type: 'accept_draw' });
    } else if (isPlayer && status === 'playing' && takebackRequestFrom && takebackRequestFrom !== role) {
      compactBtn.classList.remove('hidden');
      compactBtn.textContent = 'Accept Undo';
      compactBtn.onclick = () => this.client.send({ type: 'accept_takeback' });
    } else if (
      isPlayer &&
      status === 'playing' &&
      role === state.turn &&
      (state.claimableDraws.threefoldCurrent || state.claimableDraws.threefoldByMove.length > 0)
    ) {
      compactBtn.classList.remove('hidden');
      compactBtn.textContent = 'Claim 3-Fold';
      compactBtn.onclick = () => this.triggerDrawClaim('threefold');
    } else if (
      isPlayer &&
      status === 'playing' &&
      role === state.turn &&
      (state.claimableDraws.fiftyMoveCurrent || state.claimableDraws.fiftyMoveByMove.length > 0)
    ) {
      compactBtn.classList.remove('hidden');
      compactBtn.textContent = 'Claim 50-Move';
      compactBtn.onclick = () => this.triggerDrawClaim('fifty_move');
    } else {
      compactBtn.classList.add('hidden');
    }

    // Analysis mode: show only Undo button inside player-actions when moves exist
    if (this.mode === 'analysis') {
      const canUndoStudy = state.history.length > 0;
      this.el.playerActions.classList.toggle('hidden', !canUndoStudy);
      this.el.btnTakeback.classList.toggle('hidden', !canUndoStudy);
      this.el.btnTakeback.disabled = false;
      this.el.btnOfferDraw.classList.add('hidden');
      this.el.btnClaim3Fold.classList.add('hidden');
      this.el.btnClaim50.classList.add('hidden');
      this.el.btnAbort.classList.add('hidden');
      this.el.btnResign.classList.add('hidden');
      this.el.btnRematch.classList.add('hidden');
      this.el.drawAlertBar.classList.add('hidden');
      this.el.takebackAlertBar.classList.add('hidden');
      return;
    }

    // Player controls (strictly hidden for spectators & waiting rooms!)
    this.el.playerActions.classList.toggle('hidden', !isPlayer || status === 'waiting');
    const active = status === 'playing' && !isGameOver;

    // Takeback visibility & AI 0-move Black guard
    let canTakeback = isPlayer && active && state.history.length >= 1;
    if (canTakeback && this.mode === 'ai' && this.aiHumanColor === 'b' && state.history.length < 2) {
      canTakeback = false;
    }
    if (
      canTakeback &&
      this.mode === 'online' &&
      isOnlineAiRoom &&
      role === 'b' &&
      this.room?.white?.isAi &&
      state.history.length < 2
    ) {
      canTakeback = false;
    }
    this.el.btnTakeback.classList.toggle('hidden', !canTakeback);
    this.el.btnTakeback.disabled = Boolean(
      this.mode === 'online' && takebackRequestFrom === role
    );

    // Online Abort button replaces Resign when room.canAbort is true (history.length < 2)
    const showAbort = active && this.mode === 'online' && Boolean(this.room?.canAbort);
    this.el.btnOfferDraw.classList.toggle('hidden', !active);
    this.el.btnAbort.classList.toggle('hidden', !showAbort);
    this.el.btnResign.classList.toggle('hidden', !active || showAbort);
    this.el.btnRematch.classList.toggle('hidden', !isGameOver);

    if (isPlayer && isGameOver) {
      if (this.mode === 'ai' || isOnlineAiRoom) {
        this.el.btnRematch.textContent = 'Rematch (Swap Sides)';
        (this.el.btnRematch as HTMLButtonElement).disabled = false;
      } else {
        const alreadyRequested = rematchRequests.includes(role);
        this.el.btnRematch.textContent =
          this.mode === 'local'
            ? 'New Local Game'
            : alreadyRequested
              ? 'Rematch Requested...'
              : rematchRequests.length > 0
                ? 'Accept Rematch (Swap Sides)'
                : 'Request Rematch';
        (this.el.btnRematch as HTMLButtonElement).disabled = alreadyRequested;
      }
    }

    // FIDE Claimable Draw buttons (Articles 9.2 Threefold & 9.3 50-Move)
    const canClaimNow = isPlayer && active && role === state.turn;
    const can3Fold =
      canClaimNow &&
      (state.claimableDraws.threefoldCurrent || state.claimableDraws.threefoldByMove.length > 0);
    const can50 =
      canClaimNow &&
      (state.claimableDraws.fiftyMoveCurrent || state.claimableDraws.fiftyMoveByMove.length > 0);
    this.el.btnClaim3Fold.classList.toggle('hidden', !can3Fold);
    this.el.btnClaim50.classList.toggle('hidden', !can50);

    // Incoming Draw Offer alert bar (FIDE Article 9.1)
    if (isPlayer && active && state.drawOfferFrom && state.drawOfferFrom !== role) {
      this.el.drawAlertBar.classList.remove('hidden');
      this.el.drawAlertBar.innerHTML = `
        <span>Opponent offered a draw (FIDE 9.1)</span>
        <div class="alert-actions">
          <button id="btn-accept-draw-dyn" class="btn btn-xs btn-gold">Accept</button>
          <button id="btn-decline-draw-dyn" class="btn btn-xs btn-ghost">Decline</button>
        </div>
      `;
      document.getElementById('btn-accept-draw-dyn')?.addEventListener('click', () => {
        this.client.send({ type: 'accept_draw' });
      });
      document.getElementById('btn-decline-draw-dyn')?.addEventListener('click', () => {
        this.client.send({ type: 'decline_draw' });
      });
    } else if (isPlayer && active && state.drawOfferFrom === role) {
      this.el.drawAlertBar.classList.remove('hidden');
      this.el.drawAlertBar.innerHTML = `<span>Draw offer sent — awaiting opponent response.</span>`;
    } else {
      this.el.drawAlertBar.classList.add('hidden');
      this.el.drawAlertBar.innerHTML = '';
    }

    // Incoming / Pending Takeback alert bar (Online Human-vs-Human)
    if (isPlayer && active && takebackRequestFrom && takebackRequestFrom !== role) {
      this.el.takebackAlertBar.classList.remove('hidden');
      this.el.takebackAlertBar.innerHTML = `
        <span>Opponent requested a takeback</span>
        <div class="alert-actions">
          <button id="btn-accept-takeback-dyn" class="btn btn-xs btn-gold">Accept</button>
          <button id="btn-decline-takeback-dyn" class="btn btn-xs btn-ghost">Decline</button>
        </div>
      `;
      document.getElementById('btn-accept-takeback-dyn')?.addEventListener('click', () => {
        this.client.send({ type: 'accept_takeback' });
      });
      document.getElementById('btn-decline-takeback-dyn')?.addEventListener('click', () => {
        this.client.send({ type: 'decline_takeback' });
      });
    } else if (isPlayer && active && takebackRequestFrom === role) {
      this.el.takebackAlertBar.classList.remove('hidden');
      this.el.takebackAlertBar.innerHTML = `<span>Takeback requested — awaiting response.</span>`;
    } else {
      this.el.takebackAlertBar.classList.add('hidden');
      this.el.takebackAlertBar.innerHTML = '';
    }
  }

  private updateFirstMoveAbortCountdown(): void {
    if (
      this.mode === 'online' &&
      this.room &&
      this.room.status === 'playing' &&
      !this.isStateGameOver(this.room.game) &&
      this.room.firstMoveAbortAtMs !== null
    ) {
      const remSec = Math.max(0, Math.ceil((this.room.firstMoveAbortAtMs - Date.now()) / 1000));
      const countdown = `Auto-abort in ${remSec}s`;
      this.el.statusSub.textContent = this.baseStatusSubText
        ? `${this.baseStatusSubText} · ${countdown}`
        : countdown;
      this.el.compactStatus.textContent = `${this.baseCompactStatusText} · ${countdown}`;
    }
  }

  private handleTakebackClick(): void {
    if (this.mode === 'online') {
      if (!this.room || this.room.status !== 'playing' || this.isStateGameOver(this.room.game)) return;
      this.client.send({ type: 'request_takeback' });
      return;
    }

    if (this.mode === 'ai' && this.aiGame) {
      if (this.aiGame.isGameOver()) return;
      const histLen = this.aiGame.getHistory().length;
      if (histLen < 1) return;
      if (this.aiHumanColor === 'b' && histLen < 2) {
        this.toast('Make a move first before taking back.');
        return;
      }

      const undoCount =
        this.aiThinking || this.aiGame.getTurn() !== this.aiHumanColor
          ? 1
          : Math.min(2, histLen);

      this.stopAiMatchPending();
      this.cancelPremove(false);
      this.clearPendingConfirmMove(false);
      this.hidePromotionModal();
      this.resetResignButton();
      this.clearGameReview();
      this.replayPly = null;
      this.el.replayBanner.classList.add('hidden');

      const ok = this.aiGame.undoLastMoves(undoCount);
      if (!ok) {
        this.toast('No moves available to take back.', true);
        return;
      }

      this.aiClocks.running = this.aiClocks.enabled;
      this.aiClocks.lastTickMs = Date.now();
      this.aiLastScoreCp = null;
      this.pushAiSystemChat(
        `Takeback: undid last ${undoCount === 1 ? 'move' : '2 half-moves'}.`
      );
      this.renderAiGame(null, true);
      return;
    }

    if (this.mode === 'local' && this.localGame) {
      if (this.localGame.isGameOver()) return;
      if (this.localGame.getHistory().length < 1) return;
      this.clearPendingConfirmMove(false);
      this.clearSelection();
      this.hidePromotionModal();
      this.resetResignButton();
      this.clearGameReview();
      this.replayPly = null;
      this.el.replayBanner.classList.add('hidden');
      const ok = this.localGame.undoLastMoves(1);
      if (ok) {
        this.renderLocalGame(null);
      }
      return;
    }

    if (this.mode === 'analysis' && this.analysisGame) {
      if (this.analysisGame.getHistory().length < 1) return;
      this.clearSelection();
      this.hidePromotionModal();
      this.clearGameReview();
      this.replayPly = null;
      this.el.replayBanner.classList.add('hidden');
      const ok = this.analysisGame.undoLastMoves(1);
      if (ok) {
        this.renderAnalysisMode(null);
      }
    }
  }

  private triggerDrawClaim(reason: 'threefold' | 'fifty_move'): void {
    const state = this.getActiveGameState();
    if (!state) return;

    const currentValid =
      reason === 'threefold'
        ? state.claimableDraws.threefoldCurrent
        : state.claimableDraws.fiftyMoveCurrent;
    const byMove =
      reason === 'threefold'
        ? state.claimableDraws.threefoldByMove[0]
        : state.claimableDraws.fiftyMoveByMove[0];

    const movePayload = currentValid ? undefined : byMove;

    if (this.mode === 'online') {
      this.client.send({ type: 'claim_draw', reason, move: movePayload });
    } else if (this.mode === 'ai' && this.aiGame) {
      if (this.syncAiClock()) return;
      try {
        this.aiGame.claimDraw(this.aiHumanColor, reason, movePayload);
        this.aiClocks.running = false;
        this.stopAiMatchPending();
        this.cancelPremove(false);
        this.clearPendingConfirmMove(false);
        this.sound.play('gameOver');
        const endState = this.aiGame.serialize();
        this.pushAiSystemChat(this.prettyTermination(endState.termination, endState.winner));
        this.renderAiGame(null, true);
        this.maybeFinalizeMatchUi(true);
      } catch (err) {
        this.toast(err instanceof Error ? err.message : 'Cannot claim draw', true);
      }
    } else if (this.localGame) {
      try {
        this.localGame.claimDraw(this.localGame.getTurn(), reason, movePayload);
        this.clearPendingConfirmMove(false);
        this.sound.play('gameOver');
        this.renderLocalGame(null);
        this.maybeFinalizeMatchUi(true);
      } catch (err) {
        this.toast(err instanceof Error ? err.message : 'Cannot claim draw', true);
      }
    }
  }

  // =========================================================================
  // Live Evaluation Bar, ECO Opening Explorer & Post-Game Review
  // =========================================================================

  private isLiveHumanVsHumanSeatedGame(): boolean {
    if (this.mode !== 'online' || !this.room) return false;
    const isSeated = this.room.yourRole === 'w' || this.room.yourRole === 'b';
    const isAiRoom = Boolean(this.room.white?.isAi || this.room.black?.isAi);
    return (
      isSeated &&
      !isAiRoom &&
      this.room.status === 'playing' &&
      !this.isStateGameOver(this.room.game)
    );
  }

  private isEvalBarEffectivelyEnabled(): boolean {
    if (this.mode === 'lobby') return false;
    if (this.evalBarUserOverride !== null) return this.evalBarUserOverride;
    if (this.mode === 'puzzle') return this.puzzlePhase === 'solved' || this.puzzlePhase === 'revealed';
    return !this.isLiveHumanVsHumanSeatedGame();
  }

  private syncEvalBarOrientation(): void {
    this.el.evalBarWrap.classList.toggle('flipped', this.boardPerspective === 'b');
  }

  private syncEvalBarVisibility(): void {
    const visible = this.isEvalBarEffectivelyEnabled();
    this.el.checkEvalBar.checked = visible;
    this.el.evalBarWrap.classList.toggle('hidden', !visible);
    document.body.classList.toggle('eval-bar-visible', visible && this.mode !== 'lobby');
    this.syncEvalBarOrientation();
  }

  private renderEvalBar(evalData: PositionEval | null): void {
    if (!evalData) {
      this.el.evalBarWrap.style.setProperty('--eval-white-pct', '50%');
      this.el.evalBarScore.textContent = '0.0';
      this.el.evalBarWrap.classList.add('white-ahead');
      this.el.evalBarWrap.classList.remove('black-ahead');
      this.el.evalBarWrap.title = 'Live position evaluation';
      return;
    }

    const rawPct = Math.round(evalData.winChanceWhite * 1000) / 10;
    const whitePct =
      evalData.mateIn !== null
        ? evalData.winChanceWhite >= 0.99
          ? 100
          : evalData.winChanceWhite <= 0.01
            ? 0
            : Math.max(4, Math.min(96, rawPct))
        : Math.max(4, Math.min(96, rawPct));

    const scoreText = formatEvalScore(evalData);
    const whiteAhead =
      evalData.mateIn !== null
        ? evalData.mateIn > 0 || (evalData.mateIn === 0 && evalData.scoreCp > 0)
        : evalData.scoreCp >= 0;

    this.el.evalBarWrap.style.setProperty('--eval-white-pct', `${whitePct}%`);
    this.el.evalBarScore.textContent = scoreText;
    this.el.evalBarWrap.classList.toggle('white-ahead', whiteAhead);
    this.el.evalBarWrap.classList.toggle('black-ahead', !whiteAhead);
    this.el.evalBarWrap.title = `Evaluation: ${scoreText}${evalData.bestMoveSan ? ` · Best: ${evalData.bestMoveSan}` : ''}`;
  }

  private requestLiveEvaluation(force = false): void {
    if (this.mode === 'lobby' || !this.isEvalBarEffectivelyEnabled()) {
      this.analysisController.cancelEval();
      return;
    }

    const state = this.getActiveGameState();
    const fen = this.getDisplayedFen();
    if (!state || !fen) return;

    // Fast path: reuse cached post-game review eval immediately when scrubbing/inspecting!
    if (this.reviewSummary && this.reviewForHistoryLen === state.history.length) {
      const displayedPly = this.replayPly ?? state.history.length;
      if (displayedPly === 0 && this.reviewSummary.moves.length > 0) {
        const m0 = this.reviewSummary.moves[0];
        this.currentEval = {
          scoreCp: m0.evalBeforeCp,
          mateIn: m0.mateBefore,
          bestMove: m0.bestMove,
          bestMoveSan: m0.bestMoveSan,
          depth: 0,
          winChanceWhite: evalToWinChanceWhite(m0.evalBeforeCp, m0.mateBefore),
        };
        this.lastEvaluatedFen = fen;
        this.renderEvalBar(this.currentEval);
        this.refreshHighlights();
        return;
      }
      if (displayedPly > 0) {
        const analyzed = this.reviewSummary.moves[displayedPly - 1];
        if (analyzed) {
          const nextMove = this.reviewSummary.moves[displayedPly];
          this.currentEval = {
            scoreCp: analyzed.evalAfterCp,
            mateIn: analyzed.mateAfter,
            bestMove: nextMove?.bestMove ?? null,
            bestMoveSan: nextMove?.bestMoveSan ?? null,
            depth: 0,
            winChanceWhite: evalToWinChanceWhite(analyzed.evalAfterCp, analyzed.mateAfter),
          };
          this.lastEvaluatedFen = fen;
          this.renderEvalBar(this.currentEval);
          this.refreshHighlights();
          return;
        }
      }
    }

    if (!force && fen === this.lastEvaluatedFen && this.currentEval !== null) {
      this.renderEvalBar(this.currentEval);
      return;
    }

    // Don't compete with an active post-game review running in the analysis worker
    if (this.reviewInProgress) return;

    const token = ++this.evalRequestToken;
    void this.analysisController.evaluatePosition(fen, { maxTimeMs: 110 }).then((result) => {
      if (token !== this.evalRequestToken) return;
      if (this.mode === 'lobby' || !this.isEvalBarEffectivelyEnabled() || !result) return;
      if (this.getDisplayedFen() !== fen) return;
      this.lastEvaluatedFen = fen;
      this.currentEval = result;
      this.renderEvalBar(result);
      this.refreshHighlights();
    });
  }

  private updateOpeningBanner(state: SerializedGameState): void {
    const startKey = state.initialFen.trim().split(/\s+/).slice(0, 4).join(' ');
    if (startKey !== STANDARD_START_KEY || state.variant === 'chess960') {
      this.el.openingBanner.classList.add('hidden');
      return;
    }
    const visibleHistory =
      this.replayPly !== null ? state.history.slice(0, this.replayPly) : state.history;
    const opening = detectOpening(visibleHistory);
    if (!opening) {
      this.el.openingBanner.classList.add('hidden');
      return;
    }
    const fullName = opening.variation ? `${opening.name}: ${opening.variation}` : opening.name;
    this.el.openingEco.textContent = opening.eco;
    this.el.openingName.textContent = fullName;
    this.el.openingBanner.title = `${opening.eco} · ${fullName}`;
    this.el.openingBanner.classList.remove('hidden');
  }

  private syncAnalyzeButton(state: SerializedGameState): void {
    const hasMoves = state.history.length > 0;
    const showPractice =
      this.mode !== 'lobby' &&
      this.mode !== 'puzzle' &&
      (this.replayPly !== null ||
        this.mode === 'analysis' ||
        this.reviewSummary !== null ||
        this.isStateGameOver(state));

    this.el.btnAnalyzeGame.classList.toggle('hidden', !hasMoves);
    this.el.btnPracticeHere.classList.toggle('hidden', !showPractice);
    this.el.movesCtaRow.classList.toggle('hidden', !hasMoves && !showPractice);

    if (!hasMoves) return;

    const hasCurrentReview =
      this.reviewSummary !== null && this.reviewForHistoryLen === state.history.length;
    if (this.reviewInProgress) {
      this.el.btnAnalyzeGame.textContent = 'Analyzing...';
      this.el.btnAnalyzeGame.disabled = true;
    } else if (hasCurrentReview && this.reviewSummaryHidden) {
      this.el.btnAnalyzeGame.textContent = 'Show Game Review';
      this.el.btnAnalyzeGame.disabled = false;
    } else if (hasCurrentReview) {
      this.el.btnAnalyzeGame.textContent = 'Re-analyze Game';
      this.el.btnAnalyzeGame.disabled = false;
    } else {
      this.el.btnAnalyzeGame.textContent = 'Analyze Game';
      this.el.btnAnalyzeGame.disabled = false;
    }

    const highlightPrimary =
      (this.isStateGameOver(state) || this.mode === 'analysis') &&
      !hasCurrentReview &&
      !this.reviewInProgress;
    this.el.btnAnalyzeGame.classList.toggle('btn-analyze-primary', highlightPrimary);
  }

  private startGameReview(): void {
    const state = this.getActiveGameState();
    if (!state || state.history.length === 0) return;

    if (
      this.reviewSummary &&
      this.reviewForHistoryLen === state.history.length &&
      this.reviewSummaryHidden
    ) {
      this.reviewSummaryHidden = false;
      this.renderReviewPanel(state);
      this.syncAnalyzeButton(state);
      return;
    }

    const token = ++this.reviewSessionToken;
    const total = state.history.length;
    const initialFen = state.initialFen;
    const historySnapshot = state.history.map((m) => ({ ...m }));

    this.evalRequestToken++;
    this.analysisController.cancelEval();
    this.reviewInProgress = true;
    this.reviewSummaryHidden = false;
    this.reviewSummary = null;
    this.reviewForHistoryLen = total;

    this.el.reviewProgressLabel.textContent = `Analyzing 0 / ${total}...`;
    this.el.reviewProgressFill.style.width = '0%';
    this.renderReviewPanel(state);
    this.syncAnalyzeButton(state);

    void this.analysisController
      .reviewGame(initialFen, historySnapshot, {
        perPlyTimeMs: 70,
        onProgress: (done, tot) => {
          if (token !== this.reviewSessionToken) return;
          const pct = tot > 0 ? Math.min(100, Math.round((done / tot) * 100)) : 100;
          this.el.reviewProgressLabel.textContent = `Analyzing ${done} / ${tot}...`;
          this.el.reviewProgressFill.style.width = `${pct}%`;
        },
      })
      .then((summary) => {
        if (token !== this.reviewSessionToken) return;
        this.reviewInProgress = false;

        const latestState = this.getActiveGameState();
        if (!summary || !latestState || latestState.history.length !== total) {
          this.clearGameReview();
          if (latestState) {
            this.syncAnalyzeButton(latestState);
            this.requestLiveEvaluation(true);
          }
          return;
        }

        this.reviewSummary = summary;
        this.reviewForHistoryLen = total;

        // Persist accuracy back to Saved Game Archive if this match is archived
        const saveId =
          this.mode === 'analysis' ? this.analysisMeta?.savedGameId : this.currentMatchSavedGameId;
        if (saveId) {
          updateSavedGameAccuracy(saveId, summary.whiteAccuracy, summary.blackAccuracy);
        }

        this.renderReviewPanel(latestState);
        this.renderMoveList(latestState.history);
        this.syncAnalyzeButton(latestState);
        this.refreshHighlights();
        this.requestLiveEvaluation(true);
        this.toast('Game Review ready! Click any move to inspect.');
      });
  }

  private cancelInFlightReview(): void {
    this.clearGameReview();
    const state = this.getActiveGameState();
    if (state) {
      this.syncAnalyzeButton(state);
      this.renderMoveList(state.history);
      this.refreshHighlights();
      this.requestLiveEvaluation(true);
    }
  }

  private clearGameReview(): void {
    this.reviewSessionToken++;
    this.reviewInProgress = false;
    this.reviewSummary = null;
    this.reviewSummaryHidden = false;
    this.reviewForHistoryLen = 0;
    this.analysisController.cancelReview();
    this.el.reviewPanel.classList.add('hidden');
    this.el.reviewProgressWrap.classList.add('hidden');
    this.el.reviewSummaryBody.classList.add('hidden');
    this.el.moveReviewCallout.classList.add('hidden');
    this.el.moveReviewCallout.innerHTML = '';
  }

  private resetAnalysisState(): void {
    this.clearGameReview();
    this.evalRequestToken++;
    this.analysisController.cancelEval();
    this.lastEvaluatedFen = null;
    this.currentEval = null;
    this.renderEvalBar(null);
  }

  private renderReviewPanel(state: SerializedGameState): void {
    if (this.reviewInProgress) {
      this.el.reviewPanel.classList.remove('hidden');
      this.el.reviewProgressWrap.classList.remove('hidden');
      this.el.reviewSummaryBody.classList.add('hidden');
      this.el.moveReviewCallout.classList.add('hidden');
      return;
    }

    if (!this.reviewSummary || this.reviewForHistoryLen !== state.history.length) {
      this.el.reviewPanel.classList.add('hidden');
      this.el.reviewProgressWrap.classList.add('hidden');
      this.el.reviewSummaryBody.classList.add('hidden');
      this.el.moveReviewCallout.classList.add('hidden');
      return;
    }

    this.el.reviewProgressWrap.classList.add('hidden');

    const showSummary = !this.reviewSummaryHidden;
    this.el.reviewSummaryBody.classList.toggle('hidden', !showSummary);
    if (showSummary) {
      this.el.reviewWhiteAcc.textContent = `${this.reviewSummary.whiteAccuracy.toFixed(1)}%`;
      this.el.reviewBlackAcc.textContent = `${this.reviewSummary.blackAccuracy.toFixed(1)}%`;

      const { counts } = this.reviewSummary;
      this.el.reviewBadges.innerHTML = REVIEW_BADGE_ORDER.map((cls) => {
        const meta = CLASSIFICATION_META[cls];
        const wCount = counts.w[cls];
        const bCount = counts.b[cls];
        const totalCount = wCount + bCount;
        const dimStyle = totalCount === 0 ? ' style="opacity:0.42"' : '';
        return `<span class="review-stat-badge ${meta.cls}"${dimStyle} title="${meta.label}: White ${wCount} · Black ${bCount}">${meta.glyph} ${totalCount}</span>`;
      }).join('');
    }

    const activePly = this.replayPly ?? state.history.length;
    const analyzed: AnalyzedMove | undefined =
      activePly >= 1 ? this.reviewSummary.moves[activePly - 1] : undefined;

    if (analyzed) {
      const meta = CLASSIFICATION_META[analyzed.classification];
      const glyphParen = meta.glyph ? ` (${meta.glyph})` : '';
      const playedDiffersFromBest =
        analyzed.bestMove !== null &&
        analyzed.bestMoveSan !== null &&
        (analyzed.bestMove.from !== analyzed.from || analyzed.bestMove.to !== analyzed.to);
      const showBestSuggestion =
        playedDiffersFromBest &&
        analyzed.classification !== 'book' &&
        analyzed.classification !== 'brilliant' &&
        analyzed.classification !== 'great' &&
        analyzed.classification !== 'best';

      if (showBestSuggestion && analyzed.bestMoveSan) {
        const beforeScore = formatEvalScore({
          scoreCp: analyzed.evalBeforeCp,
          mateIn: analyzed.mateBefore,
        });
        this.el.moveReviewCallout.innerHTML = `<span class="callout-badge ${meta.cls}">${meta.label}${glyphParen}</span> · Best was <strong>${escapeHtml(analyzed.bestMoveSan)}</strong> (${beforeScore})`;
      } else {
        const afterScore = formatEvalScore({
          scoreCp: analyzed.evalAfterCp,
          mateIn: analyzed.mateAfter,
        });
        this.el.moveReviewCallout.innerHTML = `<span class="callout-badge ${meta.cls}">${meta.label}${glyphParen}</span> · ${escapeHtml(analyzed.san)} (${afterScore})`;
      }
      this.el.moveReviewCallout.classList.remove('hidden');
    } else {
      this.el.moveReviewCallout.classList.add('hidden');
      this.el.moveReviewCallout.innerHTML = '';
    }

    const panelVisible = showSummary || Boolean(analyzed);
    this.el.reviewPanel.classList.toggle('hidden', !panelVisible);
  }

  private getActiveBestMoveArrow(state: SerializedGameState): { from: string; to: string } | null {
    const activePly = this.replayPly ?? state.history.length;

    // 1. In a reviewed game, highlight the better alternative when scrubbing a non-best move
    if (this.reviewSummary && this.reviewForHistoryLen === state.history.length && activePly >= 1) {
      const analyzed = this.reviewSummary.moves[activePly - 1];
      if (
        analyzed?.bestMove &&
        (analyzed.bestMove.from !== analyzed.from || analyzed.bestMove.to !== analyzed.to)
      ) {
        return { from: analyzed.bestMove.from, to: analyzed.bestMove.to };
      }
    }

    // 2. When scrubbing replay, studying in analysis mode, or viewing a finished game with Eval Bar ON
    if (
      (this.replayPly !== null || this.mode === 'analysis' || this.isStateGameOver(state)) &&
      this.isEvalBarEffectivelyEnabled() &&
      this.currentEval?.bestMove
    ) {
      return {
        from: this.currentEval.bestMove.from,
        to: this.currentEval.bestMove.to,
      };
    }

    return null;
  }

  private renderMoveList(history: MoveRecord[]): void {
    this.el.moveList.innerHTML = '';
    const activePly = this.replayPly ?? history.length;
    const reviewMoves =
      this.reviewSummary && this.reviewForHistoryLen === history.length
        ? this.reviewSummary.moves
        : null;

    const buildMoveBtn = (move: MoveRecord): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.className = `move-cell ${activePly === move.ply ? 'selected-ply' : ''}`;
      const analyzed = reviewMoves?.[move.ply - 1];
      if (analyzed) {
        const meta = CLASSIFICATION_META[analyzed.classification];
        const glyphHtml = meta.glyph
          ? `<span class="move-glyph ${meta.cls}">${meta.glyph}</span>`
          : '';
        btn.innerHTML = `<span>${escapeHtml(move.san)}</span>${glyphHtml}`;
        const score = formatEvalScore({
          scoreCp: analyzed.evalAfterCp,
          mateIn: analyzed.mateAfter,
        });
        btn.title = `${meta.label}${meta.glyph ? ` (${meta.glyph})` : ''} · Eval ${score}${
          analyzed.bestMoveSan && analyzed.bestMoveSan !== move.san
            ? ` · Best: ${analyzed.bestMoveSan}`
            : ''
        }`;
      } else {
        btn.textContent = move.san;
      }
      btn.addEventListener('click', () => this.setReplayPly(move.ply));
      return btn;
    };

    for (let i = 0; i < history.length; i += 2) {
      const wMove = history[i];
      const bMove = history[i + 1];
      const row = document.createElement('div');
      row.className = 'move-row';

      const num = document.createElement('span');
      num.className = 'move-num';
      num.textContent = `${wMove.moveNumber}.`;
      row.appendChild(num);

      row.appendChild(buildMoveBtn(wMove));

      if (bMove) {
        row.appendChild(buildMoveBtn(bMove));
      } else {
        row.appendChild(document.createElement('span'));
      }

      this.el.moveList.appendChild(row);
    }

    if (this.replayPly === null) {
      this.el.moveList.scrollTop = this.el.moveList.scrollHeight;
    }
  }

  private renderChatHistory(messages: ChatMessage[]): void {
    this.el.chatLog.innerHTML = '';
    for (const m of messages) this.appendChatMessage(m);
  }

  private appendChatMessage(m: ChatMessage): void {
    const item = document.createElement('div');
    item.className = `chat-item role-${m.role}`;
    if (m.role === 'system') {
      item.textContent = m.text;
    } else {
      const tag = m.role === 'w' ? 'W' : m.role === 'b' ? 'B' : 'SPEC';
      item.innerHTML = `<span class="chat-tag">${tag}</span><span class="chat-sender">${escapeHtml(m.senderName)}:</span><span>${escapeHtml(m.text)}</span>`;
    }
    this.el.chatLog.appendChild(item);
    this.el.chatLog.scrollTop = this.el.chatLog.scrollHeight;
  }

  // =========================================================================
  // Client Clock Tick, Low-Time Warning SFX & AFK Countdown
  // =========================================================================

  private resetLowTimeTracker(): void {
    this.lowTimePrevMs = null;
    this.lowTimeTrackKey = null;
  }

  private checkLowTimeWarning(
    trackKey: string,
    myMs: number,
    isMyActiveRunningClock: boolean
  ): void {
    if (this.lowTimeTrackKey !== trackKey) {
      this.lowTimeTrackKey = trackKey;
      this.lowTimePrevMs = myMs;
      return;
    }

    if (!this.settings.lowTimeWarning || !isMyActiveRunningClock) {
      this.lowTimePrevMs = myMs;
      return;
    }

    const prev = this.lowTimePrevMs;
    this.lowTimePrevMs = myMs;
    if (prev === null || myMs <= 0 || myMs >= prev) return;

    for (const threshold of LOW_TIME_THRESHOLDS_MS) {
      if (prev > threshold && myMs <= threshold) {
        this.sound.play('lowTime');
        break;
      }
    }
  }

  private tickClientClocks(): void {
    if (this.mode === 'online' && this.room) {
      if (this.room.firstMoveAbortAtMs !== null) {
        this.updateFirstMoveAbortCountdown();
      }
      if (this.room.clocks.enabled) {
        const c = this.room.clocks;
        const elapsed = c.running ? Math.max(0, Date.now() - c.serverTimeMs) : 0;
        const wMs = c.activeColor === 'w' ? Math.max(0, c.whiteMs - elapsed) : c.whiteMs;
        const bMs = c.activeColor === 'b' ? Math.max(0, c.blackMs - elapsed) : c.blackMs;

        const bottomColor: Color = this.room.yourRole === 'b' ? 'b' : 'w';
        const topColor: Color = bottomColor === 'w' ? 'b' : 'w';
        this.applyClockDisplay(topColor, bottomColor, wMs, bMs, c.running, c.activeColor);

        if (this.room.yourRole === 'w' || this.room.yourRole === 'b') {
          const myMs = this.room.yourRole === 'w' ? wMs : bMs;
          const myTurnRunning =
            this.room.status === 'playing' &&
            !this.isStateGameOver(this.room.game) &&
            c.running &&
            c.activeColor === this.room.yourRole;
          this.checkLowTimeWarning(`online:${this.room.code}:${this.room.yourRole}`, myMs, myTurnRunning);
        }
      }
      return;
    }

    if (this.mode === 'ai' && this.aiGame && this.aiClocks.enabled) {
      if (this.syncAiClock()) return;
      const running = this.aiClocks.running && !this.aiGame.isGameOver();
      const activeColor: Color | null = running ? this.aiGame.getTurn() : null;
      const bottomColor: Color = this.aiHumanColor;
      const topColor: Color = oppositeColor(this.aiHumanColor);
      this.applyClockDisplay(
        topColor,
        bottomColor,
        this.aiClocks.whiteMs,
        this.aiClocks.blackMs,
        running,
        activeColor
      );

      const myMs = this.aiHumanColor === 'w' ? this.aiClocks.whiteMs : this.aiClocks.blackMs;
      const myTurnRunning = running && activeColor === this.aiHumanColor;
      this.checkLowTimeWarning(`ai:${this.aiHumanColor}`, myMs, myTurnRunning);
    }
  }

  private applyClockDisplay(
    topColor: Color,
    bottomColor: Color,
    wMs: number,
    bMs: number,
    running: boolean,
    activeColor: Color | null
  ): void {
    const topMs = topColor === 'w' ? wMs : bMs;
    const botMs = bottomColor === 'w' ? wMs : bMs;

    this.el.topClock.textContent = formatClock(topMs, true);
    this.el.bottomClock.textContent = formatClock(botMs, true);
    this.el.compactTopClock.textContent = this.el.topClock.textContent;
    this.el.compactBottomClock.textContent = this.el.bottomClock.textContent;
    this.el.compactTopClock.classList.toggle('clock-active', running && activeColor === topColor);
    this.el.compactBottomClock.classList.toggle('clock-active', running && activeColor === bottomColor);
    this.el.compactTopClock.classList.toggle('clock-low', topMs > 0 && topMs <= 15_000);
    this.el.compactBottomClock.classList.toggle('clock-low', botMs > 0 && botMs <= 15_000);

    this.el.topClock.classList.toggle('clock-active', running && activeColor === topColor);
    this.el.bottomClock.classList.toggle('clock-active', running && activeColor === bottomColor);
    this.el.topClock.classList.toggle('clock-low', topMs > 0 && topMs <= 15_000);
    this.el.bottomClock.classList.toggle('clock-low', botMs > 0 && botMs <= 15_000);
  }

  // =========================================================================
  // Study / Import FEN & PGN, Board Editor, Analysis Mode & Practice vs AI
  // =========================================================================

  private openStudyModal(tab: 'import' | 'editor'): void {
    this.setStudyModalTab(tab);
    this.el.studyImportStatus.classList.add('hidden');
    if (tab === 'editor') {
      const fen = this.getDisplayedFen();
      if (fen && this.mode !== 'lobby') {
        this.boardEditor?.loadFromFen(fen);
      }
    }
    this.el.studyModal.classList.remove('hidden');
  }

  private setStudyModalTab(tab: 'import' | 'editor'): void {
    document.querySelectorAll<HTMLButtonElement>('[data-study-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.studyTab === tab);
    });
    document.getElementById('study-pane-import')?.classList.toggle('active', tab === 'import');
    document.getElementById('study-pane-editor')?.classList.toggle('active', tab === 'editor');
  }

  private setStudyImportStatus(message: string, isError: boolean): void {
    this.el.studyImportStatus.textContent = message;
    this.el.studyImportStatus.className = `study-status ${isError ? 'status-error' : 'status-ok'}`;
    this.el.studyImportStatus.classList.remove('hidden');
  }

  private handleStudyImport(target: 'analysis' | 'ai'): void {
    const raw = this.el.studyImportInput.value.trim();
    if (!raw) {
      this.setStudyImportStatus('Please paste a FEN string or PGN game first.', true);
      return;
    }

    // 1. Try FEN first if input looks like a single-line FEN
    const fenRes = parseFenInput(raw);
    if (fenRes.ok) {
      this.el.studyModal.classList.add('hidden');
      if (target === 'analysis') {
        this.startAnalysisFromFen(fenRes.fen, fenRes.variant, 'Imported FEN');
      } else {
        this.launchPracticeVsAi(fenRes.fen, fenRes.variant);
      }
      return;
    }

    // 2. Try PGN parser
    const pgnRes = parsePgn(raw);
    if (pgnRes.ok) {
      this.el.studyModal.classList.add('hidden');
      if (target === 'analysis') {
        this.startAnalysisFromPgn(pgnRes);
      } else {
        this.launchPracticeVsAi(pgnRes.finalFen, pgnRes.variant);
      }
      return;
    }

    // Report the most relevant validation error
    const looksLikeFen = !raw.includes('\n') && raw.includes('/') && !raw.includes('[');
    this.setStudyImportStatus(looksLikeFen ? fenRes.error : pgnRes.error, true);
  }

  private startAnalysisFromFen(fen: string, variant: ChessVariant, title: string): void {
    const game = new FideChessGame(fen, { variant });
    this.enterAnalysisMode(game, {
      title,
      whiteName: 'White (Study)',
      blackName: 'Black (Study)',
      sourceMoveCount: 0,
    });
  }

  private startAnalysisFromPgn(parsed: Extract<ReturnType<typeof parsePgn>, { ok: true }>): void {
    const game = new FideChessGame(parsed.initialFen, {
      variant: parsed.variant,
      chess960Index: parsed.chess960Index,
    });
    for (const h of parsed.history) {
      const toSq = h.isCastling && h.castlingRookFrom ? h.castlingRookFrom : h.to;
      game.makeMove(h.promotion ? { from: h.from, to: toSq, promotion: h.promotion } : { from: h.from, to: toSq });
    }
    const eventTitle = parsed.headers.Event && parsed.headers.Event !== '?' ? parsed.headers.Event : 'Imported PGN';
    this.enterAnalysisMode(game, {
      title: eventTitle,
      whiteName: parsed.headers.White || 'White',
      blackName: parsed.headers.Black || 'Black',
      resultOverride: parsed.result,
      sourceMoveCount: parsed.history.length,
    });
  }

  private startAnalysisFromSavedGame(record: SavedGameRecord): void {
    let game: FideChessGame;
    try {
      game = new FideChessGame(record.initialFen, { variant: record.variant });
      for (const mv of record.moves) {
        if (game.isGameOver()) break;
        game.makeMove(mv);
      }
    } catch {
      const parsed = parsePgn(record.pgn);
      if (!parsed.ok) {
        this.toast('Failed to replay saved game.', true);
        return;
      }
      this.startAnalysisFromPgn(parsed);
      return;
    }

    this.enterAnalysisMode(game, {
      title: `${record.whiteName} vs ${record.blackName}`,
      whiteName: record.whiteName,
      blackName: record.blackName,
      savedGameId: record.id,
      resultOverride: record.result,
      terminationOverride: record.termination,
      sourceMoveCount: game.getHistory().length,
    });
  }

  private enterAnalysisMode(game: FideChessGame, meta: AnalysisMeta): void {
    if (this.mode === 'online') {
      this.client.setActiveRoomCode(null);
      this.client.send({ type: 'leave_lobby' });
    }
    this.stopAiMatchPending();
    this.clearPuzzleTimers();
    this.cancelPremove(false);
    this.clearPendingConfirmMove(false);
    this.resetAnalysisState();
    this.scene.clearAnnotations();
    this.resetResignButton();
    this.hidePromotionModal();
    this.hideResultModal();
    this.resetLowTimeTracker();

    document.body.classList.remove('puzzle-mode');
    this.el.puzzlePanel.classList.add('hidden');
    this.room = null;
    this.localGame = null;
    this.aiGame = null;
    this.aiClocks.running = false;
    this.currentPuzzle = null;
    this.puzzleGame = null;
    this.currentMatchSavedGameId = null;
    this.resultModalShownKey = null;

    this.mode = 'analysis';
    this.analysisGame = game;
    this.analysisMeta = meta;
    this.replayPly = null;
    this.lastKnownPly = game.getHistory().length;

    this.safeSyncRoomUrlParam(null);

    document.body.classList.add('in-game');
    this.el.lobbyOverlay.classList.add('hidden');
    this.el.gameHud.classList.remove('hidden');
    this.el.cameraBar.classList.remove('hidden');
    this.el.roomPillWrap.classList.remove('hidden');
    this.el.btnLeaveRoom.classList.remove('hidden');
    this.el.btnToggleHud.classList.remove('hidden');
    this.el.replayBanner.classList.add('hidden');
    this.setHudCollapsed(window.innerWidth <= 980);
    this.scene.setAmbientOrbit(false);
    this.boardPerspective = 'w';
    this.syncEvalBarOrientation();
    this.scene.setCameraPreset('white');

    this.renderAnalysisMode(null);
  }

  private renderAnalysisMode(animatedMove: MoveRecord | null): void {
    if (!this.analysisGame || !this.analysisMeta) return;
    const state = this.analysisGame.serialize();

    if (this.replayPly === null) {
      this.scene.syncBoard(this.analysisGame.getBoard(), animatedMove);
    }

    this.el.roleBadge.className = 'badge badge-spec';
    this.el.roleBadge.textContent = 'Study / Analysis';
    this.updateVariantBadge(state.variant, state.chess960Index);
    this.el.btnCamPlayer.textContent = 'White';
    this.el.roomNameLabel.textContent = this.analysisMeta.title;
    this.el.btnCopyInvite.classList.add('hidden');
    this.el.spectatorCountPill.classList.add('hidden');

    this.renderPlayerCards(
      {
        name: this.analysisMeta.blackName,
        compactName: this.analysisMeta.blackName,
        color: 'b',
        connected: true,
        clockMs: 0,
        clockEnabled: false,
      },
      {
        name: this.analysisMeta.whiteName,
        compactName: this.analysisMeta.whiteName,
        color: 'w',
        connected: true,
        clockMs: 0,
        clockEnabled: false,
      },
      state
    );

    this.renderStatusAndFideAlerts(
      state,
      this.isStateGameOver(state) ? 'finished' : 'playing',
      state.turn,
      [],
      null
    );
    this.el.waitingAiCta.classList.add('hidden');
    this.el.spectatorCta.classList.add('hidden');
    this.updateOpeningBanner(state);
    this.renderMoveList(state.history);
    this.syncAnalyzeButton(state);
    this.renderReviewPanel(state);
    this.syncEvalBarVisibility();
    if (this.replayPly !== null) {
      this.el.replayPlyLabel.textContent = `${this.replayPly} / ${state.history.length}`;
    }
    this.el.specTabCount.textContent = '0';
    this.el.spectatorList.innerHTML = '<li>Study / Analysis board</li>';
    this.el.chatLog.innerHTML =
      '<div class="chat-item role-system">Study Board — scrub moves, run Game Review, or click Practice vs AI to play from any position.</div>';
    this.el.chatInput.disabled = true;
    this.el.chatInput.placeholder = 'Study / Analysis mode';
    this.updatePremovePill();
    this.syncSceneCapturedPieces(state);
    this.syncGameOverEffect();
    this.refreshHighlights();
    this.requestLiveEvaluation();
  }

  private handlePracticeFromHereClick(): void {
    const state = this.getActiveGameState();
    const fen = this.getDisplayedFen();
    if (!state || !fen) return;
    this.launchPracticeVsAi(fen, state.variant ?? 'standard');
  }

  private launchPracticeVsAi(fen: string, variant: ChessVariant): void {
    let probe: FideChessGame;
    try {
      probe = new FideChessGame(fen, { variant });
    } catch {
      this.toast('Cannot launch AI from an invalid position.', true);
      return;
    }

    if (probe.isGameOver()) {
      this.toast('This position is already game over — step back a move to practice from there!', true);
      return;
    }

    if (this.mode === 'online') {
      this.client.setActiveRoomCode(null);
      this.client.send({ type: 'leave_lobby' });
    }

    const humanColor = probe.getTurn();
    this.startAiGame({
      difficulty: this.aiDifficulty,
      humanColor,
      timeControl: getTimeControlById('unlimited'),
      variant: probe.getVariant(),
      customFen: probe.toFen(),
    });
    this.toast(`Practicing from position as ${humanColor === 'w' ? 'White' : 'Black'} vs AI!`);
  }

  // =========================================================================
  // 3D Tactics Puzzles Mode
  // =========================================================================

  private clearPuzzleTimers(): void {
    for (const id of this.puzzleTimers) {
      window.clearTimeout(id);
    }
    this.puzzleTimers = [];
  }

  private schedulePuzzleTimer(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.puzzleTimers = this.puzzleTimers.filter((t) => t !== id);
      fn();
    }, ms);
    this.puzzleTimers.push(id);
  }

  private startPuzzleMode(): void {
    if (this.mode === 'online') {
      this.client.setActiveRoomCode(null);
      this.client.send({ type: 'leave_lobby' });
    }
    this.stopAiMatchPending();
    this.clearPuzzleTimers();
    this.cancelPremove(false);
    this.clearPendingConfirmMove(false);
    this.resetAnalysisState();
    this.scene.clearAnnotations();
    this.resetResignButton();
    this.hidePromotionModal();
    this.hideResultModal();
    this.resetLowTimeTracker();

    this.room = null;
    this.localGame = null;
    this.aiGame = null;
    this.aiClocks.running = false;
    this.analysisGame = null;
    this.analysisMeta = null;
    this.currentMatchSavedGameId = null;
    this.resultModalShownKey = null;
    this.replayPly = null;

    this.puzzleProgress = loadPuzzleProgress();
    this.mode = 'puzzle';
    this.el.selectPuzzleTheme.value = this.puzzleTheme;

    this.safeSyncRoomUrlParam(null);

    document.body.classList.add('in-game', 'puzzle-mode');
    this.el.lobbyOverlay.classList.add('hidden');
    this.el.gameHud.classList.remove('hidden');
    this.el.puzzlePanel.classList.remove('hidden');
    this.el.cameraBar.classList.remove('hidden');
    this.el.roomPillWrap.classList.remove('hidden');
    this.el.variantBadge.classList.add('hidden');
    this.el.btnLeaveRoom.classList.remove('hidden');
    this.el.btnToggleHud.classList.remove('hidden');
    this.el.replayBanner.classList.add('hidden');
    this.el.premovePill.classList.add('hidden');
    this.el.premoveToggleWrap.classList.add('hidden');
    this.setHudCollapsed(window.innerWidth <= 980);
    this.scene.setAmbientOrbit(false);

    this.loadNextPuzzle();
  }

  private loadNextPuzzle(excludeId?: string): void {
    const next = pickNextPuzzle({
      solvedIds: new Set(this.puzzleProgress.solvedIds),
      theme: this.puzzleTheme,
      targetRating: this.puzzleProgress.rating,
      excludeId,
    });
    this.loadPuzzle(next, false);
  }

  private loadPuzzle(puzzle: ChessPuzzle, isRetry = false): void {
    this.clearPuzzleTimers();
    this.scene.clearAnnotations();
    this.scene.setGameOverEffect(null);
    this.hidePromotionModal();

    this.currentPuzzle = puzzle;
    this.puzzleGame = new FideChessGame(puzzle.fen);
    this.puzzlePlayerColor = oppositeColor(this.puzzleGame.getTurn());
    this.puzzleStepIndex = 0;
    this.puzzlePhase = 'setup';
    this.puzzleHintLevel = 0;
    this.puzzleHintSquare = null;
    this.puzzleHintArrow = null;
    if (!isRetry) {
      this.puzzleRatedThisAttempt = false;
      this.puzzleUsedSolution = false;
      this.el.puzzleRatingDelta.classList.add('hidden');
    }

    this.selectedSquare = null;
    this.selectedLegalMoves = [];
    this.selectedPremoveTargets = [];

    this.scene.syncBoard(this.puzzleGame.getBoard(), null);
    this.syncSceneCapturedPieces(this.puzzleGame.serialize());
    this.snapCameraToRole();
    this.syncEvalBarVisibility();
    this.renderPuzzleHud('Watch the opponent’s setup move...', '');
    this.refreshHighlights();

    this.schedulePuzzleTimer(() => {
      if (this.mode !== 'puzzle' || !this.puzzleGame || this.currentPuzzle?.id !== puzzle.id) {
        return;
      }
      const setupRec = this.puzzleGame.makeMove(puzzle.setupMove);
      this.scene.syncBoard(this.puzzleGame.getBoard(), setupRec);
      this.playSoundForMove(setupRec);
      this.puzzlePhase = 'solving';
      this.syncSceneCapturedPieces(this.puzzleGame.serialize());
      const sideLabel = this.puzzlePlayerColor === 'w' ? 'White' : 'Black';
      this.renderPuzzleHud(`Your turn! Find the best move for ${sideLabel}.`, '');
      this.refreshHighlights();
      this.requestLiveEvaluation(true);
    }, 380);
  }

  private recordPuzzleRatingOutcome(solved: boolean): number | null {
    if (!this.currentPuzzle || this.puzzleRatedThisAttempt) return null;
    const oldRating = this.puzzleProgress.rating;
    const nextRating = computeNextPuzzleRating(oldRating, this.currentPuzzle.rating, solved);
    const delta = nextRating - oldRating;

    this.puzzleProgress.rating = nextRating;
    this.puzzleProgress.attempted += 1;
    if (solved) {
      this.puzzleProgress.streak += 1;
      this.puzzleProgress.bestStreak = Math.max(
        this.puzzleProgress.bestStreak,
        this.puzzleProgress.streak
      );
      this.puzzleProgress.solved += 1;
      if (!this.puzzleProgress.solvedIds.includes(this.currentPuzzle.id)) {
        this.puzzleProgress.solvedIds.push(this.currentPuzzle.id);
      }
    } else {
      this.puzzleProgress.streak = 0;
    }

    savePuzzleProgress(this.puzzleProgress);
    this.puzzleRatedThisAttempt = true;
    this.updateLobbyToolBadges();

    this.el.puzzleRatingDelta.textContent = `${delta >= 0 ? '+' : ''}${delta}`;
    this.el.puzzleRatingDelta.className = `puzzle-rating-delta ${delta >= 0 ? 'delta-pos' : 'delta-neg'}`;
    this.el.puzzleRatingDelta.classList.remove('hidden');
    return delta;
  }

  private submitPuzzleMove(move: MoveInput): void {
    if (
      this.mode !== 'puzzle' ||
      this.puzzlePhase !== 'solving' ||
      !this.currentPuzzle ||
      !this.puzzleGame
    ) {
      return;
    }

    const puzzle = this.currentPuzzle;
    const verdict = checkPuzzleMove(puzzle, this.puzzleGame, this.puzzleStepIndex, move);
    this.selectedSquare = null;
    this.selectedLegalMoves = [];

    if (verdict === 'wrong') {
      this.sound.play('puzzleWrong');
      this.recordPuzzleRatingOutcome(false);
      this.renderPuzzleHud('✕ Not quite — try again! (Or click Hint)', 'fb-wrong');
      this.refreshHighlights();
      return;
    }

    const rec = this.puzzleGame.makeMove(move);
    this.puzzleHintLevel = 0;
    this.puzzleHintSquare = null;
    this.puzzleHintArrow = null;
    this.scene.syncBoard(this.puzzleGame.getBoard(), rec);
    this.syncSceneCapturedPieces(this.puzzleGame.serialize());

    if (verdict === 'solved') {
      this.puzzlePhase = 'solved';
      this.sound.play('puzzleSolved');
      const delta = this.puzzleUsedSolution ? null : this.recordPuzzleRatingOutcome(true);
      if (!this.puzzleProgress.solvedIds.includes(puzzle.id)) {
        this.puzzleProgress.solvedIds.push(puzzle.id);
        savePuzzleProgress(this.puzzleProgress);
      }
      this.syncGameOverEffect();
      this.syncEvalBarVisibility();
      const deltaText = delta !== null ? ` (Rating ${delta >= 0 ? '+' : ''}${delta})` : '';
      this.renderPuzzleHud(`★ Puzzle Solved!${deltaText}`, 'fb-solved');
      this.refreshHighlights();
      this.requestLiveEvaluation(true);
      return;
    }

    // verdict === 'correct_step'
    this.sound.play('puzzleCorrect');
    this.puzzleStepIndex += 1;
    this.renderPuzzleHud('✓ Great move! Keep going...', 'fb-correct');
    this.refreshHighlights();

    const replyMove = puzzle.solution[this.puzzleStepIndex];
    if (replyMove) {
      this.schedulePuzzleTimer(() => {
        if (this.mode !== 'puzzle' || !this.puzzleGame || this.currentPuzzle?.id !== puzzle.id) {
          return;
        }
        const replyRec = this.puzzleGame.makeMove(replyMove);
        this.puzzleStepIndex += 1;
        this.scene.syncBoard(this.puzzleGame.getBoard(), replyRec);
        this.playSoundForMove(replyRec);
        this.syncSceneCapturedPieces(this.puzzleGame.serialize());
        this.renderPuzzleHud('✓ Keep going — find the follow-up!', 'fb-correct');
        this.refreshHighlights();
        this.requestLiveEvaluation(true);
      }, 420);
    }
  }

  private handlePuzzleHint(): void {
    if (this.mode !== 'puzzle' || this.puzzlePhase !== 'solving' || !this.currentPuzzle) return;
    const expected = this.currentPuzzle.solution[this.puzzleStepIndex];
    if (!expected) return;

    this.selectedSquare = null;
    this.selectedLegalMoves = [];

    if (this.puzzleHintLevel === 0) {
      this.puzzleHintLevel = 1;
      this.puzzleHintSquare = expected.from;
      this.puzzleHintArrow = null;
      this.renderPuzzleHud(`💡 ${this.currentPuzzle.hintText}`, 'fb-hint');
    } else {
      this.puzzleHintLevel = 2;
      this.puzzleHintSquare = expected.from;
      this.puzzleHintArrow = { from: expected.from, to: expected.to };
      const promoText = expected.promotion ? `=${expected.promotion.toUpperCase()}` : '';
      this.renderPuzzleHud(
        `💡 Try ${expected.from}→${expected.to}${promoText} · ${this.currentPuzzle.hintText}`,
        'fb-hint'
      );
    }
    this.refreshHighlights();
  }

  private handlePuzzleSolution(): void {
    if (
      this.mode !== 'puzzle' ||
      !this.currentPuzzle ||
      !this.puzzleGame ||
      this.puzzlePhase === 'solved' ||
      this.puzzlePhase === 'revealed'
    ) {
      return;
    }

    const puzzle = this.currentPuzzle;
    this.clearPuzzleTimers();
    this.puzzleUsedSolution = true;
    this.recordPuzzleRatingOutcome(false);
    this.puzzlePhase = 'revealed';
    this.selectedSquare = null;
    this.selectedLegalMoves = [];
    this.puzzleHintSquare = null;

    const playRemainingStep = () => {
      if (this.mode !== 'puzzle' || !this.puzzleGame || this.currentPuzzle?.id !== puzzle.id) {
        return;
      }
      const nextMove = puzzle.solution[this.puzzleStepIndex];
      if (!nextMove) {
        this.puzzleHintArrow = null;
        this.syncEvalBarVisibility();
        this.renderPuzzleHud('Solution shown — click Retry or Next Puzzle!', 'fb-hint');
        this.refreshHighlights();
        this.requestLiveEvaluation(true);
        return;
      }
      this.puzzleHintArrow = { from: nextMove.from, to: nextMove.to };
      this.refreshHighlights();

      this.schedulePuzzleTimer(() => {
        if (this.mode !== 'puzzle' || !this.puzzleGame || this.currentPuzzle?.id !== puzzle.id) {
          return;
        }
        const rec = this.puzzleGame.makeMove(nextMove);
        this.puzzleStepIndex += 1;
        this.scene.syncBoard(this.puzzleGame.getBoard(), rec);
        this.playSoundForMove(rec);
        this.syncSceneCapturedPieces(this.puzzleGame.serialize());
        this.refreshHighlights();
        playRemainingStep();
      }, 480);
    };

    this.renderPuzzleHud('Playing solution line...', 'fb-hint');
    playRemainingStep();
  }

  private handlePuzzleAnalyzePosition(): void {
    if (!this.currentPuzzle) return;
    // Load the post-setup puzzle position into Analysis mode so the user can explore any line
    const g = new FideChessGame(this.currentPuzzle.fen);
    g.makeMove(this.currentPuzzle.setupMove);
    this.enterAnalysisMode(g, {
      title: `Puzzle: ${this.currentPuzzle.title}`,
      whiteName: 'White',
      blackName: 'Black',
      sourceMoveCount: g.getHistory().length,
    });
  }

  private renderPuzzleHud(feedbackText?: string, feedbackClass?: string): void {
    if (!this.currentPuzzle) return;
    const p = this.currentPuzzle;

    // Top bar pills
    this.el.roleBadge.className = 'badge badge-gold';
    this.el.roleBadge.textContent = '3D Puzzles';
    this.el.roomNameLabel.textContent = `${p.title} (${p.rating})`;
    this.el.btnCopyInvite.classList.add('hidden');
    this.el.spectatorCountPill.classList.add('hidden');
    this.el.btnCamPlayer.textContent = 'My Side';

    // Stats row
    this.el.puzzleRatingVal.textContent = String(this.puzzleProgress.rating);
    this.el.puzzleStreakVal.textContent =
      this.puzzleProgress.streak > 0 ? `${this.puzzleProgress.streak} 🔥` : '0';
    this.el.puzzleBestStreakVal.textContent = String(this.puzzleProgress.bestStreak);

    // Current puzzle card
    this.el.puzzleTitle.textContent = p.title;
    this.el.puzzleTargetRating.textContent = `★ ${p.rating}`;
    const isWhite = this.puzzlePlayerColor === 'w';
    this.el.puzzleTurnBadge.className = `badge ${isWhite ? 'badge-white' : 'badge-black'}`;
    this.el.puzzleTurnBadge.textContent = isWhite ? 'White to move' : 'Black to move';
    this.el.puzzleTags.innerHTML = p.themes
      .map((t) => `<span class="puzzle-tag">${escapeHtml(PUZZLE_THEME_LABEL[t] ?? t)}</span>`)
      .join('');

    if (feedbackText !== undefined) {
      this.el.puzzleFeedback.textContent = feedbackText;
      this.el.puzzleFeedback.className = `puzzle-feedback${feedbackClass ? ` ${feedbackClass}` : ''}`;
    }

    const solving = this.puzzlePhase === 'solving';
    this.el.btnPuzzleHint.disabled = !solving;
    this.el.btnPuzzleSolution.disabled = !solving;

    // Sync mobile compact strips cleanly for puzzle play
    this.el.compactTopDot.className = `piece-dot ${isWhite ? 'dot-black' : 'dot-white'}`;
    this.el.compactBottomDot.className = `piece-dot ${isWhite ? 'dot-white' : 'dot-black'}`;
    this.el.compactTopName.textContent = p.title;
    this.el.compactBottomName.textContent = `Rating ${this.puzzleProgress.rating}`;
    this.el.compactTopCap.textContent = '';
    this.el.compactBottomCap.textContent = '';
    this.el.compactTopClock.textContent = `★ ${p.rating}`;
    this.el.compactBottomClock.textContent = `🔥 ${this.puzzleProgress.streak}`;
    this.el.compactTopClock.classList.remove('clock-active', 'clock-low');
    this.el.compactBottomClock.classList.remove('clock-active', 'clock-low');
    this.el.compactStatus.textContent =
      this.puzzlePhase === 'solved'
        ? '★ Solved!'
        : this.puzzlePhase === 'revealed'
          ? 'Solution Shown'
          : `${isWhite ? 'White' : 'Black'} to move`;
    this.el.compactTopBar.classList.remove('in-check');

    const compactBtn = this.el.btnCompactAction as HTMLButtonElement;
    compactBtn.classList.remove('hidden');
    if (this.puzzlePhase === 'solved' || this.puzzlePhase === 'revealed') {
      compactBtn.textContent = 'Next →';
      compactBtn.onclick = () => this.loadNextPuzzle(p.id);
    } else {
      compactBtn.textContent = 'Hint';
      compactBtn.onclick = () => this.handlePuzzleHint();
    }
  }

  // =========================================================================
  // Saved Game History Archive & Checkmate / Result Summary Modal
  // =========================================================================

  private openArchiveModal(): void {
    this.resetClearArchiveButton();
    this.renderArchiveList();
    this.el.archiveModal.classList.remove('hidden');
  }

  private resetClearArchiveButton(): void {
    this.clearArchiveConfirmArmed = false;
    if (this.clearArchiveConfirmTimer !== null) {
      window.clearTimeout(this.clearArchiveConfirmTimer);
      this.clearArchiveConfirmTimer = null;
    }
    this.el.btnClearArchive.textContent = 'Clear All';
  }

  private renderArchiveList(): void {
    const games = loadSavedGames();
    this.el.archiveCountPill.textContent = `${games.length} ${games.length === 1 ? 'game' : 'games'}`;
    this.el.btnClearArchive.classList.toggle('hidden', games.length === 0);
    this.updateLobbyToolBadges();

    if (games.length === 0) {
      this.el.archiveList.innerHTML =
        '<div class="empty-state">No completed games saved yet. Finish any Online, AI, or Local match to see it here!</div>';
      return;
    }

    this.el.archiveList.innerHTML = '';
    for (const g of games) {
      const row = document.createElement('div');
      row.className = 'archive-row';

      const resLabel = g.result === '1/2-1/2' ? '½-½' : g.result;
      const resClass =
        g.result === '1-0' ? 'res-white' : g.result === '0-1' ? 'res-black' : 'res-draw';
      const modeBadge =
        g.mode === 'ai'
          ? '<span class="badge badge-ai">AI</span>'
          : g.mode === 'online'
            ? '<span class="badge badge-spec">Online</span>'
            : '<span class="badge badge-muted">Local</span>';
      const variantBadge =
        g.variant === 'chess960' ? '<span class="badge badge-gold">960</span>' : '';
      const openingText =
        g.openingEco && g.openingName ? `${g.openingEco} ${g.openingName}` : null;
      const accText =
        g.whiteAccuracy !== undefined && g.blackAccuracy !== undefined
          ? `Acc ${g.whiteAccuracy.toFixed(0)}% / ${g.blackAccuracy.toFixed(0)}%`
          : null;
      const fullMoves = Math.ceil(g.moveCount / 2);
      const metaParts = [
        `${fullMoves} ${fullMoves === 1 ? 'move' : 'moves'}`,
        ...(openingText ? [openingText] : []),
        ...(accText ? [accText] : []),
        formatSavedDate(g.playedAt),
      ];

      row.innerHTML = `
        <div class="archive-row-left">
          <span class="archive-result-pill ${resClass}">${escapeHtml(resLabel)}</span>
          <div class="archive-info">
            <div class="archive-matchup">
              <span>${escapeHtml(g.whiteName)} vs ${escapeHtml(g.blackName)}</span>
              ${modeBadge}
              ${variantBadge}
            </div>
            <div class="archive-meta">${metaParts.map((p) => `<span>${escapeHtml(p)}</span>`).join('<span>·</span>')}</div>
          </div>
        </div>
        <div class="archive-row-actions">
          <button type="button" class="btn btn-xs btn-gold" data-act="review">Review</button>
          <button type="button" class="btn btn-xs btn-ghost" data-act="copy">Copy PGN</button>
          <button type="button" class="btn btn-xs btn-ghost" data-act="export">.pgn</button>
          <button type="button" class="btn btn-xs btn-danger" data-act="delete" title="Delete saved game">✕</button>
        </div>
      `;

      row.querySelector('[data-act="review"]')!.addEventListener('click', () => {
        this.el.archiveModal.classList.add('hidden');
        this.startAnalysisFromSavedGame(g);
      });
      row.querySelector('[data-act="copy"]')!.addEventListener('click', () => {
        navigator.clipboard?.writeText(g.pgn).catch(() => {});
        this.toast('PGN copied from Game History!');
      });
      row.querySelector('[data-act="export"]')!.addEventListener('click', () => {
        this.downloadPgnFile(g.pgn, `chess-${g.mode}-${g.id.slice(0, 8)}.pgn`);
      });
      row.querySelector('[data-act="delete"]')!.addEventListener('click', () => {
        deleteSavedGame(g.id);
        this.renderArchiveList();
      });

      this.el.archiveList.appendChild(row);
    }
  }

  private getCurrentMatchPlayers(): {
    whiteName: string;
    blackName: string;
    playerColor: Color | 'both' | 'spectator';
  } {
    if (this.mode === 'online' && this.room) {
      return {
        whiteName: this.room.white?.name ?? 'White',
        blackName: this.room.black?.name ?? 'Black',
        playerColor: this.room.yourRole,
      };
    }
    if (this.mode === 'ai') {
      const bot = getAiProfile(this.aiDifficulty);
      const human = this.getHumanDisplayName();
      const botLabel = `${bot.name} (${bot.eloLabel})`;
      return {
        whiteName: this.aiHumanColor === 'w' ? human : botLabel,
        blackName: this.aiHumanColor === 'b' ? human : botLabel,
        playerColor: this.aiHumanColor,
      };
    }
    return {
      whiteName: 'White (Local)',
      blackName: 'Black (Local)',
      playerColor: 'both',
    };
  }

  private maybeAutoSaveCompletedGame(): void {
    if (this.currentMatchSavedGameId !== null) return;
    if (this.mode !== 'online' && this.mode !== 'ai' && this.mode !== 'local') return;

    const state = this.getActiveGameState();
    if (!state) return;
    if (state.result === '*' || state.termination === 'aborted' || state.history.length < 1) {
      return;
    }

    const { whiteName, blackName, playerColor } = this.getCurrentMatchPlayers();
    const pgn = this.buildCurrentPgn() ?? '';
    const startKey = state.initialFen.trim().split(/\s+/).slice(0, 4).join(' ');
    const opening =
      startKey === STANDARD_START_KEY && state.variant !== 'chess960'
        ? detectOpening(state.history)
        : null;

    const moves: MoveInput[] = state.history.map((m) => ({
      from: m.from,
      to: m.isCastling && m.castlingRookFrom ? m.castlingRookFrom : m.to,
      ...(m.promotion ? { promotion: m.promotion } : {}),
    }));

    const saved = saveCompletedGame({
      mode: this.mode,
      variant: state.variant ?? 'standard',
      whiteName,
      blackName,
      playerColor,
      result: state.result,
      termination: state.termination,
      openingEco: opening?.eco,
      openingName: opening
        ? opening.variation
          ? `${opening.name}: ${opening.variation}`
          : opening.name
        : undefined,
      moveCount: state.history.length,
      initialFen: state.initialFen,
      pgn,
      moves,
    });
    this.currentMatchSavedGameId = saved.id;
    this.updateLobbyToolBadges();
  }

  private maybeFinalizeMatchUi(justEnded: boolean): void {
    this.maybeAutoSaveCompletedGame();

    if (!justEnded) return;
    if (this.mode !== 'online' && this.mode !== 'ai' && this.mode !== 'local') return;
    const state = this.getActiveGameState();
    if (!state || !this.isStateGameOver(state)) return;

    const key = `${this.mode}:${this.room?.code ?? ''}:${state.history.length}:${state.result}:${state.termination ?? ''}`;
    if (this.resultModalShownKey === key) return;
    this.resultModalShownKey = key;

    if (this.resultModalTimer !== null) {
      window.clearTimeout(this.resultModalTimer);
    }
    // Brief 650ms beat so players enjoy the 3D Checkmate King-Topple & Victory Shimmer first!
    this.resultModalTimer = window.setTimeout(() => {
      this.resultModalTimer = null;
      if (this.mode === 'lobby' || this.mode === 'puzzle' || this.mode === 'analysis') return;
      const latest = this.getActiveGameState();
      if (!latest || !this.isStateGameOver(latest)) return;
      this.showResultModal(latest);
    }, 650);
  }

  private showResultModal(state: SerializedGameState): void {
    const { whiteName, blackName, playerColor } = this.getCurrentMatchPlayers();
    const isAborted = state.termination === 'aborted';

    let icon = '½';
    let title = 'Draw';
    if (isAborted) {
      icon = '⊘';
      title = 'Game Aborted';
    } else if (state.winner === 'w' || state.result === '1-0') {
      icon = '♔';
      title = 'White Wins!';
    } else if (state.winner === 'b' || state.result === '0-1') {
      icon = '♚';
      title = 'Black Wins!';
    }

    this.el.resultModalIcon.textContent = icon;
    this.el.resultModalTitle.textContent = title;
    this.el.resultModalSub.textContent = this.prettyTermination(state.termination, state.winner);
    this.el.resultWhiteName.textContent = whiteName;
    this.el.resultBlackName.textContent = blackName;
    this.el.resultScorePill.textContent = isAborted
      ? 'Aborted'
      : state.result === '1/2-1/2'
        ? '½–½'
        : state.result;

    // Meta badges (move count, ECO opening, Chess960)
    const badges: string[] = [];
    const fullMoves = Math.ceil(state.history.length / 2);
    badges.push(`<span class="badge badge-muted">${fullMoves} ${fullMoves === 1 ? 'move' : 'moves'}</span>`);
    if (state.variant === 'chess960') {
      badges.push(
        `<span class="badge badge-gold">Chess960${state.chess960Index !== undefined ? ` #${state.chess960Index}` : ''}</span>`
      );
    } else {
      const startKey = state.initialFen.trim().split(/\s+/).slice(0, 4).join(' ');
      const opening = startKey === STANDARD_START_KEY ? detectOpening(state.history) : null;
      if (opening) {
        const name = opening.variation ? `${opening.name}: ${opening.variation}` : opening.name;
        badges.push(`<span class="badge badge-gold">${escapeHtml(opening.eco)} · ${escapeHtml(name)}</span>`);
      }
    }
    this.el.resultMetaBadges.innerHTML = badges.join('');

    const hasMoves = state.history.length > 0;
    const canRematch =
      (this.mode === 'local' || this.mode === 'ai') ||
      (this.mode === 'online' && (playerColor === 'w' || playerColor === 'b'));

    this.el.btnResultAnalyze.classList.toggle('hidden', !hasMoves || isAborted);
    this.el.btnResultRematch.classList.toggle('hidden', !canRematch);
    this.el.btnResultRematch.textContent = this.mode === 'local' ? 'New Local Game' : 'Rematch';
    this.el.btnResultCopyPgn.classList.toggle('hidden', !hasMoves);
    this.el.btnResultExportPgn.classList.toggle('hidden', !hasMoves);

    this.el.resultModal.classList.remove('hidden');
  }

  private hideResultModal(): void {
    if (this.resultModalTimer !== null) {
      window.clearTimeout(this.resultModalTimer);
      this.resultModalTimer = null;
    }
    this.el.resultModal.classList.add('hidden');
  }

  private downloadPgnFile(pgn: string, filename: string): void {
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  private openPromotionModal(from: string, to: string, color: Color, isPremove = false): void {
    this.pendingPromotion = { from, to, color, isPremove };
    this.el.promoModalTitle.textContent = isPremove
      ? 'Choose Premove Promotion'
      : 'Choose Promotion Piece';
    this.el.promoModalSub.textContent = isPremove
      ? 'Queued promotion — FIDE-validated when your turn begins'
      : 'FIDE Art. 3.7.3.3 — Replace pawn with Queen, Rook, Bishop, or Knight';
    const icons: Record<PromotionPiece, string> = {
      q: PIECE_UNICODE[color].q,
      r: PIECE_UNICODE[color].r,
      b: PIECE_UNICODE[color].b,
      n: PIECE_UNICODE[color].n,
    };
    document.querySelectorAll<HTMLButtonElement>('[data-promo]').forEach((btn) => {
      const p = btn.dataset.promo as PromotionPiece;
      const iconEl = btn.querySelector('.promo-icon');
      if (iconEl) iconEl.textContent = icons[p];
    });
    this.el.promoModal.classList.remove('hidden');
  }

  private hidePromotionModal(): void {
    this.pendingPromotion = null;
    this.el.promoModal.classList.add('hidden');
  }

  private resetResignButton(): void {
    this.resignConfirmArmed = false;
    if (this.resignConfirmTimer !== null) {
      clearTimeout(this.resignConfirmTimer);
      this.resignConfirmTimer = null;
    }
    this.el.btnResign.textContent = 'Resign';
  }

  private applyPgnResultOverride(pgn: string, result: GameResult): string {
    if (result === '*') return pgn;
    return pgn
      .replace(/\[Result "[^"]*"\]/, `[Result "${result}"]`)
      .replace(/(\s)\*\s*$/, `$1${result}\n`);
  }

  private buildCurrentPgn(): string | null {
    if (this.mode === 'local' && this.localGame) {
      return this.localGame.toPgn({ Event: 'Local 3D FIDE Chess' });
    }
    if (this.mode === 'ai' && this.aiGame) {
      const bot = getAiProfile(this.aiDifficulty);
      const humanName = this.getHumanDisplayName();
      const botName = `${bot.name} (AI ${bot.eloLabel})`;
      return this.aiGame.toPgn({
        Event: `Grandmaster 3D Chess vs ${bot.name}`,
        White: this.aiHumanColor === 'w' ? humanName : botName,
        Black: this.aiHumanColor === 'b' ? humanName : botName,
        TimeControl:
          this.aiTimeControl.initialMs > 0
            ? `${Math.floor(this.aiTimeControl.initialMs / 1000)}+${Math.floor(this.aiTimeControl.incrementMs / 1000)}`
            : '-',
      });
    }
    if (this.mode === 'analysis' && this.analysisGame && this.analysisMeta) {
      const raw = this.analysisGame.toPgn({
        Event: this.analysisMeta.title,
        White: this.analysisMeta.whiteName,
        Black: this.analysisMeta.blackName,
        ...(this.analysisMeta.terminationOverride
          ? { Termination: this.analysisMeta.terminationOverride }
          : {}),
      });
      if (
        this.analysisGame.getResult() === '*' &&
        this.analysisMeta.resultOverride &&
        this.analysisMeta.resultOverride !== '*' &&
        this.analysisGame.getHistory().length === this.analysisMeta.sourceMoveCount
      ) {
        return this.applyPgnResultOverride(raw, this.analysisMeta.resultOverride);
      }
      return raw;
    }
    if (this.mode === 'online' && this.room) {
      const g = new FideChessGame(this.room.game.initialFen, {
        variant: this.room.variant,
        chess960Index: this.room.chess960Index,
      });
      for (const h of this.room.game.history) {
        const toSq = h.isCastling && h.castlingRookFrom ? h.castlingRookFrom : h.to;
        g.makeMove({ from: h.from, to: toSq, promotion: h.promotion });
      }
      const raw = g.toPgn({
        Event: this.room.name,
        White: this.room.white?.name ?? 'White',
        Black: this.room.black?.name ?? 'Black',
        ...(this.room.game.termination ? { Termination: this.room.game.termination } : {}),
      });
      return this.applyPgnResultOverride(raw, this.room.game.result);
    }
    return null;
  }

  private prettyTermination(term: string | null, winner: Color | null): string {
    const winName = winner === 'w' ? 'White wins' : winner === 'b' ? 'Black wins' : 'Draw';
    switch (term) {
      case 'checkmate':
        return `${winName} by Checkmate (FIDE Art. 5.1.1)`;
      case 'resignation':
        return `${winName} by Resignation (FIDE Art. 5.1.2)`;
      case 'timeout':
        return `${winName} on Time (FIDE Art. 6.9)`;
      case 'timeout_insufficient_material':
        return 'Draw — Flag fell, but opponent cannot checkmate (FIDE Art. 6.9)';
      case 'stalemate':
        return 'Draw by Stalemate (FIDE Art. 5.2.1)';
      case 'dead_position':
        return 'Draw — Dead Position / Insufficient Mating Material (FIDE Art. 5.2.2)';
      case 'agreement':
        return 'Draw by Mutual Agreement (FIDE Art. 9.1)';
      case 'threefold_repetition':
        return 'Draw Claimed — Threefold Repetition (FIDE Art. 9.2)';
      case 'fivefold_repetition':
        return 'Automatic Draw — Fivefold Repetition (FIDE Art. 9.6.1)';
      case 'fifty_move_rule':
        return 'Draw Claimed — 50-Move Rule (FIDE Art. 9.3)';
      case 'seventy_five_move_rule':
        return 'Automatic Draw — 75-Move Rule (FIDE Art. 9.6.2)';
      case 'abandonment':
        return `${winName} — Opponent disconnected`;
      case 'aborted':
        return 'Game aborted before move 2';
      default:
        return winName;
    }
  }

  private toast(text: string, isError = false): void {
    const div = document.createElement('div');
    div.className = `toast ${isError ? 'toast-error' : ''}`;
    div.textContent = text;
    this.el.toastContainer.appendChild(div);
    window.setTimeout(() => div.remove(), 3600);
  }
}

const app = new ChessApp();
app.init();
