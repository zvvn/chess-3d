import type { AiDifficulty } from './chess/ai.js';
import type { ChessVariant, Color, MoveInput, MoveRecord, SerializedGameState } from './chess/types.js';

export type ParticipantRole = Color | 'spectator';
export type LobbyStatus = 'waiting' | 'playing' | 'finished';

export interface TimeControl {
  id: string;
  label: string;
  category: 'bullet' | 'blitz' | 'rapid' | 'classical' | 'untimed';
  initialMs: number;
  incrementMs: number;
}

export const TIME_CONTROLS: readonly TimeControl[] = [
  { id: '1+0', label: '1+0 Bullet', category: 'bullet', initialMs: 60_000, incrementMs: 0 },
  { id: '3+0', label: '3+0 Blitz', category: 'blitz', initialMs: 180_000, incrementMs: 0 },
  { id: '3+2', label: '3+2 Blitz', category: 'blitz', initialMs: 180_000, incrementMs: 2_000 },
  { id: '5+0', label: '5+0 Blitz', category: 'blitz', initialMs: 300_000, incrementMs: 0 },
  { id: '5+3', label: '5+3 Blitz', category: 'blitz', initialMs: 300_000, incrementMs: 3_000 },
  { id: '10+0', label: '10+0 Rapid', category: 'rapid', initialMs: 600_000, incrementMs: 0 },
  { id: '10+5', label: '10+5 Rapid', category: 'rapid', initialMs: 600_000, incrementMs: 5_000 },
  { id: '15+10', label: '15+10 Rapid', category: 'rapid', initialMs: 900_000, incrementMs: 10_000 },
  { id: '30+0', label: '30+0 Classical', category: 'classical', initialMs: 1_800_000, incrementMs: 0 },
  { id: 'unlimited', label: 'Unlimited (No Clock)', category: 'untimed', initialMs: 0, incrementMs: 0 },
];

export function getTimeControlById(id: string): TimeControl {
  return TIME_CONTROLS.find((t) => t.id === id) ?? TIME_CONTROLS[6]; // default 10+5 Rapid
}

export interface SeatInfo {
  clientId: string;
  name: string;
  connected: boolean;
  isAi?: boolean;
  aiDifficulty?: AiDifficulty;
}

export interface SpectatorInfo {
  clientId: string;
  name: string;
}

export interface ClockState {
  enabled: boolean;
  whiteMs: number;
  blackMs: number;
  incrementMs: number;
  running: boolean;
  activeColor: Color | null;
  serverTimeMs: number;
}

export interface ChatMessage {
  id: string;
  senderName: string;
  role: ParticipantRole | 'system';
  text: string;
  timestamp: number;
}

export interface LobbySummary {
  code: string;
  name: string;
  status: LobbyStatus;
  timeControl: TimeControl;
  isPublic: boolean;
  whiteName: string | null;
  blackName: string | null;
  playerCount: number;
  spectatorCount: number;
  moveCount: number;
  createdAt: number;
  hasAi?: boolean;
  aiDifficulty?: AiDifficulty;
  variant?: ChessVariant;
  chess960Index?: number;
}

export interface RoomSnapshot {
  code: string;
  name: string;
  status: LobbyStatus;
  isPublic: boolean;
  spectatorChat: boolean;
  timeControl: TimeControl;
  variant: ChessVariant;
  chess960Index?: number;
  firstMoveAbortAtMs: number | null;
  canAbort: boolean;
  white: SeatInfo | null;
  black: SeatInfo | null;
  spectators: SpectatorInfo[];
  yourRole: ParticipantRole;
  clocks: ClockState;
  game: SerializedGameState;
  lastMove: MoveRecord | null;
  rematchRequests: Color[];
  takebackRequestFrom: Color | null;
  aiThinking: boolean;
  chat: ChatMessage[];
}

export type ClientMessage =
  | { type: 'hello'; clientId: string; name: string }
  | { type: 'set_name'; name: string }
  | { type: 'list_lobbies' }
  | {
      type: 'create_lobby';
      name?: string;
      timeControlId?: string;
      preferredColor?: 'random' | Color;
      isPublic?: boolean;
      spectatorChat?: boolean;
      aiDifficulty?: AiDifficulty;
      variant?: ChessVariant;
      chess960Index?: number;
    }
  | { type: 'add_ai_opponent'; difficulty: AiDifficulty }
  | { type: 'join_lobby'; code: string }
  | { type: 'leave_lobby' }
  | { type: 'make_move'; from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }
  | { type: 'abort_game' }
  | { type: 'resign' }
  | { type: 'offer_draw' }
  | { type: 'accept_draw' }
  | { type: 'decline_draw' }
  | { type: 'claim_draw'; reason: 'threefold' | 'fifty_move'; move?: MoveInput }
  | { type: 'request_takeback' }
  | { type: 'accept_takeback' }
  | { type: 'decline_takeback' }
  | { type: 'request_rematch' }
  | { type: 'take_open_seat' }
  | { type: 'chat'; text: string };

export type ServerMessage =
  | { type: 'welcome'; clientId: string; name: string; lobbies: LobbySummary[] }
  | { type: 'lobby_list'; lobbies: LobbySummary[] }
  | { type: 'room_state'; room: RoomSnapshot }
  | { type: 'left_lobby'; lobbies: LobbySummary[] }
  | { type: 'chat_message'; message: ChatMessage }
  | { type: 'error'; message: string };
