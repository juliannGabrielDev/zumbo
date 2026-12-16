import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    constructor(ctx: unknown) {
      this.ctx = ctx;
    }
  },
}));

import {
  GAME_COUNTDOWN_MS,
  QUESTION_PREVIEW_MS,
  resolveQuestionDurationMs,
} from '../shared/constants/game';
import {
  FINISHED_ROOM_TIMEOUT_MS,
  HOST_DISCONNECT_TIMEOUT_MS,
  PLAYER_RECONNECT_TIMEOUT_MS,
} from '../shared/constants/room';
import { Room } from './room';

class MockDoWebSocket {
  static readonly OPEN = 1;
  readyState = MockDoWebSocket.OPEN;
  sent: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  private attachment: unknown = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = { code, reason };
  }

  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

function createMockCtx() {
  const store = new Map<string, unknown>();
  const sockets: MockDoWebSocket[] = [];
  let alarmAt: number | null = null;

  return {
    sockets,
    getAlarmAt: () => alarmAt,
    storage: {
      kv: {
        get: <T>(key: string) => store.get(key) as T | undefined,
        put: (key: string, value: unknown) => store.set(key, value),
        delete: (key: string) => store.delete(key),
      },
      setAlarm: async (ts: number) => {
        alarmAt = ts;
      },
      deleteAlarm: async () => {
        alarmAt = null;
      },
      deleteAll: async () => {
        store.clear();
        alarmAt = null;
      },
    },
    getWebSockets: () => sockets,
    acceptWebSocket: (ws: MockDoWebSocket) => {
      sockets.push(ws);
    },
  };
}

class TestableRoom extends Room {
  async finishForTest(): Promise<void> {
    await this.finishRoom();
  }
}

describe('Room Durable Object Lifecycle (simulated clock)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('expires a room after 10 minutes if the host never connects', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);

    expect(await room.create('123456', 'host-tok')).toBe(true);
    expect(ctx.getAlarmAt()).toBe(Date.now() + HOST_DISCONNECT_TIMEOUT_MS);

    await vi.advanceTimersByTimeAsync(HOST_DISCONNECT_TIMEOUT_MS);
    await room.alarm();

    expect(room.getState()).toBeNull();
    expect(ctx.getAlarmAt()).toBeNull();
  });

  it('cancels host timeout when host reconnects without cancelling player alarms', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);
    await room.create('123456', 'host-tok');

    const hostWs = new MockDoWebSocket();
    ctx.sockets.push(hostWs);
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-tok' })
    );
    expect(room.getState()?.hostConnected).toBe(true);
    expect(ctx.getAlarmAt()).toBeNull();

    // Player joins and disconnects
    const pWs = new MockDoWebSocket();
    ctx.sockets.push(pWs);
    await room.webSocketMessage(
      pWs as unknown as WebSocket,
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'Ana' })
    );
    await room.webSocketClose(pWs as unknown as WebSocket, 1006, '');

    const playerExpireAt = Date.now() + PLAYER_RECONNECT_TIMEOUT_MS;
    expect(ctx.getAlarmAt()).toBe(playerExpireAt);

    // Host disconnects -> alarm stays at earlier playerExpireAt
    await room.webSocketClose(hostWs as unknown as WebSocket, 1006, '');
    expect(room.getState()?.hostConnected).toBe(false);
    expect(ctx.getAlarmAt()).toBe(playerExpireAt);

    // Host returns -> hostConnected true, player alarm still scheduled!
    const hostWs2 = new MockDoWebSocket();
    ctx.sockets.push(hostWs2);
    await room.webSocketMessage(
      hostWs2 as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-tok' })
    );
    expect(room.getState()?.hostConnected).toBe(true);
    expect(ctx.getAlarmAt()).toBe(playerExpireAt);
  });

  it('expires FINISHED rooms after 15 minutes and prioritizes FINISHED over host disconnect', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);
    await room.create('654321', 'host-tok');

    const hostWs = new MockDoWebSocket();
    ctx.sockets.push(hostWs);
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-tok' })
    );

    await room.finishForTest();
    const finishedExpireAt = Date.now() + FINISHED_ROOM_TIMEOUT_MS;
    expect(room.getState()?.status).toBe('FINISHED');
    expect(ctx.getAlarmAt()).toBe(finishedExpireAt);

    // Host disconnects during FINISHED -> should NOT shorten or overwrite finishedExpireAt
    await room.webSocketClose(hostWs as unknown as WebSocket, 1006, '');
    expect(ctx.getAlarmAt()).toBe(finishedExpireAt);

    await vi.advanceTimersByTimeAsync(FINISHED_ROOM_TIMEOUT_MS);
    await room.alarm();

    expect(room.getState()).toBeNull();
    expect(ctx.getAlarmAt()).toBeNull();
  });

  it('rejects CLOSE_ROOM from players, allows it from host, and allows PIN reuse without stale alarm interference', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);
    await room.create('999888', 'host-1');

    const hostWs = new MockDoWebSocket();
    const playerWs = new MockDoWebSocket();
    ctx.sockets.push(hostWs, playerWs);

    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-1' })
    );
    await room.webSocketMessage(
      playerWs as unknown as WebSocket,
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'Leo' })
    );

    // Player cannot close room
    await room.webSocketMessage(
      playerWs as unknown as WebSocket,
      JSON.stringify({ type: 'CLOSE_ROOM' })
    );
    expect(playerWs.sent.at(-1)).toContain('Unauthorized');
    expect(room.getState()).not.toBeNull();

    // Host closes room
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'CLOSE_ROOM' })
    );
    expect(room.getState()).toBeNull();
    expect(ctx.getAlarmAt()).toBeNull();
    expect(playerWs.sent.some((m) => m.includes('HOST_CLOSED'))).toBe(true);

    // Reuse same PIN for a new room instance
    expect(await room.create('999888', 'host-2')).toBe(true);
    // Old host token rejected
    const oldHostWs = new MockDoWebSocket();
    await room.webSocketMessage(
      oldHostWs as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-1' })
    );
    expect(oldHostWs.sent.at(-1)).toContain('Invalid host token');

    // Inject a stale alarm task from previous roomInstanceId -> alarm() ignores it without closing new room
    ctx.storage.kv.put('alarmTasks', {
      ...ctx.storage.kv.get<Record<string, unknown>>('alarmTasks'),
      stale: {
        kind: 'HOST_DISCONNECT_EXPIRE',
        instanceId: 'old-instance-id',
        runAt: Date.now() - 1000,
      },
    });
    await room.alarm();
    expect(room.getState()).not.toBeNull();
  });

  it('only updates the attached player with valid avatar choices before the game starts', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);
    await room.create('456123', 'host-tok');
    const host = new MockDoWebSocket();
    const player = new MockDoWebSocket();
    const other = new MockDoWebSocket();
    ctx.sockets.push(host, player, other);
    const send = (socket: MockDoWebSocket, event: unknown) =>
      room.webSocketMessage(socket as unknown as WebSocket, JSON.stringify(event));
    await send(host, { type: 'AUTH_HOST', token: 'host-tok' });
    await send(player, { type: 'JOIN_ROOM', nickname: 'Luna' });
    await send(other, { type: 'JOIN_ROOM', nickname: 'Mateo' });
    const avatar = { character: 'cat', accessory: 'crown' };
    const change = { type: 'UPDATE_AVATAR', avatar, playerId: room.getState()?.players[1].id };
    await send(host, change);
    expect(host.sent.at(-1)).toContain('UNAUTHORIZED_ACTION');
    await send(player, change);
    expect(room.getState()?.players[0].avatar).toEqual(avatar);
    expect(room.getState()?.players[1].avatar).toBeUndefined();
    expect(other.sent.at(-1)).toContain('crown');
    await send(player, { ...change, avatar: { ...avatar, accessory: 'unknown' } });
    expect(player.sent.at(-1)).toContain('ERROR');
    await send(host, { type: 'START_GAME' });
    await send(player, { ...change, avatar: { ...avatar, character: 'bot' } });
    expect(player.sent.at(-1)).toContain('INVALID_GAME_PHASE');
    expect(room.getState()?.players[0].avatar).toEqual(avatar);
  });

  it('runs a full 5-question game lifecycle, validates answers, restores state on reconnect, and schedules 15m FINISHED alarm', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);
    await room.create('111222', 'host-tok');

    const hostWs = new MockDoWebSocket();
    ctx.sockets.push(hostWs);
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-tok' })
    );

    // Reject START_GAME without players
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'START_GAME' })
    );
    expect(hostWs.sent.at(-1)).toContain('NO_PLAYERS');

    // Join 2 players
    const p1Ws = new MockDoWebSocket();
    const p2Ws = new MockDoWebSocket();
    ctx.sockets.push(p1Ws, p2Ws);
    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'Ana' })
    );
    await room.webSocketMessage(
      p2Ws as unknown as WebSocket,
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'Luis' })
    );

    const p1Joined = JSON.parse(
      p1Ws.sent.find((m) => m.includes('PLAYER_JOINED'))!
    ) as { playerId: string; sessionToken: string };

    // Start game -> GAME_COUNTDOWN (3s) -> QUESTION_PREVIEW (3s) -> QUESTION_ACTIVE (20s)
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'START_GAME' })
    );
    expect(p1Ws.sent.some((m) => m.includes('GAME_COUNTDOWN_STARTED'))).toBe(true);

    // Reject answer during GAME_COUNTDOWN
    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: 'q-1', optionId: 'b' })
    );
    expect(p1Ws.sent.at(-1)).toContain('QUESTION_NOT_ACTIVE');

    // Advance 3s -> QUESTION_PREVIEW (options hidden)
    await vi.advanceTimersByTimeAsync(GAME_COUNTDOWN_MS);
    await room.alarm();
    const previewMsg = p1Ws.sent.find((m) => m.includes('QUESTION_PREVIEW_STARTED'));
    expect(previewMsg).toBeDefined();
    expect(previewMsg).not.toContain('"options"');

    // Advance 3s -> QUESTION_ACTIVE
    await vi.advanceTimersByTimeAsync(QUESTION_PREVIEW_MS);
    await room.alarm();

    const q1Event = JSON.parse(
      p1Ws.sent.find((m) => m.includes('QUESTION_STARTED'))!
    );
    expect(q1Event.question.correctOptionId).toBeUndefined();
    expect(q1Event.totalQuestions).toBe(5);
    const originalEndsAt = q1Event.phaseEndsAt;

    // Invalid option & invalid question rejected
    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: 'wrong-q', optionId: 'a' })
    );
    expect(p1Ws.sent.at(-1)).toContain('INVALID_QUESTION');

    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: q1Event.question.id, optionId: 'z' })
    );
    expect(p1Ws.sent.at(-1)).toContain('INVALID_OPTION');

    // Valid answer from p1 + duplicate rejected
    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: q1Event.question.id, optionId: 'b' })
    );
    expect(p1Ws.sent.at(-1)).toContain('ANSWER_ACCEPTED');
    expect(hostWs.sent.at(-1)).toContain('ANSWER_PROGRESS');

    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: q1Event.question.id, optionId: 'a' })
    );
    expect(p1Ws.sent.at(-1)).toContain('ALREADY_ANSWERED');

    // Player cannot END_QUESTION
    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'END_QUESTION' })
    );
    expect(p1Ws.sent.at(-1)).toContain('UNAUTHORIZED_ACTION');

    // Reconnect p1 during QUESTION_ACTIVE -> restores original phaseEndsAt + ANSWER_ACCEPTED
    await vi.advanceTimersByTimeAsync(5000);
    await room.webSocketClose(p1Ws as unknown as WebSocket, 1006, '');
    const p1ReWs = new MockDoWebSocket();
    ctx.sockets.push(p1ReWs);
    await room.webSocketMessage(
      p1ReWs as unknown as WebSocket,
      JSON.stringify({
        type: 'RESUME_SESSION',
        playerId: p1Joined.playerId,
        sessionToken: p1Joined.sessionToken,
      })
    );
    const reQ1 = JSON.parse(
      p1ReWs.sent.find((m) => m.includes('QUESTION_STARTED'))!
    );
    expect(reQ1.phaseEndsAt).toBe(originalEndsAt);
    expect(p1ReWs.sent.some((m) => m.includes('ANSWER_ACCEPTED'))).toBe(true);

    // p2 answers -> auto-ends question 1 with ALL_ANSWERED and cancels QUESTION_TIMEOUT
    await room.webSocketMessage(
      p2Ws as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: q1Event.question.id, optionId: 'a' })
    );
    const endedHostMsg = hostWs.sent.find((m) => m.includes('QUESTION_ENDED'));
    expect(endedHostMsg).toBeDefined();
    const endedHost = JSON.parse(endedHostMsg!);
    expect(endedHost.result.reason).toBe('ALL_ANSWERED');
    expect(endedHost.result.correctCount).toBe(1);
    expect(endedHost.result.incorrectCount).toBe(1);
    expect(endedHost.result.unansweredCount).toBe(0);
    const first = JSON.parse(p1ReWs.sent.find((m) => m.includes('QUESTION_ENDED'))!);
    const second = JSON.parse(p2Ws.sent.find((m) => m.includes('QUESTION_ENDED'))!);
    expect(first.playerResult.aheadNickname).toBeNull();
    expect(second.playerResult.aheadNickname).toBe('Ana');

    // Answer after question ended rejected
    await room.webSocketMessage(
      p1ReWs as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: q1Event.question.id, optionId: 'b' })
    );
    expect(p1ReWs.sent.at(-1)).toContain('QUESTION_NOT_ACTIVE');

    // Advance through remaining 4 questions (preview 3s -> active -> host ends manually)
    for (let qIdx = 1; qIdx < 5; qIdx++) {
      await room.webSocketMessage(
        hostWs as unknown as WebSocket,
        JSON.stringify({ type: 'NEXT_QUESTION' })
      );
      await vi.advanceTimersByTimeAsync(QUESTION_PREVIEW_MS);
      await room.alarm();
      await room.webSocketMessage(
        hostWs as unknown as WebSocket,
        JSON.stringify({ type: 'END_QUESTION' })
      );
    }

    // Final NEXT_QUESTION transitions to FINISHED + 15m alarm
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'NEXT_QUESTION' })
    );
    expect(room.getState()?.status).toBe('FINISHED');
    expect(hostWs.sent.at(-1)).toContain('GAME_FINISHED');
    expect(ctx.getAlarmAt()).toBe(Date.now() + FINISHED_ROOM_TIMEOUT_MS);
  });

  it('rejects answers at/after exact expiration, handles TIME_EXPIRED, and does not auto-end when all players disconnect', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);
    await room.create('333444', 'host-tok');

    const hostWs = new MockDoWebSocket();
    const p1Ws = new MockDoWebSocket();
    ctx.sockets.push(hostWs, p1Ws);

    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-tok' })
    );
    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'Ana' })
    );
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'START_GAME' })
    );

    await vi.advanceTimersByTimeAsync(GAME_COUNTDOWN_MS);
    await room.alarm();
    await vi.advanceTimersByTimeAsync(QUESTION_PREVIEW_MS);
    await room.alarm();

    const q1 = JSON.parse(p1Ws.sent.find((m) => m.includes('QUESTION_STARTED'))!);
    const durationMs = resolveQuestionDurationMs(q1.question.timeLimitSeconds);
    expect(durationMs).toBe(20_000);

    // Host disconnects during question -> timer still runs; player disconnects -> no false ALL_ANSWERED
    await room.webSocketClose(hostWs as unknown as WebSocket, 1006, '');
    await room.webSocketClose(p1Ws as unknown as WebSocket, 1006, '');

    // Advance to exact expiration timestamp without running alarm yet; an answer at serverNow >= endsAt is rejected with QUESTION_EXPIRED
    await vi.advanceTimersByTimeAsync(durationMs);
    const lateWs = new MockDoWebSocket();
    const p1Joined = JSON.parse(p1Ws.sent.find((m) => m.includes('PLAYER_JOINED'))!);
    ctx.sockets.push(lateWs);
    await room.webSocketMessage(
      lateWs as unknown as WebSocket,
      JSON.stringify({
        type: 'RESUME_SESSION',
        playerId: p1Joined.playerId,
        sessionToken: p1Joined.sessionToken,
      })
    );
    await room.webSocketMessage(
      lateWs as unknown as WebSocket,
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: q1.question.id, optionId: 'b' })
    );
    expect(lateWs.sent.some((m) => m.includes('QUESTION_EXPIRED'))).toBe(true);
    const ended = JSON.parse(lateWs.sent.find((m) => m.includes('QUESTION_ENDED'))!);
    expect(ended.result.reason).toBe('TIME_EXPIRED');
    expect(ended.result.unansweredCount).toBe(1);
    expect(room.getState()?.players[0].unansweredCount).toBe(1);
    expect(room.getState()?.players[0].streak).toBe(0);
  });

  it('awards exact 875 + 100 = 975 points at 5s on 3rd consecutive correct answer and preserves state on reconnect', async () => {
    const ctx = createMockCtx();
    const room = new TestableRoom(ctx as never, {} as never);
    await room.create('777111', 'host-tok');

    const hostWs = new MockDoWebSocket();
    const p1Ws = new MockDoWebSocket();
    ctx.sockets.push(hostWs, p1Ws);

    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-tok' })
    );
    await room.webSocketMessage(
      p1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'Ana' })
    );
    const joined = JSON.parse(p1Ws.sent.find((m) => m.includes('PLAYER_JOINED'))!) as {
      playerId: string;
      sessionToken: string;
    };

    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'START_GAME' })
    );
    await vi.advanceTimersByTimeAsync(GAME_COUNTDOWN_MS);
    await room.alarm();

    const correctOptions = ['b', 'c', 'd'];
    let q3Ended: any;

    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(QUESTION_PREVIEW_MS);
      await room.alarm();

      const qStarted = JSON.parse(
        p1Ws.sent.filter((m) => m.includes('QUESTION_STARTED')).at(-1)!
      );

      if (i === 2) {
        await vi.advanceTimersByTimeAsync(5000);
      }

      await room.webSocketMessage(
        p1Ws as unknown as WebSocket,
        JSON.stringify({
          type: 'SUBMIT_ANSWER',
          questionId: qStarted.question.id,
          optionId: correctOptions[i],
        })
      );

      if (i === 2) {
        q3Ended = JSON.parse(
          p1Ws.sent.filter((m) => m.includes('QUESTION_ENDED')).at(-1)!
        );
      } else {
        await room.webSocketMessage(
          hostWs as unknown as WebSocket,
          JSON.stringify({ type: 'NEXT_QUESTION' })
        );
      }
    }

    expect(q3Ended.playerResult.answerPoints).toBe(875);
    expect(q3Ended.playerResult.streakBonus).toBe(100);
    expect(q3Ended.playerResult.totalQuestionPoints).toBe(975);
    expect(q3Ended.playerResult.streak).toBe(3);

    const scoreBeforeReconnect = room.getState()!.players[0].score;

    // Reconnect during QUESTION_RESULTS -> preserves score, streak, rank, no double points
    await room.webSocketClose(p1Ws as unknown as WebSocket, 1006, '');
    const p1Re = new MockDoWebSocket();
    ctx.sockets.push(p1Re);
    await room.webSocketMessage(
      p1Re as unknown as WebSocket,
      JSON.stringify({
        type: 'RESUME_SESSION',
        playerId: joined.playerId,
        sessionToken: joined.sessionToken,
      })
    );
    const reEnded = JSON.parse(p1Re.sent.find((m) => m.includes('QUESTION_ENDED'))!);
    expect(reEnded.playerResult.totalScore).toBe(scoreBeforeReconnect);
    expect(reEnded.playerResult.streak).toBe(3);
    expect(reEnded.playerResult.totalQuestionPoints).toBe(975);
    expect(room.getState()!.players[0].score).toBe(scoreBeforeReconnect);
  });
});


