import crypto from 'node:crypto';
import {
  chooseAiMove,
  FideChessGame,
  getAiProfile,
  oppositeColor,
  type AiDifficulty,
  type ChessVariant,
  type Color,
  type MoveInput,
} from '../shared/chess/index.js';
import { randomChess960Index } from '../shared/chess/chess960.js';
import {
  getTimeControlById,
  type ChatMessage,
  type ClockState,
  type LobbyStatus,
  type LobbySummary,
  type ParticipantRole,
  type RoomSnapshot,
  type SeatInfo,
  type ServerMessage,
  type SpectatorInfo,
  type TimeControl,
} from '../shared/protocol.js';

export interface ClientConnection {
  clientId: string;
  name: string;
  roomCode: string | null;
  send: (msg: ServerMessage) => void;
}

interface InternalRoom {
  code: string;
  name: string;
  status: LobbyStatus;
  isPublic: boolean;
  spectatorChat: boolean;
  timeControl: TimeControl;
  variant: ChessVariant;
  chess960Index?: number;
  randomizeOnStart: boolean;
  createdAt: number;
  white: SeatInfo | null;
  black: SeatInfo | null;
  spectators: Map<string, SpectatorInfo>;
  game: FideChessGame;
  whiteMs: number;
  blackMs: number;
  clockRunning: boolean;
  lastTickMs: number;
  firstMoveAbortTimer: ReturnType<typeof setTimeout> | null;
  firstMoveAbortAtMs: number | null;
  rematchRequests: Set<Color>;
  takebackRequestFrom: Color | null;
  aiMoveTimer: ReturnType<typeof setTimeout> | null;
  aiThinking: boolean;
  aiLastScoreCp: number | null;
  aiSessionGen: number;
  chat: ChatMessage[];
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VALID_AI_DIFFICULTIES = new Set<AiDifficulty>([
  'beginner',
  'casual',
  'intermediate',
  'master',
]);
const VALID_VARIANTS = new Set<ChessVariant>(['standard', 'chess960']);

function isValidAiDifficulty(value: unknown): value is AiDifficulty {
  return typeof value === 'string' && VALID_AI_DIFFICULTIES.has(value as AiDifficulty);
}

function isValidVariant(value: unknown): value is ChessVariant {
  return typeof value === 'string' && VALID_VARIANTS.has(value as ChessVariant);
}

function resolveChess960Index(value: unknown): number | null {
  if (value === undefined) return randomChess960Index();
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 959) {
    return null;
  }
  return value;
}

function createAiSeat(code: string, difficulty: AiDifficulty): SeatInfo {
  const profile = getAiProfile(difficulty);
  return {
    clientId: `ai:${code}:${difficulty}`,
    name: `${profile.name} (AI · ${profile.eloLabel})`,
    connected: true,
    isAi: true,
    aiDifficulty: difficulty,
  };
}

function sanitizeName(raw: string | undefined, fallback = 'Guest'): string {
  const cleaned = (raw ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 24);
  return cleaned || fallback;
}

function sanitizeRoomName(raw: string | undefined, hostName: string): string {
  const cleaned = (raw ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 36);
  return cleaned || `${hostName}'s Table`;
}

export class RoomManager {
  private rooms = new Map<string, InternalRoom>();
  private connections = new Map<string, ClientConnection>();
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private readonly disconnectGraceMs: number;
  private readonly aiThinkDelayMs: number | null;
  private readonly firstMoveAbortMs: number;

  constructor(
    options: {
      disconnectGraceMs?: number;
      clockTickMs?: number;
      aiThinkDelayMs?: number;
      firstMoveAbortMs?: number;
    } = {}
  ) {
    this.disconnectGraceMs = options.disconnectGraceMs ?? 60_000;
    this.aiThinkDelayMs =
      typeof options.aiThinkDelayMs === 'number' && Number.isFinite(options.aiThinkDelayMs)
        ? Math.max(0, options.aiThinkDelayMs)
        : null;
    this.firstMoveAbortMs =
      typeof options.firstMoveAbortMs === 'number' && Number.isFinite(options.firstMoveAbortMs)
        ? Math.max(0, options.firstMoveAbortMs)
        : 45_000;
    const tickMs = options.clockTickMs ?? 250;
    this.tickInterval = setInterval(() => this.tickAllClocks(), tickMs);
    this.tickInterval.unref?.();
  }

  public dispose(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    for (const room of this.rooms.values()) {
      this.cancelAiTurn(room);
      this.clearFirstMoveAbortTimer(room);
      for (const timer of room.disconnectTimers.values()) {
        clearTimeout(timer);
      }
      room.disconnectTimers.clear();
    }
    this.rooms.clear();
    this.connections.clear();
  }

  public registerClient(conn: ClientConnection): void {
    conn.name = sanitizeName(conn.name, `Player-${conn.clientId.slice(0, 4)}`);
    // If client reconnected with same clientId, replace old socket entry
    const existing = this.connections.get(conn.clientId);
    if (existing && existing.roomCode) {
      conn.roomCode = existing.roomCode;
    }
    this.connections.set(conn.clientId, conn);

    // If reconnecting to a room where they were seated, mark connected again
    if (conn.roomCode) {
      const room = this.rooms.get(conn.roomCode);
      if (room) {
        const timer = room.disconnectTimers.get(conn.clientId);
        if (timer) {
          clearTimeout(timer);
          room.disconnectTimers.delete(conn.clientId);
        }
        if (room.white?.clientId === conn.clientId) room.white.connected = true;
        if (room.black?.clientId === conn.clientId) room.black.connected = true;
        conn.send({
          type: 'welcome',
          clientId: conn.clientId,
          name: conn.name,
          lobbies: this.getPublicLobbies(),
        });
        this.broadcastRoomState(room);
        return;
      } else {
        conn.roomCode = null;
      }
    }

    conn.send({
      type: 'welcome',
      clientId: conn.clientId,
      name: conn.name,
      lobbies: this.getPublicLobbies(),
    });
  }

  public setClientName(clientId: string, rawName: string): void {
    const conn = this.connections.get(clientId);
    if (!conn) return;
    conn.name = sanitizeName(rawName, conn.name);
    if (conn.roomCode) {
      const room = this.rooms.get(conn.roomCode);
      if (room) {
        if (room.white?.clientId === clientId) room.white.name = conn.name;
        if (room.black?.clientId === clientId) room.black.name = conn.name;
        const spec = room.spectators.get(clientId);
        if (spec) spec.name = conn.name;
        this.broadcastRoomState(room);
        this.broadcastLobbyList();
      }
    }
  }

  public handleDisconnect(clientId: string): void {
    const conn = this.connections.get(clientId);
    if (!conn) return;
    const roomCode = conn.roomCode;
    this.connections.delete(clientId);

    if (!roomCode) return;
    const room = this.rooms.get(roomCode);
    if (!room) return;

    // Spectators are removed immediately upon disconnect
    if (room.spectators.has(clientId)) {
      room.spectators.delete(clientId);
      this.broadcastRoomState(room);
      this.broadcastLobbyList();
      this.cleanupRoomIfEmpty(room);
      return;
    }

    const seatColor = this.getSeatColor(room, clientId);
    if (!seatColor) return;

    const seat = seatColor === 'w' ? room.white : room.black;
    if (seat) seat.connected = false;

    this.pushSystemChat(room, `${seat?.name ?? 'Player'} disconnected.`);
    this.broadcastRoomState(room);

    // Grace timer for reconnection
    const existingTimer = room.disconnectTimers.get(clientId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      room.disconnectTimers.delete(clientId);
      const currentRoom = this.rooms.get(room.code);
      if (!currentRoom) return;
      const stillDisconnected =
        (seatColor === 'w' && currentRoom.white?.clientId === clientId && !currentRoom.white.connected) ||
        (seatColor === 'b' && currentRoom.black?.clientId === clientId && !currentRoom.black.connected);
      if (!stillDisconnected) return;

      if (currentRoom.status === 'playing' && !currentRoom.game.isGameOver()) {
        this.cancelAiTurn(currentRoom);
        this.clearFirstMoveAbortTimer(currentRoom);
        this.syncClock(currentRoom);
        currentRoom.clockRunning = false;
        currentRoom.game.forfeitAbandonment(seatColor);
        currentRoom.status = 'finished';
        currentRoom.takebackRequestFrom = null;
        this.pushSystemChat(currentRoom, `${seat?.name ?? 'Player'} forfeited due to disconnection.`);
      } else if (currentRoom.status === 'waiting') {
        if (seatColor === 'w') currentRoom.white = null;
        else currentRoom.black = null;
      }

      this.cleanupRoomIfEmpty(currentRoom);
      if (this.rooms.has(currentRoom.code)) {
        this.broadcastRoomState(currentRoom);
      }
      this.broadcastLobbyList();
    }, this.disconnectGraceMs);
    timer.unref?.();
    room.disconnectTimers.set(clientId, timer);
  }

  public getPublicLobbies(): LobbySummary[] {
    const list: LobbySummary[] = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic) continue;
      list.push(this.toLobbySummary(room));
    }
    // Sort: waiting rooms first, then playing, then finished; newest first within each tier
    const rank: Record<LobbyStatus, number> = { waiting: 0, playing: 1, finished: 2 };
    list.sort((a, b) => rank[a.status] - rank[b.status] || b.createdAt - a.createdAt);
    return list;
  }

  public getStats(): { lobbies: number; connections: number } {
    return { lobbies: this.rooms.size, connections: this.connections.size };
  }

  public getRoomPgn(code: string): string | null {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return null;
    return room.game.toPgn({
      Event: room.name,
      White: room.white?.name ?? 'White',
      Black: room.black?.name ?? 'Black',
      TimeControl: room.timeControl.initialMs > 0
        ? `${Math.floor(room.timeControl.initialMs / 1000)}+${Math.floor(room.timeControl.incrementMs / 1000)}`
        : '-',
    });
  }

  public createLobby(
    clientId: string,
    opts: {
      name?: string;
      timeControlId?: string;
      preferredColor?: 'random' | Color;
      isPublic?: boolean;
      spectatorChat?: boolean;
      aiDifficulty?: AiDifficulty;
      variant?: ChessVariant;
      chess960Index?: number;
    }
  ): RoomSnapshot | null {
    const conn = this.connections.get(clientId);
    if (!conn) return null;

    if (opts.aiDifficulty !== undefined && !isValidAiDifficulty(opts.aiDifficulty)) {
      conn.send({ type: 'error', message: 'Invalid AI difficulty.' });
      return null;
    }

    if (opts.variant !== undefined && !isValidVariant(opts.variant)) {
      conn.send({ type: 'error', message: 'Invalid chess variant.' });
      return null;
    }

    const variant: ChessVariant = opts.variant ?? 'standard';
    let chess960Index: number | undefined;
    if (variant === 'chess960') {
      const resolved = resolveChess960Index(opts.chess960Index);
      if (resolved === null) {
        conn.send({
          type: 'error',
          message: 'Invalid Chess960 position index (must be an integer 0–959).',
        });
        return null;
      }
      chess960Index = resolved;
    }

    if (conn.roomCode) {
      this.leaveLobby(clientId);
    }

    const code = this.generateUniqueCode();
    const tc = getTimeControlById(opts.timeControlId ?? '10+5');
    const preferred = opts.preferredColor ?? 'random';
    const seat: SeatInfo = { clientId: conn.clientId, name: conn.name, connected: true };
    const aiDifficulty = opts.aiDifficulty;

    let whiteSeat: SeatInfo | null;
    let blackSeat: SeatInfo | null;
    let randomizeOnStart: boolean;

    if (aiDifficulty) {
      const humanColor: Color =
        preferred === 'w' ? 'w' : preferred === 'b' ? 'b' : crypto.randomInt(0, 2) === 0 ? 'w' : 'b';
      const aiSeat = createAiSeat(code, aiDifficulty);
      whiteSeat = humanColor === 'w' ? seat : aiSeat;
      blackSeat = humanColor === 'b' ? seat : aiSeat;
      randomizeOnStart = false;
    } else {
      whiteSeat = preferred === 'b' ? null : seat;
      blackSeat = preferred === 'b' ? seat : null;
      randomizeOnStart = preferred === 'random';
    }

    const initialGame =
      variant === 'chess960' ? FideChessGame.createChess960(chess960Index) : new FideChessGame();

    const room: InternalRoom = {
      code,
      name: sanitizeRoomName(opts.name, conn.name),
      status: 'waiting',
      isPublic: opts.isPublic ?? true,
      spectatorChat: opts.spectatorChat ?? true,
      timeControl: tc,
      variant,
      chess960Index,
      randomizeOnStart,
      createdAt: Date.now(),
      white: whiteSeat,
      black: blackSeat,
      spectators: new Map(),
      game: initialGame,
      whiteMs: tc.initialMs,
      blackMs: tc.initialMs,
      clockRunning: false,
      lastTickMs: Date.now(),
      firstMoveAbortTimer: null,
      firstMoveAbortAtMs: null,
      rematchRequests: new Set(),
      takebackRequestFrom: null,
      aiMoveTimer: null,
      aiThinking: false,
      aiLastScoreCp: null,
      aiSessionGen: 0,
      chat: [],
      disconnectTimers: new Map(),
    };

    this.rooms.set(code, room);
    conn.roomCode = code;

    const variantTag = variant === 'chess960' ? ` · Chess960 #${chess960Index}` : '';
    if (aiDifficulty && room.white && room.black) {
      this.startNewMatch(room);
      this.pushSystemChat(
        room,
        `${conn.name} started an AI match (${tc.label}${variantTag}): ${room.white.name} (White) vs ${room.black.name} (Black). Spectators welcome!`
      );
      this.scheduleAiMoveIfNeeded(room, false);
    } else {
      this.pushSystemChat(
        room,
        `${conn.name} opened the lobby (${tc.label}${variantTag}). Waiting for opponent...`
      );
    }

    this.broadcastRoomState(room);
    this.broadcastLobbyList();
    return this.buildSnapshot(room, clientId);
  }

  public addAiOpponent(clientId: string, difficulty: AiDifficulty): void {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;

    if (!isValidAiDifficulty(difficulty)) {
      conn.send({ type: 'error', message: 'Invalid AI difficulty.' });
      return;
    }

    const seatColor = this.getSeatColor(room, clientId);
    if (!seatColor) {
      conn.send({ type: 'error', message: 'Only a seated player can add an AI opponent.' });
      return;
    }

    if (room.status !== 'waiting') {
      conn.send({ type: 'error', message: 'AI opponent can only be added while waiting for an opponent.' });
      return;
    }

    const oppColor = oppositeColor(seatColor);
    const oppSeat = oppColor === 'w' ? room.white : room.black;
    if (oppSeat) {
      conn.send({ type: 'error', message: 'Both player seats are already occupied.' });
      return;
    }

    const aiSeat = createAiSeat(room.code, difficulty);
    if (oppColor === 'w') room.white = aiSeat;
    else room.black = aiSeat;

    if (room.randomizeOnStart && crypto.randomInt(0, 2) === 1) {
      const tmp = room.white;
      room.white = room.black;
      room.black = tmp;
    }
    room.randomizeOnStart = false;

    this.startNewMatch(room);
    this.pushSystemChat(
      room,
      `${aiSeat.name} joined the table! Match started: ${room.white!.name} (White) vs ${room.black!.name} (Black).`
    );
    this.scheduleAiMoveIfNeeded(room, false);
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public joinLobby(clientId: string, rawCode: string): RoomSnapshot | null {
    const conn = this.connections.get(clientId);
    if (!conn) return null;

    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      conn.send({ type: 'error', message: `Lobby "${code}" was not found.` });
      return null;
    }

    // Leave any other room first
    if (conn.roomCode && conn.roomCode !== code) {
      this.leaveLobby(clientId);
    }
    conn.roomCode = code;

    // 1. Rejoining existing seat
    const existingSeat = this.getSeatColor(room, clientId);
    if (existingSeat) {
      const seat = existingSeat === 'w' ? room.white! : room.black!;
      seat.connected = true;
      seat.name = conn.name;
      const timer = room.disconnectTimers.get(clientId);
      if (timer) {
        clearTimeout(timer);
        room.disconnectTimers.delete(clientId);
      }
      this.broadcastRoomState(room);
      return this.buildSnapshot(room, clientId);
    }

    // 2. Already spectating -> just refresh snapshot
    if (room.spectators.has(clientId)) {
      room.spectators.set(clientId, { clientId, name: conn.name });
      this.broadcastRoomState(room);
      return this.buildSnapshot(room, clientId);
    }

    // 3. CORE REQUIREMENT: First two players take seats; anyone joining after is automatically a spectator!
    const hasOpenSeat = !room.white || !room.black;
    if (room.status === 'waiting' && hasOpenSeat) {
      const seat: SeatInfo = { clientId, name: conn.name, connected: true };
      if (!room.white) room.white = seat;
      else room.black = seat;

      // Both players are now seated -> start the match!
      if (room.white && room.black) {
        if (room.randomizeOnStart && crypto.randomInt(0, 2) === 1) {
          const tmp = room.white;
          room.white = room.black;
          room.black = tmp;
        }
        room.randomizeOnStart = false;
        this.startNewMatch(room);
        this.pushSystemChat(
          room,
          `Match started! ${room.white.name} (White) vs ${room.black.name} (Black).`
        );
        this.scheduleAiMoveIfNeeded(room, false);
      } else {
        this.pushSystemChat(room, `${conn.name} took a seat. Waiting for opponent...`);
      }
    } else {
      // Both seats are full (or game already started/finished) -> join as Spectator!
      room.spectators.set(clientId, { clientId, name: conn.name });
      this.pushSystemChat(room, `${conn.name} joined as a spectator.`);
    }

    this.broadcastRoomState(room);
    this.broadcastLobbyList();
    return this.buildSnapshot(room, clientId);
  }

  public leaveLobby(clientId: string): void {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.roomCode) return;

    const room = this.rooms.get(conn.roomCode);
    conn.roomCode = null;
    if (!room) {
      conn.send({ type: 'left_lobby', lobbies: this.getPublicLobbies() });
      return;
    }

    const timer = room.disconnectTimers.get(clientId);
    if (timer) {
      clearTimeout(timer);
      room.disconnectTimers.delete(clientId);
    }

    if (room.spectators.has(clientId)) {
      room.spectators.delete(clientId);
      this.pushSystemChat(room, `${conn.name} stopped spectating.`);
    } else {
      const seatColor = this.getSeatColor(room, clientId);
      if (seatColor) {
        this.cancelAiTurn(room);
        this.clearFirstMoveAbortTimer(room);
        room.takebackRequestFrom = null;
        if (room.status === 'playing' && !room.game.isGameOver()) {
          this.syncClock(room);
          room.clockRunning = false;
          room.game.resign(seatColor);
          room.status = 'finished';
          this.pushSystemChat(room, `${conn.name} left the table and resigned.`);
        } else {
          this.pushSystemChat(room, `${conn.name} vacated the ${seatColor === 'w' ? 'White' : 'Black'} seat.`);
        }
        if (seatColor === 'w') room.white = null;
        else room.black = null;
        room.rematchRequests.clear();
        if (room.status === 'finished' && (!room.white || !room.black)) {
          // Keep finished state until someone takes the open seat or everyone leaves
        }
      }
    }

    conn.send({ type: 'left_lobby', lobbies: this.getPublicLobbies() });
    this.cleanupRoomIfEmpty(room);
    if (this.rooms.has(room.code)) {
      this.broadcastRoomState(room);
    }
    this.broadcastLobbyList();
  }

  public takeOpenSeat(clientId: string): void {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;

    if (!room.spectators.has(clientId)) {
      conn.send({ type: 'error', message: 'You are already seated at this table.' });
      return;
    }
    if (room.status === 'playing') {
      conn.send({ type: 'error', message: 'Cannot take a seat while a match is in progress.' });
      return;
    }
    if (room.white && room.black) {
      conn.send({ type: 'error', message: 'Both player seats are already occupied.' });
      return;
    }

    const wasFinished = room.status === 'finished';
    room.spectators.delete(clientId);
    const seat: SeatInfo = { clientId, name: conn.name, connected: true };
    if (!room.white) room.white = seat;
    else room.black = seat;

    if (room.white && room.black) {
      this.startNewMatch(room, { freshChess960: wasFinished });
      this.pushSystemChat(
        room,
        `${conn.name} took the open seat! New match started: ${room.white.name} (White) vs ${room.black.name} (Black).`
      );
      this.scheduleAiMoveIfNeeded(room, false);
    } else {
      room.status = 'waiting';
      this.pushSystemChat(room, `${conn.name} took an open seat. Waiting for opponent...`);
    }

    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public makeMove(clientId: string, move: MoveInput): void {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;

    if (room.status !== 'playing' || room.game.isGameOver()) {
      conn.send({ type: 'error', message: 'No active game in progress.' });
      return;
    }

    const seatColor = this.getSeatColor(room, clientId);
    if (!seatColor) {
      conn.send({ type: 'error', message: 'Spectators cannot make moves.' });
      return;
    }
    if (seatColor !== room.game.getTurn()) {
      conn.send({ type: 'error', message: "It is not your turn." });
      return;
    }

    // Update authoritative clock BEFORE validating/applying move
    const clockWasRunning = room.clockRunning;
    this.syncClock(room);
    if (room.game.isGameOver()) {
      this.broadcastRoomState(room);
      this.broadcastLobbyList();
      return;
    }

    try {
      room.game.makeMove(move);
    } catch (err) {
      conn.send({ type: 'error', message: err instanceof Error ? err.message : 'Illegal move' });
      return;
    }

    room.takebackRequestFrom = null;

    // Apply FIDE Fischer increment to the player who just moved (Article 6.2.1)
    if (clockWasRunning && room.timeControl.initialMs > 0) {
      if (seatColor === 'w') room.whiteMs += room.timeControl.incrementMs;
      else room.blackMs += room.timeControl.incrementMs;
      room.lastTickMs = Date.now();
    }

    if (room.game.isGameOver()) {
      this.cancelAiTurn(room);
      this.clearFirstMoveAbortTimer(room);
      room.clockRunning = false;
      room.status = 'finished';
      this.pushSystemChat(room, this.formatGameOverSummary(room));
    } else {
      this.updateFirstMoveAbortTimer(room);
      this.scheduleAiMoveIfNeeded(room, false);
    }

    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public abortGame(clientId: string): void {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;

    const seatColor = this.getSeatColor(room, clientId);
    const seat = seatColor === 'w' ? room.white : seatColor === 'b' ? room.black : null;
    if (!seatColor || !this.isHumanSeat(seat)) {
      conn.send({ type: 'error', message: 'Spectators cannot abort the game.' });
      return;
    }

    if (room.status !== 'playing' || room.game.isGameOver()) {
      conn.send({ type: 'error', message: 'Game is not currently active.' });
      return;
    }

    if (room.game.serialize().history.length >= 2) {
      conn.send({
        type: 'error',
        message: 'Game can only be aborted before move 2 (fewer than 2 plies played).',
      });
      return;
    }

    this.cancelAiTurn(room);
    this.clearFirstMoveAbortTimer(room);
    room.clockRunning = false;
    room.game.abort();
    room.status = 'finished';
    room.takebackRequestFrom = null;
    room.rematchRequests.clear();
    this.pushSystemChat(room, `${conn.name} aborted the game.`);
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public resign(clientId: string): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;

    this.syncClock(room);
    if (room.game.isGameOver()) return;

    this.cancelAiTurn(room);
    this.clearFirstMoveAbortTimer(room);
    room.takebackRequestFrom = null;
    room.clockRunning = false;
    room.game.resign(seatColor);
    room.status = 'finished';
    this.pushSystemChat(room, `${conn.name} resigned. ${this.formatGameOverSummary(room)}`);
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public offerDraw(clientId: string): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;

    const oppColor = oppositeColor(seatColor);
    const oppSeat = oppColor === 'w' ? room.white : room.black;

    if (oppSeat?.isAi) {
      room.game.offerDraw(seatColor);
      this.pushSystemChat(room, `${conn.name} offered a draw.`);
      const state = room.game.serialize();
      const shouldAccept =
        (room.aiLastScoreCp !== null && room.aiLastScoreCp <= -20) ||
        state.halfmoveClock >= 60 ||
        state.positionCount >= 2;
      if (shouldAccept) {
        this.cancelAiTurn(room);
        this.clearFirstMoveAbortTimer(room);
        room.game.acceptDraw(oppColor);
        room.clockRunning = false;
        room.status = 'finished';
        room.takebackRequestFrom = null;
        this.pushSystemChat(room, `${oppSeat.name} accepted the draw offer (1/2-1/2).`);
      } else {
        room.game.declineDraw(oppColor);
        this.pushSystemChat(room, `${oppSeat.name} declined the draw offer.`);
      }
      this.broadcastRoomState(room);
      this.broadcastLobbyList();
      return;
    }

    const alreadyOfferedByOpponent = room.game.serialize().drawOfferFrom === oppColor;
    room.game.offerDraw(seatColor);
    if (alreadyOfferedByOpponent && room.game.isGameOver()) {
      this.cancelAiTurn(room);
      this.clearFirstMoveAbortTimer(room);
      room.clockRunning = false;
      room.status = 'finished';
      room.takebackRequestFrom = null;
      this.pushSystemChat(room, `Draw agreed by mutual consent (1/2-1/2).`);
    } else {
      this.pushSystemChat(room, `${conn.name} offered a draw.`);
    }
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public acceptDraw(clientId: string): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;

    try {
      room.game.acceptDraw(seatColor);
    } catch (err) {
      conn.send({ type: 'error', message: err instanceof Error ? err.message : 'Cannot accept draw' });
      return;
    }
    this.cancelAiTurn(room);
    this.clearFirstMoveAbortTimer(room);
    room.clockRunning = false;
    room.status = 'finished';
    room.takebackRequestFrom = null;
    this.pushSystemChat(room, `${conn.name} accepted the draw offer (1/2-1/2).`);
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public declineDraw(clientId: string): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;
    room.game.declineDraw(seatColor);
    this.pushSystemChat(room, `${conn.name} declined the draw offer.`);
    this.broadcastRoomState(room);
  }

  public claimDraw(
    clientId: string,
    reason: 'threefold' | 'fifty_move',
    intendedMove?: MoveInput
  ): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;

    this.syncClock(room);
    if (room.game.isGameOver()) {
      this.broadcastRoomState(room);
      return;
    }

    try {
      room.game.claimDraw(seatColor, reason, intendedMove);
    } catch (err) {
      conn.send({ type: 'error', message: err instanceof Error ? err.message : 'Invalid draw claim' });
      return;
    }

    this.cancelAiTurn(room);
    this.clearFirstMoveAbortTimer(room);
    room.clockRunning = false;
    room.status = 'finished';
    room.takebackRequestFrom = null;
    const label = reason === 'threefold' ? 'threefold repetition (FIDE 9.2)' : '50-move rule (FIDE 9.3)';
    this.pushSystemChat(room, `${conn.name} claimed a draw by ${label}.`);
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public requestTakeback(clientId: string): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;

    const historyLen = room.game.getHistory().length;
    if (historyLen < 1) {
      conn.send({ type: 'error', message: 'There are no moves to take back.' });
      return;
    }

    const oppColor = oppositeColor(seatColor);
    const oppSeat = oppColor === 'w' ? room.white : room.black;

    if (oppSeat?.isAi) {
      // Online Human vs AI: execute takeback immediately
      const currentTurn = room.game.getTurn();
      // Never undo AI's opening move when human is Black and has made 0 moves
      if (currentTurn === seatColor && historyLen < 2) {
        conn.send({ type: 'error', message: 'You have not made a move to take back yet.' });
        return;
      }

      this.syncClock(room);
      if (room.game.isGameOver()) {
        this.broadcastRoomState(room);
        this.broadcastLobbyList();
        return;
      }

      this.cancelAiTurn(room);
      const undoCount = currentTurn !== seatColor ? 1 : 2;
      const undone = room.game.undoLastMoves(undoCount);
      if (!undone) {
        conn.send({ type: 'error', message: 'Unable to take back move.' });
        return;
      }

      room.takebackRequestFrom = null;
      room.aiLastScoreCp = null;
      this.updateFirstMoveAbortTimer(room);
      this.pushSystemChat(room, `${conn.name} took back a move.`);
      this.scheduleAiMoveIfNeeded(room, false);
      this.broadcastRoomState(room);
      this.broadcastLobbyList();
      return;
    }

    // Online Human vs Human: record takeback request for opponent approval
    if (room.takebackRequestFrom === seatColor) {
      return;
    }
    room.takebackRequestFrom = seatColor;
    this.pushSystemChat(room, `${conn.name} requested a takeback.`);
    this.broadcastRoomState(room);
  }

  public acceptTakeback(clientId: string): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;

    const requester = room.takebackRequestFrom;
    if (!requester || requester !== oppositeColor(seatColor)) {
      conn.send({ type: 'error', message: 'No pending takeback request from opponent.' });
      return;
    }

    const historyLen = room.game.getHistory().length;
    if (historyLen < 1) {
      room.takebackRequestFrom = null;
      conn.send({ type: 'error', message: 'There are no moves to take back.' });
      this.broadcastRoomState(room);
      return;
    }

    this.syncClock(room);
    if (room.game.isGameOver()) {
      room.takebackRequestFrom = null;
      this.broadcastRoomState(room);
      this.broadcastLobbyList();
      return;
    }

    const currentTurn = room.game.getTurn();
    const undoCount = currentTurn === seatColor ? 1 : historyLen >= 2 ? 2 : 1;
    const undone = room.game.undoLastMoves(undoCount);
    if (!undone) {
      conn.send({ type: 'error', message: 'Unable to take back move.' });
      return;
    }

    // undoLastMoves replays from initialFen and clears any pending draw offer too
    room.game.declineDraw('w');
    room.game.declineDraw('b');
    room.takebackRequestFrom = null;

    this.updateFirstMoveAbortTimer(room);

    const requesterName = (requester === 'w' ? room.white?.name : room.black?.name) ?? 'Player';
    this.pushSystemChat(room, `${conn.name} accepted ${requesterName}'s takeback request.`);
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public declineTakeback(clientId: string): void {
    const { room, seatColor, conn } = this.requireActivePlayer(clientId);
    if (!room || !seatColor || !conn) return;

    if (!room.takebackRequestFrom) {
      return;
    }

    const wasSelf = room.takebackRequestFrom === seatColor;
    room.takebackRequestFrom = null;
    this.pushSystemChat(
      room,
      wasSelf ? `${conn.name} cancelled the takeback request.` : `${conn.name} declined the takeback request.`
    );
    this.broadcastRoomState(room);
  }

  public requestRematch(clientId: string): void {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;

    const seatColor = this.getSeatColor(room, clientId);
    if (!seatColor) {
      conn.send({ type: 'error', message: 'Only seated players can request a rematch.' });
      return;
    }
    if (room.status !== 'finished') {
      conn.send({ type: 'error', message: 'Rematch is only available after the game ends.' });
      return;
    }
    if (!room.white || !room.black) {
      conn.send({ type: 'error', message: 'Opponent has left the table.' });
      return;
    }

    room.rematchRequests.add(seatColor);
    const oppColor = oppositeColor(seatColor);
    const oppSeat = oppColor === 'w' ? room.white : room.black;
    if (oppSeat?.isAi) {
      room.rematchRequests.add(oppColor);
    }

    if (room.rematchRequests.has('w') && room.rematchRequests.has('b')) {
      // Swap White & Black colors for the rematch!
      const prevWhite = room.white;
      room.white = room.black;
      room.black = prevWhite;
      this.startNewMatch(room, { freshChess960: true });
      const variantSuffix =
        room.variant === 'chess960' && room.chess960Index !== undefined
          ? ` [Chess960 #${room.chess960Index}]`
          : '';
      this.pushSystemChat(
        room,
        `Rematch started (colors swapped${variantSuffix})! ${room.white.name} (White) vs ${room.black.name} (Black).`
      );
      this.scheduleAiMoveIfNeeded(room, false);
    } else {
      this.pushSystemChat(room, `${conn.name} requested a rematch.`);
    }
    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  public sendChat(clientId: string, rawText: string): void {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;

    const text = rawText.replace(/[\r\n]/g, ' ').trim().slice(0, 280);
    if (!text) return;

    const role = this.getRole(room, clientId);
    if (role === 'spectator' && !room.spectatorChat) {
      conn.send({ type: 'error', message: 'Spectator chat is disabled in this lobby.' });
      return;
    }

    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      senderName: conn.name,
      role,
      text,
      timestamp: Date.now(),
    };
    room.chat.push(msg);
    if (room.chat.length > 80) room.chat.shift();
    this.broadcastToRoom(room, { type: 'chat_message', message: msg });
  }

  private startNewMatch(room: InternalRoom, opts: { freshChess960?: boolean } = {}): void {
    this.cancelAiTurn(room);
    this.clearFirstMoveAbortTimer(room);
    if (room.variant === 'chess960') {
      if (opts.freshChess960 || room.chess960Index === undefined) {
        let nextIndex = randomChess960Index();
        if (opts.freshChess960 && room.chess960Index !== undefined) {
          let guard = 0;
          while (nextIndex === room.chess960Index && guard < 10) {
            nextIndex = randomChess960Index();
            guard++;
          }
          if (nextIndex === room.chess960Index) {
            nextIndex = (nextIndex + 1) % 960;
          }
        }
        room.chess960Index = nextIndex;
      }
      room.game = FideChessGame.createChess960(room.chess960Index);
    } else {
      room.chess960Index = undefined;
      room.game = new FideChessGame();
    }
    room.status = 'playing';
    room.rematchRequests.clear();
    room.takebackRequestFrom = null;
    room.aiLastScoreCp = null;
    room.whiteMs = room.timeControl.initialMs;
    room.blackMs = room.timeControl.initialMs;
    room.clockRunning = room.timeControl.initialMs > 0;
    room.lastTickMs = Date.now();
    this.updateFirstMoveAbortTimer(room);
  }

  private clearFirstMoveAbortTimer(room: InternalRoom): void {
    if (room.firstMoveAbortTimer) {
      clearTimeout(room.firstMoveAbortTimer);
      room.firstMoveAbortTimer = null;
    }
    room.firstMoveAbortAtMs = null;
  }

  private updateFirstMoveAbortTimer(room: InternalRoom): void {
    this.clearFirstMoveAbortTimer(room);

    if (room.status !== 'playing' || room.game.isGameOver()) {
      room.clockRunning = false;
      return;
    }

    const timed = room.timeControl.initialMs > 0;
    const ply = room.game.getHistory().length;
    const turn = room.game.getTurn();
    const activeSeat = turn === 'w' ? room.white : room.black;
    const activeIsHuman = this.isHumanSeat(activeSeat);

    if (timed && this.firstMoveAbortMs > 0 && ply < 2 && activeIsHuman) {
      room.clockRunning = false;
      room.firstMoveAbortAtMs = Date.now() + this.firstMoveAbortMs;
      const expectedGame = room.game;
      const expectedPly = ply;
      room.firstMoveAbortTimer = setTimeout(() => {
        room.firstMoveAbortTimer = null;
        const currentRoom = this.rooms.get(room.code);
        if (!currentRoom) return;
        if (currentRoom.game !== expectedGame) return;
        if (currentRoom.status !== 'playing' || currentRoom.game.isGameOver()) return;
        if (currentRoom.game.getHistory().length !== expectedPly) return;
        if (currentRoom.game.getHistory().length >= 2) return;

        this.cancelAiTurn(currentRoom);
        currentRoom.firstMoveAbortAtMs = null;
        currentRoom.clockRunning = false;
        currentRoom.game.abort();
        currentRoom.status = 'finished';
        currentRoom.takebackRequestFrom = null;
        currentRoom.rematchRequests.clear();
        this.pushSystemChat(
          currentRoom,
          'Game automatically aborted — move 1 was not played in time.'
        );
        this.broadcastRoomState(currentRoom);
        this.broadcastLobbyList();
      }, this.firstMoveAbortMs);
      room.firstMoveAbortTimer.unref?.();
      return;
    }

    if (timed) {
      room.clockRunning = true;
      room.lastTickMs = Date.now();
    } else {
      room.clockRunning = false;
    }
  }

  private isHumanSeat(seat: SeatInfo | null): seat is SeatInfo {
    return Boolean(seat && !seat.isAi);
  }

  private getAiSeat(room: InternalRoom): SeatInfo | null {
    if (room.white?.isAi) return room.white;
    if (room.black?.isAi) return room.black;
    return null;
  }

  private cancelAiTurn(room: InternalRoom): void {
    if (room.aiMoveTimer) {
      clearTimeout(room.aiMoveTimer);
      room.aiMoveTimer = null;
    }
    room.aiThinking = false;
    room.aiSessionGen++;
  }

  private computeAiDelayMs(difficulty: AiDifficulty, remainingMs: number, timed: boolean): number {
    if (this.aiThinkDelayMs !== null) {
      return this.aiThinkDelayMs;
    }
    const profile = getAiProfile(difficulty);
    const [minMs, maxMs] = profile.thinkDelayMs;
    let delay = minMs + crypto.randomInt(0, Math.max(1, maxMs - minMs + 1));
    if (timed && remainingMs > 0) {
      delay = Math.min(delay, Math.max(80, Math.floor(remainingMs * 0.25)));
    }
    return delay;
  }

  private scheduleAiMoveIfNeeded(room: InternalRoom, broadcast = true): void {
    if (room.status !== 'playing' || room.game.isGameOver()) return;
    const turn = room.game.getTurn();
    const aiSeat = turn === 'w' ? room.white : room.black;
    if (!aiSeat?.isAi || !aiSeat.aiDifficulty) return;

    this.cancelAiTurn(room);
    room.aiThinking = true;
    const expectedGen = room.aiSessionGen;
    const difficulty = aiSeat.aiDifficulty;
    const timed = room.timeControl.initialMs > 0;
    const remainingMs = turn === 'w' ? room.whiteMs : room.blackMs;
    const delayMs = this.computeAiDelayMs(difficulty, remainingMs, timed);

    room.aiMoveTimer = setTimeout(() => {
      room.aiMoveTimer = null;
      this.executeAiMove(room.code, expectedGen, turn, difficulty);
    }, delayMs);
    room.aiMoveTimer.unref?.();

    if (broadcast) {
      this.broadcastRoomState(room);
    }
  }

  private executeAiMove(
    roomCode: string,
    expectedGen: number,
    expectedTurn: Color,
    difficulty: AiDifficulty
  ): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    if (room.aiSessionGen !== expectedGen) return;
    if (room.status !== 'playing' || room.game.isGameOver()) {
      room.aiThinking = false;
      return;
    }
    if (room.game.getTurn() !== expectedTurn) {
      room.aiThinking = false;
      return;
    }
    const aiSeat = expectedTurn === 'w' ? room.white : room.black;
    if (!aiSeat?.isAi) {
      room.aiThinking = false;
      return;
    }

    // Sync clock before searching (FIDE Art. 6.9 flag check)
    const clockWasRunning = room.clockRunning;
    this.syncClock(room);
    if (room.game.isGameOver()) {
      room.aiThinking = false;
      this.broadcastRoomState(room);
      this.broadcastLobbyList();
      return;
    }

    const baseMaxTime: Record<AiDifficulty, number> = {
      beginner: 100,
      casual: 180,
      intermediate: 280,
      master: 420,
    };
    let maxTimeMs = baseMaxTime[difficulty] ?? 240;
    if (room.timeControl.initialMs > 0) {
      const rem = expectedTurn === 'w' ? room.whiteMs : room.blackMs;
      maxTimeMs = Math.min(maxTimeMs, Math.max(40, Math.floor(rem * 0.25)));
    }

    const aiResult = chooseAiMove(room.game, difficulty, { maxTimeMs });

    // Re-sync clock after search in case AI flagged during search
    this.syncClock(room);
    if (room.game.isGameOver()) {
      room.aiThinking = false;
      this.broadcastRoomState(room);
      this.broadcastLobbyList();
      return;
    }

    if (!aiResult) {
      room.aiThinking = false;
      this.broadcastRoomState(room);
      return;
    }

    try {
      room.game.makeMove(aiResult.move);
    } catch {
      const fallback = room.game.getLegalMoves()[0];
      if (!fallback) {
        room.aiThinking = false;
        this.broadcastRoomState(room);
        return;
      }
      room.game.makeMove(
        fallback.promotion
          ? { from: fallback.from, to: fallback.to, promotion: fallback.promotion }
          : { from: fallback.from, to: fallback.to }
      );
    }

    room.aiThinking = false;
    room.aiLastScoreCp = aiResult.scoreCp;
    room.takebackRequestFrom = null;

    // Apply FIDE Fischer increment to AI side (Article 6.2.1)
    if (clockWasRunning && room.timeControl.initialMs > 0) {
      if (expectedTurn === 'w') room.whiteMs += room.timeControl.incrementMs;
      else room.blackMs += room.timeControl.incrementMs;
      room.lastTickMs = Date.now();
    }

    if (room.game.isGameOver()) {
      this.cancelAiTurn(room);
      this.clearFirstMoveAbortTimer(room);
      room.clockRunning = false;
      room.status = 'finished';
      this.pushSystemChat(room, this.formatGameOverSummary(room));
    } else {
      this.updateFirstMoveAbortTimer(room);
    }

    this.broadcastRoomState(room);
    this.broadcastLobbyList();
  }

  private syncClock(room: InternalRoom): void {
    if (
      !room.clockRunning ||
      room.timeControl.initialMs <= 0 ||
      room.game.isGameOver() ||
      (room.firstMoveAbortAtMs !== null && room.game.getHistory().length < 2)
    ) {
      return;
    }
    const now = Date.now();
    const elapsed = Math.max(0, now - room.lastTickMs);
    room.lastTickMs = now;
    const active = room.game.getTurn();
    if (active === 'w') {
      room.whiteMs = Math.max(0, room.whiteMs - elapsed);
      if (room.whiteMs === 0) {
        this.cancelAiTurn(room);
        this.clearFirstMoveAbortTimer(room);
        room.clockRunning = false;
        room.game.flagTimeout('w');
        room.status = 'finished';
        room.takebackRequestFrom = null;
        this.pushSystemChat(room, this.formatGameOverSummary(room));
      }
    } else {
      room.blackMs = Math.max(0, room.blackMs - elapsed);
      if (room.blackMs === 0) {
        this.cancelAiTurn(room);
        this.clearFirstMoveAbortTimer(room);
        room.clockRunning = false;
        room.game.flagTimeout('b');
        room.status = 'finished';
        room.takebackRequestFrom = null;
        this.pushSystemChat(room, this.formatGameOverSummary(room));
      }
    }
  }

  private tickAllClocks(): void {
    for (const room of this.rooms.values()) {
      if (!room.clockRunning || room.status !== 'playing') continue;
      if (room.firstMoveAbortAtMs !== null && room.game.getHistory().length < 2) continue;
      const wasOver = room.game.isGameOver();
      this.syncClock(room);
      if (!wasOver && room.game.isGameOver()) {
        this.broadcastRoomState(room);
        this.broadcastLobbyList();
      }
    }
  }

  private requireActivePlayer(clientId: string): {
    room: InternalRoom | null;
    seatColor: Color | null;
    conn: ClientConnection | null;
  } {
    const conn = this.connections.get(clientId) ?? null;
    if (!conn || !conn.roomCode) return { room: null, seatColor: null, conn };
    const room = this.rooms.get(conn.roomCode) ?? null;
    if (!room) return { room: null, seatColor: null, conn };
    const seatColor = this.getSeatColor(room, clientId);
    if (!seatColor) {
      conn.send({ type: 'error', message: 'Spectators cannot perform player actions.' });
      return { room: null, seatColor: null, conn };
    }
    if (room.status !== 'playing' || room.game.isGameOver()) {
      conn.send({ type: 'error', message: 'Game is not currently active.' });
      return { room: null, seatColor: null, conn };
    }
    return { room, seatColor, conn };
  }

  private getSeatColor(room: InternalRoom, clientId: string): Color | null {
    if (room.white?.clientId === clientId) return 'w';
    if (room.black?.clientId === clientId) return 'b';
    return null;
  }

  private getRole(room: InternalRoom, clientId: string): ParticipantRole {
    return this.getSeatColor(room, clientId) ?? 'spectator';
  }

  private buildClockState(room: InternalRoom): ClockState {
    const now = Date.now();
    let wMs = room.whiteMs;
    let bMs = room.blackMs;
    if (room.clockRunning && room.timeControl.initialMs > 0 && !room.game.isGameOver()) {
      const elapsed = Math.max(0, now - room.lastTickMs);
      if (room.game.getTurn() === 'w') wMs = Math.max(0, wMs - elapsed);
      else bMs = Math.max(0, bMs - elapsed);
    }
    return {
      enabled: room.timeControl.initialMs > 0,
      whiteMs: wMs,
      blackMs: bMs,
      incrementMs: room.timeControl.incrementMs,
      running: room.clockRunning && !room.game.isGameOver(),
      activeColor: room.clockRunning && !room.game.isGameOver() ? room.game.getTurn() : null,
      serverTimeMs: now,
    };
  }

  private buildSnapshot(room: InternalRoom, forClientId: string): RoomSnapshot {
    const serialized = room.game.serialize();
    const yourRole = this.getRole(room, forClientId);
    const seat = yourRole === 'w' ? room.white : yourRole === 'b' ? room.black : null;
    const isSeatedHuman = yourRole !== 'spectator' && this.isHumanSeat(seat);
    const canAbort =
      isSeatedHuman &&
      room.status === 'playing' &&
      !serialized.termination &&
      serialized.result === '*' &&
      serialized.history.length < 2;

    return {
      code: room.code,
      name: room.name,
      status: room.status,
      isPublic: room.isPublic,
      spectatorChat: room.spectatorChat,
      timeControl: room.timeControl,
      variant: room.variant,
      ...(room.chess960Index !== undefined ? { chess960Index: room.chess960Index } : {}),
      firstMoveAbortAtMs: room.firstMoveAbortAtMs,
      canAbort,
      white: room.white ? { ...room.white } : null,
      black: room.black ? { ...room.black } : null,
      spectators: Array.from(room.spectators.values()),
      yourRole,
      clocks: this.buildClockState(room),
      game: serialized,
      lastMove: serialized.history.at(-1) ?? null,
      rematchRequests: Array.from(room.rematchRequests),
      takebackRequestFrom: room.takebackRequestFrom,
      aiThinking: room.aiThinking,
      chat: [...room.chat],
    };
  }

  private toLobbySummary(room: InternalRoom): LobbySummary {
    const playerCount = (room.white ? 1 : 0) + (room.black ? 1 : 0);
    const aiSeat = this.getAiSeat(room);
    return {
      code: room.code,
      name: room.name,
      status: room.status,
      timeControl: room.timeControl,
      isPublic: room.isPublic,
      whiteName: room.white?.name ?? null,
      blackName: room.black?.name ?? null,
      playerCount,
      spectatorCount: room.spectators.size,
      moveCount: room.game.getHistory().length,
      createdAt: room.createdAt,
      hasAi: Boolean(aiSeat),
      ...(aiSeat?.aiDifficulty ? { aiDifficulty: aiSeat.aiDifficulty } : {}),
      variant: room.variant,
      ...(room.chess960Index !== undefined ? { chess960Index: room.chess960Index } : {}),
    };
  }

  private broadcastRoomState(room: InternalRoom): void {
    const participantIds = new Set<string>();
    if (room.white) participantIds.add(room.white.clientId);
    if (room.black) participantIds.add(room.black.clientId);
    for (const id of room.spectators.keys()) participantIds.add(id);

    for (const pid of participantIds) {
      const conn = this.connections.get(pid);
      if (conn) {
        conn.send({ type: 'room_state', room: this.buildSnapshot(room, pid) });
      }
    }
  }

  private broadcastToRoom(room: InternalRoom, msg: ServerMessage): void {
    const participantIds = new Set<string>();
    if (room.white) participantIds.add(room.white.clientId);
    if (room.black) participantIds.add(room.black.clientId);
    for (const id of room.spectators.keys()) participantIds.add(id);

    for (const pid of participantIds) {
      const conn = this.connections.get(pid);
      if (conn) conn.send(msg);
    }
  }

  private broadcastLobbyList(): void {
    const lobbies = this.getPublicLobbies();
    for (const conn of this.connections.values()) {
      if (!conn.roomCode) {
        conn.send({ type: 'lobby_list', lobbies });
      }
    }
  }

  private pushSystemChat(room: InternalRoom, text: string): void {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      senderName: 'Arbiter',
      role: 'system',
      text,
      timestamp: Date.now(),
    };
    room.chat.push(msg);
    if (room.chat.length > 80) room.chat.shift();
  }

  private formatGameOverSummary(room: InternalRoom): string {
    const res = room.game.getResult();
    const term = room.game.getTermination() ?? 'completed';
    const pretty: Record<string, string> = {
      checkmate: 'Checkmate',
      resignation: 'Resignation',
      timeout: 'Time forfeit',
      timeout_insufficient_material: 'Time expired — Draw (FIDE Art. 6.9 insufficient mating material)',
      stalemate: 'Stalemate',
      dead_position: 'Draw — Dead position (FIDE Art. 5.2.2)',
      agreement: 'Draw by mutual agreement',
      threefold_repetition: 'Draw — Threefold repetition (FIDE Art. 9.2)',
      fivefold_repetition: 'Draw — Fivefold repetition (FIDE Art. 9.6.1)',
      fifty_move_rule: 'Draw — 50-move rule (FIDE Art. 9.3)',
      seventy_five_move_rule: 'Draw — 75-move rule (FIDE Art. 9.6.2)',
      abandonment: 'Forfeit by abandonment',
      aborted: 'Game aborted',
    };
    return `Game Over (${res}): ${pretty[term] ?? term}.`;
  }

  private cleanupRoomIfEmpty(room: InternalRoom): void {
    const hasConnectedHuman =
      (this.isHumanSeat(room.white) && room.white.connected) ||
      (this.isHumanSeat(room.black) && room.black.connected);
    const hasAnyHumanSeat = this.isHumanSeat(room.white) || this.isHumanSeat(room.black);
    const hasSpectators = room.spectators.size > 0;
    if (!hasConnectedHuman && !hasSpectators && (!hasAnyHumanSeat || room.status !== 'playing')) {
      this.cancelAiTurn(room);
      this.clearFirstMoveAbortTimer(room);
      for (const timer of room.disconnectTimers.values()) clearTimeout(timer);
      room.disconnectTimers.clear();
      this.rooms.delete(room.code);
    }
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }
}
