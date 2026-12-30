export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';
export type ChessVariant = 'standard' | 'chess960';

export interface Piece {
  color: Color;
  type: PieceType;
}

export interface CastlingRights {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}

export interface CastlingRookFiles {
  wK: number | null;
  wQ: number | null;
  bK: number | null;
  bQ: number | null;
}

export interface MoveInput {
  from: string;
  to: string;
  promotion?: PromotionPiece;
}

export interface LegalMove {
  from: string;
  to: string;
  fromIndex: number;
  toIndex: number;
  piece: PieceType;
  color: Color;
  captured?: PieceType;
  capturedSquare?: string;
  promotion?: PromotionPiece;
  isCastling?: 'K' | 'Q';
  castlingRookFrom?: string;
  castlingRookTo?: string;
  isEnPassant?: boolean;
  isDoublePawnPush?: boolean;
}

export interface MoveRecord {
  from: string;
  to: string;
  piece: PieceType;
  color: Color;
  captured?: PieceType;
  capturedSquare?: string;
  promotion?: PromotionPiece;
  isCastling?: 'K' | 'Q';
  castlingRookFrom?: string;
  castlingRookTo?: string;
  isEnPassant?: boolean;
  san: string;
  fenAfter: string;
  isCheck: boolean;
  isCheckmate: boolean;
  isStalemate: boolean;
  ply: number;
  moveNumber: number;
}

export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export type TerminationReason =
  | 'checkmate'
  | 'resignation'
  | 'timeout'
  | 'timeout_insufficient_material'
  | 'stalemate'
  | 'dead_position'
  | 'agreement'
  | 'threefold_repetition'
  | 'fivefold_repetition'
  | 'fifty_move_rule'
  | 'seventy_five_move_rule'
  | 'abandonment'
  | 'aborted';

export interface ClaimableDraws {
  /** FIDE 9.2: Current position has occurred >= 3 times */
  threefoldCurrent: boolean;
  /** FIDE 9.2.1: Active player has a legal move that will create a 3rd occurrence */
  threefoldByMove: MoveInput[];
  /** FIDE 9.3: >= 50 full moves (100 plies) without pawn move or capture */
  fiftyMoveCurrent: boolean;
  /** FIDE 9.3.1: Active player has a legal move completing 50 full moves without pawn/capture */
  fiftyMoveByMove: MoveInput[];
}

export interface SerializedGameState {
  fen: string;
  initialFen: string;
  turn: Color;
  castling: CastlingRights;
  enPassantSquare: string | null;
  halfmoveClock: number;
  fullmoveNumber: number;
  inCheck: boolean;
  checkedKingSquare: string | null;
  result: GameResult;
  termination: TerminationReason | null;
  winner: Color | null;
  history: MoveRecord[];
  capturedByWhite: PieceType[];
  capturedByBlack: PieceType[];
  claimableDraws: ClaimableDraws;
  drawOfferFrom: Color | null;
  positionCount: number;
  variant?: ChessVariant;
  chess960Index?: number;
  castlingRookFiles?: CastlingRookFiles;
}
