import { DurableObject } from 'cloudflare:workers';
import {
  GAME_COUNTDOWN_MS,
  QUESTION_PREVIEW_MS,
  resolveQuestionDurationMs,
} from '../shared/constants/game';
import {
  FINISHED_ROOM_TIMEOUT_MS,
  HOST_DISCONNECT_TIMEOUT_MS,
  MAX_PLAYERS,
  PLAYER_RECONNECT_TIMEOUT_MS,
} from '../shared/constants/room';
import { isAvatar } from '../shared/types/avatar';
import type {
  GameErrorCode,
  RoomClosedReason,
  ServerEvent,
} from '../shared/types/events';
import type { Player } from '../shared/types/player';
import type {
  PlayerQuestionResult,
  PublicQuestion,
  Question,
  QuestionEndReason,
  QuestionResult,
  ServerGameState,
} from '../shared/types/quiz';
import type { RoomState } from '../shared/types/room';
import { validateAndNormalizeNickname } from '../shared/utils/nickname';
import {
  calculateAnswerPoints,
  calculateStreakBonus,
  computeLeaderboard,
  createDefaultPlayerStats,
  resolveComebackBadge,
} from '../shared/utils/scoring';
import { isAllowedWebSocketOrigin } from '../src/app/core/ssr/allowed-hosts';
import {
  MAX_INVALID_MESSAGES_PER_SOCKET,
  MAX_PROTOCOL_ID_LENGTH,
  MAX_SOCKETS_PER_ROOM,
  MAX_UNAUTHENTICATED_SOCKETS_PER_ROOM,
  MAX_WS_MESSAGE_BYTES,
  WS_RATE_LIMITS,
  type RateLimitRule,
} from './constants/security';
import {
  StaticQuizRepository,
  type QuizRepository,
} from './quizzes/quiz-repository';

interface PlayerSessionRecord {
  tokenHash: string;
  expiresAt: number | null;
}

interface RoomMeta {
  instanceId: string;
  finishedAt?: number | null;
}

type AlarmTask =
  | {
      kind: 'PLAYER_SESSION_EXPIRE';
      instanceId: string;
      playerId: string;
      runAt: number;
    }
  | {
      kind: 'HOST_DISCONNECT_EXPIRE';
      instanceId: string;
      runAt: number;
    }
  | {
      kind: 'FINISHED_ROOM_EXPIRE';
      instanceId: string;
      runAt: number;
    }
  | {
      kind: 'GAME_COUNTDOWN_END';
      instanceId: string;
      gameInstanceId: string;
      expectedPhase: 'GAME_COUNTDOWN';
      runAt: number;
    }
  | {
      kind: 'QUESTION_PREVIEW_END';
      instanceId: string;
      gameInstanceId: string;
      questionId: string;
      expectedPhase: 'QUESTION_PREVIEW';
      runAt: number;
    }
  | {
      kind: 'QUESTION_TIMEOUT';
      instanceId: string;
      gameInstanceId: string;
      questionId: string;
      expectedPhase: 'QUESTION_ACTIVE';
      runAt: number;
    };

type SocketAttachment =
  | {
      role: 'HOST';
      connectionId: string;
    }
  | {
      role: 'PLAYER';
      playerId: string;
      connectionId: string;
    };

interface SocketRateState {
  buckets: Map<string, number[]>;
  invalidCount: number;
}

const HOST_DISCONNECT_TASK_KEY = 'host:disconnect';
const FINISHED_ROOM_TASK_KEY = 'room:finished';
const GAME_PHASE_TASK_KEY = 'game:phase';

export class Room extends DurableObject {
  private isClosing = false;
  private isEndingQuestion = false;
  private readonly quizRepository: QuizRepository = new StaticQuizRepository();
  private readonly rateStates = new WeakMap<WebSocket, SocketRateState>();
  private readonly debugMetrics = {
    kvReads: 0,
    kvWrites: 0,
    kvDeletes: 0,
    alarmsExecuted: 0,
  };

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    if ((env as { ENVIRONMENT?: string })?.ENVIRONMENT === 'development') {
      const kv = ctx.storage.kv;
      const origGet = kv.get.bind(kv);
      const origPut = kv.put.bind(kv);
      const origDelete = kv.delete.bind(kv);
      const metrics = this.debugMetrics;
      kv.get = ((key: string) => {
        metrics.kvReads++;
        return origGet(key);
      }) as typeof kv.get;
      kv.put = ((key: string, value: unknown) => {
        metrics.kvWrites++;
        return origPut(key, value);
      }) as typeof kv.put;
      kv.delete = ((key: string) => {
        metrics.kvDeletes++;
        return origDelete(key);
      }) as typeof kv.delete;
    }
  }

  private async resolveQuizForRoom(preferredQuizId?: string) {
    const base =
      (preferredQuizId
        ? await this.quizRepository.getQuizById(preferredQuizId)
        : null) ?? (await this.quizRepository.getDefaultQuiz());
    if (
      (this.env as { ENVIRONMENT?: string })?.ENVIRONMENT === 'development' &&
      this.ctx.storage.kv.get<string>('debugQuizId') === 'load-10'
    ) {
      return {
        ...base,
        id: 'load-10',
        questions: [
          ...base.questions.map((q, i) => ({ ...q, id: `q-${i + 1}`, timeLimitSeconds: 10 })),
          ...base.questions.map((q, i) => ({ ...q, id: `q-${i + 6}`, timeLimitSeconds: 10 })),
        ],
      };
    }
    return base;
  }

  async getDebugMetrics(): Promise<{
    kvReads: number;
    kvWrites: number;
    kvDeletes: number;
    alarmsExecuted: number;
    openSockets: number;
  } | null> {
    if ((this.env as { ENVIRONMENT?: string })?.ENVIRONMENT !== 'development') {
      return null;
    }
    return {
      ...this.debugMetrics,
      openSockets: this.ctx.getWebSockets().length,
    };
  }

  async create(pin: string, hostToken: string, quizId?: string): Promise<boolean> {
    const existing = this.ctx.storage.kv.get('room');

    if (existing) {
      return false;
    }

    const now = Date.now();
    const instanceId = crypto.randomUUID();
    const expiresAt = now + HOST_DISCONNECT_TIMEOUT_MS;

    const room: RoomState = {
      pin,
      status: 'WAITING',
      players: [],
      maxPlayers: MAX_PLAYERS,
      hostConnected: false,
      createdAt: now,
      expiresAt,
      revision: 1,
    };

    this.ctx.storage.kv.put('room', room);
    this.ctx.storage.kv.put('roomMeta', {
      instanceId,
      finishedAt: null,
    } satisfies RoomMeta);
    this.ctx.storage.kv.put('hostToken', hostToken);
    if (
      (this.env as { ENVIRONMENT?: string })?.ENVIRONMENT === 'development' &&
      quizId === 'load-10'
    ) {
      this.ctx.storage.kv.put('debugQuizId', 'load-10');
    }

    await this.upsertAlarmTask(HOST_DISCONNECT_TASK_KEY, {
      kind: 'HOST_DISCONNECT_EXPIRE',
      instanceId,
      runAt: expiresAt,
    });

    return true;
  }

  getState(): RoomState | null {
    const raw = this.ctx.storage.kv.get<Partial<RoomState>>('room');
    if (!raw || !raw.pin) {
      return null;
    }

    return {
      pin: raw.pin,
      status: raw.status ?? 'WAITING',
      players: Array.isArray(raw.players)
        ? raw.players.map((p) => ({
            ...createDefaultPlayerStats(),
            ...p,
          }))
        : [],
      maxPlayers: raw.maxPlayers ?? MAX_PLAYERS,
      hostConnected: raw.hostConnected ?? false,
      createdAt: raw.createdAt ?? Date.now(),
      expiresAt: raw.expiresAt ?? null,
      revision: raw.revision ?? 1,
    };
  }

  private getGameState(): ServerGameState | null {
    return this.ctx.storage.kv.get<ServerGameState>('game') ?? null;
  }

  private saveGameState(game: ServerGameState): void {
    this.ctx.storage.kv.put('game', game);
  }

  private getOrCreateMeta(): RoomMeta {
    const existing = this.ctx.storage.kv.get<RoomMeta>('roomMeta');
    if (existing?.instanceId) {
      return existing;
    }
    const created: RoomMeta = {
      instanceId: crypto.randomUUID(),
      finishedAt: null,
    };
    this.ctx.storage.kv.put('roomMeta', created);
    return created;
  }

  private async joinRoom(ws: WebSocket, rawNickname: unknown): Promise<void> {
    if (this.isHost(ws)) {
      return this.sendError(ws, 'Host cannot join as player', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();

    if (!room) {
      return this.sendError(ws, 'Room not found', 'ROOM_NOT_FOUND');
    }

    if (room.status !== 'WAITING') {
      return this.sendError(ws, 'Game already started', 'GAME_ALREADY_STARTED');
    }

    const existingAttachment = this.getAttachment(ws);
    if (existingAttachment?.role === 'PLAYER') {
      return this.sendError(ws, 'Already joined', 'INVALID_INPUT');
    }

    const nickCheck = validateAndNormalizeNickname(rawNickname);
    if (!nickCheck.ok) {
      this.recordInvalidMessage(ws);
      const message =
        nickCheck.reason === 'CONTROL_CHARS'
          ? 'Nickname contains disallowed characters'
          : 'Nickname must contain between 2 and 20 characters';
      return this.sendError(ws, message, 'INVALID_INPUT');
    }
    const nickname = nickCheck.nickname;

    if (room.players.length >= room.maxPlayers) {
      return this.sendError(ws, 'Room is full', 'ROOM_FULL');
    }

    const nicknameExists = room.players.some(
      (player) => player.nickname.toLowerCase() === nickname.toLowerCase()
    );

    if (nicknameExists) {
      return this.sendError(ws, 'Nickname already taken', 'NICKNAME_TAKEN');
    }

    const player: Player = {
      id: crypto.randomUUID(),
      nickname,
      connected: true,
      ...createDefaultPlayerStats(),
    };

    const sessionToken = this.generateSessionToken();
    const tokenHash = await this.hashToken(sessionToken);

    const sessions = this.getPlayerSessions();
    sessions[player.id] = {
      tokenHash,
      expiresAt: null,
    };
    this.savePlayerSessions(sessions);

    room.players.push(player);

    const attachment: SocketAttachment = {
      role: 'PLAYER',
      playerId: player.id,
      connectionId: crypto.randomUUID(),
    };
    ws.serializeAttachment(attachment);

    this.sendEvent(ws, {
      type: 'PLAYER_JOINED',
      playerId: player.id,
      sessionToken,
    });

    const revision = this.persistRoom(room);
    this.broadcast({
      type: 'ROOM_PLAYER_JOINED',
      revision,
      player,
    });
  }

  private async resumeSession(
    ws: WebSocket,
    playerId: string,
    sessionToken: string
  ): Promise<void> {
    if (this.isHost(ws)) {
      return this.sendError(ws, 'Host cannot join as player', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room) {
      return this.sendEvent(ws, { type: 'SESSION_EXPIRED' });
    }

    const sessions = this.getPlayerSessions();
    const record = sessions[playerId];

    if (!record) {
      return this.sendEvent(ws, { type: 'SESSION_EXPIRED' });
    }

    if (record.expiresAt !== null && record.expiresAt <= Date.now()) {
      delete sessions[playerId];
      this.savePlayerSessions(sessions);
      await this.removeAlarmTask(`player:${playerId}`);
      return this.sendEvent(ws, { type: 'SESSION_EXPIRED' });
    }

    const candidateHash = await this.hashToken(sessionToken);
    if (!this.constantTimeEqual(candidateHash, record.tokenHash)) {
      return this.sendEvent(ws, { type: 'SESSION_EXPIRED' });
    }

    const player = room.players.find((candidate) => candidate.id === playerId);
    if (!player) {
      delete sessions[playerId];
      this.savePlayerSessions(sessions);
      await this.removeAlarmTask(`player:${playerId}`);
      return this.sendEvent(ws, { type: 'SESSION_EXPIRED' });
    }

    this.closeReplacedSockets(
      ws,
      (att) => att.role === 'PLAYER' && att.playerId === playerId
    );

    if (record.expiresAt !== null) {
      record.expiresAt = null;
      sessions[playerId] = record;
      this.savePlayerSessions(sessions);
    }
    await this.removeAlarmTask(`player:${playerId}`);

    const wasConnected = player.connected;
    player.connected = true;

    const attachment: SocketAttachment = {
      role: 'PLAYER',
      playerId,
      connectionId: crypto.randomUUID(),
    };
    ws.serializeAttachment(attachment);

    this.sendEvent(ws, { type: 'SESSION_RESTORED', playerId });

    if (!wasConnected) {
      const revision = this.persistRoom(room);
      this.sendEvent(ws, { type: 'ROOM_STATE', room });
      this.broadcastExcept(ws, {
        type: 'ROOM_PLAYER_CONNECTION',
        revision,
        playerId,
        connected: true,
      });
    } else {
      this.sendEvent(ws, { type: 'ROOM_STATE', room });
    }

    // If question is active and player rejoined within time limit, ensure eligibility is tracked
    const game = this.getGameState();
    if (
      room.status === 'PLAYING' &&
      game?.phase === 'QUESTION_ACTIVE' &&
      game.phaseEndsAt !== null &&
      Date.now() < game.phaseEndsAt
    ) {
      const eligibleIds = game.eligiblePlayerIds ?? [];
      if (!eligibleIds.includes(playerId)) {
        eligibleIds.push(playerId);
        game.eligiblePlayerIds = eligibleIds;
        this.saveGameState(game);
        this.sendToHosts({
          type: 'ANSWER_PROGRESS',
          questionId: game.activeQuestion.id,
          answeredCount: Object.keys(game.answers).length,
          eligibleCount: eligibleIds.length,
        });
      }
    }

    this.syncSocketWithGameState(ws, room, 'PLAYER', playerId);
  }

  private async authenticateHost(ws: WebSocket, token: string): Promise<void> {
    const session = this.getAttachment(ws);
    if (session?.role === 'PLAYER') {
      return this.sendError(ws, 'Already registered as player', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room) {
      return this.sendError(ws, 'Room not found', 'ROOM_NOT_FOUND');
    }

    const storedToken = this.ctx.storage.kv.get<string>('hostToken');
    if (!storedToken || !this.constantTimeEqual(storedToken, token)) {
      return this.sendError(ws, 'Invalid host token', 'UNAUTHORIZED_ACTION');
    }

    this.closeReplacedSockets(ws, (att) => att.role === 'HOST');

    const attachment: SocketAttachment = {
      role: 'HOST',
      connectionId: crypto.randomUUID(),
    };
    ws.serializeAttachment(attachment);

    const prevHostConnected = room.hostConnected;
    const prevExpiresAt = room.expiresAt;

    room.hostConnected = true;
    await this.removeAlarmTask(HOST_DISCONNECT_TASK_KEY);

    if (room.status !== 'FINISHED') {
      room.expiresAt = null;
    }

    this.sendEvent(ws, { type: 'HOST_AUTHENTICATED' });

    const changed =
      !prevHostConnected || room.expiresAt !== prevExpiresAt;
    if (changed) {
      const revision = this.persistRoom(room);
      this.sendEvent(ws, { type: 'ROOM_STATE', room });
      this.broadcastExcept(ws, {
        type: 'ROOM_HOST_CONNECTION',
        revision,
        hostConnected: room.hostConnected,
        expiresAt: room.expiresAt,
      });
    } else {
      this.sendEvent(ws, { type: 'ROOM_STATE', room });
    }

    this.syncSocketWithGameState(ws, room, 'HOST');
  }

  private syncSocketWithGameState(
    ws: WebSocket,
    room: RoomState,
    role: 'HOST' | 'PLAYER',
    playerId?: string
  ): void {
    const game = this.getGameState();
    if (!game) return;

    const now = Date.now();

    if (room.status === 'FINISHED') {
      this.sendEvent(ws, {
        type: 'GAME_FINISHED',
        totalQuestions: game.totalQuestions,
        completedQuestions: game.results.length,
        expiresAt: room.expiresAt ?? now + FINISHED_ROOM_TIMEOUT_MS,
        serverTime: now,
      });
      return;
    }

    if (room.status !== 'PLAYING') return;

    this.sendEvent(ws, {
      type: 'GAME_STARTED',
      quizId: game.quizId,
      quizTitle: game.quizTitle,
      totalQuestions: game.totalQuestions,
      serverTime: now,
    });

    if (game.phase === 'GAME_COUNTDOWN') {
      this.sendEvent(ws, {
        type: 'GAME_COUNTDOWN_STARTED',
        serverTime: now,
        phaseStartedAt: game.phaseStartedAt,
        phaseEndsAt: game.phaseEndsAt ?? now + GAME_COUNTDOWN_MS,
      });
      return;
    }

    if (game.phase === 'QUESTION_PREVIEW') {
      this.sendEvent(ws, {
        type: 'QUESTION_PREVIEW_STARTED',
        questionIndex: game.questionIndex,
        totalQuestions: game.totalQuestions,
        questionId: game.activeQuestion.id,
        questionText: game.activeQuestion.text,
        serverTime: now,
        phaseStartedAt: game.phaseStartedAt,
        phaseEndsAt: game.phaseEndsAt ?? now + QUESTION_PREVIEW_MS,
      });
      return;
    }

    const eligibleCount =
      game.eligiblePlayerIds?.length ?? this.getEligiblePlayers(room).length;
    const activeEndsAt =
      game.phaseEndsAt ??
      game.questionStartedAt +
        resolveQuestionDurationMs(game.activeQuestion.timeLimitSeconds);

    this.sendEvent(ws, {
      type: 'QUESTION_STARTED',
      questionIndex: game.questionIndex,
      totalQuestions: game.totalQuestions,
      question: this.toPublicQuestion(game.activeQuestion),
      questionStartedAt: game.questionStartedAt,
      serverTime: now,
      phaseStartedAt: game.phaseStartedAt,
      phaseEndsAt: activeEndsAt,
      eligibleCount,
    });

    if (game.phase === 'QUESTION_ACTIVE') {
      if (role === 'HOST') {
        this.sendEvent(ws, {
          type: 'ANSWER_PROGRESS',
          questionId: game.activeQuestion.id,
          answeredCount: Object.keys(game.answers).length,
          eligibleCount,
        });
      } else if (playerId && game.answers[playerId]) {
        const answer = game.answers[playerId];
        this.sendEvent(ws, {
          type: 'ANSWER_ACCEPTED',
          questionId: answer.questionId,
          optionId: answer.optionId,
          responseTimeMs: answer.responseTimeMs,
          serverTime: now,
        });
      }
      return;
    }

    if (game.phase === 'QUESTION_RESULTS') {
      const latestResult = game.results.at(-1);
      if (!latestResult) return;

      if (role === 'HOST') {
        this.sendEvent(ws, {
          type: 'QUESTION_ENDED',
          result: latestResult,
          serverTime: now,
        });
      } else if (playerId) {
        this.sendEvent(ws, {
          type: 'QUESTION_ENDED',
          result: latestResult,
          playerResult: game.lastPlayerResults?.[playerId],
          serverTime: now,
        });
      }
    }
  }

  private isHost(ws: WebSocket): boolean {
    return this.getAttachment(ws)?.role === 'HOST';
  }

  private async startGame(ws: WebSocket): Promise<void> {
    if (!this.isHost(ws)) {
      return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room) {
      return this.sendError(ws, 'Room not found', 'ROOM_NOT_FOUND');
    }
    if (room.status !== 'WAITING') {
      return this.sendError(ws, 'Game already started', 'GAME_ALREADY_STARTED');
    }

    await this.launchNewGame(ws, room);
  }

  private async playAgain(ws: WebSocket): Promise<void> {
    if (!this.isHost(ws)) {
      return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room) {
      return this.sendError(ws, 'Room not found', 'ROOM_NOT_FOUND');
    }
    if (room.status !== 'FINISHED') {
      return this.sendError(ws, 'Invalid game phase', 'INVALID_GAME_PHASE');
    }

    const prevGame = this.getGameState();
    this.pruneExpiredPlayers(room);
    await this.launchNewGame(ws, room, prevGame?.quizId);
  }

  private async returnToLobby(ws: WebSocket): Promise<void> {
    if (!this.isHost(ws)) {
      return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room) {
      return this.sendError(ws, 'Room not found', 'ROOM_NOT_FOUND');
    }
    if (room.status !== 'FINISHED') {
      return this.sendError(ws, 'Invalid game phase', 'INVALID_GAME_PHASE');
    }

    await this.removeAlarmTask(FINISHED_ROOM_TASK_KEY);
    await this.removeAlarmTask(GAME_PHASE_TASK_KEY);

    this.pruneExpiredPlayers(room);
    room.players = room.players.map((player) => ({
      ...player,
      ...createDefaultPlayerStats(),
    }));
    room.status = 'WAITING';
    room.expiresAt = null;

    const meta = this.getOrCreateMeta();
    meta.finishedAt = null;
    this.ctx.storage.kv.put('roomMeta', meta);
    this.ctx.storage.kv.delete('game');

    this.saveAndBroadcastFullRoom(room);
  }

  private async launchNewGame(
    ws: WebSocket,
    room: RoomState,
    preferredQuizId?: string
  ): Promise<void> {
    const eligible = this.getEligiblePlayers(room);
    if (eligible.length === 0) {
      return this.sendError(ws, 'No players in room', 'NO_PLAYERS');
    }

    const quiz = await this.resolveQuizForRoom(preferredQuizId);
    const firstQuestion = quiz.questions[0];
    if (!firstQuestion) {
      return this.sendError(ws, 'Quiz has no questions', 'QUIZ_EMPTY');
    }

    await this.removeAlarmTask(FINISHED_ROOM_TASK_KEY);
    await this.removeAlarmTask(GAME_PHASE_TASK_KEY);

    const now = Date.now();
    const endsAt = now + GAME_COUNTDOWN_MS;
    const gameInstanceId = crypto.randomUUID();

    room.players = room.players.map((player) => ({
      ...player,
      ...createDefaultPlayerStats(),
    }));
    room.status = 'PLAYING';
    room.expiresAt = room.hostConnected ? null : room.expiresAt;

    const meta = this.getOrCreateMeta();
    meta.finishedAt = null;
    this.ctx.storage.kv.put('roomMeta', meta);

    const game: ServerGameState = {
      gameInstanceId,
      quizId: quiz.id,
      quizTitle: quiz.title,
      phase: 'GAME_COUNTDOWN',
      questionIndex: 0,
      totalQuestions: quiz.questions.length,
      activeQuestion: firstQuestion,
      phaseStartedAt: now,
      phaseEndsAt: endsAt,
      questionStartedAt: 0,
      eligiblePlayerIds: [],
      answers: {},
      results: [],
      lastPlayerResults: {},
    };

    this.saveGameState(game);
    this.saveAndBroadcastFullRoom(room);

    this.broadcast({
      type: 'GAME_STARTED',
      quizId: game.quizId,
      quizTitle: game.quizTitle,
      totalQuestions: game.totalQuestions,
      serverTime: now,
    });

    this.broadcast({
      type: 'GAME_COUNTDOWN_STARTED',
      serverTime: now,
      phaseStartedAt: now,
      phaseEndsAt: endsAt,
    });

    await this.upsertAlarmTask(GAME_PHASE_TASK_KEY, {
      kind: 'GAME_COUNTDOWN_END',
      instanceId: meta.instanceId,
      gameInstanceId,
      expectedPhase: 'GAME_COUNTDOWN',
      runAt: endsAt,
    });
  }

  private pruneExpiredPlayers(room: RoomState): void {
    const sessions = this.getPlayerSessions();
    const now = Date.now();
    let sessionsDirty = false;

    for (const [playerId, rec] of Object.entries(sessions)) {
      if (rec.expiresAt !== null && rec.expiresAt <= now) {
        delete sessions[playerId];
        sessionsDirty = true;
      }
    }
    if (sessionsDirty) {
      this.savePlayerSessions(sessions);
    }

    room.players = room.players.filter(
      (player) => player.connected || player.id in sessions
    );
  }

  private async startQuestionPreview(
    _room: RoomState,
    game: ServerGameState
  ): Promise<void> {
    const now = Date.now();
    const endsAt = now + QUESTION_PREVIEW_MS;

    game.phase = 'QUESTION_PREVIEW';
    game.phaseStartedAt = now;
    game.phaseEndsAt = endsAt;
    game.eligiblePlayerIds = [];
    game.answers = {};
    this.saveGameState(game);

    this.broadcast({
      type: 'QUESTION_PREVIEW_STARTED',
      questionIndex: game.questionIndex,
      totalQuestions: game.totalQuestions,
      questionId: game.activeQuestion.id,
      questionText: game.activeQuestion.text,
      serverTime: now,
      phaseStartedAt: now,
      phaseEndsAt: endsAt,
    });

    const meta = this.getOrCreateMeta();
    await this.upsertAlarmTask(GAME_PHASE_TASK_KEY, {
      kind: 'QUESTION_PREVIEW_END',
      instanceId: meta.instanceId,
      gameInstanceId: game.gameInstanceId,
      questionId: game.activeQuestion.id,
      expectedPhase: 'QUESTION_PREVIEW',
      runAt: endsAt,
    });
  }

  private async startQuestionActive(
    room: RoomState,
    game: ServerGameState
  ): Promise<void> {
    const now = Date.now();
    const durationMs = resolveQuestionDurationMs(
      game.activeQuestion.timeLimitSeconds
    );
    const endsAt = now + durationMs;
    const eligiblePlayerIds = this.getEligiblePlayers(room).map(
      (player) => player.id
    );

    game.phase = 'QUESTION_ACTIVE';
    game.phaseStartedAt = now;
    game.phaseEndsAt = endsAt;
    game.questionStartedAt = now;
    game.eligiblePlayerIds = eligiblePlayerIds;
    this.saveGameState(game);

    this.broadcast({
      type: 'QUESTION_STARTED',
      questionIndex: game.questionIndex,
      totalQuestions: game.totalQuestions,
      question: this.toPublicQuestion(game.activeQuestion),
      questionStartedAt: now,
      serverTime: now,
      phaseStartedAt: now,
      phaseEndsAt: endsAt,
      eligibleCount: eligiblePlayerIds.length,
    });

    const meta = this.getOrCreateMeta();
    await this.upsertAlarmTask(GAME_PHASE_TASK_KEY, {
      kind: 'QUESTION_TIMEOUT',
      instanceId: meta.instanceId,
      gameInstanceId: game.gameInstanceId,
      questionId: game.activeQuestion.id,
      expectedPhase: 'QUESTION_ACTIVE',
      runAt: endsAt,
    });
  }

  private async submitAnswer(
    ws: WebSocket,
    questionId: string,
    optionId: string
  ): Promise<void> {
    const session = this.getAttachment(ws);
    if (!session || session.role !== 'PLAYER') {
      return this.sendAnswerRejected(
        ws,
        'UNAUTHORIZED_ACTION',
        'Unauthorized'
      );
    }

    const room = this.getState();
    if (!room || room.status !== 'PLAYING') {
      return this.sendAnswerRejected(
        ws,
        'GAME_NOT_STARTED',
        'Game not started'
      );
    }

    const playerExists = room.players.some(
      (player) => player.id === session.playerId
    );
    if (!playerExists) {
      return this.sendAnswerRejected(
        ws,
        'UNAUTHORIZED_ACTION',
        'Player not found'
      );
    }

    const game = this.getGameState();
    if (!game || this.isEndingQuestion || game.phase !== 'QUESTION_ACTIVE') {
      return this.sendAnswerRejected(
        ws,
        'QUESTION_NOT_ACTIVE',
        'Question is not active'
      );
    }

    if (game.activeQuestion.id !== questionId) {
      return this.sendAnswerRejected(
        ws,
        'INVALID_QUESTION',
        'Invalid question'
      );
    }

    const optionExists = game.activeQuestion.options.some(
      (option) => option.id === optionId
    );
    if (!optionExists) {
      return this.sendAnswerRejected(ws, 'INVALID_OPTION', 'Invalid option');
    }

    const serverNow = Date.now();
    if (game.phaseEndsAt !== null && serverNow >= game.phaseEndsAt) {
      this.sendAnswerRejected(ws, 'QUESTION_EXPIRED', 'Time expired');
      await this.endCurrentQuestion(room, game, 'TIME_EXPIRED');
      return;
    }

    if (session.playerId in game.answers) {
      return this.sendAnswerRejected(
        ws,
        'ALREADY_ANSWERED',
        'Already answered'
      );
    }

    const responseTimeMs = Math.max(0, serverNow - game.questionStartedAt);
    game.answers[session.playerId] = {
      playerId: session.playerId,
      questionId,
      optionId,
      answeredAt: serverNow,
      responseTimeMs,
    };

    const eligibleIds = game.eligiblePlayerIds ?? [];
    if (!eligibleIds.includes(session.playerId)) {
      eligibleIds.push(session.playerId);
      game.eligiblePlayerIds = eligibleIds;
    }

    this.saveGameState(game);

    this.sendEvent(ws, {
      type: 'ANSWER_ACCEPTED',
      questionId,
      optionId,
      responseTimeMs,
      serverTime: serverNow,
    });

    const answeredCount = Object.keys(game.answers).length;
    this.sendToHosts({
      type: 'ANSWER_PROGRESS',
      questionId,
      answeredCount,
      eligibleCount: eligibleIds.length,
    });

    await this.checkAutoEndQuestion(room, game);
  }

  private async endQuestionByHost(ws: WebSocket): Promise<void> {
    if (!this.isHost(ws)) {
      return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room || room.status !== 'PLAYING') {
      return this.sendError(ws, 'Game not started', 'GAME_NOT_STARTED');
    }

    const game = this.getGameState();
    if (!game || game.phase !== 'QUESTION_ACTIVE') {
      return this.sendError(
        ws,
        'Question is not active',
        'QUESTION_NOT_ACTIVE'
      );
    }

    await this.endCurrentQuestion(room, game, 'HOST_ENDED');
  }

  private async checkAutoEndQuestion(
    room: RoomState,
    game: ServerGameState
  ): Promise<void> {
    if (game.phase !== 'QUESTION_ACTIVE' || this.isEndingQuestion) return;
    const eligibleIds =
      game.eligiblePlayerIds ??
      this.getEligiblePlayers(room).map((player) => player.id);
    if (
      eligibleIds.length > 0 &&
      eligibleIds.every((playerId) => playerId in game.answers)
    ) {
      await this.endCurrentQuestion(room, game, 'ALL_ANSWERED');
    }
  }

  private async endCurrentQuestion(
    room: RoomState,
    game: ServerGameState,
    reason: QuestionEndReason
  ): Promise<void> {
    if (
      this.isEndingQuestion ||
      game.phase !== 'QUESTION_ACTIVE' ||
      game.results.some((r) => r.questionId === game.activeQuestion.id)
    ) {
      return;
    }
    this.isEndingQuestion = true;
    game.phase = 'QUESTION_RESULTS';

    try {
      await this.removeAlarmTask(GAME_PHASE_TASK_KEY);

      const question = game.activeQuestion;
      const questionDurationMs = resolveQuestionDurationMs(
        question.timeLimitSeconds
      );
      const counts = new Map<string, number>();
      for (const option of question.options) {
        counts.set(option.id, 0);
      }

      let correctCount = 0;
      let answeredCount = 0;

      for (const answer of Object.values(game.answers)) {
        answeredCount++;
        counts.set(answer.optionId, (counts.get(answer.optionId) ?? 0) + 1);
        if (answer.optionId === question.correctOptionId) {
          correctCount++;
        }
      }

      // Apply scoring and streak updates exactly once per player
      for (const player of room.players) {
        const answer = game.answers[player.id];
        if (!answer) {
          player.unansweredCount += 1;
          player.streak = 0;
          player.lastAnswerPoints = 0;
          player.lastStreakBonus = 0;
          player.lastQuestionPoints = 0;
          continue;
        }

        if (answer.optionId !== question.correctOptionId) {
          player.incorrectAnswers += 1;
          player.streak = 0;
          player.lastAnswerPoints = 0;
          player.lastStreakBonus = 0;
          player.lastQuestionPoints = 0;
          continue;
        }

        player.correctAnswers += 1;
        player.streak += 1;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        player.totalCorrectTimeMs += answer.responseTimeMs;

        const answerPoints = calculateAnswerPoints(
          question.basePoints,
          answer.responseTimeMs,
          questionDurationMs
        );
        const streakBonus = calculateStreakBonus(player.streak);
        const totalQuestionPoints = answerPoints + streakBonus;

        player.lastAnswerPoints = answerPoints;
        player.lastStreakBonus = streakBonus;
        player.lastQuestionPoints = totalQuestionPoints;
        player.score += totalQuestionPoints;
      }

      const { sortedPlayers, topEntries } = computeLeaderboard(
        room.players,
        game.questionIndex
      );

      const totalParticipants = room.players.length;
      const result: QuestionResult = {
        questionId: question.id,
        correctOptionId: question.correctOptionId,
        reason,
        totalEligible: totalParticipants,
        correctCount,
        incorrectCount: answeredCount - correctCount,
        unansweredCount: Math.max(0, totalParticipants - answeredCount),
        distribution: question.options.map((option) => ({
          optionId: option.id,
          count: counts.get(option.id) ?? 0,
        })),
        leaderboard: topEntries,
      };

      const playerResults: Record<string, PlayerQuestionResult> = {};
      for (let i = 0; i < sortedPlayers.length; i++) {
        const player = sortedPlayers[i];
        const currentRank = player.rank ?? 1;
        let ahead: Player | undefined;
        for (let j = i - 1; j >= 0; j--) {
          if ((sortedPlayers[j].rank ?? 1) < currentRank) {
            ahead = sortedPlayers[j];
            break;
          }
        }

        const answer = game.answers[player.id];
        const isCorrect = answer?.optionId === question.correctOptionId;

        playerResults[player.id] = {
          questionId: question.id,
          correctOptionId: question.correctOptionId,
          selectedOptionId: answer?.optionId ?? null,
          isCorrect,
          answerPoints: player.lastAnswerPoints,
          streakBonus: player.lastStreakBonus,
          totalQuestionPoints: player.lastQuestionPoints,
          totalScore: player.score,
          streak: player.streak,
          bestStreak: player.bestStreak,
          rank: currentRank,
          previousRank: player.previousRank,
          rankDelta: player.rankDelta,
          totalPlayers: totalParticipants,
          pointsToNextRank: ahead ? Math.max(0, ahead.score - player.score) : null,
          nextRankLabel: ahead ? (ahead.rank ?? null) : null,
          aheadNickname: ahead?.nickname ?? null,
          comebackBadge: resolveComebackBadge(
            currentRank,
            player.previousRank,
            game.questionIndex
          ),
        };
      }

      const now = Date.now();
      game.phase = 'QUESTION_RESULTS';
      game.phaseStartedAt = now;
      game.phaseEndsAt = null;
      game.results.push(result);
      game.lastPlayerResults = playerResults;
      this.saveGameState(game);
      this.saveAndBroadcastFullRoom(room);

      for (const socket of this.ctx.getWebSockets()) {
        if (socket.readyState !== WebSocket.OPEN) continue;
        const att = this.getAttachment(socket);
        if (att?.role === 'HOST') {
          this.sendEvent(socket, {
            type: 'QUESTION_ENDED',
            result,
            serverTime: now,
          });
        } else if (att?.role === 'PLAYER') {
          this.sendEvent(socket, {
            type: 'QUESTION_ENDED',
            result,
            playerResult: playerResults[att.playerId],
            serverTime: now,
          });
        }
      }
    } finally {
      this.isEndingQuestion = false;
    }
  }

  private async nextQuestion(ws: WebSocket): Promise<void> {
    if (!this.isHost(ws)) {
      return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room || room.status !== 'PLAYING') {
      return this.sendError(ws, 'Game not started', 'GAME_NOT_STARTED');
    }

    const game = this.getGameState();
    if (!game || game.phase !== 'QUESTION_RESULTS') {
      return this.sendError(ws, 'Invalid game phase', 'INVALID_GAME_PHASE');
    }

    const quiz = await this.resolveQuizForRoom(game.quizId);

    const nextIndex = game.questionIndex + 1;
    if (nextIndex >= quiz.questions.length) {
      const expiresAt = await this.finishRoom();
      this.broadcast({
        type: 'GAME_FINISHED',
        totalQuestions: quiz.questions.length,
        completedQuestions: game.results.length,
        expiresAt,
        serverTime: Date.now(),
      });
      return;
    }

    game.questionIndex = nextIndex;
    game.activeQuestion = quiz.questions[nextIndex];
    await this.startQuestionPreview(room, game);
  }

  protected async finishRoom(): Promise<number> {
    const room = this.getState();
    if (!room) return Date.now() + FINISHED_ROOM_TIMEOUT_MS;
    if (room.status === 'FINISHED' && room.expiresAt !== null) {
      return room.expiresAt;
    }

    const now = Date.now();
    const meta = this.getOrCreateMeta();
    meta.finishedAt = now;
    this.ctx.storage.kv.put('roomMeta', meta);

    const expiresAt = now + FINISHED_ROOM_TIMEOUT_MS;
    room.status = 'FINISHED';
    room.expiresAt = expiresAt;

    await this.removeAlarmTask(GAME_PHASE_TASK_KEY);
    await this.removeAlarmTask(HOST_DISCONNECT_TASK_KEY);
    await this.upsertAlarmTask(FINISHED_ROOM_TASK_KEY, {
      kind: 'FINISHED_ROOM_EXPIRE',
      instanceId: meta.instanceId,
      runAt: expiresAt,
    });

    this.saveAndBroadcastFullRoom(room);
    return expiresAt;
  }

  private async kickPlayer(ws: WebSocket, playerId: string): Promise<void> {
    if (!this.isHost(ws)) {
      return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
    }
    const room = this.getState();
    if (!room) return this.sendError(ws, 'Room not found', 'ROOM_NOT_FOUND');
    if (room.status !== 'WAITING') {
      return this.sendError(ws, 'Game already started', 'GAME_ALREADY_STARTED');
    }
    const player = room.players.find((candidate) => candidate.id === playerId);
    if (!player) return this.sendError(ws, 'Player not found', 'INVALID_INPUT');

    const sessions = this.getPlayerSessions();
    if (playerId in sessions) {
      delete sessions[playerId];
      this.savePlayerSessions(sessions);
    }
    await this.removeAlarmTask(`player:${playerId}`);

    for (const socket of this.ctx.getWebSockets()) {
      const session = this.getAttachment(socket);
      if (session?.role === 'PLAYER' && session.playerId === playerId) {
        socket.serializeAttachment(null);
        if (socket.readyState === WebSocket.OPEN) {
          this.sendEvent(socket, { type: 'KICKED' });
          socket.close(4001, 'Kicked by host');
        }
      }
    }

    room.players = room.players.filter(
      (candidate) => candidate.id !== playerId
    );
    const revision = this.persistRoom(room);
    this.broadcast({
      type: 'ROOM_PLAYER_LEFT',
      revision,
      playerId,
      removed: true,
    });
  }

  private async leaveRoom(ws: WebSocket): Promise<void> {
    const session = this.getAttachment(ws);
    if (!session) return;

    ws.serializeAttachment(null);

    if (session.role === 'HOST') {
      await this.markHostDisconnected();
      return;
    }

    const sessions = this.getPlayerSessions();
    if (session.playerId in sessions) {
      delete sessions[session.playerId];
      this.savePlayerSessions(sessions);
    }
    await this.removeAlarmTask(`player:${session.playerId}`);

    const room = this.getState();
    if (!room) return;

    const removed = room.status === 'WAITING';
    let changed = false;

    if (removed) {
      const before = room.players.length;
      room.players = room.players.filter(
        (player) => player.id !== session.playerId
      );
      changed = room.players.length !== before;
    } else {
      const player = room.players.find(
        (candidate) => candidate.id === session.playerId
      );
      if (player && player.connected) {
        player.connected = false;
        changed = true;
      }
    }

    if (changed) {
      const revision = this.persistRoom(room);
      this.broadcast({
        type: 'ROOM_PLAYER_LEFT',
        revision,
        playerId: session.playerId,
        removed,
      });
    }

    const game = this.getGameState();
    if (room.status === 'PLAYING' && game?.phase === 'QUESTION_ACTIVE') {
      const eligibleIds = game.eligiblePlayerIds ?? [];
      if (eligibleIds.includes(session.playerId)) {
        game.eligiblePlayerIds = eligibleIds.filter(
          (id) => id !== session.playerId
        );
        this.saveGameState(game);
        this.sendToHosts({
          type: 'ANSWER_PROGRESS',
          questionId: game.activeQuestion.id,
          answeredCount: Object.keys(game.answers).length,
          eligibleCount: game.eligiblePlayerIds.length,
        });
      }
      await this.checkAutoEndQuestion(room, game);
    }
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    const session = this.getAttachment(ws);
    if (!session) return;

    ws.serializeAttachment(null);

    if (session.role === 'HOST') {
      await this.markHostDisconnected();
      return;
    }

    const room = this.getState();
    if (!room) return;

    const player = room.players.find(
      (candidate) => candidate.id === session.playerId
    );
    if (!player) return;

    const expiresAt = Date.now() + PLAYER_RECONNECT_TIMEOUT_MS;
    const sessions = this.getPlayerSessions();
    if (sessions[session.playerId]) {
      sessions[session.playerId].expiresAt = expiresAt;
      this.savePlayerSessions(sessions);
      const meta = this.getOrCreateMeta();
      await this.upsertAlarmTask(`player:${session.playerId}`, {
        kind: 'PLAYER_SESSION_EXPIRE',
        instanceId: meta.instanceId,
        playerId: session.playerId,
        runAt: expiresAt,
      });
    }

    if (player.connected) {
      player.connected = false;
      const revision = this.persistRoom(room);
      this.broadcast({
        type: 'ROOM_PLAYER_CONNECTION',
        revision,
        playerId: player.id,
        connected: false,
      });
    }
  }

  private async markHostDisconnected(): Promise<void> {
    const room = this.getState();
    if (!room) return;

    const wasConnected = room.hostConnected;
    const prevExpiresAt = room.expiresAt;
    room.hostConnected = false;

    if (room.status !== 'FINISHED') {
      const expiresAt = Date.now() + HOST_DISCONNECT_TIMEOUT_MS;
      room.expiresAt = expiresAt;
      const meta = this.getOrCreateMeta();
      await this.upsertAlarmTask(HOST_DISCONNECT_TASK_KEY, {
        kind: 'HOST_DISCONNECT_EXPIRE',
        instanceId: meta.instanceId,
        runAt: expiresAt,
      });
    }

    if (wasConnected || room.expiresAt !== prevExpiresAt) {
      const revision = this.persistRoom(room);
      this.broadcast({
        type: 'ROOM_HOST_CONNECTION',
        revision,
        hostConnected: room.hostConnected,
        expiresAt: room.expiresAt,
      });
    }
  }

  private async closeRoom(reason: RoomClosedReason): Promise<void> {
    if (this.isClosing) return;
    const room = this.getState();
    if (!room) return;

    this.isClosing = true;
    try {
      this.broadcast({
        type: 'ROOM_CLOSED',
        reason,
      });

      for (const socket of this.ctx.getWebSockets()) {
        socket.serializeAttachment(null);
        if (
          socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING
        ) {
          try {
            socket.close(1000, 'Room closed');
          } catch {
            // Socket already closed
          }
        }
      }

      this.ctx.storage.kv.delete('room');
      this.ctx.storage.kv.delete('roomMeta');
      this.ctx.storage.kv.delete('game');
      this.ctx.storage.kv.delete('hostToken');
      this.ctx.storage.kv.delete('playerSessions');
      this.ctx.storage.kv.delete('alarmTasks');
      await this.ctx.storage.deleteAlarm();
    } finally {
      this.isClosing = false;
    }
  }

  override async alarm(): Promise<void> {
    if ((this.env as { ENVIRONMENT?: string })?.ENVIRONMENT === 'development') {
      this.debugMetrics.alarmsExecuted++;
    }
    const now = Date.now();
    const room = this.getState();
    const meta = this.ctx.storage.kv.get<RoomMeta>('roomMeta');
    const tasks = this.getAlarmTasks();

    if (!room || !meta) {
      this.ctx.storage.kv.delete('alarmTasks');
      this.ctx.storage.kv.delete('playerSessions');
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const sessions = this.getPlayerSessions();
    let roomDirty = false;
    let sessionsDirty = false;
    let tasksDirty = false;
    const expiredInWaiting: string[] = [];
    const expiredInActiveGame: string[] = [];
    let pendingGameTransition: AlarmTask | null = null;

    for (const [key, task] of Object.entries(tasks)) {
      if (task.instanceId !== meta.instanceId) {
        delete tasks[key];
        tasksDirty = true;
        continue;
      }

      if (task.runAt > now) continue;

      if (task.kind === 'FINISHED_ROOM_EXPIRE') {
        await this.closeRoom('FINISHED_TIMEOUT');
        return;
      }

      if (task.kind === 'HOST_DISCONNECT_EXPIRE') {
        if (!room.hostConnected && room.status !== 'FINISHED') {
          await this.closeRoom('HOST_TIMEOUT');
          return;
        }
        delete tasks[key];
        tasksDirty = true;
        continue;
      }

      if (task.kind === 'PLAYER_SESSION_EXPIRE') {
        if (sessions[task.playerId]) {
          delete sessions[task.playerId];
          sessionsDirty = true;
        }

        if (room.status === 'WAITING') {
          const beforeCount = room.players.length;
          room.players = room.players.filter(
            (player) => player.id !== task.playerId
          );
          if (room.players.length !== beforeCount) {
            roomDirty = true;
            expiredInWaiting.push(task.playerId);
          }
        } else if (room.status === 'PLAYING') {
          expiredInActiveGame.push(task.playerId);
        }

        delete tasks[key];
        tasksDirty = true;
        continue;
      }

      if (
        task.kind === 'GAME_COUNTDOWN_END' ||
        task.kind === 'QUESTION_PREVIEW_END' ||
        task.kind === 'QUESTION_TIMEOUT'
      ) {
        pendingGameTransition = task;
        delete tasks[key];
        tasksDirty = true;
      }
    }

    if (sessionsDirty) {
      this.savePlayerSessions(sessions);
    }
    if (tasksDirty) {
      this.saveAlarmTasks(tasks);
    }
    if (roomDirty) {
      let rev = room.revision ?? 1;
      rev += 1;
      room.revision = rev;
      this.ctx.storage.kv.put('room', room);
      if (expiredInWaiting.length === 1) {
        this.broadcast({
          type: 'ROOM_PLAYER_LEFT',
          revision: rev,
          playerId: expiredInWaiting[0],
          removed: true,
        });
      } else if (expiredInWaiting.length > 1) {
        this.broadcast({ type: 'ROOM_STATE', room });
      }
    }

    if (pendingGameTransition) {
      await this.executeGameAlarmTask(room, pendingGameTransition);
      return;
    }

    if (expiredInActiveGame.length > 0) {
      const game = this.getGameState();
      if (game?.phase === 'QUESTION_ACTIVE' && game.eligiblePlayerIds) {
        const expiredSet = new Set(expiredInActiveGame);
        const filtered = game.eligiblePlayerIds.filter(
          (id) => !expiredSet.has(id)
        );
        if (filtered.length !== game.eligiblePlayerIds.length) {
          game.eligiblePlayerIds = filtered;
          this.saveGameState(game);
          this.sendToHosts({
            type: 'ANSWER_PROGRESS',
            questionId: game.activeQuestion.id,
            answeredCount: Object.keys(game.answers).length,
            eligibleCount: filtered.length,
          });
          await this.checkAutoEndQuestion(room, game);
        }
      }
    }

    await this.scheduleNextAlarm(tasks);
  }

  private async executeGameAlarmTask(
    room: RoomState,
    task: Extract<
      AlarmTask,
      {
        kind:
          | 'GAME_COUNTDOWN_END'
          | 'QUESTION_PREVIEW_END'
          | 'QUESTION_TIMEOUT';
      }
    >
  ): Promise<void> {
    const game = this.getGameState();
    if (
      !game ||
      room.status !== 'PLAYING' ||
      game.gameInstanceId !== task.gameInstanceId ||
      game.phase !== task.expectedPhase
    ) {
      await this.scheduleNextAlarm();
      return;
    }

    if (task.kind === 'GAME_COUNTDOWN_END') {
      await this.startQuestionPreview(room, game);
      return;
    }

    if (task.kind === 'QUESTION_PREVIEW_END') {
      if (game.activeQuestion.id !== task.questionId) {
        await this.scheduleNextAlarm();
        return;
      }
      await this.startQuestionActive(room, game);
      return;
    }

    if (task.kind === 'QUESTION_TIMEOUT') {
      if (game.activeQuestion.id !== task.questionId) {
        await this.scheduleNextAlarm();
        return;
      }
      await this.endCurrentQuestion(room, game, 'TIME_EXPIRED');
    }
  }

  private getEligiblePlayers(room: RoomState): Player[] {
    return room.players.filter((player) => player.connected);
  }

  private toPublicQuestion(question: Question): PublicQuestion {
    return {
      id: question.id,
      text: question.text,
      options: question.options,
      timeLimitSeconds: question.timeLimitSeconds,
      basePoints: question.basePoints,
    };
  }

  private closeReplacedSockets(
    currentWs: WebSocket,
    predicate: (attachment: SocketAttachment) => boolean
  ): void {
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === currentWs) continue;
      const att = this.getAttachment(socket);
      if (att && predicate(att)) {
        socket.serializeAttachment(null);
        if (
          socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING
        ) {
          socket.close(4002, 'Replaced by new connection');
        }
      }
    }
  }

  private getAttachment(ws: WebSocket): SocketAttachment | null {
    const raw = ws.deserializeAttachment() as SocketAttachment | null;
    if (!raw || typeof raw !== 'object' || !('role' in raw)) {
      return null;
    }
    return raw;
  }

  private getPlayerSessions(): Record<string, PlayerSessionRecord> {
    return (
      this.ctx.storage.kv.get<Record<string, PlayerSessionRecord>>(
        'playerSessions'
      ) ?? {}
    );
  }

  private savePlayerSessions(
    sessions: Record<string, PlayerSessionRecord>
  ): void {
    this.ctx.storage.kv.put('playerSessions', sessions);
  }

  private getAlarmTasks(): Record<string, AlarmTask> {
    return (
      this.ctx.storage.kv.get<Record<string, AlarmTask>>('alarmTasks') ?? {}
    );
  }

  private saveAlarmTasks(tasks: Record<string, AlarmTask>): void {
    this.ctx.storage.kv.put('alarmTasks', tasks);
  }

  private async upsertAlarmTask(key: string, task: AlarmTask): Promise<void> {
    const tasks = this.getAlarmTasks();
    tasks[key] = task;
    this.saveAlarmTasks(tasks);
    await this.scheduleNextAlarm(tasks);
  }

  private async removeAlarmTask(key: string): Promise<void> {
    const tasks = this.getAlarmTasks();
    if (!(key in tasks)) return;
    delete tasks[key];
    this.saveAlarmTasks(tasks);
    await this.scheduleNextAlarm(tasks);
  }

  private async scheduleNextAlarm(
    tasks: Record<string, AlarmTask> = this.getAlarmTasks()
  ): Promise<void> {
    const timestamps = Object.values(tasks).map((task) => task.runAt);
    if (timestamps.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const nextRunAt = Math.min(...timestamps);
    await this.ctx.storage.setAlarm(nextRunAt);
  }

  private generateSessionToken(): string {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  private async hashToken(token: string): Promise<string> {
    const data = new TextEncoder().encode(token);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');
  }

  private constantTimeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  private persistRoom(room: RoomState): number {
    const revision = (room.revision ?? 0) + 1;
    room.revision = revision;
    this.ctx.storage.kv.put('room', room);
    return revision;
  }

  private saveAndBroadcastFullRoom(room: RoomState): void {
    this.persistRoom(room);
    this.broadcast({
      type: 'ROOM_STATE',
      room,
    });
  }

  private sendEvent(ws: WebSocket, event: ServerEvent): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }

  private sendAnswerRejected(
    ws: WebSocket,
    code: GameErrorCode,
    message: string
  ): void {
    this.sendEvent(ws, {
      type: 'ANSWER_REJECTED',
      code,
      message,
    });
  }

  private sendError(
    ws: WebSocket,
    message: string,
    code?: GameErrorCode
  ): void {
    this.sendEvent(ws, {
      type: 'ERROR',
      message,
      ...(code ? { code } : {}),
    });
  }

  private sendToHosts(event: ServerEvent): void {
    const message = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets()) {
      if (
        socket.readyState === WebSocket.OPEN &&
        this.getAttachment(socket)?.role === 'HOST'
      ) {
        socket.send(message);
      }
    }
  }

  private broadcast(event: ServerEvent): void {
    const message = JSON.stringify(event);

    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(message);
      }
    }
  }

  private broadcastExcept(excluded: WebSocket, event: ServerEvent): void {
    const message = JSON.stringify(event);

    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== excluded && socket.readyState === WebSocket.OPEN) {
        socket.send(message);
      }
    }
  }

  private checkRateLimit(
    ws: WebSocket,
    bucket: string,
    rule: RateLimitRule
  ): boolean {
    let state = this.rateStates.get(ws);
    if (!state) {
      state = { buckets: new Map(), invalidCount: 0 };
      this.rateStates.set(ws, state);
    }

    const now = Date.now();
    const cutoff = now - rule.windowMs;
    const prev = state.buckets.get(bucket) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= rule.limit) {
      state.buckets.set(bucket, active);
      return false;
    }

    active.push(now);
    state.buckets.set(bucket, active);
    return true;
  }

  private recordInvalidMessage(ws: WebSocket): boolean {
    let state = this.rateStates.get(ws);
    if (!state) {
      state = { buckets: new Map(), invalidCount: 0 };
      this.rateStates.set(ws, state);
    }
    state.invalidCount += 1;
    if (state.invalidCount >= MAX_INVALID_MESSAGES_PER_SOCKET) {
      this.sendError(ws, 'Too many invalid messages', 'RATE_LIMITED');
      try {
        ws.close(4008, 'Too many invalid messages');
      } catch {
        // Already closed
      }
      return true;
    }
    return false;
  }

  private isValidProtocolId(value: unknown): value is string {
    return (
      typeof value === 'string' &&
      value.length > 0 &&
      value.length <= MAX_PROTOCOL_ID_LENGTH
    );
  }

  private utf8ByteLength(str: string): number {
    if (str.length * 3 <= MAX_WS_MESSAGE_BYTES) {
      return str.length;
    }
    return new TextEncoder().encode(str).byteLength;
  }

  override async fetch(request: Request): Promise<Response> {
    const runtimeEnv = (this.env ?? {}) as {
      ENVIRONMENT?: string;
      ALLOWED_HOSTS?: string;
    };
    const url = new URL(request.url);
    const isDev = runtimeEnv.ENVIRONMENT !== 'production';
    const origin = request.headers.get('Origin');
    if (
      !isAllowedWebSocketOrigin(origin, url, {
        isDev,
        envAllowedHosts: runtimeEnv.ALLOWED_HOSTS,
      })
    ) {
      return new Response('Forbidden origin', { status: 403 });
    }

    const room = this.getState();

    if (!room) {
      return Response.json(
        { error: 'Room not found' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', {
        status: 426,
      });
    }

    const activeSockets = this.ctx
      .getWebSockets()
      .filter(
        (s) =>
          s.readyState === WebSocket.OPEN ||
          s.readyState === WebSocket.CONNECTING
      );
    if (activeSockets.length >= MAX_SOCKETS_PER_ROOM) {
      return new Response('Room connection limit reached', { status: 503 });
    }

    const unauthenticatedCount = activeSockets.filter(
      (s) => !this.getAttachment(s)
    ).length;
    if (unauthenticatedCount >= MAX_UNAUTHENTICATED_SOCKETS_PER_ROOM) {
      return new Response('Too many pending connections', { status: 429 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);

    server.send(
      JSON.stringify({
        type: 'ROOM_STATE',
        room,
      } satisfies ServerEvent)
    );

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    if (!this.checkRateLimit(ws, 'global', WS_RATE_LIMITS.globalBurst)) {
      return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
    }

    if (typeof message !== 'string') {
      if (!this.recordInvalidMessage(ws)) {
        this.sendError(ws, 'Invalid message format', 'INVALID_INPUT');
      }
      return;
    }

    if (this.utf8ByteLength(message) > MAX_WS_MESSAGE_BYTES) {
      if (!this.recordInvalidMessage(ws)) {
        this.sendError(ws, 'Message too large', 'INVALID_INPUT');
      }
      return;
    }

    let event: unknown;

    try {
      event = JSON.parse(message);
    } catch {
      if (!this.recordInvalidMessage(ws)) {
        this.sendError(ws, 'Invalid JSON', 'INVALID_INPUT');
      }
      return;
    }

    if (
      !event ||
      typeof event !== 'object' ||
      Array.isArray(event) ||
      !('type' in event) ||
      typeof (event as { type: unknown }).type !== 'string'
    ) {
      if (!this.recordInvalidMessage(ws)) {
        this.sendError(ws, 'Invalid event', 'INVALID_INPUT');
      }
      return;
    }

    const payload = event as Record<string, unknown>;
    switch (payload['type']) {
      case 'TIME_SYNC':
        if (!this.checkRateLimit(ws, 'timeSync', WS_RATE_LIMITS.timeSync)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        if (
          typeof payload['clientTime'] !== 'number' ||
          !Number.isFinite(payload['clientTime'])
        ) {
          if (!this.recordInvalidMessage(ws)) {
            this.sendError(ws, 'Invalid event', 'INVALID_INPUT');
          }
          return;
        }
        this.sendEvent(ws, {
          type: 'TIME_SYNC',
          clientTime: payload['clientTime'],
          serverTime: Date.now(),
        });
        break;

      case 'REQUEST_ROOM_STATE': {
        if (!this.checkRateLimit(ws, 'resync', WS_RATE_LIMITS.resync)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        const room = this.getState();
        if (!room) {
          return this.sendError(ws, 'Room not found', 'ROOM_NOT_FOUND');
        }
        this.sendEvent(ws, { type: 'ROOM_STATE', room });
        break;
      }

      case 'UPDATE_AVATAR': {
        if (!this.checkRateLimit(ws, 'updateAvatar', WS_RATE_LIMITS.updateAvatar)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        const session = this.getAttachment(ws);
        if (session?.role !== 'PLAYER') {
          return this.sendError(
            ws,
            'Solo puedes editar tu avatar.',
            'UNAUTHORIZED_ACTION'
          );
        }
        const room = this.getState();
        if (!room || room.status !== 'WAITING') {
          return this.sendError(
            ws,
            'La partida ya comenzó.',
            'INVALID_GAME_PHASE'
          );
        }
        if (!isAvatar(payload['avatar'])) {
          if (!this.recordInvalidMessage(ws)) {
            this.sendError(ws, 'Avatar no válido.', 'INVALID_INPUT');
          }
          return;
        }
        const player = room.players.find(
          (p) => p.id === session.playerId && p.connected
        );
        if (!player) {
          return this.sendError(ws, 'Jugador no disponible.', 'INVALID_INPUT');
        }
        const { character, accessory } = payload['avatar'];
        if (
          player.avatar?.character === character &&
          player.avatar?.accessory === accessory
        ) {
          return;
        }
        player.avatar = { character, accessory };
        const revision = this.persistRoom(room);
        this.broadcast({
          type: 'ROOM_PLAYER_AVATAR_UPDATED',
          revision,
          playerId: player.id,
          avatar: player.avatar,
        });
        break;
      }

      case 'JOIN_ROOM':
        if (!this.checkRateLimit(ws, 'auth', WS_RATE_LIMITS.auth)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        await this.joinRoom(ws, payload['nickname']);
        break;

      case 'RESUME_SESSION':
        if (!this.checkRateLimit(ws, 'auth', WS_RATE_LIMITS.auth)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        if (
          !this.isValidProtocolId(payload['playerId']) ||
          !this.isValidProtocolId(payload['sessionToken'])
        ) {
          this.recordInvalidMessage(ws);
          return this.sendEvent(ws, { type: 'SESSION_EXPIRED' });
        }
        await this.resumeSession(
          ws,
          payload['playerId'],
          payload['sessionToken']
        );
        break;

      case 'LEAVE_ROOM':
        await this.leaveRoom(ws);
        break;

      case 'AUTH_HOST':
        if (!this.checkRateLimit(ws, 'auth', WS_RATE_LIMITS.auth)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        if (!this.isValidProtocolId(payload['token'])) {
          if (!this.recordInvalidMessage(ws)) {
            this.sendError(ws, 'Invalid token', 'UNAUTHORIZED_ACTION');
          }
          return;
        }
        await this.authenticateHost(ws, payload['token']);
        break;

      case 'START_GAME':
        if (!this.checkRateLimit(ws, 'hostAdmin', WS_RATE_LIMITS.hostAdmin)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        await this.startGame(ws);
        break;

      case 'PLAY_AGAIN':
        if (!this.checkRateLimit(ws, 'hostAdmin', WS_RATE_LIMITS.hostAdmin)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        await this.playAgain(ws);
        break;

      case 'RETURN_TO_LOBBY':
        if (!this.checkRateLimit(ws, 'hostAdmin', WS_RATE_LIMITS.hostAdmin)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        await this.returnToLobby(ws);
        break;

      case 'SUBMIT_ANSWER':
        if (!this.checkRateLimit(ws, 'submitAnswer', WS_RATE_LIMITS.submitAnswer)) {
          return this.sendAnswerRejected(ws, 'RATE_LIMITED', 'Too many requests');
        }
        if (
          !this.isValidProtocolId(payload['questionId']) ||
          !this.isValidProtocolId(payload['optionId'])
        ) {
          if (!this.recordInvalidMessage(ws)) {
            this.sendAnswerRejected(ws, 'INVALID_QUESTION', 'Invalid question');
          }
          return;
        }
        await this.submitAnswer(ws, payload['questionId'], payload['optionId']);
        break;

      case 'END_QUESTION':
        if (!this.checkRateLimit(ws, 'hostAdmin', WS_RATE_LIMITS.hostAdmin)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        await this.endQuestionByHost(ws);
        break;

      case 'NEXT_QUESTION':
        if (!this.checkRateLimit(ws, 'hostAdmin', WS_RATE_LIMITS.hostAdmin)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        await this.nextQuestion(ws);
        break;

      case 'KICK_PLAYER':
        if (!this.checkRateLimit(ws, 'hostAdmin', WS_RATE_LIMITS.hostAdmin)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        if (!this.isValidProtocolId(payload['playerId'])) {
          if (!this.recordInvalidMessage(ws)) {
            this.sendError(ws, 'Invalid player ID', 'INVALID_INPUT');
          }
          return;
        }
        await this.kickPlayer(ws, payload['playerId']);
        break;

      case 'CLOSE_ROOM':
        if (!this.checkRateLimit(ws, 'hostAdmin', WS_RATE_LIMITS.hostAdmin)) {
          return this.sendError(ws, 'Too many requests', 'RATE_LIMITED');
        }
        if (!this.isHost(ws)) {
          return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
        }
        await this.closeRoom('HOST_CLOSED');
        break;

      default:
        if (!this.recordInvalidMessage(ws)) {
          this.sendError(ws, 'Unknown event', 'INVALID_INPUT');
        }
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string
  ): Promise<void> {
    await this.handleDisconnect(ws);

    if (code !== 1006 && code !== 1005) {
      try {
        ws.close(code, reason);
      } catch {
        // Socket already closed
      }
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleDisconnect(ws);
  }
}
