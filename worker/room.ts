import { isAvatar } from '../shared/types/avatar';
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
import {
  calculateAnswerPoints,
  calculateStreakBonus,
  computeLeaderboard,
  createDefaultPlayerStats,
  resolveComebackBadge,
} from '../shared/utils/scoring';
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

const HOST_DISCONNECT_TASK_KEY = 'host:disconnect';
const FINISHED_ROOM_TASK_KEY = 'room:finished';
const GAME_PHASE_TASK_KEY = 'game:phase';

export class Room extends DurableObject {
  private isClosing = false;
  private isEndingQuestion = false;
  private readonly quizRepository: QuizRepository = new StaticQuizRepository();

  async create(pin: string, hostToken: string): Promise<boolean> {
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
    };

    this.ctx.storage.kv.put('room', room);
    this.ctx.storage.kv.put('roomMeta', {
      instanceId,
      finishedAt: null,
    } satisfies RoomMeta);
    this.ctx.storage.kv.put('hostToken', hostToken);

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

  private async joinRoom(ws: WebSocket, nickname: string): Promise<void> {
    if (this.isHost(ws)) {
      return this.sendError(ws, 'Host cannot join as player', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();

    if (!room) {
      return this.sendError(ws, 'Room not found');
    }

    if (room.status !== 'WAITING') {
      return this.sendError(ws, 'Game already started', 'GAME_ALREADY_STARTED');
    }

    const existingAttachment = this.getAttachment(ws);
    if (existingAttachment?.role === 'PLAYER') {
      return this.sendError(ws, 'Already joined');
    }

    nickname = nickname.trim().normalize('NFC');

    if (nickname.length < 2 || nickname.length > 20) {
      return this.sendError(
        ws,
        'Nickname must contain between 2 and 20 characters'
      );
    }

    if (room.players.length >= room.maxPlayers) {
      return this.sendError(ws, 'Room is full');
    }

    const nicknameExists = room.players.some(
      (player) => player.nickname.toLowerCase() === nickname.toLowerCase()
    );

    if (nicknameExists) {
      return this.sendError(ws, 'Nickname already taken');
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

    ws.send(
      JSON.stringify({
        type: 'PLAYER_JOINED',
        playerId: player.id,
        sessionToken,
      } satisfies ServerEvent)
    );

    this.saveRoom(room);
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

    record.expiresAt = null;
    sessions[playerId] = record;
    this.savePlayerSessions(sessions);
    await this.removeAlarmTask(`player:${playerId}`);

    player.connected = true;

    const attachment: SocketAttachment = {
      role: 'PLAYER',
      playerId,
      connectionId: crypto.randomUUID(),
    };
    ws.serializeAttachment(attachment);

    this.sendEvent(ws, { type: 'SESSION_RESTORED', playerId });
    this.saveRoom(room);
    this.syncSocketWithGameState(ws, room, 'PLAYER', playerId);
  }

  private async authenticateHost(ws: WebSocket, token: string): Promise<void> {
    const session = this.getAttachment(ws);
    if (session?.role === 'PLAYER') {
      return this.sendError(ws, 'Already registered as player', 'UNAUTHORIZED_ACTION');
    }

    const room = this.getState();
    if (!room) {
      return this.sendError(ws, 'Room not found');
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

    room.hostConnected = true;
    await this.removeAlarmTask(HOST_DISCONNECT_TASK_KEY);

    if (room.status !== 'FINISHED') {
      room.expiresAt = null;
    }

    this.sendEvent(ws, { type: 'HOST_AUTHENTICATED' });
    this.saveRoom(room);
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

    const eligibleCount = this.getEligiblePlayers(room).length;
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
      return this.sendError(ws, 'Room not found');
    }
    if (room.status !== 'WAITING') {
      return this.sendError(ws, 'Game already started', 'GAME_ALREADY_STARTED');
    }

    const eligible = this.getEligiblePlayers(room);
    if (eligible.length === 0) {
      return this.sendError(ws, 'No players in room', 'NO_PLAYERS');
    }

    const quiz = await this.quizRepository.getDefaultQuiz();
    const firstQuestion = quiz.questions[0];
    if (!firstQuestion) {
      return this.sendError(ws, 'Quiz has no questions');
    }

    const now = Date.now();
    const endsAt = now + GAME_COUNTDOWN_MS;
    const gameInstanceId = crypto.randomUUID();

    room.players = room.players.map((player) => ({
      ...player,
      ...createDefaultPlayerStats(),
    }));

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
      answers: {},
      results: [],
      lastPlayerResults: {},
    };

    room.status = 'PLAYING';
    this.saveGameState(game);
    this.saveRoom(room);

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

    const meta = this.getOrCreateMeta();
    await this.upsertAlarmTask(GAME_PHASE_TASK_KEY, {
      kind: 'GAME_COUNTDOWN_END',
      instanceId: meta.instanceId,
      gameInstanceId,
      expectedPhase: 'GAME_COUNTDOWN',
      runAt: endsAt,
    });
  }

  private async startQuestionPreview(
    room: RoomState,
    game: ServerGameState
  ): Promise<void> {
    const now = Date.now();
    const endsAt = now + QUESTION_PREVIEW_MS;

    game.phase = 'QUESTION_PREVIEW';
    game.phaseStartedAt = now;
    game.phaseEndsAt = endsAt;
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

    game.phase = 'QUESTION_ACTIVE';
    game.phaseStartedAt = now;
    game.phaseEndsAt = endsAt;
    game.questionStartedAt = now;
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
      eligibleCount: this.getEligiblePlayers(room).length,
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
    if (!game || game.phase !== 'QUESTION_ACTIVE') {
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
    this.saveGameState(game);

    this.sendEvent(ws, {
      type: 'ANSWER_ACCEPTED',
      questionId,
      optionId,
      responseTimeMs,
      serverTime: serverNow,
    });

    const eligible = this.getEligiblePlayers(room);
    const answeredCount = Object.keys(game.answers).length;
    this.sendToHosts({
      type: 'ANSWER_PROGRESS',
      questionId,
      answeredCount,
      eligibleCount: eligible.length,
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
    if (game.phase !== 'QUESTION_ACTIVE') return;
    const eligible = this.getEligiblePlayers(room);
    if (
      eligible.length > 0 &&
      eligible.every((player) => player.id in game.answers)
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
      this.saveRoom(room);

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

    const quiz =
      (await this.quizRepository.getQuizById(game.quizId)) ??
      (await this.quizRepository.getDefaultQuiz());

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

    this.saveRoom(room);
    return expiresAt;
  }

  private async kickPlayer(ws: WebSocket, playerId: string): Promise<void> {
    if (!this.isHost(ws)) {
      return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
    }
    const room = this.getState();
    if (!room) return this.sendError(ws, 'Room not found');
    if (room.status !== 'WAITING') {
      return this.sendError(ws, 'Game already started', 'GAME_ALREADY_STARTED');
    }
    const player = room.players.find((candidate) => candidate.id === playerId);
    if (!player) return this.sendError(ws, 'Player not found');

    const sessions = this.getPlayerSessions();
    delete sessions[playerId];
    this.savePlayerSessions(sessions);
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
    this.saveRoom(room);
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
    delete sessions[session.playerId];
    this.savePlayerSessions(sessions);
    await this.removeAlarmTask(`player:${session.playerId}`);

    const room = this.getState();
    if (!room) return;

    if (room.status === 'WAITING') {
      room.players = room.players.filter(
        (player) => player.id !== session.playerId
      );
    } else {
      const player = room.players.find(
        (candidate) => candidate.id === session.playerId
      );
      if (player) {
        player.connected = false;
      }
    }

    this.saveRoom(room);

    const game = this.getGameState();
    if (room.status === 'PLAYING' && game) {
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

    player.connected = false;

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

    this.saveRoom(room);

    const game = this.getGameState();
    if (room.status === 'PLAYING' && game) {
      await this.checkAutoEndQuestion(room, game);
    }
  }

  private async markHostDisconnected(): Promise<void> {
    const room = this.getState();
    if (!room) return;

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

    this.saveRoom(room);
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
          }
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
      this.saveRoom(room);
    }

    if (pendingGameTransition) {
      await this.executeGameAlarmTask(room, pendingGameTransition);
    } else {
      await this.scheduleNextAlarm(tasks);
    }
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

  private saveRoom(room: RoomState): void {
    this.ctx.storage.kv.put('room', room);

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

  override async fetch(request: Request): Promise<Response> {
    const room = this.getState();

    if (!room) {
      return Response.json(
        { error: 'Room not found' },
        { status: 404 }
      );
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', {
        status: 426,
      });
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
    if (typeof message !== 'string') return;

    let event: unknown;

    try {
      event = JSON.parse(message);
    } catch {
      return this.sendError(ws, 'Invalid JSON');
    }

    if (!event || typeof event !== 'object' || !('type' in event)) {
      return this.sendError(ws, 'Invalid event');
    }

    switch (event.type) {
      case 'TIME_SYNC':
        if (!('clientTime' in event) || typeof event.clientTime !== 'number') {
          return;
        }
        this.sendEvent(ws, {
          type: 'TIME_SYNC',
          clientTime: event.clientTime,
          serverTime: Date.now(),
        });
        break;

      case 'UPDATE_AVATAR': {
        const session = this.getAttachment(ws);
        if (session?.role !== 'PLAYER') {
          return this.sendError(ws, 'Solo puedes editar tu avatar.', 'UNAUTHORIZED_ACTION');
        }
        const room = this.getState();
        if (!room || room.status !== 'WAITING') {
          return this.sendError(ws, 'La partida ya comenzó.', 'INVALID_GAME_PHASE');
        }
        if (!('avatar' in event) || !isAvatar(event.avatar)) {
          return this.sendError(ws, 'Avatar no válido.');
        }
        const player = room.players.find(p => p.id === session.playerId && p.connected);
        if (!player) return this.sendError(ws, 'Jugador no disponible.');
        const { character, accessory } = event.avatar;
        player.avatar = { character, accessory };
        this.saveRoom(room);
        break;
      }
      case 'JOIN_ROOM':
        if (
          !('nickname' in event) ||
          typeof event.nickname !== 'string'
        ) {
          return this.sendError(ws, 'Invalid nickname');
        }
        await this.joinRoom(ws, event.nickname);
        break;

      case 'RESUME_SESSION':
        if (
          !('playerId' in event) ||
          typeof event.playerId !== 'string' ||
          !('sessionToken' in event) ||
          typeof event.sessionToken !== 'string'
        ) {
          return this.sendEvent(ws, { type: 'SESSION_EXPIRED' });
        }
        await this.resumeSession(ws, event.playerId, event.sessionToken);
        break;

      case 'LEAVE_ROOM':
        await this.leaveRoom(ws);
        break;

      case 'AUTH_HOST':
        if (!('token' in event) || typeof event.token !== 'string') {
          return this.sendError(ws, 'Invalid token', 'UNAUTHORIZED_ACTION');
        }
        await this.authenticateHost(ws, event.token);
        break;

      case 'START_GAME':
        await this.startGame(ws);
        break;

      case 'SUBMIT_ANSWER':
        if (
          !('questionId' in event) ||
          typeof event.questionId !== 'string' ||
          !('optionId' in event) ||
          typeof event.optionId !== 'string'
        ) {
          return this.sendAnswerRejected(
            ws,
            'INVALID_QUESTION',
            'Invalid question'
          );
        }
        await this.submitAnswer(ws, event.questionId, event.optionId);
        break;

      case 'END_QUESTION':
        await this.endQuestionByHost(ws);
        break;

      case 'NEXT_QUESTION':
        await this.nextQuestion(ws);
        break;

      case 'KICK_PLAYER':
        if (
          !('playerId' in event) ||
          typeof event.playerId !== 'string'
        ) {
          return this.sendError(ws, 'Invalid player ID');
        }
        await this.kickPlayer(ws, event.playerId);
        break;

      case 'CLOSE_ROOM':
        if (!this.isHost(ws)) {
          return this.sendError(ws, 'Unauthorized', 'UNAUTHORIZED_ACTION');
        }
        await this.closeRoom('HOST_CLOSED');
        break;

      default:
        this.sendError(ws, 'Unknown event');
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

