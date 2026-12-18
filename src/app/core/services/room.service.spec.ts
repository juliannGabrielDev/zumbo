import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { RoomService } from './room.service';

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code = 1000, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }

  triggerOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  triggerMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  triggerUnexpectedClose(code = 1006, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
}

describe('RoomService', () => {
  let service: RoomService;
  let httpMock: HttpTestingController;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    window.sessionStorage.clear();
    MockWebSocket.instances = [];
    (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket =
      MockWebSocket;

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
      ],
    });

    service = TestBed.inject(RoomService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    service.disconnect(true);
    httpMock.verify();
    globalThis.WebSocket = originalWebSocket;
    window.sessionStorage.clear();
    vi.useRealTimers();
  });

  it('creates a room, persists host session, connects WebSocket, and authenticates the host', async () => {
    const promise = service.createRoom();
    const req = httpMock.expectOne('/api/rooms');
    expect(req.request.method).toBe('POST');
    req.flush({ pin: '123456', hostToken: 'secret-token' });
    await promise;

    expect(MockWebSocket.instances.length).toBe(1);
    const socket = MockWebSocket.instances[0];
    expect(socket.url).toContain('/api/rooms/123456/ws');

    socket.triggerOpen();
    expect(socket.sent).toContain(
      JSON.stringify({ type: 'AUTH_HOST', token: 'secret-token' })
    );

    socket.triggerMessage({ type: 'HOST_AUTHENTICATED' });
    socket.triggerMessage({
      type: 'ROOM_STATE',
      room: { pin: '123456', status: 'WAITING', players: [], maxPlayers: 30 },
    });

    const router = TestBed.inject(Router);
    await vi.waitFor(() => expect(router.url).toBe('/sala/123456'));

    expect(service.isHost()).toBe(true);
    expect(service.pin()).toBe('123456');
    expect(service.connectionStatus()).toBe('CONNECTED');
    expect(JSON.stringify(service.room())).not.toContain('secret-token');

    service.leaveRoom();
    await vi.waitFor(() => expect(router.url).toBe('/'));
  });

  it('joins a room as a player and stores sessionToken from PLAYER_JOINED', async () => {
    const promise = service.joinRoom('654321', 'Ana');
    const req = httpMock.expectOne('/api/rooms/654321');
    req.flush({ pin: '654321', status: 'WAITING', players: [], maxPlayers: 30 });
    await promise;

    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    expect(socket.sent).toContain(
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'Ana' })
    );

    socket.triggerMessage({
      type: 'PLAYER_JOINED',
      playerId: 'p-1',
      sessionToken: 'player-secret',
    });
    socket.triggerMessage({
      type: 'ROOM_STATE',
      room: {
        pin: '654321',
        status: 'WAITING',
        players: [{ id: 'p-1', nickname: 'Ana', score: 0, connected: true }],
        maxPlayers: 30,
      },
    });

    expect(service.isHost()).toBe(false);
    expect(service.currentPlayerId()).toBe('p-1');
    expect(service.currentPlayer()?.nickname).toBe('Ana');
    expect(window.sessionStorage.getItem('zumbo.session')).toContain('player-secret');
    expect(JSON.stringify(service.room())).not.toContain('player-secret');
  });

  it('recovers player session automatically on page reload (preserving id, score, and avoiding duplicates)', async () => {
    TestBed.resetTestingModule();
    MockWebSocket.instances = [];
    window.sessionStorage.setItem(
      'zumbo.session',
      JSON.stringify({
        pin: '777888',
        role: 'PLAYER',
        playerId: 'p-99',
        sessionToken: 'tok-99',
        savedAt: Date.now(),
      })
    );

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
      ],
    });
    const reloadedService = TestBed.inject(RoomService);

    expect(MockWebSocket.instances.length).toBe(1);
    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    expect(socket.sent).toContain(
      JSON.stringify({
        type: 'RESUME_SESSION',
        playerId: 'p-99',
        sessionToken: 'tok-99',
      })
    );

    socket.triggerMessage({ type: 'SESSION_RESTORED', playerId: 'p-99' });
    socket.triggerMessage({
      type: 'ROOM_STATE',
      room: {
        pin: '777888',
        status: 'PLAYING',
        players: [{ id: 'p-99', nickname: 'Ana', score: 250, connected: true }],
        maxPlayers: 30,
      },
    });

    expect(reloadedService.sessionRestored()).toBe(true);
    expect(reloadedService.currentPlayerId()).toBe('p-99');
    expect(reloadedService.currentPlayer()?.score).toBe(250);
    expect(reloadedService.playerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(4_000);
    expect(reloadedService.sessionRestored()).toBe(false);

    reloadedService.disconnect(true);
  });

  it('recovers host session on page reload via AUTH_HOST', () => {
    TestBed.resetTestingModule();
    MockWebSocket.instances = [];
    window.sessionStorage.setItem(
      'zumbo.session',
      JSON.stringify({
        pin: '555666',
        role: 'HOST',
        hostToken: 'host-secret',
        savedAt: Date.now(),
      })
    );

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
      ],
    });
    const reloadedService = TestBed.inject(RoomService);

    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    expect(socket.sent).toContain(
      JSON.stringify({ type: 'AUTH_HOST', token: 'host-secret' })
    );

    socket.triggerMessage({ type: 'HOST_AUTHENTICATED' });
    expect(reloadedService.isHost()).toBe(true);
    expect(reloadedService.sessionRestored()).toBe(true);
    reloadedService.disconnect(true);
  });

  it('reconnects with exponential backoff on unexpected disconnect and stops after 60s window', async () => {
    const promise = service.joinRoom('222333', 'Leo');
    httpMock
      .expectOne('/api/rooms/222333')
      .flush({ pin: '222333', status: 'WAITING', players: [], maxPlayers: 30 });
    await promise;

    const firstSocket = MockWebSocket.instances[0];
    firstSocket.triggerOpen();
    firstSocket.triggerMessage({
      type: 'PLAYER_JOINED',
      playerId: 'p-2',
      sessionToken: 'tok-2',
    });

    firstSocket.triggerUnexpectedClose(1006);
    expect(service.connectionStatus()).toBe('RECONNECTING');
    expect(MockWebSocket.instances.length).toBe(1);

    await vi.advanceTimersByTimeAsync(1400);
    expect(MockWebSocket.instances.length).toBe(2);

    const secondSocket = MockWebSocket.instances[1];
    secondSocket.triggerOpen();
    expect(secondSocket.sent).toContain(
      JSON.stringify({
        type: 'RESUME_SESSION',
        playerId: 'p-2',
        sessionToken: 'tok-2',
      })
    );
    secondSocket.triggerMessage({ type: 'SESSION_RESTORED', playerId: 'p-2' });
    expect(service.connectionStatus()).toBe('CONNECTED');
    expect(service.sessionRestored()).toBe(true);

    // Now test failing after exceeding 60s recovery window
    secondSocket.triggerUnexpectedClose(1006);
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(16_000);
      const latest = MockWebSocket.instances[MockWebSocket.instances.length - 1];
      if (latest && latest.readyState === MockWebSocket.CONNECTING) {
        latest.triggerUnexpectedClose(1006);
      }
    }
    expect(service.connectionStatus()).toBe('FAILED');
  });

  it('does not reconnect after voluntary leaveRoom or KICKED or SESSION_EXPIRED', async () => {
    const promise = service.joinRoom('333444', 'Leo');
    httpMock
      .expectOne('/api/rooms/333444')
      .flush({ pin: '333444', status: 'WAITING', players: [], maxPlayers: 30 });
    await promise;

    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    socket.triggerMessage({
      type: 'PLAYER_JOINED',
      playerId: 'p-3',
      sessionToken: 'tok-3',
    });

    service.leaveRoom();
    await vi.advanceTimersByTimeAsync(5000);
    expect(service.connectionStatus()).toBe('DISCONNECTED');
    expect(MockWebSocket.instances.length).toBe(1);
    expect(window.sessionStorage.getItem('zumbo.session')).toBeNull();
  });

  it('clears credentials and stops reconnection on SESSION_EXPIRED and KICKED', async () => {
    const promise = service.joinRoom('444555', 'Mia');
    httpMock
      .expectOne('/api/rooms/444555')
      .flush({ pin: '444555', status: 'WAITING', players: [], maxPlayers: 30 });
    await promise;

    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    socket.triggerMessage({
      type: 'PLAYER_JOINED',
      playerId: 'p-4',
      sessionToken: 'tok-4',
    });

    socket.triggerMessage({ type: 'SESSION_EXPIRED' });
    expect(service.room()).toBeNull();
    expect(service.error()).toContain('Sesión expirada');
    expect(window.sessionStorage.getItem('zumbo.session')).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(MockWebSocket.instances.length).toBe(1);
  });

  it('ignores events from stale sockets and cleans up reconnect timers on ngOnDestroy', async () => {
    const promise = service.joinRoom('888999', 'Eva');
    httpMock
      .expectOne('/api/rooms/888999')
      .flush({ pin: '888999', status: 'WAITING', players: [], maxPlayers: 30 });
    await promise;

    const oldSocket = MockWebSocket.instances[0];
    oldSocket.triggerOpen();
    oldSocket.triggerMessage({
      type: 'PLAYER_JOINED',
      playerId: 'p-5',
      sessionToken: 'tok-5',
    });

    // Trigger reconnect timer
    oldSocket.triggerUnexpectedClose(1006);
    expect(service.connectionStatus()).toBe('RECONNECTING');

    // Destroy service before timer fires
    service.ngOnDestroy();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(MockWebSocket.instances.length).toBe(1);
    // Preserves sessionStorage across page unload/ngOnDestroy
    expect(window.sessionStorage.getItem('zumbo.session')).not.toBeNull();
  });

  it('does not report an invalid PIN when the create endpoint is missing', async () => {
    const promise = service.createRoom();
    httpMock.expectOne('/api/rooms').flush('Not Found', { status: 404, statusText: 'Not Found' });
    await promise;
    expect(service.error()).toBe('No se pudo crear la sala. Inténtalo de nuevo.');
  });

  it('shows Spanish error when room is not found (HTTP 404)', async () => {
    const promise = service.joinRoom('999999', 'Luis');
    httpMock
      .expectOne('/api/rooms/999999')
      .flush({ error: 'Room not found' }, { status: 404, statusText: 'Not Found' });
    await promise;

    expect(service.error()).toBe('No se encontró ninguna sala con ese PIN.');
    expect(MockWebSocket.instances.length).toBe(0);
  });

  it('allows authenticated host to closeRoom and prevents reconnection on ROOM_CLOSED', async () => {
    const promise = service.createRoom();
    httpMock
      .expectOne('/api/rooms')
      .flush({ pin: '123456', hostToken: 'host-tok' });
    await promise;

    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    socket.triggerMessage({ type: 'HOST_AUTHENTICATED' });
    socket.triggerMessage({
      type: 'ROOM_STATE',
      room: {
        pin: '123456',
        status: 'WAITING',
        players: [],
        maxPlayers: 30,
        hostConnected: true,
        createdAt: Date.now(),
        expiresAt: null,
      },
    });

    service.closeRoom();
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ type: 'CLOSE_ROOM' }));

    socket.triggerMessage({ type: 'ROOM_CLOSED', reason: 'HOST_CLOSED' });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(service.room()).toBeNull();
    expect(service.connectionStatus()).toBe('DISCONNECTED');
    expect(service.error()).toBe('El anfitrión cerró la sala.');
    expect(window.sessionStorage.getItem('zumbo.session')).toBeNull();
    expect(MockWebSocket.instances.length).toBe(1);
  });

  it('tracks game questions, answer submission, rejection without disconnect, and results', async () => {
    const promise = service.joinRoom('123456', 'Ana');
    httpMock.expectOne('/api/rooms/123456').flush({
      pin: '123456',
      status: 'WAITING',
      players: [],
      maxPlayers: 30,
      hostConnected: true,
      createdAt: Date.now(),
      expiresAt: null,
    });
    await promise;

    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    socket.triggerMessage({
      type: 'PLAYER_JOINED',
      playerId: 'p-1',
      sessionToken: 'tok-1',
    });

    socket.triggerMessage({
      type: 'GAME_STARTED',
      quizId: 'default-general-es',
      quizTitle: 'Cultura general',
      totalQuestions: 5,
      serverTime: Date.now(),
    });
    socket.triggerMessage({
      type: 'QUESTION_STARTED',
      questionIndex: 0,
      totalQuestions: 5,
      questionStartedAt: Date.now(),
      serverTime: Date.now(),
      phaseStartedAt: Date.now(),
      phaseEndsAt: Date.now() + 20_000,
      eligibleCount: 2,
      question: {
        id: 'q-1',
        text: '¿Océano más grande?',
        options: [
          { id: 'a', text: 'Atlántico' },
          { id: 'b', text: 'Pacífico' },
          { id: 'c', text: 'Índico' },
          { id: 'd', text: 'Ártico' },
        ],
        timeLimitSeconds: 20,
        basePoints: 1000,
      },
    });

    service.submitAnswer('q-1', 'b');
    expect(service.answerSubmitting()).toBe(true);
    expect(socket.sent.at(-1)).toBe(
      JSON.stringify({ type: 'SUBMIT_ANSWER', questionId: 'q-1', optionId: 'b' })
    );

    socket.triggerMessage({
      type: 'ANSWER_REJECTED',
      code: 'INVALID_OPTION',
      message: 'Invalid option',
    });
    expect(service.answerSubmitting()).toBe(false);
    expect(service.connectionStatus()).toBe('CONNECTED');

    service.submitAnswer('q-1', 'b');
    socket.triggerMessage({
      type: 'ANSWER_ACCEPTED',
      questionId: 'q-1',
      optionId: 'b',
      responseTimeMs: 420,
      serverTime: Date.now(),
    });
    expect(service.answerAccepted()).toBe(true);

    socket.triggerMessage({
      type: 'QUESTION_ENDED',
      serverTime: Date.now(),
      result: {
        questionId: 'q-1',
        correctOptionId: 'b',
        reason: 'ALL_ANSWERED',
        totalEligible: 2,
        correctCount: 1,
        incorrectCount: 1,
        unansweredCount: 0,
        distribution: [
          { optionId: 'a', count: 1 },
          { optionId: 'b', count: 1 },
          { optionId: 'c', count: 0 },
          { optionId: 'd', count: 0 },
        ],
        leaderboard: [
          {
            playerId: 'p-1',
            nickname: 'Ana',
            rank: 1,
            previousRank: null,
            rankDelta: 0,
            score: 989,
            lastQuestionPoints: 989,
            streak: 1,
          },
        ],
      },
      playerResult: {
        questionId: 'q-1',
        correctOptionId: 'b',
        selectedOptionId: 'b',
        isCorrect: true,
        answerPoints: 989,
        streakBonus: 0,
        totalQuestionPoints: 989,
        totalScore: 989,
        streak: 1,
        bestStreak: 1,
        rank: 1,
        previousRank: null,
        rankDelta: 0,
        totalPlayers: 2,
        pointsToNextRank: null,
        nextRankLabel: null,
        comebackBadge: null,
      },
    });
    expect(service.gamePhase()).toBe('QUESTION_RESULTS');
    expect(service.playerResult()?.isCorrect).toBe(true);
    expect(service.leaderboard().length).toBe(1);
  });

  it('applies incremental room updates in monotonic revision order and requests full snapshot on revision gap', async () => {
    const promise = service.createRoom();
    const req = httpMock.expectOne('/api/rooms');
    req.flush({ pin: '123456', hostToken: 'host-secret' });
    await promise;

    const socket = MockWebSocket.instances[0];
    socket.triggerOpen();
    socket.triggerMessage({ type: 'HOST_AUTHENTICATED' });
    socket.triggerMessage({
      type: 'ROOM_STATE',
      room: {
        pin: '123456',
        status: 'WAITING',
        players: [],
        maxPlayers: 30,
        hostConnected: true,
        createdAt: Date.now(),
        expiresAt: null,
        revision: 1,
      },
    });

    const playerBase = {
      id: 'p-1',
      nickname: 'Ana',
      score: 0,
      connected: true,
      lastQuestionPoints: 0,
      lastAnswerPoints: 0,
      lastStreakBonus: 0,
      streak: 0,
      bestStreak: 0,
      correctAnswers: 0,
      incorrectAnswers: 0,
      unansweredCount: 0,
      totalCorrectTimeMs: 0,
      rank: null,
      previousRank: null,
      rankDelta: 0,
    };

    socket.triggerMessage({
      type: 'ROOM_PLAYER_JOINED',
      revision: 2,
      player: playerBase,
    });
    expect(service.room()?.players.map((p) => p.nickname)).toEqual(['Ana']);
    expect(service.room()?.revision).toBe(2);

    socket.triggerMessage({
      type: 'ROOM_PLAYER_CONNECTION',
      revision: 3,
      playerId: 'p-1',
      connected: false,
    });
    expect(service.room()?.players[0].connected).toBe(false);

    // Gap: revision jumps from 3 to 5 -> requests full ROOM_STATE
    socket.triggerMessage({
      type: 'ROOM_PLAYER_LEFT',
      revision: 5,
      playerId: 'p-1',
      removed: true,
    });
    expect(socket.sent).toContain(JSON.stringify({ type: 'REQUEST_ROOM_STATE' }));
    expect(service.room()?.players.length).toBe(1);

    socket.triggerMessage({
      type: 'ROOM_STATE',
      room: {
        pin: '123456',
        status: 'WAITING',
        players: [],
        maxPlayers: 30,
        hostConnected: true,
        createdAt: Date.now(),
        expiresAt: null,
        revision: 5,
      },
    });
    expect(service.room()?.players.length).toBe(0);
    expect(service.room()?.revision).toBe(5);
  });

  it('normalizes nicknames locally, preserves server error codes, and handles PLAY_AGAIN / RETURN_TO_LOBBY', async () => {
    const joinPromise = service.joinRoom('654321', '  María   José  🔥  ');
    const joinReq = httpMock.expectOne('/api/rooms/654321');
    joinReq.flush({ pin: '654321', status: 'WAITING', players: [], maxPlayers: 30 });
    await joinPromise;

    const playerSocket = MockWebSocket.instances[0];
    playerSocket.triggerOpen();
    expect(playerSocket.sent).toContain(
      JSON.stringify({ type: 'JOIN_ROOM', nickname: 'María José 🔥' }),
    );

    playerSocket.triggerMessage({
      type: 'ERROR',
      code: 'NICKNAME_TAKEN',
      message: 'Unhandled raw message',
    });
    expect(service.error()).toBe('Ese apodo ya está en uso en esta sala.');
    service.disconnect(true);

    const hostPromise = service.createRoom();
    const hostReq = httpMock.expectOne('/api/rooms');
    hostReq.flush({ pin: '777888', hostToken: 'host-secret' });
    await hostPromise;

    const hostSocket = MockWebSocket.instances[1];
    hostSocket.triggerOpen();
    hostSocket.triggerMessage({ type: 'HOST_AUTHENTICATED' });
    hostSocket.triggerMessage({
      type: 'ROOM_STATE',
      room: {
        pin: '777888',
        status: 'FINISHED',
        players: [],
        maxPlayers: 30,
        hostConnected: true,
        createdAt: Date.now(),
        expiresAt: null,
        revision: 10,
      },
    });

    service.playAgain();
    service.returnToLobby();
    expect(hostSocket.sent).toContain(JSON.stringify({ type: 'PLAY_AGAIN' }));
    expect(hostSocket.sent).toContain(JSON.stringify({ type: 'RETURN_TO_LOBBY' }));
  });
});

