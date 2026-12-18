import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  OnDestroy,
  PLATFORM_ID,
  Service,
  computed,
  inject,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PLAYER_RECONNECT_TIMEOUT_MS } from '../../../../shared/constants/room';
import { isAvatar, type Avatar } from '../../../../shared/types/avatar';
import type {
  ClientEvent,
  GameErrorCode,
  RoomClosedReason,
  ServerEvent,
} from '../../../../shared/types/events';
import type { Player } from '../../../../shared/types/player';
import type {
  GamePhase,
  PlayerQuestionResult,
  PublicQuestion,
  QuestionResult,
} from '../../../../shared/types/quiz';
import type { RoomState } from '../../../../shared/types/room';
import { validateAndNormalizeNickname } from '../../../../shared/utils/nickname';
import { GameTimerService } from './game-timer.service';
import {
  SessionStorageService,
  type StoredSession,
} from './session-storage.service';

export type ConnectionStatus =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'FAILED';

export type UserRole = 'HOST' | 'PLAYER' | null;

interface CreateRoomResponse {
  pin: string;
  hostToken: string;
}

const PIN_PATTERN = /^\d{6}$/;
const RECONNECT_WINDOW_MS = PLAYER_RECONNECT_TIMEOUT_MS;
const MAX_BACKOFF_MS = 15_000;
const SESSION_RESTORED_DURATION_MS = 4_000;

const ROOM_CLOSED_MESSAGES: Record<RoomClosedReason, string> = {
  HOST_CLOSED: 'El anfitrión cerró la sala.',
  HOST_TIMEOUT: 'La sala expiró porque el anfitrión no regresó a tiempo.',
  FINISHED_TIMEOUT: 'La sala finalizó y se cerró automáticamente.',
};

const ERROR_CODE_MESSAGES: Partial<Record<GameErrorCode, string>> = {
  GAME_ALREADY_STARTED: 'La partida ya comenzó.',
  GAME_NOT_STARTED: 'La partida aún no ha comenzado.',
  NO_PLAYERS: 'Necesitas al menos un jugador para iniciar la partida.',
  QUESTION_NOT_ACTIVE: 'La pregunta ya no está activa.',
  QUESTION_EXPIRED: 'Se acabó el tiempo para responder.',
  INVALID_QUESTION: 'La pregunta no coincide con la actual.',
  INVALID_OPTION: 'La opción seleccionada no es válida.',
  ALREADY_ANSWERED: 'Ya enviaste tu respuesta para esta pregunta.',
  UNAUTHORIZED_ACTION: 'No tienes permisos para realizar esta acción.',
  INVALID_GAME_PHASE: 'No es posible avanzar en esta fase.',
  RATE_LIMITED: 'Demasiadas solicitudes seguidas. Espera un momento.',
  ROOM_FULL: 'La sala está llena (máximo 30 participantes).',
  NICKNAME_TAKEN: 'Ese apodo ya está en uso en esta sala.',
  ROOM_NOT_FOUND: 'La sala ya no existe o expiró.',
  QUIZ_EMPTY: 'El cuestionario no tiene preguntas disponibles.',
};

const SERVER_ERROR_MESSAGES: Record<string, string> = {
  'Room not found': 'No se encontró ninguna sala con ese PIN.',
  'Game already started': 'La partida ya comenzó.',
  'Room is full': 'La sala está llena (máximo 30 participantes).',
  'Nickname already taken': 'Ese apodo ya está en uso en esta sala.',
  'Nickname must contain between 2 and 20 characters':
    'Tu apodo debe tener entre 2 y 20 caracteres.',
  'Nickname contains disallowed characters':
    'Tu apodo contiene caracteres no permitidos.',
  'Host cannot join as player': 'El anfitrión no puede unirse como jugador.',
  'Already joined': 'Ya te uniste a esta sala.',
  'Already registered as player': 'Ya estás registrado como jugador.',
  'Invalid host token': 'No se pudo autenticar al anfitrión.',
  Unauthorized: 'No tienes permisos para realizar esta acción.',
  'No players in room':
    'Necesitas al menos un jugador para iniciar la partida.',
  'Player not found': 'No se encontró al jugador en la sala.',
  'Invalid JSON': 'Se envió una solicitud con formato inválido.',
  'Invalid event': 'Se envió un evento no válido.',
  'Invalid message format': 'Formato de mensaje no válido.',
  'Message too large': 'El mensaje enviado supera el tamaño permitido.',
  'Too many requests': 'Demasiadas solicitudes seguidas. Espera un momento.',
  'Too many invalid messages':
    'Conexión cerrada por múltiples mensajes inválidos.',
  'Unknown event': 'Evento desconocido.',
  'Invalid nickname': 'El apodo no es válido.',
  'Invalid token': 'El token de anfitrión no es válido.',
  'Invalid player ID': 'El identificador del jugador no es válido.',
  'Question is not active': 'La pregunta ya no está activa.',
  'Time expired': 'Se acabó el tiempo para responder.',
  'Invalid question': 'La pregunta no coincide con la actual.',
  'Invalid option': 'La opción seleccionada no es válida.',
  'Already answered': 'Ya enviaste tu respuesta para esta pregunta.',
  'Game not started': 'La partida aún no ha comenzado.',
  'Invalid game phase': 'No es posible avanzar en esta fase.',
  'Quiz has no questions': 'El cuestionario no tiene preguntas disponibles.',
};

/**
 * Centralized service managing room HTTP requests, WebSocket lifecycle,
 * automatic reconnection with exponential backoff, and reactive session state.
 */
@Service()
export class RoomService implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly sessionStorage = inject(SessionStorageService);
  private readonly gameTimer = inject(GameTimerService);
  private readonly router = inject(Router, { optional: true });
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly _room = signal<RoomState | null>(null);
  private readonly _pin = signal<string | null>(null);
  private readonly _connectionStatus =
    signal<ConnectionStatus>('DISCONNECTED');
  private readonly _role = signal<UserRole>(null);
  private readonly _playerId = signal<string | null>(null);
  private readonly _isHostAuthenticated = signal(false);
  private readonly _sessionRestored = signal(false);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);

  private readonly _quizTitle = signal<string | null>(null);
  private readonly _gamePhase = signal<GamePhase | null>(null);
  private readonly _questionIndex = signal(0);
  private readonly _totalQuestions = signal(0);
  private readonly _previewQuestionText = signal<string | null>(null);
  private readonly _currentQuestion = signal<PublicQuestion | null>(null);
  private readonly _answeredCount = signal(0);
  private readonly _eligibleCount = signal(0);
  private readonly _selectedOptionId = signal<string | null>(null);
  private readonly _answerSubmitting = signal(false);
  private readonly _answerAccepted = signal(false);
  private readonly _questionResult = signal<QuestionResult | null>(null);
  private readonly _playerResult = signal<PlayerQuestionResult | null>(null);
  private readonly _completedQuestions = signal(0);

  readonly room = this._room.asReadonly();
  readonly players = computed<readonly Player[]>(
    () => this._room()?.players ?? []
  );
  readonly playerCount = computed(() => this.players().length);
  readonly pin = computed(() => this._room()?.pin ?? this._pin());
  readonly connectionStatus = this._connectionStatus.asReadonly();
  readonly role = this._role.asReadonly();
  readonly currentPlayerId = this._playerId.asReadonly();
  readonly currentPlayer = computed<Player | null>(() => {
    const id = this._playerId();
    if (!id) return null;
    return this.players().find((player) => player.id === id) ?? null;
  });
  readonly isHostAuthenticated = this._isHostAuthenticated.asReadonly();
  readonly isHost = computed(
    () => this._role() === 'HOST' && this._isHostAuthenticated()
  );
  readonly hostConnected = computed(
    () => this._room()?.hostConnected ?? false
  );
  readonly roomExpiresAt = computed(() => this._room()?.expiresAt ?? null);
  readonly sessionRestored = this._sessionRestored.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  readonly quizTitle = this._quizTitle.asReadonly();
  readonly gamePhase = this._gamePhase.asReadonly();
  readonly questionIndex = this._questionIndex.asReadonly();
  readonly totalQuestions = this._totalQuestions.asReadonly();
  readonly previewQuestionText = this._previewQuestionText.asReadonly();
  readonly currentQuestion = this._currentQuestion.asReadonly();
  readonly answeredCount = this._answeredCount.asReadonly();
  readonly eligibleCount = this._eligibleCount.asReadonly();
  readonly selectedOptionId = this._selectedOptionId.asReadonly();
  readonly answerSubmitting = this._answerSubmitting.asReadonly();
  readonly answerAccepted = this._answerAccepted.asReadonly();
  readonly questionResult = this._questionResult.asReadonly();
  readonly playerResult = this._playerResult.asReadonly();
  readonly leaderboard = computed(
    () => this._questionResult()?.leaderboard ?? []
  );
  readonly completedQuestions = this._completedQuestions.asReadonly();
  readonly isLastQuestion = computed(
    () =>
      this._totalQuestions() > 0 &&
      this._questionIndex() + 1 >= this._totalQuestions()
  );

  private socket: WebSocket | null = null;
  private pendingOpenEvent: ClientEvent | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionRestoredTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private reconnectStartedAt: number | null = null;
  private intentionalDisconnect = false;
  private isRestoringSession = false;
  private currentRevision = 0;
  private resyncPending = false;

  constructor() {
    if (this.isBrowser) {
      const stored = this.sessionStorage.load();
      if (stored) {
        this.restoreStoredSession(stored);
      }
    }
  }

  /**
   * Creates a new room on the backend, persists the host session,
   * connects via WebSocket, and authenticates the host.
   */
  async createRoom(): Promise<void> {
    if (!this.isBrowser) return;

    this._loading.set(true);
    this._error.set(null);
    this.dismissSessionRestored();

    try {
      const result = await firstValueFrom(
        this.http.post<CreateRoomResponse>('/api/rooms', {})
      );

      if (
        !result ||
        typeof result.pin !== 'string' ||
        !PIN_PATTERN.test(result.pin) ||
        typeof result.hostToken !== 'string' ||
        !result.hostToken
      ) {
        throw new Error('Respuesta inválida del servidor al crear la sala.');
      }

      this.disconnect(true);
      this.intentionalDisconnect = false;
      this.isRestoringSession = false;
      this._role.set('HOST');
      this._pin.set(result.pin);
      this.sessionStorage.save({
        pin: result.pin,
        role: 'HOST',
        hostToken: result.hostToken,
        savedAt: Date.now(),
      });
      this.pendingOpenEvent = { type: 'AUTH_HOST', token: result.hostToken };
      this.connect(result.pin);
    } catch (error: unknown) {
      this._error.set(
        this.mapHttpError('create', error, 'No se pudo crear la sala. Inténtalo de nuevo.')
      );
    } finally {
      this._loading.set(false);
    }
  }

  /**
   * Validates the room via HTTP GET, opens a WebSocket connection,
   * and registers the user as a new player.
   */
  async joinRoom(pin: string, nickname: string): Promise<void> {
    if (!this.isBrowser) return;

    const normalizedPin = pin.trim();
    if (!PIN_PATTERN.test(normalizedPin)) {
      this._error.set('Escribe un PIN de seis dígitos.');
      return;
    }

    const nickCheck = validateAndNormalizeNickname(nickname);
    if (!nickCheck.ok) {
      this._error.set(
        nickCheck.reason === 'CONTROL_CHARS'
          ? 'Tu apodo contiene caracteres no permitidos.'
          : 'Tu nombre debe tener entre 2 y 20 caracteres.'
      );
      return;
    }
    const normalizedNickname = nickCheck.nickname;

    this._loading.set(true);
    this._error.set(null);
    this.dismissSessionRestored();

    try {
      const roomState = await firstValueFrom(
        this.http.get<RoomState>(`/api/rooms/${normalizedPin}`)
      );

      if (roomState.status !== 'WAITING') {
        this._error.set('La partida ya comenzó.');
        return;
      }

      if (roomState.players.length >= roomState.maxPlayers) {
        this._error.set('La sala está llena (máximo 30 participantes).');
        return;
      }

      this.disconnect(true);
      this.intentionalDisconnect = false;
      this.isRestoringSession = false;
      this._role.set('PLAYER');
      this._pin.set(normalizedPin);
      this.pendingOpenEvent = {
        type: 'JOIN_ROOM',
        nickname: normalizedNickname,
      };
      this.connect(normalizedPin);
    } catch (error: unknown) {
      this._error.set(
        this.mapHttpError(
          'join',
          error,
          'No se pudo entrar a la sala. Revisa el PIN e inténtalo otra vez.'
        )
      );
    } finally {
      this._loading.set(false);
    }
  }

  /**
   * Opens a native WebSocket connection to `/api/rooms/:pin/ws`.
   */
  connect(pin: string): void {
    if (!this.isBrowser) return;

    const normalizedPin = pin.trim();
    if (!PIN_PATTERN.test(normalizedPin)) {
      this._error.set('PIN de sala inválido.');
      return;
    }

    this.cleanupSocket(true);
    this.intentionalDisconnect = false;
    this.resyncPending = false;
    this._pin.set(normalizedPin);

    if (this._connectionStatus() !== 'RECONNECTING') {
      this._connectionStatus.set('CONNECTING');
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/rooms/${normalizedPin}/ws`;
    const socket = new WebSocket(wsUrl);
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      this._connectionStatus.set('CONNECTED');
      this.reconnectAttempt = 0;
      this.reconnectStartedAt = null;
      this.send({ type: 'TIME_SYNC', clientTime: Date.now() });

      if (this.pendingOpenEvent) {
        const event = this.pendingOpenEvent;
        this.pendingOpenEvent = null;
        this.send(event);
      }
    };

    socket.onmessage = (messageEvent: MessageEvent<unknown>) => {
      if (this.socket !== socket) return;
      if (typeof messageEvent.data !== 'string') return;

      const parsed = this.parseServerEvent(messageEvent.data);
      if (!parsed) return;

      this.handleServerEvent(parsed);
    };

    socket.onclose = (closeEvent: CloseEvent) => {
      if (this.socket !== socket) return;
      this.cleanupSocket(false);

      if (this.intentionalDisconnect) {
        this._connectionStatus.set('DISCONNECTED');
        return;
      }

      if (closeEvent.code === 4002) {
        this._connectionStatus.set('DISCONNECTED');
        this._room.set(null);
        this._error.set('Tu sesión se abrió en otra conexión.');
        return;
      }

      if (this.sessionStorage.load()) {
        this.scheduleReconnect();
      } else {
        this._connectionStatus.set('DISCONNECTED');
      }
    };

    socket.onerror = () => {
      if (this.socket !== socket) return;
      if (!this.sessionStorage.load()) {
        this._connectionStatus.set('FAILED');
        this._error.set(
          'No se pudo conectar. Revisa el PIN e inténtalo otra vez.'
        );
      }
    };
  }

  /**
   * Authenticates the current WebSocket connection as the room host.
   */
  authenticateHost(token: string): void {
    if (!this.isBrowser || !token) return;

    this._role.set('HOST');

    const event: ClientEvent = { type: 'AUTH_HOST', token };
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.send(event);
    } else {
      this.pendingOpenEvent = event;
    }
  }

  /**
   * Manually retries session recovery after reconnection has failed.
   */
  retryReconnect(): void {
    if (!this.isBrowser) return;

    const stored = this.sessionStorage.load();
    if (!stored) {
      this._error.set('No hay ninguna sesión guardada para recuperar.');
      return;
    }

    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    this.reconnectStartedAt = null;
    this._error.set(null);
    this.restoreStoredSession(stored);
  }

  /**
   * Transitions the room from WAITING to PLAYING (authenticated host only).
   */
  startGame(): void {
    if (!this.isHost()) {
      this._error.set('Solo el anfitrión autenticado puede iniciar la partida.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para iniciar la partida.');
      return;
    }
    this._error.set(null);
    this.send({ type: 'START_GAME' });
  }

  /**
   * Starts a rematch with the same PIN, quiz, players, and avatars (authenticated host only).
   */
  playAgain(): void {
    if (!this.isHost()) {
      this._error.set('Solo el anfitrión autenticado puede reiniciar la partida.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para volver a jugar.');
      return;
    }
    this._error.set(null);
    this.send({ type: 'PLAY_AGAIN' });
  }

  /**
   * Returns a finished room back to the WAITING lobby preserving PIN and participants (host only).
   */
  returnToLobby(): void {
    if (!this.isHost()) {
      this._error.set('Solo el anfitrión autenticado puede volver al lobby.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para volver al lobby.');
      return;
    }
    this._error.set(null);
    this.send({ type: 'RETURN_TO_LOBBY' });
  }

  updateAvatar(avatar: Avatar): void {
    if (
      this._role() !== 'PLAYER' ||
      this.room()?.status !== 'WAITING' ||
      this.connectionStatus() !== 'CONNECTED'
    ) {
      return;
    }
    this._error.set(null);
    this.send({ type: 'UPDATE_AVATAR', avatar });
  }

  /**
   * Removes a player from the room (authenticated host only).
   */
  kickPlayer(playerId: string): void {
    if (!this.isHost()) {
      this._error.set('Solo el anfitrión autenticado puede expulsar jugadores.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para expulsar jugadores.');
      return;
    }
    if (!playerId) return;
    this._error.set(null);
    this.send({ type: 'KICK_PLAYER', playerId });
  }

  /**
   * Submits a player answer for the currently active question.
   */
  submitAnswer(questionId: string, optionId: string): void {
    if (this._role() !== 'PLAYER') {
      this._error.set('Solo los jugadores pueden enviar respuestas.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para responder.');
      return;
    }
    if (this._gamePhase() !== 'QUESTION_ACTIVE' || this.gameTimer.isExpired()) {
      this._error.set('La pregunta ya no está activa.');
      return;
    }
    if (this._answerAccepted() || this._answerSubmitting()) {
      return;
    }

    this._error.set(null);
    this._selectedOptionId.set(optionId);
    this._answerSubmitting.set(true);
    this.send({ type: 'SUBMIT_ANSWER', questionId, optionId });
  }

  /**
   * Ends the currently active question (authenticated host only).
   */
  endQuestion(): void {
    if (!this.isHost()) {
      this._error.set('Solo el anfitrión autenticado puede finalizar la pregunta.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para continuar.');
      return;
    }
    this._error.set(null);
    this.send({ type: 'END_QUESTION' });
  }

  /**
   * Advances to the next question or finishes the game (authenticated host only).
   */
  nextQuestion(): void {
    if (!this.isHost()) {
      this._error.set('Solo el anfitrión autenticado puede avanzar.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para continuar.');
      return;
    }
    this._error.set(null);
    this.send({ type: 'NEXT_QUESTION' });
  }

  /**
   * Closes the room permanently for all participants (authenticated host only).
   */
  closeRoom(): void {
    if (!this.isHost()) {
      this._error.set('Solo el anfitrión autenticado puede cerrar la sala.');
      return;
    }
    if (this._connectionStatus() !== 'CONNECTED') {
      this._error.set('Espera a recuperar la conexión para cerrar la sala.');
      return;
    }
    this._error.set(null);
    this.intentionalDisconnect = true;
    this.send({ type: 'CLOSE_ROOM' });
  }

  /**
   * Voluntarily leaves the current room, clears stored credentials,
   * and disables automatic reconnection.
   */
  leaveRoom(): void {
    this.intentionalDisconnect = true;
    if (
      this.socket?.readyState === WebSocket.OPEN &&
      this._role() === 'PLAYER'
    ) {
      this.send({ type: 'LEAVE_ROOM' });
    }
    this.disconnect(true);
    this._error.set(null);
    this.navigateHome();
  }

  /**
   * Closes any active WebSocket connection and resets session state.
   */
  disconnect(clearStorage = false): void {
    this.intentionalDisconnect = true;
    this.clearReconnectTimer();
    this.cleanupSocket(true);
    this.pendingOpenEvent = null;
    this.reconnectAttempt = 0;
    this.reconnectStartedAt = null;
    this.isRestoringSession = false;
    this.currentRevision = 0;
    this.resyncPending = false;

    if (clearStorage) {
      this.sessionStorage.clear();
    }

    this._room.set(null);
    this._pin.set(null);
    this._role.set(null);
    this._playerId.set(null);
    this._isHostAuthenticated.set(false);
    this.dismissSessionRestored();
    this._connectionStatus.set('DISCONNECTED');
    this.resetGameState();
  }

  private resetGameState(): void {
    this.gameTimer.stop();
    this._quizTitle.set(null);
    this._gamePhase.set(null);
    this._questionIndex.set(0);
    this._totalQuestions.set(0);
    this._previewQuestionText.set(null);
    this._currentQuestion.set(null);
    this._answeredCount.set(0);
    this._eligibleCount.set(0);
    this._selectedOptionId.set(null);
    this._answerSubmitting.set(false);
    this._answerAccepted.set(false);
    this._questionResult.set(null);
    this._playerResult.set(null);
    this._completedQuestions.set(0);
  }

  clearError(): void {
    this._error.set(null);
  }

  dismissSessionRestored(): void {
    this.clearSessionRestoredTimer();
    this._sessionRestored.set(false);
  }

  ngOnDestroy(): void {
    // Preserve sessionStorage across page reloads; only clean up timers and socket
    this.disconnect(false);
  }

  private restoreStoredSession(stored: StoredSession): void {
    this.clearReconnectTimer();
    this.intentionalDisconnect = false;
    this.isRestoringSession = true;
    this._role.set(stored.role);
    this._pin.set(stored.pin);
    this._isHostAuthenticated.set(false);

    if (stored.role === 'HOST') {
      this._playerId.set(null);
      this.pendingOpenEvent = { type: 'AUTH_HOST', token: stored.hostToken };
    } else {
      this._playerId.set(stored.playerId);
      this.pendingOpenEvent = {
        type: 'RESUME_SESSION',
        playerId: stored.playerId,
        sessionToken: stored.sessionToken,
      };
    }

    this.connect(stored.pin);
  }

  private scheduleReconnect(): void {
    const stored = this.sessionStorage.load();
    if (!stored) {
      this._connectionStatus.set('DISCONNECTED');
      return;
    }

    this.reconnectStartedAt ??= Date.now();
    const elapsed = Date.now() - this.reconnectStartedAt;

    if (elapsed >= RECONNECT_WINDOW_MS) {
      this._connectionStatus.set('FAILED');
      this._error.set(
        'Conexión perdida. No se pudo recuperar la sesión automáticamente.'
      );
      return;
    }

    const baseDelay = Math.min(1000 * 2 ** this.reconnectAttempt, MAX_BACKOFF_MS);
    const jitter = Math.floor(Math.random() * 300);
    const delay = baseDelay + jitter;

    if (elapsed + delay > RECONNECT_WINDOW_MS) {
      this._connectionStatus.set('FAILED');
      this._error.set(
        'Conexión perdida. No se pudo recuperar la sesión automáticamente.'
      );
      return;
    }

    this.reconnectAttempt++;
    this._connectionStatus.set('RECONNECTING');
    this.dismissSessionRestored();

    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      const current = this.sessionStorage.load();
      if (current && !this.intentionalDisconnect) {
        this.restoreStoredSession(current);
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private showSessionRestored(): void {
    this.clearSessionRestoredTimer();
    this._sessionRestored.set(true);
    this.sessionRestoredTimer = setTimeout(() => {
      this.sessionRestoredTimer = null;
      this._sessionRestored.set(false);
    }, SESSION_RESTORED_DURATION_MS);
  }

  private clearSessionRestoredTimer(): void {
    if (this.sessionRestoredTimer !== null) {
      clearTimeout(this.sessionRestoredTimer);
      this.sessionRestoredTimer = null;
    }
  }

  private applyIncrementalRoomUpdate(
    revision: number,
    updater: (room: RoomState) => RoomState
  ): void {
    const current = this._room();
    if (!current) {
      this.requestRoomSnapshot();
      return;
    }

    if (this.currentRevision > 0) {
      if (revision <= this.currentRevision) {
        return;
      }
      if (revision !== this.currentRevision + 1) {
        this.requestRoomSnapshot();
        return;
      }
    }

    this.currentRevision = revision;
    this._room.set({
      ...updater(current),
      revision,
    });
  }

  private requestRoomSnapshot(): void {
    if (this.resyncPending) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.resyncPending = true;
      this.send({ type: 'REQUEST_ROOM_STATE' });
    }
  }

  private handleServerEvent(event: ServerEvent): void {
    switch (event.type) {
      case 'ROOM_STATE': {
        const prevStatus = this._room()?.status;
        this.currentRevision = event.room.revision ?? 0;
        this.resyncPending = false;
        this._room.set(event.room);
        this._pin.set(event.room.pin);
        if (
          prevStatus &&
          prevStatus !== 'WAITING' &&
          event.room.status === 'WAITING'
        ) {
          this.resetGameState();
        }
        break;
      }

      case 'ROOM_PLAYER_JOINED':
        this.applyIncrementalRoomUpdate(event.revision, (room) => {
          const exists = room.players.some((p) => p.id === event.player.id);
          return {
            ...room,
            players: exists
              ? room.players.map((p) =>
                  p.id === event.player.id ? event.player : p
                )
              : [...room.players, event.player],
          };
        });
        break;

      case 'ROOM_PLAYER_LEFT':
        this.applyIncrementalRoomUpdate(event.revision, (room) => ({
          ...room,
          players: event.removed
            ? room.players.filter((p) => p.id !== event.playerId)
            : room.players.map((p) =>
                p.id === event.playerId ? { ...p, connected: false } : p
              ),
        }));
        break;

      case 'ROOM_PLAYER_AVATAR_UPDATED':
        this.applyIncrementalRoomUpdate(event.revision, (room) => ({
          ...room,
          players: room.players.map((p) =>
            p.id === event.playerId ? { ...p, avatar: event.avatar } : p
          ),
        }));
        break;

      case 'ROOM_PLAYER_CONNECTION':
        this.applyIncrementalRoomUpdate(event.revision, (room) => ({
          ...room,
          players: room.players.map((p) =>
            p.id === event.playerId ? { ...p, connected: event.connected } : p
          ),
        }));
        break;

      case 'ROOM_HOST_CONNECTION':
        this.applyIncrementalRoomUpdate(event.revision, (room) => ({
          ...room,
          hostConnected: event.hostConnected,
          expiresAt: event.expiresAt,
        }));
        break;

      case 'HOST_AUTHENTICATED': {
        this._isHostAuthenticated.set(true);
        this._error.set(null);
        if (this.isRestoringSession) {
          this.showSessionRestored();
          this.isRestoringSession = false;
        }
        const pin = this._pin();
        if (pin) {
          this.navigateToRoom(pin);
        }
        break;
      }

      case 'PLAYER_JOINED': {
        this._playerId.set(event.playerId);
        const currentPin = this._pin();
        if (currentPin) {
          this.sessionStorage.save({
            pin: currentPin,
            role: 'PLAYER',
            playerId: event.playerId,
            sessionToken: event.sessionToken,
            savedAt: Date.now(),
          });
          this.navigateToRoom(currentPin);
        }
        break;
      }

      case 'SESSION_RESTORED': {
        this._playerId.set(event.playerId);
        this.showSessionRestored();
        this._error.set(null);
        this.isRestoringSession = false;
        const pin = this._pin();
        if (pin) {
          this.navigateToRoom(pin);
        }
        break;
      }

      case 'SESSION_EXPIRED':
        this.disconnect(true);
        this._error.set('Sesión expirada. Vuelve a entrar con el PIN.');
        this.navigateHome();
        break;

      case 'ROOM_CLOSED':
        this.disconnect(true);
        this._error.set(
          ROOM_CLOSED_MESSAGES[event.reason] ?? 'La sala se ha cerrado.'
        );
        this.navigateHome();
        break;

      case 'TIME_SYNC':
        this.gameTimer.recordTimeSync(event.clientTime, event.serverTime);
        break;

      case 'GAME_STARTED':
        this.resetGameState();
        this._quizTitle.set(event.quizTitle);
        this._totalQuestions.set(event.totalQuestions);
        this._error.set(null);
        break;

      case 'GAME_COUNTDOWN_STARTED':
        this._gamePhase.set('GAME_COUNTDOWN');
        this._currentQuestion.set(null);
        this._previewQuestionText.set(null);
        this._questionResult.set(null);
        this._playerResult.set(null);
        this._error.set(null);
        this.gameTimer.startPhase(
          event.phaseStartedAt,
          event.phaseEndsAt,
          event.serverTime
        );
        break;

      case 'QUESTION_PREVIEW_STARTED':
        this._gamePhase.set('QUESTION_PREVIEW');
        this._questionIndex.set(event.questionIndex);
        this._totalQuestions.set(event.totalQuestions);
        this._previewQuestionText.set(event.questionText);
        this._currentQuestion.set(null);
        this._selectedOptionId.set(null);
        this._answerSubmitting.set(false);
        this._answerAccepted.set(false);
        this._questionResult.set(null);
        this._playerResult.set(null);
        this._error.set(null);
        this.gameTimer.startPhase(
          event.phaseStartedAt,
          event.phaseEndsAt,
          event.serverTime
        );
        break;

      case 'QUESTION_STARTED':
        this._gamePhase.set('QUESTION_ACTIVE');
        this._questionIndex.set(event.questionIndex);
        this._totalQuestions.set(event.totalQuestions);
        this._previewQuestionText.set(null);
        this._currentQuestion.set(event.question);
        this._answeredCount.set(0);
        this._eligibleCount.set(event.eligibleCount);
        this._selectedOptionId.set(null);
        this._answerSubmitting.set(false);
        this._answerAccepted.set(false);
        this._questionResult.set(null);
        this._playerResult.set(null);
        this._error.set(null);
        this.gameTimer.startPhase(
          event.phaseStartedAt,
          event.phaseEndsAt,
          event.serverTime
        );
        break;

      case 'ANSWER_ACCEPTED':
        if (this._currentQuestion()?.id === event.questionId) {
          this._selectedOptionId.set(event.optionId);
          this._answerSubmitting.set(false);
          this._answerAccepted.set(true);
          this._error.set(null);
        }
        break;

      case 'ANSWER_REJECTED':
        this._answerSubmitting.set(false);
        this._error.set(this.translateServerError(event.message, event.code));
        break;

      case 'ANSWER_PROGRESS':
        if (this._currentQuestion()?.id === event.questionId) {
          this._answeredCount.set(event.answeredCount);
          this._eligibleCount.set(event.eligibleCount);
        }
        break;

      case 'QUESTION_ENDED':
        this.gameTimer.stop();
        this._gamePhase.set('QUESTION_RESULTS');
        this._answerSubmitting.set(false);
        this._questionResult.set(event.result);
        this._playerResult.set(event.playerResult ?? null);
        break;

      case 'GAME_FINISHED':
        this.gameTimer.stop();
        this._gamePhase.set(null);
        this._totalQuestions.set(event.totalQuestions);
        this._completedQuestions.set(event.completedQuestions);
        break;

      case 'KICKED':
        this.disconnect(true);
        this._error.set('El anfitrión te quitó de la sala.');
        this.navigateHome();
        break;

      case 'ERROR':
        this._error.set(this.translateServerError(event.message, event.code));
        if (
          event.code === 'ROOM_NOT_FOUND' ||
          event.message === 'Room not found'
        ) {
          this.disconnect(true);
          this._error.set('La sala ya no existe o expiró.');
          this.navigateHome();
        } else if (!this._playerId() && this._role() === 'PLAYER') {
          this.disconnect(true);
        }
        break;
    }
  }

  private navigateToRoom(pin: string): void {
    if (!this.isBrowser || !this.router) return;
    const target = `/sala/${pin}`;
    if (this.router.url !== target) {
      void this.router.navigate(['/sala', pin]);
    }
  }

  private navigateHome(): void {
    if (!this.isBrowser || !this.router) return;
    if (this.router.url.startsWith('/sala/')) {
      void this.router.navigate(['/']);
    }
  }

  private send(event: ClientEvent): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(event));
    }
  }

  private cleanupSocket(closeSocket: boolean): void {
    const socket = this.socket;
    if (!socket) return;

    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    this.socket = null;

    if (
      closeSocket &&
      (socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING)
    ) {
      socket.close(1000, 'Client disconnect');
    }
  }

  private parseServerEvent(raw: string): ServerEvent | null {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }

    if (!data || typeof data !== 'object' || !('type' in data)) {
      return null;
    }

    const candidate = data as Record<string, unknown>;
    switch (candidate['type']) {
      case 'ROOM_STATE':
        if (this.isValidRoomState(candidate['room'])) {
          return { type: 'ROOM_STATE', room: candidate['room'] };
        }
        return null;

      case 'ROOM_PLAYER_JOINED':
        if (
          typeof candidate['revision'] === 'number' &&
          candidate['player'] &&
          typeof candidate['player'] === 'object'
        ) {
          return {
            type: 'ROOM_PLAYER_JOINED',
            revision: candidate['revision'],
            player: candidate['player'] as Player,
          };
        }
        return null;

      case 'ROOM_PLAYER_LEFT':
        if (
          typeof candidate['revision'] === 'number' &&
          typeof candidate['playerId'] === 'string' &&
          typeof candidate['removed'] === 'boolean'
        ) {
          return {
            type: 'ROOM_PLAYER_LEFT',
            revision: candidate['revision'],
            playerId: candidate['playerId'],
            removed: candidate['removed'],
          };
        }
        return null;

      case 'ROOM_PLAYER_AVATAR_UPDATED':
        if (
          typeof candidate['revision'] === 'number' &&
          typeof candidate['playerId'] === 'string' &&
          isAvatar(candidate['avatar'])
        ) {
          return {
            type: 'ROOM_PLAYER_AVATAR_UPDATED',
            revision: candidate['revision'],
            playerId: candidate['playerId'],
            avatar: candidate['avatar'],
          };
        }
        return null;

      case 'ROOM_PLAYER_CONNECTION':
        if (
          typeof candidate['revision'] === 'number' &&
          typeof candidate['playerId'] === 'string' &&
          typeof candidate['connected'] === 'boolean'
        ) {
          return {
            type: 'ROOM_PLAYER_CONNECTION',
            revision: candidate['revision'],
            playerId: candidate['playerId'],
            connected: candidate['connected'],
          };
        }
        return null;

      case 'ROOM_HOST_CONNECTION':
        if (
          typeof candidate['revision'] === 'number' &&
          typeof candidate['hostConnected'] === 'boolean'
        ) {
          return {
            type: 'ROOM_HOST_CONNECTION',
            revision: candidate['revision'],
            hostConnected: candidate['hostConnected'],
            expiresAt:
              typeof candidate['expiresAt'] === 'number'
                ? candidate['expiresAt']
                : null,
          };
        }
        return null;

      case 'HOST_AUTHENTICATED':
        return { type: 'HOST_AUTHENTICATED' };

      case 'PLAYER_JOINED':
        if (
          typeof candidate['playerId'] === 'string' &&
          typeof candidate['sessionToken'] === 'string'
        ) {
          return {
            type: 'PLAYER_JOINED',
            playerId: candidate['playerId'],
            sessionToken: candidate['sessionToken'],
          };
        }
        return null;

      case 'SESSION_RESTORED':
        if (typeof candidate['playerId'] === 'string') {
          return {
            type: 'SESSION_RESTORED',
            playerId: candidate['playerId'],
          };
        }
        return null;

      case 'SESSION_EXPIRED':
        return { type: 'SESSION_EXPIRED' };

      case 'ROOM_CLOSED':
        if (
          candidate['reason'] === 'HOST_CLOSED' ||
          candidate['reason'] === 'HOST_TIMEOUT' ||
          candidate['reason'] === 'FINISHED_TIMEOUT'
        ) {
          return { type: 'ROOM_CLOSED', reason: candidate['reason'] };
        }
        return null;

      case 'TIME_SYNC':
        if (
          typeof candidate['clientTime'] === 'number' &&
          typeof candidate['serverTime'] === 'number'
        ) {
          return {
            type: 'TIME_SYNC',
            clientTime: candidate['clientTime'],
            serverTime: candidate['serverTime'],
          };
        }
        return null;

      case 'GAME_STARTED':
        if (
          typeof candidate['quizId'] === 'string' &&
          typeof candidate['quizTitle'] === 'string' &&
          typeof candidate['totalQuestions'] === 'number'
        ) {
          return {
            type: 'GAME_STARTED',
            quizId: candidate['quizId'],
            quizTitle: candidate['quizTitle'],
            totalQuestions: candidate['totalQuestions'],
            serverTime:
              typeof candidate['serverTime'] === 'number'
                ? candidate['serverTime']
                : Date.now(),
          };
        }
        return null;

      case 'GAME_COUNTDOWN_STARTED':
        if (
          typeof candidate['phaseStartedAt'] === 'number' &&
          typeof candidate['phaseEndsAt'] === 'number' &&
          typeof candidate['serverTime'] === 'number'
        ) {
          return {
            type: 'GAME_COUNTDOWN_STARTED',
            phaseStartedAt: candidate['phaseStartedAt'],
            phaseEndsAt: candidate['phaseEndsAt'],
            serverTime: candidate['serverTime'],
          };
        }
        return null;

      case 'QUESTION_PREVIEW_STARTED':
        if (
          typeof candidate['questionIndex'] === 'number' &&
          typeof candidate['totalQuestions'] === 'number' &&
          typeof candidate['questionId'] === 'string' &&
          typeof candidate['questionText'] === 'string' &&
          typeof candidate['phaseStartedAt'] === 'number' &&
          typeof candidate['phaseEndsAt'] === 'number' &&
          typeof candidate['serverTime'] === 'number'
        ) {
          return {
            type: 'QUESTION_PREVIEW_STARTED',
            questionIndex: candidate['questionIndex'],
            totalQuestions: candidate['totalQuestions'],
            questionId: candidate['questionId'],
            questionText: candidate['questionText'],
            phaseStartedAt: candidate['phaseStartedAt'],
            phaseEndsAt: candidate['phaseEndsAt'],
            serverTime: candidate['serverTime'],
          };
        }
        return null;

      case 'QUESTION_STARTED':
        if (
          typeof candidate['questionIndex'] === 'number' &&
          typeof candidate['totalQuestions'] === 'number' &&
          typeof candidate['questionStartedAt'] === 'number' &&
          typeof candidate['eligibleCount'] === 'number' &&
          candidate['question'] &&
          typeof candidate['question'] === 'object'
        ) {
          return {
            type: 'QUESTION_STARTED',
            questionIndex: candidate['questionIndex'],
            totalQuestions: candidate['totalQuestions'],
            question: candidate['question'] as PublicQuestion,
            questionStartedAt: candidate['questionStartedAt'],
            serverTime:
              typeof candidate['serverTime'] === 'number'
                ? candidate['serverTime']
                : Date.now(),
            phaseStartedAt:
              typeof candidate['phaseStartedAt'] === 'number'
                ? candidate['phaseStartedAt']
                : candidate['questionStartedAt'],
            phaseEndsAt:
              typeof candidate['phaseEndsAt'] === 'number'
                ? candidate['phaseEndsAt']
                : candidate['questionStartedAt'] + 20_000,
            eligibleCount: candidate['eligibleCount'],
          };
        }
        return null;

      case 'ANSWER_ACCEPTED':
        if (
          typeof candidate['questionId'] === 'string' &&
          typeof candidate['optionId'] === 'string'
        ) {
          return {
            type: 'ANSWER_ACCEPTED',
            questionId: candidate['questionId'],
            optionId: candidate['optionId'],
            responseTimeMs:
              typeof candidate['responseTimeMs'] === 'number'
                ? candidate['responseTimeMs']
                : 0,
            serverTime:
              typeof candidate['serverTime'] === 'number'
                ? candidate['serverTime']
                : Date.now(),
          };
        }
        return null;

      case 'ANSWER_REJECTED':
        if (
          typeof candidate['code'] === 'string' &&
          typeof candidate['message'] === 'string'
        ) {
          return {
            type: 'ANSWER_REJECTED',
            code: candidate['code'] as GameErrorCode,
            message: candidate['message'],
          };
        }
        return null;

      case 'ANSWER_PROGRESS':
        if (
          typeof candidate['questionId'] === 'string' &&
          typeof candidate['answeredCount'] === 'number' &&
          typeof candidate['eligibleCount'] === 'number'
        ) {
          return {
            type: 'ANSWER_PROGRESS',
            questionId: candidate['questionId'],
            answeredCount: candidate['answeredCount'],
            eligibleCount: candidate['eligibleCount'],
          };
        }
        return null;

      case 'QUESTION_ENDED':
        if (candidate['result'] && typeof candidate['result'] === 'object') {
          return {
            type: 'QUESTION_ENDED',
            result: candidate['result'] as QuestionResult,
            playerResult: candidate['playerResult'] as PlayerQuestionResult | undefined,
            serverTime:
              typeof candidate['serverTime'] === 'number'
                ? candidate['serverTime']
                : Date.now(),
          };
        }
        return null;

      case 'GAME_FINISHED':
        if (
          typeof candidate['totalQuestions'] === 'number' &&
          typeof candidate['completedQuestions'] === 'number' &&
          typeof candidate['expiresAt'] === 'number'
        ) {
          return {
            type: 'GAME_FINISHED',
            totalQuestions: candidate['totalQuestions'],
            completedQuestions: candidate['completedQuestions'],
            expiresAt: candidate['expiresAt'],
            serverTime:
              typeof candidate['serverTime'] === 'number'
                ? candidate['serverTime']
                : Date.now(),
          };
        }
        return null;

      case 'KICKED':
        return { type: 'KICKED' };

      case 'ERROR':
        if (typeof candidate['message'] === 'string') {
          return {
            type: 'ERROR',
            message: candidate['message'],
            ...(typeof candidate['code'] === 'string'
              ? { code: candidate['code'] as GameErrorCode }
              : {}),
          };
        }
        return null;

      default:
        return null;
    }
  }

  private isValidRoomState(value: unknown): value is RoomState {
    if (!value || typeof value !== 'object') return false;
    const room = value as Record<string, unknown>;
    return (
      typeof room['pin'] === 'string' &&
      (room['status'] === 'WAITING' ||
        room['status'] === 'PLAYING' ||
        room['status'] === 'FINISHED') &&
      Array.isArray(room['players']) &&
      typeof room['maxPlayers'] === 'number'
    );
  }

  private translateServerError(message: string, code?: GameErrorCode): string {
    if (message && SERVER_ERROR_MESSAGES[message]) {
      return SERVER_ERROR_MESSAGES[message];
    }
    if (code && ERROR_CODE_MESSAGES[code]) {
      return ERROR_CODE_MESSAGES[code]!;
    }
    return message || 'Ocurrió un error.';
  }

  private mapHttpError(
    action: 'create' | 'join',
    error: unknown,
    fallback: string
  ): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 404 && action === 'create') {
        return fallback;
      }
      if (error.status === 404) {
        return 'No se encontró ninguna sala con ese PIN.';
      }
      if (error.status === 503) {
        return 'El servicio no está disponible en este momento. Inténtalo de nuevo.';
      }
      if (error.status === 0) {
        return 'No se pudo conectar con el servidor. Verifica tu conexión.';
      }
      const body = error.error as { error?: unknown } | null;
      if (body && typeof body.error === 'string') {
        return this.translateServerError(body.error);
      }
      return fallback;
    }

    if (error instanceof Error && error.message) {
      return error.message;
    }

    return fallback;
  }
}
