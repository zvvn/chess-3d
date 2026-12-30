import assert from 'node:assert/strict';
import test from 'node:test';
import WebSocket from 'ws';
import { createChessServer } from '../server/index.js';
import { getChess960Fen } from '../shared/chess/chess960.js';
import { INITIAL_FEN } from '../shared/chess/engine.js';
import type { RoomSnapshot, ServerMessage } from '../shared/protocol.js';

class TestClient {
  public ws: WebSocket;
  public queue: ServerMessage[] = [];
  private waiters: Array<(msg: ServerMessage) => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf-8')) as ServerMessage;
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.queue.push(msg);
    });
  }

  public static async connect(port: number, clientId: string, name: string): Promise<TestClient> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const client = new TestClient(ws);
    client.send({ type: 'hello', clientId, name });
    await client.waitFor((m) => m.type === 'welcome');
    return client;
  }

  public send(msg: object): void {
    this.ws.send(JSON.stringify(msg));
  }

  public async waitFor(
    predicate: (msg: ServerMessage) => boolean,
    timeoutMs = 3000
  ): Promise<ServerMessage> {
    for (let i = 0; i < this.queue.length; i++) {
      if (predicate(this.queue[i])) {
        return this.queue.splice(i, 1)[0];
      }
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), timeoutMs);
      const loop = (msg: ServerMessage) => {
        if (predicate(msg)) {
          clearTimeout(timer);
          resolve(msg);
        } else {
          this.waiters.push(loop);
        }
      };
      this.waiters.push(loop);
    });
  }

  public flush(): void {
    this.queue.length = 0;
  }

  public close(): void {
    this.ws.close();
  }
}

test('Multiplayer lobby: Player 1 & Player 2 take seats, Player 3 & 4 automatically join as spectators and cannot move', async () => {
  const srv = await createChessServer({ port: 0, host: '127.0.0.1', disconnectGraceMs: 2000 });
  try {
    const p1 = await TestClient.connect(srv.port, 'client_p1_001', 'Alice');
    const p2 = await TestClient.connect(srv.port, 'client_p2_002', 'Bob');
    const p3 = await TestClient.connect(srv.port, 'client_s1_003', 'CharlieSpec');
    const p4 = await TestClient.connect(srv.port, 'client_s2_004', 'DanaSpec');

    // Player 1 creates lobby preferring White
    p1.send({
      type: 'create_lobby',
      name: 'Grandmaster Arena',
      timeControlId: '5+3',
      preferredColor: 'w',
      isPublic: true,
    });
    const created = (await p1.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(created.room.status, 'waiting');
    assert.equal(created.room.yourRole, 'w');
    const code = created.room.code;

    // Lobby list broadcasts publicly
    const lobbyList = (await p2.waitFor(
      (m) => m.type === 'lobby_list' && m.lobbies.some((l) => l.code === code)
    )) as Extract<ServerMessage, { type: 'lobby_list' }>;
    assert.equal(lobbyList.lobbies[0].playerCount, 1);

    // Player 2 joins -> takes Black seat, match starts immediately!
    p2.send({ type: 'join_lobby', code });
    const p2State = (await p2.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(p2State.room.yourRole, 'b');
    assert.equal(p2State.room.white?.name, 'Alice');
    assert.equal(p2State.room.black?.name, 'Bob');

    // Player 3 joins AFTER seats are full -> automatically becomes Spectator!
    p3.send({ type: 'join_lobby', code });
    const p3State = (await p3.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(p3State.room.yourRole, 'spectator');
    assert.equal(p3State.room.spectators.length, 1);
    assert.equal(p3State.room.spectators[0].name, 'CharlieSpec');

    // Player 4 also joins -> automatically becomes 2nd Spectator!
    p4.send({ type: 'join_lobby', code });
    const p4State = (await p4.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(p4State.room.yourRole, 'spectator');
    assert.equal(p4State.room.spectators.length, 2);

    // Spectator tries to make a move -> MUST be rejected!
    p3.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const errMsg = (await p3.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(errMsg.message, /Spectators cannot/i);

    // White (Alice) plays 1. e4 -> Spectators receive live game state update!
    p1.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const specUpdate = (await p3.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 1
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(specUpdate.room.lastMove?.san, 'e4');
    assert.equal(specUpdate.room.game.turn, 'b');

    // Spectator tries to resign -> rejected!
    p4.send({ type: 'resign' });
    const errResign = (await p4.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(errResign.message, /Spectators cannot/i);

    // Rematch test after Black resigns -> swaps White and Black while spectators remain!
    p2.send({ type: 'resign' });
    const ended = (await p3.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'finished'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(ended.room.game.result, '1-0');
    assert.equal(ended.room.game.termination, 'resignation');

    p3.flush();
    p1.send({ type: 'request_rematch' });
    p2.send({ type: 'request_rematch' });
    const rematch = (await p3.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing' && m.room.game.history.length === 0
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    const snap: RoomSnapshot = rematch.room;
    assert.equal(snap.white?.name, 'Bob');
    assert.equal(snap.black?.name, 'Alice');
    assert.equal(snap.spectators.length, 2);

    p1.close();
    p2.close();
    p3.close();
    p4.close();
  } finally {
    await srv.close();
  }
});

test('Online AI Room: immediate start, auto-spectators, AI legal replies, instant takeback, rematch, and cleanup', async () => {
  const srv = await createChessServer({
    port: 0,
    host: '127.0.0.1',
    disconnectGraceMs: 500,
    aiThinkDelayMs: 25,
  });
  try {
    const human = await TestClient.connect(srv.port, 'ai_human_001', 'Alice');
    const spec1 = await TestClient.connect(srv.port, 'ai_spec_001', 'ViewerOne');
    const spec2 = await TestClient.connect(srv.port, 'ai_spec_002', 'ViewerTwo');

    // Create Online AI Room preferring White -> starts immediately with AI on Black
    human.send({
      type: 'create_lobby',
      name: 'Live vs Clara',
      timeControlId: '5+3',
      preferredColor: 'w',
      isPublic: true,
      aiDifficulty: 'beginner',
    });

    const created = (await human.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(created.room.yourRole, 'w');
    assert.equal(created.room.white?.name, 'Alice');
    assert.equal(created.room.black?.isAi, true);
    assert.equal(created.room.black?.aiDifficulty, 'beginner');
    assert.equal(created.room.black?.name, 'Clara (AI · ~800)');
    assert.equal(created.room.aiThinking, false);
    assert.equal(created.room.takebackRequestFrom, null);
    const code = created.room.code;

    // Public lobby list advertises live watchable AI room
    const lobbyBroadcast = (await spec1.waitFor(
      (m) => m.type === 'lobby_list' && m.lobbies.some((l) => l.code === code)
    )) as Extract<ServerMessage, { type: 'lobby_list' }>;
    const summary = lobbyBroadcast.lobbies.find((l) => l.code === code);
    assert.ok(summary);
    assert.equal(summary.status, 'playing');
    assert.equal(summary.playerCount, 2);
    assert.equal(summary.hasAi, true);
    assert.equal(summary.aiDifficulty, 'beginner');

    // 2nd & 3rd clients auto-join as read-only Spectators
    spec1.send({ type: 'join_lobby', code });
    const spec1State = (await spec1.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(spec1State.room.yourRole, 'spectator');
    assert.equal(spec1State.room.spectators.length, 1);

    spec2.send({ type: 'join_lobby', code });
    const spec2State = (await spec2.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(spec2State.room.yourRole, 'spectator');
    assert.equal(spec2State.room.spectators.length, 2);

    // Spectators cannot move or request/accept/decline takebacks
    spec1.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const specMoveErr = (await spec1.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(specMoveErr.message, /Spectators cannot/i);

    spec2.send({ type: 'request_takeback' });
    const specTbErr = (await spec2.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(specTbErr.message, /Spectators cannot/i);

    spec2.send({ type: 'accept_takeback' });
    const specAcceptErr = (await spec2.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(specAcceptErr.message, /Spectators cannot/i);

    spec2.send({ type: 'decline_takeback' });
    const specDeclineErr = (await spec2.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(specDeclineErr.message, /Spectators cannot/i);

    // Draw offer in fresh opening -> AI evaluates & immediately declines
    human.flush();
    human.send({ type: 'offer_draw' });
    const afterDrawOffer = (await human.waitFor(
      (m) =>
        m.type === 'room_state' &&
        m.room.chat.some((c) => c.text.includes('Clara (AI · ~800) declined the draw offer.'))
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterDrawOffer.room.status, 'playing');
    assert.equal(afterDrawOffer.room.game.drawOfferFrom, null);

    // Human plays 1. e4 -> AI thinks & replies legally; spectators watch live
    human.flush();
    spec1.flush();
    human.send({ type: 'make_move', from: 'e2', to: 'e4' });

    const afterAiReply = (await spec1.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2 && !m.room.aiThinking
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterAiReply.room.game.history[0].san, 'e4');
    assert.equal(afterAiReply.room.game.history[1].color, 'b');
    assert.equal(afterAiReply.room.game.turn, 'w');

    // Instant takeback in AI room restores initial board cleanly (undoes 2 plies)
    human.flush();
    spec1.flush();
    human.send({ type: 'request_takeback' });

    const afterTakeback = (await human.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 0
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterTakeback.room.game.fen, INITIAL_FEN);
    assert.equal(afterTakeback.room.game.turn, 'w');
    assert.equal(afterTakeback.room.aiThinking, false);
    assert.equal(afterTakeback.room.takebackRequestFrom, null);
    assert.ok(afterTakeback.room.chat.some((c) => c.text.includes('Alice took back a move.')));

    // Human plays again, AI replies, human resigns -> instant color-swapped rematch works!
    human.flush();
    human.send({ type: 'make_move', from: 'd2', to: 'd4' });
    await human.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2 && !m.room.aiThinking
    );

    human.flush();
    human.send({ type: 'resign' });
    const finished = (await human.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'finished'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(finished.room.game.result, '0-1');

    human.flush();
    spec1.flush();
    human.send({ type: 'request_rematch' });

    // AI is now White -> automatically plays White's opening move!
    const rematchAiMoved = (await spec1.waitFor(
      (m) =>
        m.type === 'room_state' &&
        m.room.status === 'playing' &&
        m.room.white?.isAi === true &&
        m.room.game.history.length === 1 &&
        !m.room.aiThinking
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(rematchAiMoved.room.black?.name, 'Alice');
    assert.equal(rematchAiMoved.room.game.turn, 'b');
    assert.equal(rematchAiMoved.room.spectators.length, 2);

    // Human (Black) has made 0 moves -> requesting takeback must NOT undo AI's opening move
    human.flush();
    human.send({ type: 'request_takeback' });
    const zeroMoveErr = (await human.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(zeroMoveErr.message, /not made a move/i);

    // Human leaves while spectators remain -> forfeits cleanly & notifies spectators
    spec1.flush();
    human.send({ type: 'leave_lobby' });
    const afterLeave = (await spec1.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'finished' && m.room.black === null
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterLeave.room.aiThinking, false);

    // Once spectators leave too, room is cleaned up (AI seat does NOT keep room alive)
    spec1.send({ type: 'leave_lobby' });
    await spec1.waitFor((m) => m.type === 'left_lobby');
    spec2.send({ type: 'leave_lobby' });
    await spec2.waitFor((m) => m.type === 'left_lobby');
    assert.equal(srv.rooms.getStats().lobbies, 0);

    human.close();
    spec1.close();
    spec2.close();
  } finally {
    await srv.close();
  }
});

test('add_ai_opponent launches waiting lobby immediately and allows spectators to join', async () => {
  const srv = await createChessServer({
    port: 0,
    host: '127.0.0.1',
    disconnectGraceMs: 120,
    aiThinkDelayMs: 25,
  });
  try {
    const host = await TestClient.connect(srv.port, 'add_ai_host_001', 'Morgan');
    const spectator = await TestClient.connect(srv.port, 'add_ai_spec_001', 'RileySpec');

    host.send({
      type: 'create_lobby',
      name: 'Waiting Table',
      timeControlId: '3+2',
      preferredColor: 'w',
      isPublic: true,
    });
    const waiting = (await host.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'waiting'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    const code = waiting.room.code;
    assert.equal(waiting.room.black, null);

    // Add AI opponent to waiting lobby -> match starts immediately!
    host.flush();
    spectator.flush();
    host.send({ type: 'add_ai_opponent', difficulty: 'casual' });

    const started = (await host.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(started.room.white?.name, 'Morgan');
    assert.equal(started.room.black?.isAi, true);
    assert.equal(started.room.black?.aiDifficulty, 'casual');
    assert.equal(started.room.black?.name, 'Arthur (AI · ~1200)');

    // Subsequent joiner automatically becomes Spectator
    spectator.send({ type: 'join_lobby', code });
    const specJoined = (await spectator.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(specJoined.room.yourRole, 'spectator');
    assert.equal(specJoined.room.spectators.length, 1);

    // Spectator cannot invoke add_ai_opponent
    spectator.send({ type: 'add_ai_opponent', difficulty: 'master' });
    const specErr = (await spectator.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(specErr.message, /Only a seated player/i);

    // Host moves -> AI replies legally and spectator sees it live
    spectator.flush();
    host.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const afterAi = (await spectator.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2 && !m.room.aiThinking
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterAi.room.game.turn, 'w');

    // Spectator leaves, then host disconnects -> room cleaned up after grace period
    spectator.send({ type: 'leave_lobby' });
    await spectator.waitFor((m) => m.type === 'left_lobby');
    host.close();
    spectator.close();

    await new Promise((resolve) => setTimeout(resolve, 260));
    assert.equal(srv.rooms.getStats().lobbies, 0);
  } finally {
    await srv.close();
  }
});

test('Online Human vs Human takeback flow: accept (1-ply & 2-ply), decline, and auto-clear on move', async () => {
  const srv = await createChessServer({
    port: 0,
    host: '127.0.0.1',
    disconnectGraceMs: 2000,
    aiThinkDelayMs: 25,
  });
  try {
    const p1 = await TestClient.connect(srv.port, 'tb_p1_001', 'WhitePlayer');
    const p2 = await TestClient.connect(srv.port, 'tb_p2_002', 'BlackPlayer');
    const spec = await TestClient.connect(srv.port, 'tb_spec_003', 'Watcher');

    p1.send({
      type: 'create_lobby',
      name: 'Takeback Match',
      timeControlId: '10+5',
      preferredColor: 'w',
      isPublic: true,
    });
    const created = (await p1.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    const code = created.room.code;

    p2.send({ type: 'join_lobby', code });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.status === 'playing');

    spec.send({ type: 'join_lobby', code });
    const specSnap = (await spec.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(specSnap.room.yourRole, 'spectator');

    // Cannot request takeback before any move has been played
    p1.flush();
    p1.send({ type: 'request_takeback' });
    const noMoveErr = (await p1.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(noMoveErr.message, /no moves/i);

    // 1) White moves 1. e4, requests takeback, Black accepts -> 1 ply undone (initial FEN, White's turn)
    p2.flush();
    p1.send({ type: 'make_move', from: 'e2', to: 'e4' });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.game.history.length === 1);

    // Spectator cannot request takeback
    spec.send({ type: 'request_takeback' });
    const specErr = (await spec.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(specErr.message, /Spectators cannot/i);

    p1.flush();
    p2.flush();
    spec.flush();
    p1.send({ type: 'request_takeback' });
    const reqState = (await p2.waitFor(
      (m) => m.type === 'room_state' && m.room.takebackRequestFrom === 'w'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(reqState.room.takebackRequestFrom, 'w');

    // Requester cannot accept their own takeback request
    p1.send({ type: 'accept_takeback' });
    const selfAcceptErr = (await p1.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(selfAcceptErr.message, /No pending takeback/i);

    p1.flush();
    p2.flush();
    p2.send({ type: 'accept_takeback' });
    const accepted1 = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 0
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(accepted1.room.game.fen, INITIAL_FEN);
    assert.equal(accepted1.room.game.turn, 'w');
    assert.equal(accepted1.room.takebackRequestFrom, null);

    // 2) White plays e4, Black plays e5 -> White requests takeback, Black accepts -> 2 plies undone!
    p1.send({ type: 'make_move', from: 'e2', to: 'e4' });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.game.history.length === 1);
    p2.send({ type: 'make_move', from: 'e7', to: 'e5' });
    await p1.waitFor((m) => m.type === 'room_state' && m.room.game.history.length === 2);

    p2.flush();
    p1.send({ type: 'request_takeback' });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.takebackRequestFrom === 'w');

    // Offer a draw before accepting takeback -> accepting takeback must also clear drawOfferFrom
    p1.flush();
    p2.send({ type: 'offer_draw' });
    const withDraw = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.game.drawOfferFrom === 'b'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(withDraw.room.game.drawOfferFrom, 'b');

    p1.flush();
    p2.send({ type: 'accept_takeback' });
    const accepted2 = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 0
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(accepted2.room.game.fen, INITIAL_FEN);
    assert.equal(accepted2.room.game.turn, 'w');
    assert.equal(accepted2.room.takebackRequestFrom, null);
    assert.equal(accepted2.room.game.drawOfferFrom, null);

    // 3) Decline takeback clears takebackRequestFrom and keeps position intact
    p1.send({ type: 'make_move', from: 'd2', to: 'd4' });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.game.history.length === 1);

    p2.flush();
    p1.send({ type: 'request_takeback' });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.takebackRequestFrom === 'w');

    p1.flush();
    p2.send({ type: 'decline_takeback' });
    const declined = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.takebackRequestFrom === null
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(declined.room.game.history.length, 1);
    assert.equal(declined.room.lastMove?.san, 'd4');
    assert.ok(declined.room.chat.some((c) => c.text.includes('declined the takeback request')));

    // 4) Auto-clear takeback request on move
    p2.flush();
    p1.send({ type: 'request_takeback' });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.takebackRequestFrom === 'w');

    p1.flush();
    p2.send({ type: 'make_move', from: 'd7', to: 'd5' });
    const clearedOnMove = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(clearedOnMove.room.takebackRequestFrom, null);
    assert.equal(clearedOnMove.room.lastMove?.san, 'd5');

    p1.close();
    p2.close();
    spec.close();
  } finally {
    await srv.close();
  }
});

test('Online AI Room: mid-think takeback cancels pending AI timer and undoes 1 ply cleanly', async () => {
  const srv = await createChessServer({
    port: 0,
    host: '127.0.0.1',
    disconnectGraceMs: 500,
    aiThinkDelayMs: 220,
  });
  try {
    const human = await TestClient.connect(srv.port, 'ai_cancel_001', 'Jordan');

    human.send({
      type: 'create_lobby',
      name: 'Mid-Think Takeback',
      timeControlId: '5+0',
      preferredColor: 'w',
      isPublic: false,
      aiDifficulty: 'beginner',
    });
    await human.waitFor((m) => m.type === 'room_state' && m.room.status === 'playing');

    // Play 1. e4 -> AI immediately enters thinking state
    human.flush();
    human.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const thinkingSnap = (await human.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 1 && m.room.aiThinking
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(thinkingSnap.room.game.turn, 'b');

    // Take back while AI is still thinking -> cancels timer & undoes 1 ply
    human.flush();
    human.send({ type: 'request_takeback' });
    const undone = (await human.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 0 && !m.room.aiThinking
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(undone.room.game.fen, INITIAL_FEN);
    assert.equal(undone.room.game.turn, 'w');

    // Wait beyond aiThinkDelayMs and ensure no stale AI move arrives
    await new Promise((resolve) => setTimeout(resolve, 320));
    const staleMoves = human.queue.filter(
      (m) => m.type === 'room_state' && m.room.game.history.length > 0
    );
    assert.equal(staleMoves.length, 0);

    human.close();
  } finally {
    await srv.close();
  }
});

test('Manual abort_game: White on ply 0, Black on ply 1, rejected on ply 2+ and for spectators', async () => {
  const srv = await createChessServer({
    port: 0,
    host: '127.0.0.1',
    disconnectGraceMs: 2000,
  });
  try {
    const p1 = await TestClient.connect(srv.port, 'abort_p1_001', 'Alice');
    const p2 = await TestClient.connect(srv.port, 'abort_p2_002', 'Bob');
    const spec = await TestClient.connect(srv.port, 'abort_spec_003', 'Watcher');

    p1.send({
      type: 'create_lobby',
      name: 'Abort Flow Table',
      timeControlId: '5+3',
      preferredColor: 'w',
      isPublic: true,
    });
    const created = (await p1.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(created.room.canAbort, false);
    const code = created.room.code;

    p1.flush();
    p2.send({ type: 'join_lobby', code });
    const p1Start = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    const p2Start = (await p2.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(p1Start.room.canAbort, true);
    assert.equal(p2Start.room.canAbort, true);

    spec.send({ type: 'join_lobby', code });
    const specStart = (await spec.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(specStart.room.yourRole, 'spectator');
    assert.equal(specStart.room.canAbort, false);

    // Spectator cannot abort
    spec.send({ type: 'abort_game' });
    const specErr = (await spec.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(specErr.message, /Spectators cannot/i);

    // 1) White aborts on ply 0
    p1.flush();
    p2.flush();
    spec.flush();
    p1.send({ type: 'abort_game' });
    const aborted0 = (await p2.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'finished'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(aborted0.room.status, 'finished');
    assert.equal(aborted0.room.game.termination, 'aborted');
    assert.equal(aborted0.room.game.result, '*');
    assert.equal(aborted0.room.canAbort, false);
    assert.equal(aborted0.room.firstMoveAbortAtMs, null);
    assert.equal(aborted0.room.clocks.running, false);
    assert.ok(aborted0.room.chat.some((c) => c.text.includes('Alice aborted the game.')));

    // 2) Rematch (Bob is White, Alice is Black) -> White plays ply 1, Black aborts on ply 1
    p1.flush();
    p2.flush();
    p1.send({ type: 'request_rematch' });
    p2.send({ type: 'request_rematch' });
    const rematch1 = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing' && m.room.game.history.length === 0
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(rematch1.room.yourRole, 'b');
    assert.equal(rematch1.room.canAbort, true);

    p1.flush();
    p2.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const afterPly1 = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 1
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterPly1.room.canAbort, true);

    p1.flush();
    p2.flush();
    p1.send({ type: 'abort_game' });
    const aborted1 = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'finished'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(aborted1.room.game.termination, 'aborted');
    assert.equal(aborted1.room.game.result, '*');
    assert.equal(aborted1.room.canAbort, false);
    assert.equal(aborted1.room.game.history.length, 1);

    // 3) Rematch again (Alice is White, Bob is Black) -> both play move 1 (ply 2) -> abort REJECTED!
    p1.flush();
    p2.flush();
    p1.send({ type: 'request_rematch' });
    p2.send({ type: 'request_rematch' });
    await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing' && m.room.game.history.length === 0
    );

    p2.flush();
    p1.send({ type: 'make_move', from: 'e2', to: 'e4' });
    await p2.waitFor((m) => m.type === 'room_state' && m.room.game.history.length === 1);

    p1.flush();
    p2.send({ type: 'make_move', from: 'e7', to: 'e5' });
    const afterPly2 = (await p1.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterPly2.room.canAbort, false);
    assert.equal(afterPly2.room.firstMoveAbortAtMs, null);
    assert.equal(afterPly2.room.clocks.running, true);

    p1.send({ type: 'abort_game' });
    const ply2ErrW = (await p1.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(ply2ErrW.message, /before move 2|fewer than 2/i);

    p2.send({ type: 'abort_game' });
    const ply2ErrB = (await p2.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(ply2ErrB.message, /before move 2|fewer than 2/i);

    p1.close();
    p2.close();
    spec.close();
  } finally {
    await srv.close();
  }
});

test('AFK First-Move Auto-Abort Timer: aborts idle move 1 (White & Black) and clears once both players move', async () => {
  const srv = await createChessServer({
    port: 0,
    host: '127.0.0.1',
    disconnectGraceMs: 2000,
    firstMoveAbortMs: 120,
  });
  try {
    // 1) Timed room where White does NOT play move 1 -> auto-aborts after ~120ms
    const w1 = await TestClient.connect(srv.port, 'afk_w1_001', 'IdleWhite');
    const b1 = await TestClient.connect(srv.port, 'afk_b1_002', 'WaitingBlack');

    w1.send({
      type: 'create_lobby',
      name: 'AFK White Table',
      timeControlId: '3+0',
      preferredColor: 'w',
      isPublic: true,
    });
    const created1 = (await w1.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    const code1 = created1.room.code;

    w1.flush();
    b1.send({ type: 'join_lobby', code: code1 });
    const started1 = (await w1.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.ok(typeof started1.room.firstMoveAbortAtMs === 'number');
    assert.equal(started1.room.clocks.running, false);

    // Wait ~180ms without moving -> must automatically abort!
    const autoAborted1 = (await w1.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'finished',
      1000
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(autoAborted1.room.game.termination, 'aborted');
    assert.equal(autoAborted1.room.game.result, '*');
    assert.equal(autoAborted1.room.firstMoveAbortAtMs, null);
    assert.equal(autoAborted1.room.canAbort, false);
    assert.ok(
      autoAborted1.room.chat.some((c) =>
        c.text.includes('Game automatically aborted — move 1 was not played in time.')
      )
    );

    // 2) Timed room where White plays ply 1 but Black goes AFK -> resets timer & auto-aborts on ply 1
    const w2 = await TestClient.connect(srv.port, 'afk_w2_003', 'QuickWhite');
    const b2 = await TestClient.connect(srv.port, 'afk_b2_004', 'IdleBlack');

    w2.send({
      type: 'create_lobby',
      name: 'AFK Black Table',
      timeControlId: '3+0',
      preferredColor: 'w',
      isPublic: false,
    });
    const created2 = (await w2.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    w2.flush();
    b2.send({ type: 'join_lobby', code: created2.room.code });
    await w2.waitFor((m) => m.type === 'room_state' && m.room.status === 'playing');

    w2.flush();
    w2.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const afterWhiteMove = (await w2.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 1
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.ok(typeof afterWhiteMove.room.firstMoveAbortAtMs === 'number');

    const autoAborted2 = (await b2.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'finished',
      1000
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(autoAborted2.room.game.termination, 'aborted');
    assert.equal(autoAborted2.room.game.history.length, 1);

    // 3) Timed room where BOTH players play ply 1 & ply 2 -> does NOT abort after 200ms!
    const w3 = await TestClient.connect(srv.port, 'afk_w3_005', 'ActiveWhite');
    const b3 = await TestClient.connect(srv.port, 'afk_b3_006', 'ActiveBlack');

    w3.send({
      type: 'create_lobby',
      name: 'Active Table',
      timeControlId: '5+0',
      preferredColor: 'w',
      isPublic: false,
    });
    const created3 = (await w3.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    b3.send({ type: 'join_lobby', code: created3.room.code });
    await b3.waitFor((m) => m.type === 'room_state' && m.room.status === 'playing');

    b3.flush();
    w3.send({ type: 'make_move', from: 'e2', to: 'e4' });
    await b3.waitFor((m) => m.type === 'room_state' && m.room.game.history.length === 1);

    w3.flush();
    b3.send({ type: 'make_move', from: 'e7', to: 'e5' });
    const activePly2 = (await w3.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(activePly2.room.firstMoveAbortAtMs, null);
    assert.equal(activePly2.room.clocks.running, true);
    assert.equal(activePly2.room.canAbort, false);

    // Wait 220ms (> 120ms abort timeout) -> must remain playing!
    await new Promise((resolve) => setTimeout(resolve, 220));
    const abortedMsgs = w3.queue.filter(
      (m) => m.type === 'room_state' && m.room.status === 'finished'
    );
    assert.equal(abortedMsgs.length, 0);

    w3.flush();
    w3.send({ type: 'make_move', from: 'g1', to: 'f3' });
    const afterPly3 = (await w3.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 3
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterPly3.room.status, 'playing');

    // 4) Untimed room does NOT arm AFK abort timer
    const w4 = await TestClient.connect(srv.port, 'afk_w4_007', 'UntimedW');
    const b4 = await TestClient.connect(srv.port, 'afk_b4_008', 'UntimedB');
    w4.send({
      type: 'create_lobby',
      name: 'Casual Untimed',
      timeControlId: 'unlimited',
      preferredColor: 'w',
      isPublic: false,
    });
    const created4 = (await w4.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    w4.flush();
    b4.send({ type: 'join_lobby', code: created4.room.code });
    const started4 = (await w4.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(started4.room.firstMoveAbortAtMs, null);
    assert.equal(started4.room.canAbort, true);
    await new Promise((resolve) => setTimeout(resolve, 180));
    assert.equal(
      w4.queue.filter((m) => m.type === 'room_state' && m.room.status === 'finished').length,
      0
    );

    w1.close();
    b1.close();
    w2.close();
    b2.close();
    w3.close();
    b3.close();
    w4.close();
    b4.close();
  } finally {
    await srv.close();
  }
});

test('Online Chess960 Room (Watchable AI Room): explicit index, lobby summary, spectator, moves, takeback, PGN, and fresh rematch', async () => {
  const srv = await createChessServer({
    port: 0,
    host: '127.0.0.1',
    disconnectGraceMs: 500,
    aiThinkDelayMs: 25,
  });
  try {
    const human = await TestClient.connect(srv.port, 'c960_human_001', 'FischerFan');
    const spec = await TestClient.connect(srv.port, 'c960_spec_002', 'Spec960');

    // Invalid chess960Index rejected
    human.send({
      type: 'create_lobby',
      name: 'Invalid 960',
      timeControlId: '5+3',
      variant: 'chess960',
      chess960Index: 960,
    });
    const invalidErr = (await human.waitFor((m) => m.type === 'error')) as Extract<
      ServerMessage,
      { type: 'error' }
    >;
    assert.match(invalidErr.message, /Chess960/i);

    // Create Watchable Online AI Chess960 Room with explicit index 42
    const explicitIndex = 42;
    const expectedFen42 = getChess960Fen(explicitIndex);
    assert.notEqual(expectedFen42, INITIAL_FEN);

    spec.flush();
    human.send({
      type: 'create_lobby',
      name: 'Fischer Random Arena',
      timeControlId: '5+3',
      preferredColor: 'w',
      isPublic: true,
      aiDifficulty: 'beginner',
      variant: 'chess960',
      chess960Index: explicitIndex,
    });

    const created = (await human.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(created.room.variant, 'chess960');
    assert.equal(created.room.chess960Index, explicitIndex);
    assert.equal(created.room.game.variant, 'chess960');
    assert.equal(created.room.game.chess960Index, explicitIndex);
    assert.equal(created.room.game.fen, expectedFen42);
    assert.equal(created.room.black?.isAi, true);
    const code = created.room.code;

    // LobbySummary advertises variant === 'chess960' and chess960Index
    const lobbyList = (await spec.waitFor(
      (m) => m.type === 'lobby_list' && m.lobbies.some((l) => l.code === code)
    )) as Extract<ServerMessage, { type: 'lobby_list' }>;
    const summary = lobbyList.lobbies.find((l) => l.code === code);
    assert.ok(summary);
    assert.equal(summary.variant, 'chess960');
    assert.equal(summary.chess960Index, explicitIndex);
    assert.equal(summary.hasAi, true);

    // Spectator joins watchable Chess960 AI room
    spec.send({ type: 'join_lobby', code });
    const specJoined = (await spec.waitFor((m) => m.type === 'room_state')) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(specJoined.room.yourRole, 'spectator');
    assert.equal(specJoined.room.variant, 'chess960');
    assert.equal(specJoined.room.chess960Index, explicitIndex);

    // Human plays 1. e4 (always legal in every Chess960 start) -> AI replies legally!
    human.flush();
    spec.flush();
    human.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const afterAiReply = (await spec.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2 && !m.room.aiThinking
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterAiReply.room.variant, 'chess960');
    assert.equal(afterAiReply.room.chess960Index, explicitIndex);
    assert.equal(afterAiReply.room.game.history[0].san, 'e4');
    assert.equal(afterAiReply.room.game.history[1].color, 'b');
    assert.equal(afterAiReply.room.game.turn, 'w');

    // PGN export includes Chess960 Variant and SetUp/FEN headers
    const pgn = srv.rooms.getRoomPgn(code);
    assert.ok(pgn);
    assert.match(pgn, /\[Variant "Chess960"\]/);
    assert.match(pgn, /\[SetUp "1"\]/);

    // Takeback in Chess960 AI room restores exact Chess960 #42 initial FEN
    human.flush();
    human.send({ type: 'request_takeback' });
    const afterTb = (await human.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 0
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(afterTb.room.variant, 'chess960');
    assert.equal(afterTb.room.chess960Index, explicitIndex);
    assert.equal(afterTb.room.game.fen, expectedFen42);

    // Play a move, wait for AI reply, resign, then rematch -> fresh Chess960 game!
    human.flush();
    human.send({ type: 'make_move', from: 'd2', to: 'd4' });
    await human.waitFor(
      (m) => m.type === 'room_state' && m.room.game.history.length === 2 && !m.room.aiThinking
    );

    human.flush();
    human.send({ type: 'resign' });
    await human.waitFor((m) => m.type === 'room_state' && m.room.status === 'finished');

    human.flush();
    spec.flush();
    human.send({ type: 'request_rematch' });
    const rematchAiMoved = (await spec.waitFor(
      (m) =>
        m.type === 'room_state' &&
        m.room.status === 'playing' &&
        m.room.white?.isAi === true &&
        m.room.game.history.length === 1 &&
        !m.room.aiThinking
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(rematchAiMoved.room.variant, 'chess960');
    assert.equal(typeof rematchAiMoved.room.chess960Index, 'number');
    assert.ok(
      rematchAiMoved.room.chess960Index! >= 0 && rematchAiMoved.room.chess960Index! <= 959
    );
    assert.notEqual(rematchAiMoved.room.chess960Index, explicitIndex);
    assert.equal(
      rematchAiMoved.room.game.initialFen,
      getChess960Fen(rematchAiMoved.room.chess960Index!)
    );
    assert.equal(rematchAiMoved.room.spectators.length, 1);

    // Waiting Chess960 lobby -> add_ai_opponent preserves explicit Chess960 position
    const waitHost = await TestClient.connect(srv.port, 'c960_wait_003', 'Wait960');
    waitHost.send({
      type: 'create_lobby',
      name: 'Waiting 960 Table',
      timeControlId: '3+2',
      preferredColor: 'w',
      isPublic: true,
      variant: 'chess960',
      chess960Index: 777,
    });
    const waitSnap = (await waitHost.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'waiting'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(waitSnap.room.variant, 'chess960');
    assert.equal(waitSnap.room.chess960Index, 777);
    assert.equal(waitSnap.room.game.fen, getChess960Fen(777));

    waitHost.flush();
    waitHost.send({ type: 'add_ai_opponent', difficulty: 'beginner' });
    const waitStarted = (await waitHost.waitFor(
      (m) => m.type === 'room_state' && m.room.status === 'playing'
    )) as Extract<ServerMessage, { type: 'room_state' }>;
    assert.equal(waitStarted.room.variant, 'chess960');
    assert.equal(waitStarted.room.chess960Index, 777);
    assert.equal(waitStarted.room.game.fen, getChess960Fen(777));
    assert.equal(waitStarted.room.black?.isAi, true);

    waitHost.close();
    human.close();
    spec.close();
  } finally {
    await srv.close();
  }
});

