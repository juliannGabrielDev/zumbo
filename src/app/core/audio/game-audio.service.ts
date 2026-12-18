import { isPlatformBrowser } from '@angular/common';
import {
  OnDestroy,
  PLATFORM_ID,
  Service,
  effect,
  inject,
  untracked,
} from '@angular/core';
import {
  GAME_COUNTDOWN_MS,
  QUESTION_PREVIEW_MS,
} from '../../../../shared/constants/game';
import { GameTimerService } from '../services/game-timer.service';
import { RoomService } from '../services/room.service';
import {
  PHASE_MUSIC_MIX,
  URGENCY_MUSIC_MULTIPLIERS,
} from './audio.constants';
import {
  selectPreviewVariant,
  selectQuestionMusicTrack,
} from './audio-music-selection';
import { AudioService } from './audio.service';
import type { AudioScope } from './audio.types';

/**
 * Coordinates dynamic music, procedural phase compositions, and sound effects across Host and Player devices.
 * Reuses RoomService and GameTimerService signals without extra network traffic,
 * prevents duplicate/reconnect replays, supports rematches on the same PIN, and cancels obsolete audio.
 */
@Service()
export class GameAudioService implements OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly audio = inject(AudioService);
  private readonly roomService = inject(RoomService);
  private readonly timer = inject(GameTimerService);

  private activePin: string | null = null;
  private gameEpoch = 0;
  private knownPlayerIds: Set<string> | null = null;
  private lastRoomStatus: string | null = null;
  private previousLeaderId: string | null = null;
  private wasReconnecting = false;
  private lobbyPlayPending = false;
  private readonly scheduledTimers = new Map<
    AudioScope,
    Set<ReturnType<typeof setTimeout>>
  >();

  constructor() {
    if (!this.isBrowser) return;

    // 1. Track room lifecycle, lobby joins/leaves, rematches, and lobby music
    effect(() => {
      const room = this.roomService.room();
      const status = this.roomService.connectionStatus();
      const isHost = this.roomService.isHost();
      const unlocked = this.audio.unlocked?.() ?? true;

      if (status === 'RECONNECTING') {
        this.wasReconnecting = true;
      }

      if (!room) {
        if (this.activePin !== null) {
          this.resetSession();
        }
        return;
      }

      const pinChanged = this.activePin !== room.pin;
      const returnedToLobby =
        this.lastRoomStatus !== null &&
        this.lastRoomStatus !== 'WAITING' &&
        room.status === 'WAITING';
      const startedFromNonPlaying =
        this.lastRoomStatus !== null &&
        this.lastRoomStatus !== 'PLAYING' &&
        room.status === 'PLAYING';

      if (startedFromNonPlaying) {
        this.gameEpoch++;
        this.previousLeaderId = null;
        this.lobbyPlayPending = false;
        this.cancelScopeTimers('podium');
        this.audio.stopScope('podium');
        this.audio.music.stop(PHASE_MUSIC_MIX.victory.fadeOutMs);
      }

      if (pinChanged || returnedToLobby) {
        this.cancelAllScheduled();
        this.audio.stopScope('game');
        this.audio.stopScope('timer');
        this.audio.stopScope('leaderboard');
        this.audio.stopScope('podium');
        this.audio.stopProcedural?.();
        this.audio.resetMusicTension?.();
        this.audio.clearDedupePrefix(`${room.pin}:`);
        this.previousLeaderId = null;
        this.activePin = room.pin;
        this.knownPlayerIds = new Set(room.players.map((p) => p.id));
        this.lastRoomStatus = room.status;
        if (returnedToLobby) {
          this.gameEpoch++;
        }
        if (room.status === 'WAITING' && isHost) {
          this.lobbyPlayPending = true;
          untracked(() => this.startLobbyMusicAndPreload());
        }
        return;
      }

      this.lastRoomStatus = room.status;

      // Sync baseline without playing join/leave on reconnect
      if (this.wasReconnecting && status === 'CONNECTED') {
        this.wasReconnecting = false;
        this.knownPlayerIds = new Set(room.players.map((p) => p.id));
        untracked(() => this.syncCurrentPhaseDedupe(room.pin));
        if (room.status === 'WAITING' && isHost) {
          this.lobbyPlayPending = true;
          untracked(() => this.startLobbyMusicAndPreload());
        }
        return;
      }

      if (status !== 'CONNECTED') return;

      // Ensure lobby music starts once host authenticates, on reload, or once browser unlocks autoplay
      if (
        room.status === 'WAITING' &&
        isHost &&
        (unlocked || this.lobbyPlayPending || this.audio.music.currentTrack?.() !== 'lobby')
      ) {
        untracked(() => this.startLobbyMusicAndPreload());
      }

      const currentIds = new Set(room.players.map((p) => p.id));
      if (!this.knownPlayerIds) {
        this.knownPlayerIds = currentIds;
        return;
      }

      if (room.status === 'WAITING' && isHost) {
        let joined = false;
        let left = false;
        for (const id of currentIds) {
          if (!this.knownPlayerIds.has(id)) {
            joined = true;
            break;
          }
        }
        for (const id of this.knownPlayerIds) {
          if (!currentIds.has(id)) {
            left = true;
            break;
          }
        }
        if (joined) {
          this.audio.playEffect('PLAYER_JOIN');
        } else if (left) {
          this.audio.playEffect('PLAYER_LEAVE');
        }
      }

      this.knownPlayerIds = currentIds;
    });

    // 2. Track game phases, procedural sequences, dynamic music transitions, and results
    effect(() => {
      const room = this.roomService.room();
      const phase = this.roomService.gamePhase?.() ?? null;
      const status = this.roomService.connectionStatus();
      const isHost = this.roomService.isHost();
      const qIdx = this.roomService.questionIndex?.() ?? 0;
      const totalQuestions = Math.max(
        1,
        this.roomService.totalQuestions?.() ?? 1,
      );
      const qResult = this.roomService.questionResult?.() ?? null;
      const pResult = this.roomService.playerResult?.() ?? null;

      if (!room || status !== 'CONNECTED') return;
      untracked(() => {
        const pin = room.pin;
        const epochKey = `${pin}:g${this.gameEpoch}`;

        if (phase !== 'QUESTION_ACTIVE') {
          this.audio.stopScope('timer');
          this.cancelScopeTimers('timer');
          this.audio.resetMusicTension?.();
        }

        if (phase === 'GAME_COUNTDOWN') {
          if (!isHost) return;
          const countdownKey = `${epochKey}:countdown`;
          if (this.audio.hasDedupeKey(countdownKey)) return;

          const remainingMs = this.timer.remainingMs?.() ?? GAME_COUNTDOWN_MS;
          const elapsedSec = Math.max(
            0,
            (GAME_COUNTDOWN_MS - remainingMs) / 1000,
          );
          if (elapsedSec >= 2.85) {
            this.audio.markDedupeKey(countdownKey);
            return;
          }

          this.audio.music.stop(PHASE_MUSIC_MIX.lobby.fadeOutMs);
          this.audio.playProcedural?.(
            'GAME_COUNTDOWN',
            { startOffsetSec: elapsedSec },
            countdownKey,
          );
          return;
        }

        if (phase === 'QUESTION_PREVIEW') {
          this.cancelScopeTimers('game');
          this.cancelScopeTimers('leaderboard');
          this.audio.stopScope('leaderboard');
          if (!isHost) return;

          const previewKey = `${epochKey}:q${qIdx}:preview`;
          if (!this.audio.hasDedupeKey(previewKey)) {
            const remainingMs = this.timer.remainingMs?.() ?? QUESTION_PREVIEW_MS;
            const elapsedSec = Math.max(
              0,
              (QUESTION_PREVIEW_MS - remainingMs) / 1000,
            );

            this.audio.music.stop(PHASE_MUSIC_MIX.question.fadeOutMs);
            if (elapsedSec < 2.85) {
              const variant = selectPreviewVariant(qIdx);
              const playedProcedural = this.audio.playProcedural?.(
                variant,
                { startOffsetSec: elapsedSec },
                previewKey,
              );
              if (!playedProcedural) {
                this.audio.playEffect('QUESTION_TRANSITION', {
                  dedupeKey: previewKey,
                });
              }
            } else {
              this.audio.markDedupeKey(previewKey);
            }
          }

          this.preloadQuestionTrack(qIdx, totalQuestions);
          return;
        }

        if (phase === 'QUESTION_ACTIVE') {
          if (!isHost) return;
          const activeKey = `${epochKey}:q${qIdx}:activeMusic`;
          if (!this.audio.hasDedupeKey(activeKey)) {
            this.audio.markDedupeKey(activeKey);
            this.audio.stopProcedural?.();
            const available = this.audio.music.getAvailableTrackIds?.();
            const trackId = selectQuestionMusicTrack(
              qIdx,
              totalQuestions,
              available,
            );
            if (trackId) {
              void this.audio.music.play(trackId, {
                loop: true,
                volume: PHASE_MUSIC_MIX.question.volume,
                fadeInMs: PHASE_MUSIC_MIX.question.fadeInMs,
              });
            }
          }
          this.audio.music.preload?.('leaderboard');
          if (qIdx + 1 >= totalQuestions) {
            this.audio.music.preload?.('victory');
          }
          return;
        }

        if (phase === 'QUESTION_RESULTS') {
          if (isHost && qResult) {
            const resultsKey = `${epochKey}:q${qIdx}:resultsMusic`;
            if (!this.audio.hasDedupeKey(resultsKey)) {
              this.audio.markDedupeKey(resultsKey);
              if (qResult.reason === 'TIME_EXPIRED') {
                this.audio.music.stop(0);
                this.audio.playEffect('TIME_UP', {
                  dedupeKey: `${epochKey}:q${qIdx}:timeUp`,
                });
                this.scheduleInScope('leaderboard', 450, () => {
                  void this.audio.music.play('leaderboard', {
                    loop: true,
                    volume: PHASE_MUSIC_MIX.leaderboard.volume,
                    fadeInMs: PHASE_MUSIC_MIX.leaderboard.fadeInMs,
                  });
                });
              } else {
                void this.audio.music.crossfade('leaderboard', 450, {
                  loop: true,
                  volume: PHASE_MUSIC_MIX.leaderboard.volume,
                  fadeInMs: PHASE_MUSIC_MIX.leaderboard.fadeInMs,
                });
              }
            }

            const newLeaderId = qResult.leaderboard[0]?.playerId ?? null;
            if (
              qIdx > 0 &&
              newLeaderId &&
              this.previousLeaderId &&
              newLeaderId !== this.previousLeaderId
            ) {
              const key = `${epochKey}:q${qIdx}:newLeader`;
              if (!this.audio.hasDedupeKey(key)) {
                this.audio.markDedupeKey(key);
                this.scheduleInScope('leaderboard', 1750, () => {
                  this.audio.playEffect('NEW_LEADER');
                });
              }
            }
            if (newLeaderId) {
              this.previousLeaderId = newLeaderId;
            }

            if (qIdx + 1 < totalQuestions) {
              this.preloadQuestionTrack(qIdx + 1, totalQuestions);
            } else {
              this.audio.music.preload?.('victory');
            }
          } else if (!isHost && pResult) {
            const key = `${epochKey}:q${qIdx}:playerResult`;
            if (!this.audio.hasDedupeKey(key)) {
              this.audio.markDedupeKey(key);
              if (pResult.isCorrect) {
                this.audio.playEffect('ANSWER_CORRECT');
                if (pResult.streak >= 2) {
                  this.scheduleInScope('game', 320, () => {
                    this.audio.playEffect('STREAK', { streak: pResult.streak });
                  });
                }
              } else {
                this.audio.playEffect('ANSWER_WRONG');
              }

              if (pResult.previousRank !== null) {
                if (pResult.rankDelta > 0) {
                  this.scheduleInScope('leaderboard', 520, () => {
                    this.audio.playEffect('RANK_UP');
                  });
                } else if (pResult.rankDelta < 0) {
                  this.scheduleInScope('leaderboard', 520, () => {
                    this.audio.playEffect('RANK_DOWN');
                  });
                }
              }
            }
          }
          return;
        }

        if (room.status === 'FINISHED' && isHost) {
          this.audio.stopProcedural?.();
        }
      });
    });

    // 3. Track Host countdown fallback (if music disabled) & last-5-seconds tension
    effect(() => {
      const room = this.roomService.room();
      const phase = this.roomService.gamePhase?.() ?? null;
      const status = this.roomService.connectionStatus();
      const isHost = this.roomService.isHost();
      const active = this.timer.active();

      if (!room || !isHost || status !== 'CONNECTED' || !active) return;
      const epochKey = `${room.pin}:g${this.gameEpoch}`;

      if (phase === 'GAME_COUNTDOWN') {
        const musicActive =
          (this.audio.settings?.effectiveMusicGain?.() ?? 0) > 0;
        if (!musicActive) {
          const step = this.timer.countdownNumber();
          this.audio.playEffect('TIMER_TICK', {
            countdownStep: step,
            dedupeKey: `${epochKey}:countdownTick:${step}`,
          });
        }
      } else if (phase === 'QUESTION_ACTIVE' && this.timer.isUrgent()) {
        const sec = this.timer.remainingSeconds();
        if (sec >= 1 && sec <= 5) {
          const qIdx = this.roomService.questionIndex?.() ?? 0;
          const tension = URGENCY_MUSIC_MULTIPLIERS[sec] ?? 0.5;
          this.audio.setMusicTensionMultiplier?.(tension);
          const gainScale = sec === 1 ? 1.25 : 0.78 + (5 - sec) * 0.1;
          this.audio.playEffect('TIMER_TICK', {
            countdownStep: sec,
            gainScale,
            dedupeKey: `${epochKey}:q${qIdx}:tick:${sec}`,
          });
        }
      }
    });
  }

  /**
   * Plays podium celebration audio aligned with the existing visual podium reveal
   * and starts victory.mp3 on winner reveal without clashing with PODIUM_FIRST.
   */
  playPodiumSequence(winnerCount: number, playerRank: number | null): void {
    const room = this.roomService.room();
    const pin = room?.pin ?? 'podium';
    const isHost = this.roomService.isHost();
    const dedupeKey = `${pin}:g${this.gameEpoch}:podium:reveal`;

    if (this.audio.hasDedupeKey(dedupeKey)) return;
    this.audio.markDedupeKey(dedupeKey);

    this.cancelScopeTimers('podium');
    this.audio.stopScope('podium');
    this.audio.stopProcedural?.();

    if (isHost) {
      this.audio.music.stop(PHASE_MUSIC_MIX.leaderboard.fadeOutMs);

      const victoryDelayMs = winnerCount >= 2 ? 1750 : 1450;

      if (winnerCount >= 3) {
        this.audio.playEffect('PODIUM_THIRD');
        this.scheduleInScope('podium', 240, () => {
          this.audio.playEffect('PODIUM_SECOND');
        });
        this.scheduleInScope('podium', 500, () => {
          this.audio.playEffect('PODIUM_FIRST');
          this.audio.playEffect('CONFETTI');
        });
      } else if (winnerCount === 2) {
        this.audio.playEffect('PODIUM_SECOND');
        this.scheduleInScope('podium', 320, () => {
          this.audio.playEffect('PODIUM_FIRST');
          this.audio.playEffect('CONFETTI');
        });
      } else {
        this.audio.playEffect('PODIUM_FIRST');
        this.audio.playEffect('CONFETTI');
      }

      this.scheduleInScope('podium', victoryDelayMs, () => {
        this.startVictoryMusicIfNotPlaying();
      });
    } else if (playerRank !== null && playerRank >= 1 && playerRank <= 3) {
      const effectId =
        playerRank === 1
          ? 'PODIUM_FIRST'
          : playerRank === 2
            ? 'PODIUM_SECOND'
            : 'PODIUM_THIRD';
      this.audio.playEffect(effectId);
      this.scheduleInScope('podium', 260, () => {
        this.audio.playEffect('CONFETTI');
      });
    }
  }

  /**
   * Cancels pending podium fanfares. When startFinalMusic is true (skipping presentation),
   * transitions directly into victory.mp3 without restarting it if already playing.
   */
  cancelPodium(startFinalMusic = false): void {
    this.cancelScopeTimers('podium');
    this.audio.stopScope('podium');
    if (startFinalMusic && this.roomService.isHost()) {
      this.startVictoryMusicIfNotPlaying();
    }
  }

  resetSession(): void {
    this.cancelAllScheduled();
    this.audio.stopAll();
    this.audio.resetDedupe();
    this.activePin = null;
    this.gameEpoch = 0;
    this.knownPlayerIds = null;
    this.lastRoomStatus = null;
    this.previousLeaderId = null;
    this.wasReconnecting = false;
    this.lobbyPlayPending = false;
  }

  ngOnDestroy(): void {
    this.resetSession();
  }

  private startLobbyMusicAndPreload(): void {
    if (
      this.audio.music.currentTrack?.() !== 'lobby' ||
      !this.audio.music.playing?.()
    ) {
      const playPromise = this.audio.music.play('lobby', {
        loop: true,
        volume: PHASE_MUSIC_MIX.lobby.volume,
        fadeInMs: PHASE_MUSIC_MIX.lobby.fadeInMs,
      });
      void playPromise?.then?.((started) => {
        this.lobbyPlayPending = !started;
      });
    } else {
      this.lobbyPlayPending = false;
    }
    const total = Math.max(1, this.roomService.totalQuestions?.() ?? 1);
    this.preloadQuestionTrack(0, total);
  }

  private startVictoryMusicIfNotPlaying(): void {
    if (
      this.audio.music.currentTrack?.() === 'victory' &&
      this.audio.music.playing?.()
    ) {
      return;
    }
    void this.audio.music.play('victory', {
      loop: true,
      volume: PHASE_MUSIC_MIX.victory.volume,
      fadeInMs: PHASE_MUSIC_MIX.victory.fadeInMs,
    });
  }

  private preloadQuestionTrack(qIdx: number, totalQuestions: number): void {
    const available = this.audio.music.getAvailableTrackIds?.();
    const trackId = selectQuestionMusicTrack(qIdx, totalQuestions, available);
    if (trackId) {
      this.audio.music.preload?.(trackId);
    }
  }

  private syncCurrentPhaseDedupe(pin: string): void {
    const phase = this.roomService.gamePhase?.() ?? null;
    const qIdx = this.roomService.questionIndex?.() ?? 0;
    const epochKey = `${pin}:g${this.gameEpoch}`;
    if (phase === 'QUESTION_ACTIVE') {
      this.audio.markDedupeKey(`${epochKey}:q${qIdx}:activeMusic`);
    } else if (phase === 'QUESTION_RESULTS') {
      this.audio.markDedupeKey(`${epochKey}:q${qIdx}:resultsMusic`);
      this.audio.markDedupeKey(`${epochKey}:q${qIdx}:timeUp`);
      this.audio.markDedupeKey(`${epochKey}:q${qIdx}:newLeader`);
      this.audio.markDedupeKey(`${epochKey}:q${qIdx}:playerResult`);
    }
    if (this.roomService.room()?.status === 'FINISHED') {
      this.audio.markDedupeKey(`${epochKey}:podium:reveal`);
    }
  }

  private scheduleInScope(
    scope: AudioScope,
    delayMs: number,
    fn: () => void,
  ): void {
    let bucket = this.scheduledTimers.get(scope);
    if (!bucket) {
      bucket = new Set();
      this.scheduledTimers.set(scope, bucket);
    }
    const timer = setTimeout(() => {
      bucket?.delete(timer);
      fn();
    }, delayMs);
    bucket.add(timer);
  }

  private cancelScopeTimers(scope: AudioScope): void {
    const bucket = this.scheduledTimers.get(scope);
    if (!bucket) return;
    for (const timer of bucket) {
      clearTimeout(timer);
    }
    bucket.clear();
  }

  private cancelAllScheduled(): void {
    for (const scope of Array.from(this.scheduledTimers.keys())) {
      this.cancelScopeTimers(scope);
    }
  }
}
