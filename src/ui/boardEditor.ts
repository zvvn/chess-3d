import {
  FideChessGame,
  INITIAL_FEN,
  validateCustomPosition,
  type CastlingRights,
  type ChessVariant,
  type Color,
  type Piece,
  type PieceType,
} from '../../shared/chess/index.js';

export interface BoardEditorCallbacks {
  onAnalyze: (fen: string, variant: ChessVariant) => void;
  onPlayAi: (fen: string, variant: ChessVariant) => void;
  onCopyFen?: (fen: string) => void;
}

type Brush = Piece | 'erase';

const FILES = 'abcdefgh';

const WHITE_BRUSHES: readonly PieceType[] = ['k', 'q', 'r', 'b', 'n', 'p'];
const BLACK_BRUSHES: readonly PieceType[] = ['k', 'q', 'r', 'b', 'n', 'p'];

const PIECE_GLYPH: Record<Color, Record<PieceType, string>> = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

const PIECE_LABEL: Record<PieceType, string> = {
  k: 'King',
  q: 'Queen',
  r: 'Rook',
  b: 'Bishop',
  n: 'Knight',
  p: 'Pawn',
};

function samePiece(a: Piece | null, b: Piece | null): boolean {
  return Boolean(a && b && a.color === b.color && a.type === b.type);
}

/**
 * Interactive 2D Board Editor mounted inside the Study / Position Setup modal.
 * Supports click & drag-painting with all 12 piece brushes + Eraser, Start Pos / Clear / Flip,
 * Side-to-Move toggle, Castling Rights checkboxes, live `validateCustomPosition` checks,
 * live FEN readout, and 1-click Analyze / Play vs AI handoffs.
 */
export class BoardEditor {
  private container: HTMLElement;
  private callbacks: BoardEditorCallbacks;

  private board: (Piece | null)[] = new Array(64).fill(null);
  private turn: Color = 'w';
  private castling: CastlingRights = { wK: true, wQ: true, bK: true, bQ: true };
  private flipped = false;
  private activeBrush: Brush = { color: 'w', type: 'q' };

  private isPainting = false;
  private dragMode: 'place' | 'erase' = 'place';
  private lastValidation:
    | { ok: true; fen: string; variant: ChessVariant }
    | { ok: false; error: string } = { ok: true, fen: INITIAL_FEN, variant: 'standard' };

  private boardGridEl!: HTMLElement;
  private brushButtons: HTMLButtonElement[] = [];
  private turnWhiteBtn!: HTMLButtonElement;
  private turnBlackBtn!: HTMLButtonElement;
  private castleChecks!: {
    wK: HTMLInputElement;
    wQ: HTMLInputElement;
    bK: HTMLInputElement;
    bQ: HTMLInputElement;
  };
  private fenOutputEl!: HTMLInputElement;
  private validationEl!: HTMLElement;
  private analyzeBtn!: HTMLButtonElement;
  private playAiBtn!: HTMLButtonElement;
  private copyFenBtn!: HTMLButtonElement;

  private onWindowPointerUp = (): void => {
    this.isPainting = false;
  };

  constructor(container: HTMLElement, callbacks: BoardEditorCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.resetToStartPosition(false);
    this.buildDom();
    this.renderAll();
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);
  }

  public dispose(): void {
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);
  }

  public loadFromFen(fen: string): boolean {
    try {
      const game = new FideChessGame(fen);
      const state = game.serialize();
      this.board = game.getBoard();
      this.turn = state.turn;
      this.castling = { ...state.castling };
      this.renderAll();
      return true;
    } catch {
      return false;
    }
  }

  public resetToStartPosition(render = true): void {
    const start = new FideChessGame(INITIAL_FEN);
    this.board = start.getBoard();
    this.turn = 'w';
    this.castling = { wK: true, wQ: true, bK: true, bQ: true };
    if (render) this.renderAll();
  }

  public clearBoard(): void {
    this.board = new Array(64).fill(null);
    this.castling = { wK: false, wQ: false, bK: false, bQ: false };
    this.renderAll();
  }

  private buildDom(): void {
    this.container.innerHTML = `
      <div class="board-editor">
        <div class="board-editor-left">
          <div class="editor-palette-group">
            <div class="editor-palette-row" data-palette="w" aria-label="White pieces"></div>
            <div class="editor-palette-row" data-palette="b" aria-label="Black pieces"></div>
          </div>
          <div class="editor-board-wrap">
            <div id="editor-board-grid" class="editor-board-grid" role="grid" aria-label="2D Chess Board Editor"></div>
          </div>
          <div class="editor-board-tools">
            <button type="button" class="btn btn-xs btn-ghost editor-brush-erase" data-brush="erase" title="Eraser brush (or right-click any square)">
              ✕ Eraser
            </button>
            <button type="button" id="btn-editor-start" class="btn btn-xs btn-ghost">Start Pos</button>
            <button type="button" id="btn-editor-clear" class="btn btn-xs btn-ghost">Clear</button>
            <button type="button" id="btn-editor-flip" class="btn btn-xs btn-ghost">⇅ Flip</button>
          </div>
        </div>

        <div class="board-editor-right">
          <div class="editor-control-block">
            <span class="editor-label">Side to Move</span>
            <div class="editor-segmented">
              <button type="button" id="btn-editor-turn-w" class="editor-seg-btn active">♔ White</button>
              <button type="button" id="btn-editor-turn-b" class="editor-seg-btn">♚ Black</button>
            </div>
          </div>

          <div class="editor-control-block">
            <span class="editor-label">Castling Rights</span>
            <div class="editor-castling-grid">
              <label class="check-label"><input type="checkbox" id="editor-castle-wk" checked /><span>White O-O (K)</span></label>
              <label class="check-label"><input type="checkbox" id="editor-castle-wq" checked /><span>White O-O-O (Q)</span></label>
              <label class="check-label"><input type="checkbox" id="editor-castle-bk" checked /><span>Black O-O (k)</span></label>
              <label class="check-label"><input type="checkbox" id="editor-castle-bq" checked /><span>Black O-O-O (q)</span></label>
            </div>
          </div>

          <div class="editor-control-block">
            <div class="editor-fen-head">
              <span class="editor-label">Live FEN</span>
              <button type="button" id="btn-editor-copy-fen" class="btn btn-xs btn-ghost">Copy FEN</button>
            </div>
            <input id="editor-fen-output" class="editor-fen-input" type="text" readonly aria-label="Generated FEN" />
          </div>

          <div id="editor-validation-banner" class="editor-validation valid"></div>

          <div class="editor-tip">
            Tip: Click or drag to paint pieces. Right-click any square to erase.
          </div>

          <div class="editor-cta-row">
            <button type="button" id="btn-editor-analyze" class="btn btn-sm btn-gold">Analyze Position</button>
            <button type="button" id="btn-editor-play-ai" class="btn btn-sm btn-ghost">Play vs AI</button>
          </div>
        </div>
      </div>
    `;

    this.boardGridEl = this.container.querySelector('#editor-board-grid')!;
    this.turnWhiteBtn = this.container.querySelector('#btn-editor-turn-w')!;
    this.turnBlackBtn = this.container.querySelector('#btn-editor-turn-b')!;
    this.castleChecks = {
      wK: this.container.querySelector('#editor-castle-wk')!,
      wQ: this.container.querySelector('#editor-castle-wq')!,
      bK: this.container.querySelector('#editor-castle-bk')!,
      bQ: this.container.querySelector('#editor-castle-bq')!,
    };
    this.fenOutputEl = this.container.querySelector('#editor-fen-output')!;
    this.validationEl = this.container.querySelector('#editor-validation-banner')!;
    this.analyzeBtn = this.container.querySelector('#btn-editor-analyze')!;
    this.playAiBtn = this.container.querySelector('#btn-editor-play-ai')!;
    this.copyFenBtn = this.container.querySelector('#btn-editor-copy-fen')!;

    // Populate the 12 piece brush buttons
    const whiteRow = this.container.querySelector('[data-palette="w"]')!;
    const blackRow = this.container.querySelector('[data-palette="b"]')!;
    this.brushButtons = [];

    const addBrushBtn = (parent: Element, color: Color, type: PieceType) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `editor-brush-btn piece-${color}`;
      btn.dataset.color = color;
      btn.dataset.type = type;
      btn.title = `${color === 'w' ? 'White' : 'Black'} ${PIECE_LABEL[type]}`;
      btn.textContent = PIECE_GLYPH[color][type];
      btn.addEventListener('click', () => {
        this.activeBrush = { color, type };
        this.renderPaletteState();
      });
      parent.appendChild(btn);
      this.brushButtons.push(btn);
    };

    for (const type of WHITE_BRUSHES) addBrushBtn(whiteRow, 'w', type);
    for (const type of BLACK_BRUSHES) addBrushBtn(blackRow, 'b', type);

    const eraseBtn = this.container.querySelector<HTMLButtonElement>('[data-brush="erase"]')!;
    eraseBtn.addEventListener('click', () => {
      this.activeBrush = 'erase';
      this.renderPaletteState();
    });
    this.brushButtons.push(eraseBtn);

    // Utility buttons
    this.container.querySelector('#btn-editor-start')!.addEventListener('click', () => {
      this.resetToStartPosition(true);
    });
    this.container.querySelector('#btn-editor-clear')!.addEventListener('click', () => {
      this.clearBoard();
    });
    this.container.querySelector('#btn-editor-flip')!.addEventListener('click', () => {
      this.flipped = !this.flipped;
      this.renderBoard();
    });

    // Side to move
    this.turnWhiteBtn.addEventListener('click', () => {
      this.turn = 'w';
      this.renderControlsAndValidation();
    });
    this.turnBlackBtn.addEventListener('click', () => {
      this.turn = 'b';
      this.renderControlsAndValidation();
    });

    // Castling checkboxes
    (['wK', 'wQ', 'bK', 'bQ'] as const).forEach((key) => {
      this.castleChecks[key].addEventListener('change', () => {
        this.castling[key] = this.castleChecks[key].checked;
        this.renderControlsAndValidation();
      });
    });

    // Copy FEN & action handoffs
    this.copyFenBtn.addEventListener('click', () => {
      const fen = this.fenOutputEl.value;
      if (!fen) return;
      navigator.clipboard?.writeText(fen).catch(() => {});
      this.callbacks.onCopyFen?.(fen);
    });

    this.analyzeBtn.addEventListener('click', () => {
      if (!this.lastValidation.ok) return;
      this.callbacks.onAnalyze(this.lastValidation.fen, this.lastValidation.variant);
    });

    this.playAiBtn.addEventListener('click', () => {
      if (!this.lastValidation.ok) return;
      this.callbacks.onPlayAi(this.lastValidation.fen, this.lastValidation.variant);
    });
  }

  private applyBrushAt(idx: number, mode: 'place' | 'erase'): void {
    if (idx < 0 || idx >= 64) return;
    if (mode === 'erase' || this.activeBrush === 'erase') {
      if (this.board[idx] === null) return;
      this.board[idx] = null;
    } else {
      const brushPiece: Piece = { color: this.activeBrush.color, type: this.activeBrush.type };
      if (samePiece(this.board[idx], brushPiece)) return;
      this.board[idx] = brushPiece;
    }
    this.renderBoard();
    this.renderControlsAndValidation();
  }

  private renderAll(): void {
    this.renderPaletteState();
    this.renderBoard();
    this.renderControlsAndValidation();
  }

  private renderPaletteState(): void {
    for (const btn of this.brushButtons) {
      if (btn.dataset.brush === 'erase') {
        btn.classList.toggle('active', this.activeBrush === 'erase');
      } else {
        const isMatch =
          this.activeBrush !== 'erase' &&
          btn.dataset.color === this.activeBrush.color &&
          btn.dataset.type === this.activeBrush.type;
        btn.classList.toggle('active', isMatch);
      }
    }
  }

  private renderBoard(): void {
    this.boardGridEl.innerHTML = '';

    for (let row = 0; row < 8; row++) {
      const rank = this.flipped ? row : 7 - row;
      for (let col = 0; col < 8; col++) {
        const file = this.flipped ? 7 - col : col;
        const idx = rank * 8 + file;
        const isLight = (rank + file) % 2 === 1;
        const piece = this.board[idx];

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `editor-sq ${isLight ? 'sq-light' : 'sq-dark'}`;
        cell.dataset.index = String(idx);
        cell.dataset.square = `${FILES[file]}${rank + 1}`;
        cell.setAttribute('aria-label', `${FILES[file]}${rank + 1}`);

        if (col === 0) {
          const rankLbl = document.createElement('span');
          rankLbl.className = 'editor-coord editor-coord-rank';
          rankLbl.textContent = String(rank + 1);
          cell.appendChild(rankLbl);
        }
        if (row === 7) {
          const fileLbl = document.createElement('span');
          fileLbl.className = 'editor-coord editor-coord-file';
          fileLbl.textContent = FILES[file];
          cell.appendChild(fileLbl);
        }

        if (piece) {
          const glyph = document.createElement('span');
          glyph.className = `editor-piece piece-${piece.color}`;
          glyph.textContent = PIECE_GLYPH[piece.color][piece.type];
          cell.appendChild(glyph);
        }

        cell.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.applyBrushAt(idx, 'erase');
        });

        cell.addEventListener('pointerdown', (e) => {
          if (e.button === 2) {
            e.preventDefault();
            this.applyBrushAt(idx, 'erase');
            return;
          }
          if (e.button !== 0 && e.pointerType !== 'touch') return;
          e.preventDefault();
          this.isPainting = true;
          if (this.activeBrush === 'erase') {
            this.dragMode = 'erase';
          } else {
            // Clicking a square that already holds the selected brush piece toggles it off
            this.dragMode = samePiece(this.board[idx], this.activeBrush) ? 'erase' : 'place';
          }
          this.applyBrushAt(idx, this.dragMode);
        });

        cell.addEventListener('pointerenter', (e) => {
          if (!this.isPainting) return;
          if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
            this.isPainting = false;
            return;
          }
          this.applyBrushAt(idx, this.dragMode);
        });

        this.boardGridEl.appendChild(cell);
      }
    }
  }

  private renderControlsAndValidation(): void {
    this.turnWhiteBtn.classList.toggle('active', this.turn === 'w');
    this.turnBlackBtn.classList.toggle('active', this.turn === 'b');

    this.castleChecks.wK.checked = this.castling.wK;
    this.castleChecks.wQ.checked = this.castling.wQ;
    this.castleChecks.bK.checked = this.castling.bK;
    this.castleChecks.bQ.checked = this.castling.bQ;

    const validation = validateCustomPosition(this.board, this.turn, this.castling);
    this.lastValidation = validation;

    if (validation.ok) {
      this.fenOutputEl.value = validation.fen;
      this.validationEl.className = 'editor-validation valid';
      this.validationEl.textContent =
        validation.variant === 'chess960'
          ? '✓ Valid Chess960 Position'
          : '✓ Valid Standard Position';
      this.analyzeBtn.disabled = false;
      this.playAiBtn.disabled = false;
      this.copyFenBtn.disabled = false;
    } else {
      this.fenOutputEl.value = '';
      this.fenOutputEl.placeholder = 'Fix position issues below to generate FEN...';
      this.validationEl.className = 'editor-validation invalid';
      this.validationEl.textContent = `⚠ ${validation.error}`;
      this.analyzeBtn.disabled = true;
      this.playAiBtn.disabled = true;
      this.copyFenBtn.disabled = true;
    }
  }
}
