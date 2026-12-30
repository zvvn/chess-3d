import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol.js';
import { RoomManager, type ClientConnection } from './roomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve project root cleanly whether running via tsx (server/index.ts) or compiled (dist-server/server/index.js)
function resolveProjectRoot(): string {
  const candidates = [
    path.resolve(__dirname, '..'),
    path.resolve(__dirname, '..', '..'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
  }
  return process.cwd();
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

export interface ChessServerHandle {
  httpServer: http.Server;
  wss: WebSocketServer;
  rooms: RoomManager;
  port: number;
  close: () => Promise<void>;
}

export function createChessServer(options: {
  port?: number;
  host?: string;
  disconnectGraceMs?: number;
  aiThinkDelayMs?: number;
  firstMoveAbortMs?: number;
} = {}): Promise<ChessServerHandle> {
  const rootDir = resolveProjectRoot();
  const distDir = path.join(rootDir, 'dist');
  const publicDir = path.join(rootDir, 'public');
  const rooms = new RoomManager({
    disconnectGraceMs: options.disconnectGraceMs,
    aiThinkDelayMs: options.aiThinkDelayMs,
    firstMoveAbortMs: options.firstMoveAbortMs,
  });

  const httpServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    // CORS headers so the game can be embedded cleanly on a game portal
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ...rooms.getStats() }));
      return;
    }

    if (pathname === '/api/lobbies') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ lobbies: rooms.getPublicLobbies() }));
      return;
    }

    const pgnMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/pgn$/);
    if (pgnMatch) {
      const pgn = rooms.getRoomPgn(pgnMatch[1]);
      if (!pgn) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Room not found' }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/x-chess-pgn; charset=utf-8',
        'Content-Disposition': `attachment; filename="chess-${pgnMatch[1].toUpperCase()}.pgn"`,
      });
      res.end(pgn);
      return;
    }

    if (pathname === '/favicon.ico') {
      const icoPath = path.join(publicDir, 'favicon.ico');
      if (!fs.existsSync(icoPath)) {
        res.writeHead(204);
        res.end();
        return;
      }
    }

    // Serve production build from dist/ (or models/ from public/ as fallback)
    const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const safeRel = path.normalize(cleanRel).replace(/^(\.\.(\/|\\|$))+/, '');

    let filePath = path.join(distDir, safeRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const pubFallback = path.join(publicDir, safeRel);
      if (fs.existsSync(pubFallback) && !fs.statSync(pubFallback).isDirectory()) {
        filePath = pubFallback;
      } else if (fs.existsSync(path.join(distDir, 'index.html'))) {
        filePath = path.join(distDir, 'index.html');
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found. Run `npm run build` or use `npm run dev`.');
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    let clientId: string = crypto.randomUUID();
    let registered = false;

    const send = (msg: ServerMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    };

    const ensureRegistered = (id?: string, name?: string) => {
      if (registered) return;
      if (id && /^[A-Za-z0-9_-]{6,64}$/.test(id)) {
        clientId = id;
      }
      const conn: ClientConnection = {
        clientId,
        name: name ?? `Player-${clientId.slice(0, 4)}`,
        roomCode: null,
        send,
      };
      registered = true;
      rooms.registerClient(conn);
    };

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString('utf-8')) as ClientMessage;
      } catch {
        send({ type: 'error', message: 'Invalid JSON payload' });
        return;
      }

      if (msg.type === 'hello') {
        ensureRegistered(msg.clientId, msg.name);
        if (msg.name) rooms.setClientName(clientId, msg.name);
        return;
      }

      if (!registered) {
        ensureRegistered();
      }

      switch (msg.type) {
        case 'set_name':
          rooms.setClientName(clientId, msg.name);
          break;
        case 'list_lobbies':
          send({ type: 'lobby_list', lobbies: rooms.getPublicLobbies() });
          break;
        case 'create_lobby':
          rooms.createLobby(clientId, {
            name: msg.name,
            timeControlId: msg.timeControlId,
            preferredColor: msg.preferredColor,
            isPublic: msg.isPublic,
            spectatorChat: msg.spectatorChat,
            aiDifficulty: msg.aiDifficulty,
            variant: msg.variant,
            chess960Index: msg.chess960Index,
          });
          break;
        case 'add_ai_opponent':
          rooms.addAiOpponent(clientId, msg.difficulty);
          break;
        case 'join_lobby':
          rooms.joinLobby(clientId, msg.code);
          break;
        case 'leave_lobby':
          rooms.leaveLobby(clientId);
          break;
        case 'make_move':
          rooms.makeMove(clientId, {
            from: msg.from,
            to: msg.to,
            promotion: msg.promotion,
          });
          break;
        case 'abort_game':
          rooms.abortGame(clientId);
          break;
        case 'resign':
          rooms.resign(clientId);
          break;
        case 'offer_draw':
          rooms.offerDraw(clientId);
          break;
        case 'accept_draw':
          rooms.acceptDraw(clientId);
          break;
        case 'decline_draw':
          rooms.declineDraw(clientId);
          break;
        case 'claim_draw':
          rooms.claimDraw(clientId, msg.reason, msg.move);
          break;
        case 'request_takeback':
          rooms.requestTakeback(clientId);
          break;
        case 'accept_takeback':
          rooms.acceptTakeback(clientId);
          break;
        case 'decline_takeback':
          rooms.declineTakeback(clientId);
          break;
        case 'request_rematch':
          rooms.requestRematch(clientId);
          break;
        case 'take_open_seat':
          rooms.takeOpenSeat(clientId);
          break;
        case 'chat':
          rooms.sendChat(clientId, msg.text);
          break;
        default:
          send({ type: 'error', message: 'Unknown message type' });
      }
    });

    ws.on('close', () => {
      if (registered) {
        rooms.handleDisconnect(clientId);
      }
    });
  });

  const listenPort = options.port ?? Number(process.env.PORT || 8788);
  const listenHost = options.host ?? process.env.HOST ?? '0.0.0.0';

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(listenPort, listenHost, () => {
      const addr = httpServer.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
      resolve({
        httpServer,
        wss,
        rooms,
        port: actualPort,
        close: async () => {
          rooms.dispose();
          for (const client of wss.clients) client.terminate();
          await new Promise<void>((res) => wss.close(() => res()));
          await new Promise<void>((res) => httpServer.close(() => res()));
        },
      });
    });
  });
}

// Direct CLI entrypoint
const isDirectMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectMain) {
  createChessServer()
    .then(({ port }) => {
      console.log(`[3D Chess Server] Listening on http://localhost:${port} (WebSocket /ws)`);
    })
    .catch((err) => {
      console.error('[3D Chess Server] Failed to start:', err);
      process.exit(1);
    });
}
