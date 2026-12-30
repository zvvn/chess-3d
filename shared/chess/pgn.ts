import { findChess960Index } from './chess960.js';
import { FideChessGame, INITIAL_FEN, validateCustomPosition } from './engine.js';
import type {
  ChessVariant,
  GameResult,
  LegalMove,
  MoveRecord,
  PieceType,
  PromotionPiece,
  SerializedGameState,
} from './types.js';

export type ParsedPgnResult =
  | {
      ok: true;
      headers: Record<string, string>;
      initialFen: string;
      variant: ChessVariant;
      chess960Index?: number;
      history: MoveRecord[];
      finalFen: string;
      result: GameResult;
    }
  | { ok: false; error: string };

const RESULT_MARKERS: ReadonlySet<string> = new Set(['1-0', '0-1', '1/2-1/2', '*']);

const SAN_REGEX = /^([NBRQK])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=?([NBRQnbrq]))?$/;

function isChess960HeaderValue(val?: string): boolean {
  if (!val) return false;
  const normalized = val.trim().toLowerCase().replace(/[\s_-]+/g, '');
  return (
    normalized === 'chess960' ||
    normalized === 'fischerandom' ||
    normalized === 'fischerrandom' ||
    normalized === '960'
  );
}

/**
 * Validates and parses a FEN string (standard FEN, X-FEN, or Shredder-FEN) into a
 * live `SerializedGameState`, checking board legality (exactly one king per side,
 * non-adjacent kings, no rank 1/8 pawns, non-active king not in check, valid clocks/EP).
 */
export function parseFenInput(
  fenText: string
):
  | { ok: true; fen: string; variant: ChessVariant; state: SerializedGameState }
  | { ok: false; error: string } {
  const trimmed = fenText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return { ok: false, error: 'FEN string is empty.' };
  }

  const parts = trimmed.split(/\s+/);
  if (parts.length < 4 || parts.length > 6) {
    return {
      ok: false,
      error: `Invalid FEN: expected 4 to 6 space-separated fields (got ${parts.length}).`,
    };
  }

  const [, activeColor, , epStr, halfStr, fullStr] = parts;
  if (epStr !== '-') {
    const expectedRank = activeColor === 'w' ? '6' : '3';
    if (!/^[a-h][1-8]$/.test(epStr) || epStr[1] !== expectedRank) {
      return {
        ok: false,
        error: `Invalid en passant square "${epStr}" for ${activeColor === 'w' ? 'White' : 'Black'} to move.`,
      };
    }
  }

  if (halfStr !== undefined && !/^\d+$/.test(halfStr)) {
    return { ok: false, error: `Invalid halfmove clock "${halfStr}".` };
  }
  if (fullStr !== undefined && !/^[1-9]\d*$/.test(fullStr)) {
    return { ok: false, error: `Invalid fullmove number "${fullStr}".` };
  }

  let game: FideChessGame;
  try {
    game = new FideChessGame(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid FEN string.',
    };
  }

  const state = game.serialize();
  const boardCheck = validateCustomPosition(game.getBoard(), game.getTurn(), state.castling);
  if (!boardCheck.ok) {
    return { ok: false, error: boardCheck.error };
  }

  return {
    ok: true,
    fen: game.toFen(),
    variant: game.getVariant(),
    state,
  };
}

function unescapePgnTagValue(raw: string): string {
  return raw.replace(/\\(["\\])/g, '$1');
}

function parsePgnHeadersAndMovetext(text: string): {
  headers: Record<string, string>;
  movetext: string;
} {
  const headers: Record<string, string> = {};
  let i = 0;
  const len = text.length;

  while (i < len) {
    // Skip whitespace
    while (i < len && /\s/.test(text[i])) i++;
    if (i >= len) break;

    // Skip PGN escape lines (%) or line comments (;) before headers
    if (text[i] === ';' || (text[i] === '%' && (i === 0 || text[i - 1] === '\n'))) {
      while (i < len && text[i] !== '\n') i++;
      continue;
    }

    if (text[i] !== '[') {
      break;
    }

    const slice = text.slice(i);
    const match = /^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\s*\]/.exec(slice);
    if (!match) {
      break;
    }

    headers[match[1]] = unescapePgnTagValue(match[2]);
    i += match[0].length;
  }

  return { headers, movetext: text.slice(i) };
}

function stripMovetextAnnotations(
  movetext: string
): { ok: true; cleaned: string } | { ok: false; error: string } {
  let out = '';
  let inBrace = false;
  let parenDepth = 0;
  let seenMovetext = false;

  for (let i = 0; i < movetext.length; i++) {
    const ch = movetext[i];

    if (inBrace) {
      if (ch === '}') {
        inBrace = false;
        out += ' ';
      }
      continue;
    }

    if (ch === '{') {
      inBrace = true;
      out += ' ';
      continue;
    }

    if (ch === ';') {
      while (i < movetext.length && movetext[i] !== '\n') i++;
      out += ' ';
      continue;
    }

    if (ch === '%' && (i === 0 || movetext[i - 1] === '\n')) {
      while (i < movetext.length && movetext[i] !== '\n') i++;
      out += ' ';
      continue;
    }

    if (ch === '(') {
      parenDepth++;
      out += ' ';
      continue;
    }

    if (ch === ')') {
      if (parenDepth === 0) {
        return { ok: false, error: 'Unmatched closing parenthesis ")" in PGN movetext.' };
      }
      parenDepth--;
      out += ' ';
      continue;
    }

    if (parenDepth > 0) {
      continue;
    }

    // Stop before a second game's tag section in multi-game PGN inputs
    if (ch === '[' && seenMovetext && (i === 0 || movetext[i - 1] === '\n')) {
      break;
    }

    if (!/\s/.test(ch)) {
      seenMovetext = true;
    }
    out += ch;
  }

  if (inBrace) {
    return { ok: false, error: 'Unclosed comment brace "{" in PGN movetext.' };
  }
  if (parenDepth > 0) {
    return { ok: false, error: 'Unclosed variation parenthesis "(" in PGN movetext.' };
  }

  return { ok: true, cleaned: out };
}

function matchSanToLegalMove(sanToken: string, legalMoves: LegalMove[]): {
  match?: LegalMove;
  error?: string;
} {
  // Strip trailing check, checkmate, and annotation glyphs (+, #, !, ?)
  const stripped = sanToken.replace(/[!?+#]+$/g, '');
  if (!stripped) {
    return { error: `Empty SAN token "${sanToken}".` };
  }

  // Castling (accept both O-O / O-O-O and 0-0 / 0-0-0, case-insensitive)
  const upperCastle = stripped.toUpperCase();
  if (upperCastle === 'O-O' || upperCastle === '0-0') {
    const castleK = legalMoves.find((m) => m.isCastling === 'K');
    if (!castleK) return { error: `Illegal kingside castling "${sanToken}".` };
    return { match: castleK };
  }
  if (upperCastle === 'O-O-O' || upperCastle === '0-0-0') {
    const castleQ = legalMoves.find((m) => m.isCastling === 'Q');
    if (!castleQ) return { error: `Illegal queenside castling "${sanToken}".` };
    return { match: castleQ };
  }

  const m = SAN_REGEX.exec(stripped);
  if (!m) {
    return { error: `Unrecognized SAN move "${sanToken}".` };
  }

  const [, pieceChar, disambigFile, disambigRank, captureMark, targetSq, promoChar] = m;
  const pieceType: PieceType = pieceChar ? (pieceChar.toLowerCase() as PieceType) : 'p';
  const isCapture = captureMark === 'x';
  const promo: PromotionPiece | undefined = promoChar
    ? (promoChar.toLowerCase() as PromotionPiece)
    : undefined;

  const candidates = legalMoves.filter((mv) => {
    if (mv.isCastling) return false;
    if (mv.piece !== pieceType) return false;
    if (mv.to !== targetSq) return false;
    if (Boolean(mv.captured) !== isCapture) return false;
    if ((mv.promotion ?? undefined) !== promo) return false;
    if (disambigFile && mv.from[0] !== disambigFile) return false;
    if (disambigRank && mv.from[1] !== disambigRank) return false;
    return true;
  });

  if (candidates.length === 0) {
    return { error: `Illegal move "${sanToken}".` };
  }
  if (candidates.length > 1) {
    return { error: `Ambiguous move "${sanToken}".` };
  }

  return { match: candidates[0] };
}

/**
 * Parses a PGN string into verified move history, headers, variant metadata, and final position.
 * Supports standard headers (`[Event]`, `[White]`, `[Black]`, `[FEN]`, `[Variant]`, `[Result]`),
 * `{...}` comments, `;` line comments, nested `(...)` variations, `$N` NAGs, move numbers,
 * `O-O`/`0-0` castling, SAN with `+`/`#`/`!`/`?`, custom FENs, and Chess960 PGNs.
 * Every move is replayed and strictly verified through `FideChessGame`.
 */
export function parsePgn(pgnText: string): ParsedPgnResult {
  const normalized = pgnText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return { ok: false, error: 'PGN text is empty.' };
  }

  const { headers, movetext } = parsePgnHeadersAndMovetext(normalized);

  const variantFromHeader: ChessVariant | undefined = isChess960HeaderValue(headers.Variant)
    ? 'chess960'
    : undefined;

  let game: FideChessGame;
  let chess960Index: number | undefined;

  if (headers.FEN) {
    const fenCheck = parseFenInput(headers.FEN);
    if (!fenCheck.ok) {
      return { ok: false, error: `Invalid [FEN] header: ${fenCheck.error}` };
    }
    const effectiveVariant: ChessVariant =
      variantFromHeader ?? fenCheck.variant;
    if (effectiveVariant === 'chess960') {
      chess960Index = findChess960Index(fenCheck.fen);
    }
    try {
      game = new FideChessGame(headers.FEN, {
        variant: effectiveVariant,
        chess960Index,
      });
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load [FEN] header.',
      };
    }
  } else {
    if (variantFromHeader === 'chess960') {
      chess960Index = 518;
      game = new FideChessGame(INITIAL_FEN, { variant: 'chess960', chess960Index: 518 });
    } else {
      game = new FideChessGame(INITIAL_FEN);
    }
  }

  const strippedRes = stripMovetextAnnotations(movetext);
  if (!strippedRes.ok) {
    return strippedRes;
  }

  const rawTokens = strippedRes.cleaned
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let movetextResult: GameResult | null = null;
  let plyCount = 0;

  for (const rawToken of rawTokens) {
    // Result terminator
    if (RESULT_MARKERS.has(rawToken)) {
      movetextResult = rawToken as GameResult;
      break;
    }

    // Pure move number (e.g. "1.", "12...", "1...")
    if (/^\d+\.+$/.test(rawToken)) {
      continue;
    }

    // Strip glued move number prefix (e.g. "1.e4", "1...c5", "12.O-O") and glued NAGs (e.g. "Nf3$1")
    const token = rawToken.replace(/^\d+\.+/, '').replace(/\$\d+/g, '');
    if (!token) continue;

    // Result terminator glued after move number or punctuation
    if (RESULT_MARKERS.has(token)) {
      movetextResult = token as GameResult;
      break;
    }

    // Skip standalone annotation glyphs (!, ??, !?) or "e.p."
    if (/^[!?]+$/.test(token) || token.toLowerCase() === 'e.p.') {
      continue;
    }

    if (game.isGameOver()) {
      return {
        ok: false,
        error: `Unexpected move "${token}" after game already ended (${game.getResult()}).`,
      };
    }

    const legalMoves = game.getLegalMoves();
    const resolved = matchSanToLegalMove(token, legalMoves);
    if (!resolved.match) {
      return {
        ok: false,
        error: `${resolved.error ?? `Illegal move "${token}".`} (ply ${plyCount + 1})`,
      };
    }

    const mv = resolved.match;
    // Use king-onto-rook target for castling moves so Chess960 castling is always unambiguous
    const targetTo = mv.isCastling && mv.castlingRookFrom ? mv.castlingRookFrom : mv.to;
    try {
      game.makeMove(
        mv.promotion
          ? { from: mv.from, to: targetTo, promotion: mv.promotion }
          : { from: mv.from, to: targetTo }
      );
      plyCount++;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Failed to replay move "${token}".`,
      };
    }
  }

  if (Object.keys(headers).length === 0 && plyCount === 0 && movetextResult === null) {
    return { ok: false, error: 'No valid PGN headers or moves found.' };
  }

  let result: GameResult = '*';
  if (game.getResult() !== '*') {
    result = game.getResult();
  } else if (movetextResult !== null) {
    result = movetextResult;
  } else if (headers.Result && RESULT_MARKERS.has(headers.Result)) {
    result = headers.Result as GameResult;
  }

  const serialized = game.serialize();
  return {
    ok: true,
    headers,
    initialFen: serialized.initialFen,
    variant: game.getVariant(),
    ...(chess960Index !== undefined ? { chess960Index } : {}),
    history: serialized.history,
    finalFen: serialized.fen,
    result,
  };
}
