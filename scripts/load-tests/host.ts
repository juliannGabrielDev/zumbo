import type { ServerEvent } from '../../shared/types/events';
import type { PublicQuestion, QuestionResult } from '../../shared/types/quiz';
import type { RoomState } from '../../shared/types/room';
import { LoadWsClient } from './client';
import type { MetricsCollector } from './metrics';

export class AutomatedHost {
  pin = '';
  hostToken = '';
  client: LoadWsClient | null = null;
  roomState: RoomState | null = null;
  currentQuestion: PublicQuestion | null = null;
  questionEndedCount = 0;
  lastQuestionResult: QuestionResult | null = null;
  gameFinishedCount = 0;
  roomClosedReason: string | null = null;

  constructor(
    readonly baseUrl: string,
    readonly wsBaseUrl: string,
    readonly origin: string,
    readonly metrics: MetricsCollector,
  ) {}

  async createRoom(quiz?: 'load-10'): Promise<void> {
    const t0 = performance.now();
    this.metrics.traffic.httpRequests++;
    const url = quiz ? `${this.baseUrl}/api/rooms?quiz=${quiz}` : `${this.baseUrl}/api/rooms`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`POST /api/rooms failed: ${res.status}`);
    }
    const data = (await res.json()) as { pin: string; hostToken: string };
    this.metrics.recordLatency('roomCreate', performance.now() - t0);
    this.pin = data.pin;
    this.hostToken = data.hostToken;
  }

  async connectAndAuth(): Promise<void> {
    if (!this.pin || !this.hostToken) {
      throw new Error('Room not created yet');
    }
    const wsUrl = `${this.wsBaseUrl}/api/rooms/${this.pin}/ws`;
    this.client = new LoadWsClient(wsUrl, this.origin, this.metrics, this.pin);

    const authPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('HOST_AUTHENTICATED timeout')), 10_000);
      const off = this.client!.onEvent((ev) => {
        if (ev.type === 'HOST_AUTHENTICATED') {
          clearTimeout(timer);
          off();
          resolve();
        } else if (ev.type === 'ERROR') {
          clearTimeout(timer);
          off();
          reject(new Error(`Host auth error: ${ev.code ?? ''} ${ev.message}`));
        }
      });
    });

    this.client.onEvent((ev) => this.handleEvent(ev));
    await this.client.connect();
    this.client.send({ type: 'AUTH_HOST', token: this.hostToken });
    await authPromise;
  }

  private handleEvent(ev: ServerEvent): void {
    switch (ev.type) {
      case 'ROOM_STATE':
        this.roomState = ev.room;
        break;
      case 'QUESTION_STARTED':
        this.currentQuestion = ev.question;
        break;
      case 'QUESTION_ENDED':
        this.questionEndedCount++;
        this.lastQuestionResult = ev.result;
        break;
      case 'GAME_FINISHED':
        this.gameFinishedCount++;
        break;
      case 'ROOM_CLOSED':
        this.roomClosedReason = ev.reason;
        break;
    }
  }

  async waitForEvent<T extends ServerEvent['type']>(
    type: T,
    timeoutMs = 30_000,
  ): Promise<Extract<ServerEvent, { type: T }>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Host timeout waiting for ${type} in room ${this.pin}`));
      }, timeoutMs);
      const off = this.client!.onEvent((ev) => {
        if (ev.type === type) {
          clearTimeout(timer);
          off();
          resolve(ev as Extract<ServerEvent, { type: T }>);
        }
      });
    });
  }

  startGame(): void {
    this.client?.send({ type: 'START_GAME' });
  }

  nextQuestion(): void {
    this.client?.send({ type: 'NEXT_QUESTION' });
  }

  endQuestion(): void {
    this.client?.send({ type: 'END_QUESTION' });
  }

  playAgain(): void {
    this.client?.send({ type: 'PLAY_AGAIN' });
  }

  returnToLobby(): void {
    this.client?.send({ type: 'RETURN_TO_LOBBY' });
  }

  closeRoom(): void {
    this.client?.send({ type: 'CLOSE_ROOM' });
  }

  disconnect(): void {
    this.client?.close(1000, 'host_disconnect');
  }

  async fetchDebugMetrics(): Promise<{
    kvReads: number;
    kvWrites: number;
    kvDeletes: number;
    alarmsExecuted: number;
    openSockets: number;
  } | null> {
    if (!this.pin) return null;
    this.metrics.traffic.httpRequests++;
    const res = await fetch(`${this.baseUrl}/api/rooms/${this.pin}/__debug`);
    if (!res.ok) return null;
    return (await res.json()) as {
      kvReads: number;
      kvWrites: number;
      kvDeletes: number;
      alarmsExecuted: number;
      openSockets: number;
    };
  }
}
