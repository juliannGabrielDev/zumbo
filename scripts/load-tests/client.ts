import type { ClientEvent, ServerEvent } from '../../shared/types/events';
import type { MetricsCollector } from './metrics';

export class LoadWsClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<(event: ServerEvent, receivedAt: number) => void>();
  private closeListeners = new Set<(code: number, reason: string) => void>();
  expectedClose = false;
  lastRevision = 0;

  constructor(
    readonly url: string,
    readonly origin: string,
    readonly metrics: MetricsCollector,
    readonly expectedPin: string,
  ) {}

  async connect(timeoutMs = 10_000): Promise<void> {
    this.metrics.connections.attempted++;
    const t0 = performance.now();
    this.expectedClose = false;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.metrics.connections.rejected++;
        reject(new Error(`WebSocket connect timeout (${timeoutMs}ms)`));
      }, timeoutMs);

      const ws = new WebSocket(this.url, {
        headers: { Origin: this.origin },
      } as unknown as string[]);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        this.ws = ws;
        this.metrics.connections.succeeded++;
        this.metrics.recordLatency('connect', performance.now() - t0);
        resolve();
      });

      ws.addEventListener('error', () => {
        clearTimeout(timer);
        if (!this.ws) {
          this.metrics.connections.rejected++;
          reject(new Error('WebSocket connection error'));
        }
      });

      ws.addEventListener('message', (msg) => {
        const now = performance.now();
        const raw = typeof msg.data === 'string' ? msg.data : String(msg.data);
        this.metrics.traffic.wsMessagesIn++;
        this.metrics.traffic.wsBytesIn += Buffer.byteLength(raw, 'utf8');

        let event: ServerEvent;
        try {
          event = JSON.parse(raw) as ServerEvent;
        } catch {
          this.metrics.errors.push(`Invalid JSON from server: ${raw.slice(0, 80)}`);
          return;
        }

        if (event.type === 'ROOM_STATE') {
          this.metrics.traffic.roomStateFullCount++;
          if (event.room.pin !== this.expectedPin) {
            this.metrics.integrity.crossRoomEvents++;
          }
          if (typeof event.room.revision === 'number') {
            this.lastRevision = event.room.revision;
          }
        } else if (
          event.type === 'ROOM_PLAYER_JOINED' ||
          event.type === 'ROOM_PLAYER_LEFT' ||
          event.type === 'ROOM_PLAYER_AVATAR_UPDATED' ||
          event.type === 'ROOM_PLAYER_CONNECTION' ||
          event.type === 'ROOM_HOST_CONNECTION'
        ) {
          this.metrics.traffic.incrementalEventsCount++;
          if (this.lastRevision > 0 && event.revision !== this.lastRevision + 1) {
            this.metrics.integrity.desyncedRevisions++;
            this.send({ type: 'REQUEST_ROOM_STATE' });
            this.metrics.traffic.requestRoomStateCount++;
          }
          this.lastRevision = event.revision;
        }

        for (const fn of this.listeners) {
          fn(event, now);
        }
      });

      ws.addEventListener('close', (ev) => {
        this.ws = null;
        if (!this.expectedClose) {
          this.metrics.connections.unexpectedDisconnects++;
        }
        for (const fn of this.closeListeners) {
          fn(ev.code, ev.reason);
        }
      });
    });
  }

  send(event: ClientEvent): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    const raw = JSON.stringify(event);
    this.metrics.traffic.wsMessagesOut++;
    this.metrics.traffic.wsBytesOut += Buffer.byteLength(raw, 'utf8');
    this.ws.send(raw);
  }

  onEvent(fn: (event: ServerEvent, receivedAt: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onClose(fn: (code: number, reason: string) => void): () => void {
    this.closeListeners.add(fn);
    return () => this.closeListeners.delete(fn);
  }

  close(code = 1000, reason = 'client_close'): void {
    this.expectedClose = true;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close(code, reason);
    }
    this.ws = null;
  }

  isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }
}
