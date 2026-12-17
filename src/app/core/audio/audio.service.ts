import { isPlatformBrowser } from '@angular/common';
import {
  OnDestroy,
  PLATFORM_ID,
  Service,
  effect,
  inject,
  signal,
} from '@angular/core';
import { AUDIO_LIMITS, SOUND_EFFECTS_CATALOG } from './audio.constants';
import { AudioEffectsService } from './audio-effects.service';
import { AudioMusicService } from './audio-music.service';
import { AudioProceduralService } from './audio-procedural.service';
import { AudioSettingsService } from './audio-settings.service';
import type {
  AudioEngineState,
  AudioScope,
  PlaySoundOptions,
  ProceduralCompositionId,
  ProceduralPlayOptions,
  SoundEffectId,
} from './audio.types';

type AudioContextConstructor = typeof AudioContext;

/**
 * Centralized Web Audio API engine for Zumbo.
 * Maintains a single shared AudioContext with Master -> Music / Effects gain channels,
 * browser autoplay unlocking, SSR safety, ducking, dynamic tension scaling, and deduplication.
 */
@Service()
export class AudioService implements OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly settings = inject(AudioSettingsService);
  readonly effects = inject(AudioEffectsService);
  readonly music = inject(AudioMusicService);
  readonly procedural = inject(AudioProceduralService);

  private readonly _engineState = signal<AudioEngineState>(
    this.detectInitialState(),
  );
  private readonly _unlocked = signal(false);

  readonly engineState = this._engineState.asReadonly();
  readonly unlocked = this._unlocked.asReadonly();

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;

  private duckMultiplier = 1;
  private tensionMultiplier = 1;
  private duckRestoreTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly playedDedupeKeys = new Set<string>();
  private gestureListenersBound = false;
  private visibilityListener: (() => void) | null = null;
  private stateChangeListener: (() => void) | null = null;

  private readonly gestureHandler = () => {
    void this.unlock();
  };

  constructor() {
    if (this.isBrowser) {
      this.bindLifecycleListeners();
      effect(() => {
        const master = this.settings.effectiveMasterGain();
        const music = this.settings.effectiveMusicGain();
        const fx = this.settings.effectiveEffectsGain();
        this.applyChannelGains(master, music, fx);

        if (music <= 0 || master <= 0) {
          this.procedural.stop();
        }
      });
    }
  }

  /**
   * Unlocks / resumes the shared AudioContext from a valid user gesture.
   * Safe to call repeatedly and in SSR or unsupported browsers.
   */
  async unlock(): Promise<boolean> {
    if (!this.isBrowser) return false;
    const ctx = this.ensureContext();
    if (!ctx) return false;

    try {
      if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        await ctx.resume();
      }
      this.playSilentUnlockPulse(ctx);
      this.syncEngineState();
      const running = ctx.state === 'running';
      if (running) {
        this._unlocked.set(true);
        this.unbindGestureListeners();
      }
      return running;
    } catch {
      this.syncEngineState();
      return false;
    }
  }

  /**
   * Plays a synthesized sound effect through the EffectsGain channel.
   */
  playEffect(effectId: SoundEffectId, options: PlaySoundOptions = {}): boolean {
    if (!this.isBrowser) return false;
    if (options.dedupeKey && this.playedDedupeKeys.has(options.dedupeKey)) {
      return false;
    }
    if (
      this.settings.effectiveEffectsGain() <= 0 ||
      this.settings.effectiveMasterGain() <= 0
    ) {
      return false;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain) return false;

    if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      void ctx.resume().catch(() => undefined);
    }

    const meta = SOUND_EFFECTS_CATALOG[effectId];
    const priority = options.priority ?? meta.priority;

    const played = this.effects.play(ctx, this.effectsGain, effectId, options);
    if (!played) return false;

    if (options.dedupeKey) {
      this.playedDedupeKeys.add(options.dedupeKey);
    }

    if (priority === 'high') {
      this.duckMusic(
        Math.max(AUDIO_LIMITS.minDuckDurationMs, meta.durationMs),
      );
    }

    this.syncEngineState();
    return true;
  }

  /**
   * Plays a procedural musical composition through the MusicGain channel.
   */
  playProcedural(
    id: ProceduralCompositionId,
    options: ProceduralPlayOptions = {},
    dedupeKey?: string,
  ): boolean {
    if (!this.isBrowser) return false;
    if (dedupeKey && this.playedDedupeKeys.has(dedupeKey)) {
      return false;
    }
    if (
      this.settings.effectiveMusicGain() <= 0 ||
      this.settings.effectiveMasterGain() <= 0
    ) {
      return false;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.musicGain) return false;

    if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      void ctx.resume().catch(() => undefined);
    }

    const played = this.procedural.play(id, options);
    if (played && dedupeKey) {
      this.playedDedupeKeys.add(dedupeKey);
    }
    this.syncEngineState();
    return played;
  }

  stopProcedural(): void {
    this.procedural.stop();
  }

  /**
   * Temporarily scales music channel gain during final-5-second urgency without altering user preferences.
   */
  setMusicTensionMultiplier(multiplier: number): void {
    this.tensionMultiplier = Math.min(1, Math.max(0.1, multiplier));
    if (!this.ctx || !this.musicGain) return;
    this.musicGain.gain.setTargetAtTime(
      this.computedMusicChannelGain(),
      this.ctx.currentTime,
      0.06,
    );
  }

  resetMusicTension(): void {
    this.setMusicTensionMultiplier(1);
  }

  triggerDucking(durationMs = 700): void {
    this.duckMusic(durationMs, true);
  }

  testSound(): boolean {
    void this.unlock();
    return this.playEffect('ANSWER_CORRECT');
  }

  stopScope(scope: AudioScope): void {
    this.effects.stopScope(scope);
  }

  stopAll(): void {
    this.effects.stopAll();
    this.procedural.stop();
    this.music.stop(0);
    this.clearDuckTimer();
    this.duckMultiplier = 1;
    this.tensionMultiplier = 1;
    this.applyChannelGains(
      this.settings.effectiveMasterGain(),
      this.settings.effectiveMusicGain(),
      this.settings.effectiveEffectsGain(),
    );
  }

  hasDedupeKey(key: string): boolean {
    return this.playedDedupeKeys.has(key);
  }

  markDedupeKey(key: string): void {
    this.playedDedupeKeys.add(key);
  }

  clearDedupePrefix(prefix: string): void {
    for (const key of Array.from(this.playedDedupeKeys)) {
      if (key.startsWith(prefix)) {
        this.playedDedupeKeys.delete(key);
      }
    }
  }

  resetDedupe(): void {
    this.playedDedupeKeys.clear();
  }

  getActiveVoiceCount(): number {
    return this.effects.getActiveVoiceCount();
  }

  ngOnDestroy(): void {
    this.unbindGestureListeners();
    this.unbindVisibilityListener();
    this.stopAll();
    if (this.ctx) {
      if (this.stateChangeListener) {
        this.ctx.removeEventListener('statechange', this.stateChangeListener);
        this.stateChangeListener = null;
      }
      if (this.ctx.state !== 'closed') {
        void this.ctx.close().catch(() => undefined);
      }
      this.ctx = null;
      this.masterGain = null;
      this.musicGain = null;
      this.effectsGain = null;
      this._engineState.set('closed');
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.isBrowser) return null;
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.ctx;
    }

    const Ctor = this.resolveAudioContextCtor();
    if (!Ctor) {
      this._engineState.set('unsupported');
      return null;
    }

    try {
      const ctx = new Ctor();
      const masterGain = ctx.createGain();
      const musicGain = ctx.createGain();
      const effectsGain = ctx.createGain();

      musicGain.connect(masterGain);
      effectsGain.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.musicGain = musicGain;
      this.effectsGain = effectsGain;

      this.applyImmediateGains();
      this.music.attachSink(ctx, musicGain);
      this.procedural.attachSink(ctx, musicGain);

      this.stateChangeListener = () => this.syncEngineState();
      ctx.addEventListener('statechange', this.stateChangeListener);
      this.syncEngineState();

      if (ctx.state === 'running') {
        this._unlocked.set(true);
      }

      return ctx;
    } catch {
      this._engineState.set('unsupported');
      return null;
    }
  }

  private resolveAudioContextCtor(): AudioContextConstructor | null {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as {
      AudioContext?: AudioContextConstructor;
      webkitAudioContext?: AudioContextConstructor;
    };
    return win.AudioContext ?? win.webkitAudioContext ?? null;
  }

  private detectInitialState(): AudioEngineState {
    if (!this.isBrowser) return 'uninitialized';
    return this.resolveAudioContextCtor() ? 'uninitialized' : 'unsupported';
  }

  private syncEngineState(): void {
    if (!this.ctx) return;
    const state = this.ctx.state as string;
    if (state === 'running') {
      this._engineState.set('running');
      this._unlocked.set(true);
    } else if (state === 'closed') {
      this._engineState.set('closed');
    } else {
      this._engineState.set('suspended');
    }
  }

  private computedMusicChannelGain(): number {
    return (
      this.settings.effectiveMusicGain() *
      this.duckMultiplier *
      this.tensionMultiplier
    );
  }

  private applyImmediateGains(): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.effectsGain) {
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.setValueAtTime(
      this.settings.effectiveMasterGain(),
      now,
    );
    this.musicGain.gain.setValueAtTime(this.computedMusicChannelGain(), now);
    this.effectsGain.gain.setValueAtTime(
      this.settings.effectiveEffectsGain(),
      now,
    );
  }

  private applyChannelGains(
    master: number,
    music: number,
    effects: number,
  ): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.effectsGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const tc = AUDIO_LIMITS.volumeRampSeconds;
    this.masterGain.gain.setTargetAtTime(master, now, tc);
    this.musicGain.gain.setTargetAtTime(
      music * this.duckMultiplier * this.tensionMultiplier,
      now,
      tc,
    );
    this.effectsGain.gain.setTargetAtTime(effects, now, tc);
  }

  private duckMusic(durationMs: number, force = false): void {
    if (!this.ctx || !this.musicGain) return;
    const hasMusic = this.music.playing() || this.procedural.playing();
    if (
      (!force && !hasMusic) ||
      this.settings.effectiveMusicGain() <= 0
    ) {
      return;
    }

    this.clearDuckTimer();
    this.duckMultiplier = AUDIO_LIMITS.duckGainFactor;
    const now = this.ctx.currentTime;
    this.musicGain.gain.setTargetAtTime(
      this.computedMusicChannelGain(),
      now,
      AUDIO_LIMITS.duckFadeDownSeconds,
    );

    this.duckRestoreTimer = setTimeout(() => {
      this.duckRestoreTimer = null;
      this.duckMultiplier = 1;
      if (this.ctx && this.musicGain) {
        this.musicGain.gain.setTargetAtTime(
          this.computedMusicChannelGain(),
          this.ctx.currentTime,
          AUDIO_LIMITS.duckFadeUpSeconds,
        );
      }
    }, durationMs);
  }

  private clearDuckTimer(): void {
    if (this.duckRestoreTimer !== null) {
      clearTimeout(this.duckRestoreTimer);
      this.duckRestoreTimer = null;
    }
  }

  private playSilentUnlockPulse(ctx: AudioContext): void {
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      // Ignore silent buffer unlock failures
    }
  }

  private bindLifecycleListeners(): void {
    if (typeof document === 'undefined') return;

    if (!this.gestureListenersBound) {
      this.gestureListenersBound = true;
      document.addEventListener('pointerdown', this.gestureHandler, {
        passive: true,
      });
      document.addEventListener('keydown', this.gestureHandler, {
        passive: true,
      });
      document.addEventListener('touchstart', this.gestureHandler, {
        passive: true,
      });
    }

    this.visibilityListener = () => {
      if (!this.ctx) return;
      if (document.visibilityState === 'visible' && this._unlocked()) {
        if (
          this.ctx.state === 'suspended' ||
          (this.ctx.state as string) === 'interrupted'
        ) {
          void this.ctx
            .resume()
            .then(() => this.syncEngineState())
            .catch(() => undefined);
        }
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  private unbindGestureListeners(): void {
    if (!this.gestureListenersBound || typeof document === 'undefined') return;
    this.gestureListenersBound = false;
    document.removeEventListener('pointerdown', this.gestureHandler);
    document.removeEventListener('keydown', this.gestureHandler);
    document.removeEventListener('touchstart', this.gestureHandler);
  }

  private unbindVisibilityListener(): void {
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }
}
