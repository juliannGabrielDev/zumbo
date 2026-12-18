import type { Avatar } from '../../shared/types/avatar';
import type { ServerEvent } from '../../shared/types/events';
import type { Player } from '../../shared/types/player';
import type { RoomState } from '../../shared/types/room';
import { LoadWsClient } from './client';
import type { MetricsCollector } from './metrics';

export class AutomatedPlayer {
  playerId = '';
  sessionToken = '';
  nickname = '';
  avatar: Avatar = { character: 'bear', accessory: 'none' };
  roomState: RoomState | null = null;
  client: LoadWsClient | null = null;
  acceptedAnswers = new Set<string>();
  rejectedAnswers = new Map<string, string>();
  kicked = false;

  constructor(
    readonly wsBaseUrl: string,
    readonly origin: string,
    readonly pin: string,
    readonly metrics: MetricsCollector,
  ) {}

  async join(nickname: string, timeoutMs = 10_000): Promise<void> {
    this.nickname = nickname;
    const wsUrl = `${this.wsBaseUrl}/api/rooms/${this.pin}/ws`;
    this.client = new LoadWsClient(wsUrl, this.origin, this.metrics, this.pin);
    this.client.onEvent((ev) => this.handleEvent(ev));

    await this.client.connect(timeoutMs);
    const t0 = performance.now();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`JOIN_ROOM timeout for ${nickname}`));
      }, timeoutMs);

      const off = this.client!.onEvent((ev) => {
        if (ev.type === 'PLAYER_JOINED') {
          clearTimeout(timer);
          off();
          this.playerId = ev.playerId;
          this.sessionToken = ev.sessionToken;
          this.metrics.recordLatency('playerJoin', performance.now() - t0);
          resolve();
        } else if (ev.type === 'ERROR') {
          clearTimeout(timer);
          off();
          reject(new Error(`${ev.code ?? 'ERROR'}: ${ev.message}`));
        }
      });

      this.client!.send({ type: 'JOIN_ROOM', nickname });
    });
  }

  async reconnect(timeoutMs = 10_000): Promise<number> {
    if (!this.playerId || !this.sessionToken) {
      throw new Error('Cannot reconnect without session');
    }
    const t0 = performance.now();
    const wsUrl = `${this.wsBaseUrl}/api/rooms/${this.pin}/ws`;
    this.client = new LoadWsClient(wsUrl, this.origin, this.metrics, this.pin);
    this.client.onEvent((ev) => this.handleEvent(ev));

    await this.client.connect(timeoutMs);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`RESUME_SESSION timeout for ${this.nickname}`));
      }, timeoutMs);

      const off = this.client!.onEvent((ev) => {
        if (ev.type === 'SESSION_RESTORED') {
          clearTimeout(timer);
          off();
          const elapsed = performance.now() - t0;
          this.metrics.connections.reconnectSucceeded++;
          this.metrics.recordLatency('reconnectRecovery', elapsed);
          resolve(elapsed);
        } else if (ev.type === 'SESSION_EXPIRED' || ev.type === 'ERROR') {
          clearTimeout(timer);
          off();
          reject(new Error(`Reconnect failed: ${ev.type === 'ERROR' ? ev.message : ev.type}`));
        }
      });

      this.client!.send({
        type: 'RESUME_SESSION',
        playerId: this.playerId,
        sessionToken: this.sessionToken,
      });
    });
  }

  disconnect(): void {
    this.client?.close(1000, 'simulated_disconnect');
  }

  async updateAvatar(avatar: Avatar, timeoutMs = 5_000): Promise<void> {
    if (!this.client?.isOpen()) return;
    const t0 = performance.now();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`UPDATE_AVATAR timeout for ${this.nickname}`));
      }, timeoutMs);

      const off = this.client!.onEvent((ev) => {
        if (ev.type === 'ROOM_PLAYER_AVATAR_UPDATED' && ev.playerId === this.playerId) {
          clearTimeout(timer);
          off();
          this.avatar = ev.avatar;
          this.metrics.recordLatency('avatarUpdate', performance.now() - t0);
          resolve();
        } else if (ev.type === 'ERROR') {
          clearTimeout(timer);
          off();
          reject(new Error(`Avatar error: ${ev.code ?? ''} ${ev.message}`));
        }
      });

      this.client!.send({ type: 'UPDATE_AVATAR', avatar });
    });
  }

  async submitAnswer(
    questionId: string,
    optionId: string,
    expectAccepted = true,
    timeoutMs = 5_000,
  ): Promise<'accepted' | 'rejected'> {
    if (!this.client?.isOpen()) {
      throw new Error(`Player ${this.nickname} socket not open`);
    }
    const t0 = performance.now();
    if (expectAccepted) {
      this.metrics.integrity.answersSentInTime++;
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        if (expectAccepted) {
          this.metrics.integrity.answersLost++;
        }
        reject(new Error(`SUBMIT_ANSWER timeout for ${this.nickname} (${questionId})`));
      }, timeoutMs);

      const off = this.client!.onEvent((ev) => {
        if (ev.type === 'ANSWER_ACCEPTED' && ev.questionId === questionId) {
          clearTimeout(timer);
          off();
          this.metrics.recordLatency('submitAnswer', performance.now() - t0);
          if (this.acceptedAnswers.has(questionId)) {
            this.metrics.integrity.answersDuplicate++;
          } else {
            this.acceptedAnswers.add(questionId);
            this.metrics.integrity.answersAccepted++;
          }
          resolve('accepted');
        } else if (ev.type === 'ANSWER_REJECTED') {
          clearTimeout(timer);
          off();
          this.rejectedAnswers.set(questionId, ev.code);
          if (expectAccepted) {
            this.metrics.integrity.answersLost++;
          } else {
            this.metrics.integrity.answersRejectedExpected++;
          }
          resolve('rejected');
        }
      });

      this.client!.send({ type: 'SUBMIT_ANSWER', questionId, optionId });
    });
  }

  private handleEvent(ev: ServerEvent): void {
    if (ev.type === 'ROOM_STATE') {
      this.roomState = ev.room;
      const me = ev.room.players.find((p) => p.id === this.playerId);
      if (me) {
        this.avatar = me.avatar;
      }
    } else if (ev.type === 'ROOM_PLAYER_AVATAR_UPDATED' && ev.playerId === this.playerId) {
      this.avatar = ev.avatar;
    } else if (ev.type === 'KICKED') {
      this.kicked = true;
    }
  }

  getSelfFromRoom(room: RoomState | null): Player | undefined {
    return room?.players.find((p) => p.id === this.playerId);
  }
}
