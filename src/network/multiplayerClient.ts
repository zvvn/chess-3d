import type { ClientMessage, ServerMessage } from '../../shared/protocol.js';

export type ConnectionState = 'connecting' | 'connected' | 'offline';

function getOrCreateTabClientId(): string {
  const key = 'chess3d_tab_client_id';
  try {
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
      sessionStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `p_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function getStoredDisplayName(): string {
  try {
    return localStorage.getItem('chess3d_display_name') || `Player-${Math.floor(100 + Math.random() * 899)}`;
  } catch {
    return 'Guest';
  }
}

export function saveDisplayName(name: string): void {
  try {
    localStorage.setItem('chess3d_display_name', name);
  } catch {
    // ignore storage errors in restricted iframes
  }
}

export function isStandaloneBrowserBuild(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window as { __CHESS3D_STANDALONE__?: boolean }).__CHESS3D_STANDALONE__ === true) {
    return true;
  }
  const proto = window.location?.protocol ?? '';
  if (proto !== 'http:' && proto !== 'https:') {
    return true;
  }
  const host = window.location?.hostname ?? '';
  if (!host || host.endsWith('.github.io')) {
    return true;
  }
  return false;
}

export class MultiplayerClient {
  public readonly clientId: string;
  private displayName: string;
  private ws: WebSocket | null = null;
  private reconnectDelay = 1000;
  private reconnectTimer: number | null = null;
  private activeRoomCode: string | null = null;
  private onMessageCb: (msg: ServerMessage) => void;
  private onStatusCb: (state: ConnectionState) => void;

  constructor(
    onMessage: (msg: ServerMessage) => void,
    onStatus: (state: ConnectionState) => void
  ) {
    this.clientId = getOrCreateTabClientId();
    this.displayName = getStoredDisplayName();
    this.onMessageCb = onMessage;
    this.onStatusCb = onStatus;
  }

  public getDisplayName(): string {
    return this.displayName;
  }

  public setDisplayName(name: string): void {
    const clean = name.trim().slice(0, 24);
    if (!clean) return;
    this.displayName = clean;
    saveDisplayName(clean);
    this.send({ type: 'set_name', name: clean });
  }

  public setActiveRoomCode(code: string | null): void {
    this.activeRoomCode = code;
  }

  public connect(): void {
    if (isStandaloneBrowserBuild()) {
      this.onStatusCb('offline');
      return;
    }

    this.onStatusCb('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Resolve relative to current page so subpath hosting behind game portals works seamlessly
    const baseDir = window.location.pathname.endsWith('/')
      ? window.location.pathname
      : window.location.pathname.replace(/\/[^/]*$/, '/');
    const wsUrl = `${proto}//${window.location.host}${baseDir}ws`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.reconnectDelay = 1000;
        this.onStatusCb('connected');
        this.send({ type: 'hello', clientId: this.clientId, name: this.displayName });
        if (this.activeRoomCode) {
          this.send({ type: 'join_lobby', code: this.activeRoomCode });
        }
      });

      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as ServerMessage;
          this.onMessageCb(msg);
        } catch {
          // ignore malformed payload
        }
      });

      ws.addEventListener('close', () => {
        this.onStatusCb('offline');
        this.scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        ws.close();
      });
    } catch {
      this.onStatusCb('offline');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelay = Math.min(8000, this.reconnectDelay * 1.5);
      this.connect();
    }, this.reconnectDelay);
  }

  public send(msg: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }
}
