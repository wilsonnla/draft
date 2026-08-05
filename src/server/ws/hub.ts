import { WebSocketServer, WebSocket, type RawData } from 'ws';
import type { Server } from 'node:http';
import type { Pick, ServerMessage } from '../../shared/types.js';
import type { DraftState } from '../draft/state.js';

/** How often to ping clients to detect silently-dropped connections. */
const HEARTBEAT_MS = 30_000;

interface TrackedSocket extends WebSocket {
  isAlive?: boolean;
}

/**
 * Fan-out of draft snapshots to every open board, phone, and admin view.
 *
 * Two behaviours here matter on draft night. First, a client gets a full
 * snapshot the instant it connects, so a phone that joins in round 9 — or
 * reconnects after walking past the router — is immediately correct rather
 * than waiting for the next pick. Second, the heartbeat reaps sockets that
 * died without a close frame, which is the normal outcome when a phone sleeps
 * and is otherwise invisible to the server.
 */
export class Hub {
  private readonly wss: WebSocketServer;
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(
    server: Server,
    private readonly state: DraftState,
    private readonly passcode: string,
  ) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      // Authenticate before the upgrade completes, so an unauthenticated
      // client never gets a live socket at all.
      if (url.searchParams.get('key') !== this.passcode) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit('connection', ws, request);
      });
    });

    this.wss.on('connection', (ws: TrackedSocket) => {
      ws.isAlive = true;
      ws.on('pong', () => {
        ws.isAlive = true;
      });
      ws.on('message', (data: RawData) => this.onMessage(ws, data));
      ws.on('error', (error) => console.error('[ws] socket error:', error.message));

      this.sendTo(ws, { type: 'update', snapshot: this.state.snapshot(), newPicks: [] });
    });

    this.startHeartbeat();
  }

  private onMessage(ws: TrackedSocket, data: RawData): void {
    // The only inbound message is a keepalive ping; everything else is a bug
    // or a probe, and either way is safe to ignore.
    try {
      const parsed = JSON.parse(data.toString()) as { type?: string };
      if (parsed.type === 'ping') ws.isAlive = true;
    } catch {
      /* ignore malformed frames */
    }
  }

  private startHeartbeat(): void {
    this.heartbeat = setInterval(() => {
      for (const client of this.wss.clients as Set<TrackedSocket>) {
        if (client.isAlive === false) {
          client.terminate();
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
    }, HEARTBEAT_MS);
  }

  private sendTo(ws: WebSocket, message: ServerMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(message));
  }

  get clientCount(): number {
    return this.wss.clients.size;
  }

  /** Broadcasts the current snapshot to everyone. */
  broadcast(newPicks: Pick[] = []): void {
    const message: ServerMessage = {
      type: 'update',
      snapshot: this.state.snapshot(),
      newPicks,
    };
    const payload = JSON.stringify(message);

    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  }

  close(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const client of this.wss.clients) client.terminate();
    this.wss.close();
  }
}
