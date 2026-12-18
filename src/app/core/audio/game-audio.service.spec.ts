import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GamePhase, PlayerQuestionResult, QuestionResult } from '../../../../shared/types/quiz';
import type { RoomState } from '../../../../shared/types/room';
import { GameTimerService } from '../services/game-timer.service';
import { RoomService, type ConnectionStatus } from '../services/room.service';
import { AudioService } from './audio.service';
import { GameAudioService } from './game-audio.service';

function makeRoom(
  players: { id: string; nickname: string }[],
  status: RoomState['status'] = 'WAITING',
): RoomState {
  return {
    pin: '123456',
    status,
    players: players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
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
    })),
    maxPlayers: 30,
    hostConnected: true,
    createdAt: Date.now(),
    expiresAt: null,
  };
}

describe('GameAudioService', () => {
  const room = signal<RoomState | null>(null);
  const connectionStatus = signal<ConnectionStatus>('CONNECTED');
  const isHost = signal(true);
  const gamePhase = signal<GamePhase | null>(null);
  const questionIndex = signal(0);
  const totalQuestions = signal(5);
  const questionResult = signal<QuestionResult | null>(null);
  const playerResult = signal<PlayerQuestionResult | null>(null);

  const timerActive = signal(false);
  const timerUrgent = signal(false);
  const timerRemainingSeconds = signal(10);
  const timerRemainingMs = signal(3000);
  const timerCountdownNumber = signal(3);

  const playEffectSpy = vi.fn(
    (_id: string, _opts?: { dedupeKey?: string }) => true,
  );
  const playProceduralSpy = vi.fn(
    (_id: string, _opts?: { startOffsetSec?: number }, _dedupeKey?: string) =>
      true,
  );
  const stopProceduralSpy = vi.fn();
  const setMusicTensionSpy = vi.fn();
  const resetMusicTensionSpy = vi.fn();
  const stopScopeSpy = vi.fn();
  const stopAllSpy = vi.fn();
  const clearDedupePrefixSpy = vi.fn();
  const resetDedupeSpy = vi.fn();
  const musicPlaySpy = vi.fn(async (_id: string, _opts?: unknown) => true);
  const musicCrossfadeSpy = vi.fn(
    async (_id: string, _durationMs?: number, _opts?: unknown) => true,
  );
  const musicStopSpy = vi.fn();
  const musicPreloadSpy = vi.fn();
  const dedupeSet = new Set<string>();
  const unlocked = signal(true);
  const mockCurrentTrack = signal<string | null>(null);
  const mockMusicPlaying = signal(false);

  const mockAudioService = {
    unlocked: unlocked.asReadonly(),
    settings: {
      effectiveMusicGain: () => 0.45,
    },
    playEffect: (id: string, opts?: { dedupeKey?: string }) => {
      if (opts?.dedupeKey && dedupeSet.has(opts.dedupeKey)) return false;
      if (opts?.dedupeKey) dedupeSet.add(opts.dedupeKey);
      return playEffectSpy(id, opts);
    },
    playProcedural: (
      id: string,
      opts?: { startOffsetSec?: number },
      dedupeKey?: string,
    ) => {
      if (dedupeKey && dedupeSet.has(dedupeKey)) return false;
      if (dedupeKey) dedupeSet.add(dedupeKey);
      return playProceduralSpy(id, opts, dedupeKey);
    },
    stopProcedural: stopProceduralSpy,
    setMusicTensionMultiplier: setMusicTensionSpy,
    resetMusicTension: resetMusicTensionSpy,
    stopScope: stopScopeSpy,
    stopAll: stopAllSpy,
    clearDedupePrefix: clearDedupePrefixSpy,
    resetDedupe: () => {
      dedupeSet.clear();
      resetDedupeSpy();
    },
    hasDedupeKey: (k: string) => dedupeSet.has(k),
    markDedupeKey: (k: string) => dedupeSet.add(k),
    music: {
      play: async (id: string, opts?: unknown) => {
        const started = await musicPlaySpy(id, opts);
        if (started) {
          mockCurrentTrack.set(id);
          mockMusicPlaying.set(true);
        }
        return started;
      },
      crossfade: async (id: string, durationMs?: number, opts?: unknown) => {
        const started = await musicCrossfadeSpy(id, durationMs, opts);
        if (started) {
          mockCurrentTrack.set(id);
          mockMusicPlaying.set(true);
        }
        return started;
      },
      stop: () => {
        mockMusicPlaying.set(false);
        mockCurrentTrack.set(null);
        musicStopSpy();
      },
      preload: musicPreloadSpy,
      currentTrack: mockCurrentTrack.asReadonly(),
      playing: mockMusicPlaying.asReadonly(),
      getAvailableTrackIds: () =>
        new Set(['lobby', 'question-01', 'question-02', 'question-03', 'leaderboard', 'victory']),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    dedupeSet.clear();
    unlocked.set(true);
    mockCurrentTrack.set(null);
    mockMusicPlaying.set(false);
    musicPlaySpy.mockResolvedValue(true);
    musicCrossfadeSpy.mockResolvedValue(true);
    room.set(null);
    connectionStatus.set('CONNECTED');
    isHost.set(true);
    gamePhase.set(null);
    questionIndex.set(0);
    totalQuestions.set(5);
    questionResult.set(null);
    playerResult.set(null);
    timerActive.set(false);
    timerUrgent.set(false);
    timerRemainingSeconds.set(10);
    timerRemainingMs.set(3000);
    timerCountdownNumber.set(3);

    TestBed.configureTestingModule({
      providers: [
        GameAudioService,
        { provide: AudioService, useValue: mockAudioService },
        {
          provide: RoomService,
          useValue: {
            room: room.asReadonly(),
            connectionStatus: connectionStatus.asReadonly(),
            isHost: isHost.asReadonly(),
            gamePhase: gamePhase.asReadonly(),
            questionIndex: questionIndex.asReadonly(),
            totalQuestions: totalQuestions.asReadonly(),
            questionResult: questionResult.asReadonly(),
            playerResult: playerResult.asReadonly(),
          },
        },
        {
          provide: GameTimerService,
          useValue: {
            active: timerActive.asReadonly(),
            isUrgent: timerUrgent.asReadonly(),
            remainingSeconds: timerRemainingSeconds.asReadonly(),
            remainingMs: timerRemainingMs.asReadonly(),
            countdownNumber: timerCountdownNumber.asReadonly(),
          },
        },
      ],
    });
  });

  it('plays lobby music and preloads question-01 exclusively on Host', () => {
    TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'WAITING'));
    TestBed.flushEffects();

    expect(musicPlaySpy).toHaveBeenCalledWith(
      'lobby',
      expect.objectContaining({ loop: true, volume: 0.75, fadeInMs: 1200 }),
    );
    expect(musicPreloadSpy).toHaveBeenCalledWith('question-01');
  });

  it('never plays ambient music or procedural compositions on Player devices', () => {
    isHost.set(false);
    TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'WAITING'));
    TestBed.flushEffects();

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'PLAYING'));
    gamePhase.set('GAME_COUNTDOWN');
    TestBed.flushEffects();

    gamePhase.set('QUESTION_PREVIEW');
    TestBed.flushEffects();

    gamePhase.set('QUESTION_ACTIVE');
    TestBed.flushEffects();

    expect(musicPlaySpy).not.toHaveBeenCalled();
    expect(musicPreloadSpy).not.toHaveBeenCalled();
    expect(playProceduralSpy).not.toHaveBeenCalled();
  });

  it('synchronizes GAME_COUNTDOWN and QUESTION_PREVIEW variants across phases and supports mid-sequence reconnect', () => {
    TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'PLAYING'));
    timerRemainingMs.set(3000);
    gamePhase.set('GAME_COUNTDOWN');
    TestBed.flushEffects();

    expect(playProceduralSpy).toHaveBeenCalledWith(
      'GAME_COUNTDOWN',
      expect.objectContaining({ startOffsetSec: 0 }),
      expect.any(String),
    );

    playProceduralSpy.mockClear();
    // Reconnect mid-QUESTION_PREVIEW with 1.4s remaining -> offset ~1.6s
    connectionStatus.set('RECONNECTING');
    TestBed.flushEffects();
    connectionStatus.set('CONNECTED');
    timerRemainingMs.set(1400);
    questionIndex.set(1);
    gamePhase.set('QUESTION_PREVIEW');
    TestBed.flushEffects();

    expect(playProceduralSpy).toHaveBeenCalledWith(
      'PREVIEW_B',
      expect.objectContaining({ startOffsetSec: 1.6 }),
      expect.any(String),
    );
  });

  it('plays dynamic question music and applies urgency tension without changing preferences', () => {
    TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'PLAYING'));
    questionIndex.set(4);
    totalQuestions.set(5);
    gamePhase.set('QUESTION_ACTIVE');
    TestBed.flushEffects();

    expect(musicPlaySpy).toHaveBeenCalledWith(
      'question-03',
      expect.objectContaining({ loop: true, volume: 0.8, fadeInMs: 200 }),
    );
    expect(musicPreloadSpy).toHaveBeenCalledWith('victory');

    timerActive.set(true);
    timerUrgent.set(true);
    timerRemainingSeconds.set(2);
    TestBed.flushEffects();

    expect(setMusicTensionSpy).toHaveBeenCalledWith(0.5);
    expect(playEffectSpy).toHaveBeenCalledWith(
      'TIMER_TICK',
      expect.objectContaining({ countdownStep: 2 }),
    );
  });

  it('plays PLAYER_JOIN only on Host for new players after initial snapshot, not on reconnect', () => {
    TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }]));
    TestBed.flushEffects();
    expect(playEffectSpy).not.toHaveBeenCalled();

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }, { id: 'p2', nickname: 'Luis' }]));
    TestBed.flushEffects();
    expect(playEffectSpy).toHaveBeenCalledWith('PLAYER_JOIN', undefined);

    playEffectSpy.mockClear();

    connectionStatus.set('RECONNECTING');
    TestBed.flushEffects();
    connectionStatus.set('CONNECTED');
    room.set(makeRoom([
      { id: 'p1', nickname: 'Ana' },
      { id: 'p2', nickname: 'Luis' },
      { id: 'p3', nickname: 'Mia' },
    ]));
    TestBed.flushEffects();
    expect(playEffectSpy).not.toHaveBeenCalled();
  });

  it('plays ANSWER_CORRECT/WRONG only on Player after official QUESTION_ENDED result', () => {
    isHost.set(false);
    TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'PLAYING'));
    gamePhase.set('QUESTION_ACTIVE');
    TestBed.flushEffects();
    expect(playEffectSpy).not.toHaveBeenCalled();

    gamePhase.set('QUESTION_RESULTS');
    playerResult.set({
      questionId: 'q1',
      correctOptionId: 'o1',
      selectedOptionId: 'o1',
      isCorrect: true,
      answerPoints: 800,
      streakBonus: 100,
      totalQuestionPoints: 900,
      totalScore: 900,
      streak: 2,
      bestStreak: 2,
      rank: 1,
      previousRank: 2,
      rankDelta: 1,
      totalPlayers: 2,
      pointsToNextRank: null,
      nextRankLabel: null,
      comebackBadge: null,
    });
    TestBed.flushEffects();

    expect(playEffectSpy).toHaveBeenCalledWith('ANSWER_CORRECT', undefined);
    playEffectSpy.mockClear();
    TestBed.flushEffects();
    expect(playEffectSpy).not.toHaveBeenCalled();
  });

  it('cancels timer scope immediately on early question end and omits TIME_UP', () => {
    isHost.set(true);
    TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'PLAYING'));
    gamePhase.set('QUESTION_ACTIVE');
    timerActive.set(true);
    timerUrgent.set(true);
    timerRemainingSeconds.set(4);
    TestBed.flushEffects();

    playEffectSpy.mockClear();

    gamePhase.set('QUESTION_RESULTS');
    questionResult.set({
      questionId: 'q1',
      correctOptionId: 'o1',
      reason: 'ALL_ANSWERED',
      totalEligible: 1,
      correctCount: 1,
      incorrectCount: 0,
      unansweredCount: 0,
      distribution: [],
      leaderboard: [],
    });
    TestBed.flushEffects();

    expect(stopScopeSpy).toHaveBeenCalledWith('timer');
    expect(resetMusicTensionSpy).toHaveBeenCalled();
    expect(playEffectSpy).not.toHaveBeenCalledWith('TIME_UP', expect.anything());
    expect(musicCrossfadeSpy).toHaveBeenCalledWith(
      'leaderboard',
      450,
      expect.objectContaining({ volume: 0.65 }),
    );
  });

  it('resets deduplication on rematch with same PIN and stops all on room close', () => {
    const gameAudio = TestBed.inject(GameAudioService);

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'PLAYING'));
    gamePhase.set('GAME_COUNTDOWN');
    TestBed.flushEffects();
    expect(playProceduralSpy).toHaveBeenCalledTimes(1);

    // Return to lobby -> rematch on same PIN
    gamePhase.set(null);
    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'WAITING'));
    TestBed.flushEffects();
    expect(musicPlaySpy).toHaveBeenCalledWith('lobby', expect.any(Object));

    playProceduralSpy.mockClear();
    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'PLAYING'));
    gamePhase.set('GAME_COUNTDOWN');
    TestBed.flushEffects();
    expect(playProceduralSpy).toHaveBeenCalledTimes(1);

    // Podium skip cancels fanfare and plays final victory music
    gameAudio.cancelPodium(true);
    expect(stopScopeSpy).toHaveBeenCalledWith('podium');
    expect(musicPlaySpy).toHaveBeenCalledWith(
      'victory',
      expect.objectContaining({ volume: 0.55 }),
    );

    // Close room stops all
    room.set(null);
    TestBed.flushEffects();
    expect(stopAllSpy).toHaveBeenCalled();
    expect(resetDedupeSpy).toHaveBeenCalled();
  });

  it('starts lobby music once even when ROOM_STATE arrives before HOST_AUTHENTICATED (AUD-005)', async () => {
    TestBed.inject(GameAudioService);
    isHost.set(false);
    connectionStatus.set('CONNECTING');
    room.set(makeRoom([], 'WAITING'));
    TestBed.flushEffects();
    expect(musicPlaySpy).not.toHaveBeenCalled();

    connectionStatus.set('CONNECTED');
    isHost.set(true);
    TestBed.flushEffects();
    await Promise.resolve();

    expect(musicPlaySpy).toHaveBeenCalledTimes(1);
    expect(musicPlaySpy).toHaveBeenCalledWith('lobby', expect.any(Object));
    expect(musicPreloadSpy).toHaveBeenCalledWith('question-01');
  });

  it('starts lobby music when HOST_AUTHENTICATED arrives before ROOM_STATE on reload (AUD-005)', async () => {
    TestBed.inject(GameAudioService);
    connectionStatus.set('CONNECTING');
    isHost.set(true);
    TestBed.flushEffects();

    connectionStatus.set('CONNECTED');
    room.set(makeRoom([], 'WAITING'));
    TestBed.flushEffects();
    await Promise.resolve();

    expect(musicPlaySpy).toHaveBeenCalledTimes(1);
    expect(musicPlaySpy).toHaveBeenCalledWith('lobby', expect.any(Object));
    expect(musicPreloadSpy).toHaveBeenCalledWith('question-01');
  });

  it('retains lobby music intent if browser blocks autoplay and retries once unlocked (AUD-005)', async () => {
    TestBed.inject(GameAudioService);
    unlocked.set(false);
    musicPlaySpy.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    room.set(makeRoom([], 'WAITING'));
    TestBed.flushEffects();
    await Promise.resolve();
    expect(musicPlaySpy).toHaveBeenCalledTimes(1);
    expect(mockMusicPlaying()).toBe(false);

    unlocked.set(true);
    TestBed.flushEffects();
    await Promise.resolve();
    expect(musicPlaySpy).toHaveBeenCalledTimes(2);
    expect(mockCurrentTrack()).toBe('lobby');
    expect(mockMusicPlaying()).toBe(true);

    // Subsequent player updates must not replay lobby track while it is already playing
    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'WAITING'));
    TestBed.flushEffects();
    expect(musicPlaySpy).toHaveBeenCalledTimes(2);
  });

  it('recovers lobby music after RECONNECTING -> CONNECTED without replaying join effects (AUD-005)', async () => {
    TestBed.inject(GameAudioService);
    room.set(makeRoom([], 'WAITING'));
    TestBed.flushEffects();
    await Promise.resolve();
    musicPlaySpy.mockClear();

    mockMusicPlaying.set(false);
    mockCurrentTrack.set(null);
    connectionStatus.set('RECONNECTING');
    TestBed.flushEffects();

    room.set(makeRoom([{ id: 'p1', nickname: 'Ana' }], 'WAITING'));
    connectionStatus.set('CONNECTED');
    TestBed.flushEffects();
    await Promise.resolve();

    expect(musicPlaySpy).toHaveBeenCalledTimes(1);
    expect(musicPlaySpy).toHaveBeenCalledWith('lobby', expect.any(Object));
    expect(playEffectSpy).not.toHaveBeenCalledWith('PLAYER_JOIN', expect.anything());
  });
});
