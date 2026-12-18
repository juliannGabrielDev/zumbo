import { isPlatformBrowser } from '@angular/common';
import {
  OnDestroy,
  PLATFORM_ID,
  Service,
  inject,
  signal,
} from '@angular/core';
import { MUSIC_TRACKS_REGISTRY } from './audio.constants';
import type {
  MusicPlayOptions,
  MusicTrackId,
  MusicTrackMeta,
} from './audio.types';

interface ActiveTrack {
  id: MusicTrackId;
  element: HTMLAudioElement;
  sourceNode: MediaElementAudioSourceNode | null;
  trackGain: GainNode | null;
  volume: number;
  events: AbortController;
}

interface PreloadedTrack {
  element: HTMLAudioElement;
  events: AbortController;
}

const MIN_GAIN = 0.0001;

/**
 * Manages external music track registry, selective preloading, HTMLAudioElement playback,
 * metadata duration tracking, smooth fade/crossfade transitions, and graceful missing-file handling.
 */
@Service()
export class AudioMusicService implements OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly registry = new Map<MusicTrackId, MusicTrackMeta>(
    Object.entries(MUSIC_TRACKS_REGISTRY).map(([id, meta]) => [
      id as MusicTrackId,
      { ...meta },
    ]),
  );

  private readonly failedTracks = new Set<MusicTrackId>();
  private readonly preloadedElements = new Map<MusicTrackId, PreloadedTrack>();
  private readonly _currentTrack = signal<MusicTrackId | null>(null);
  private readonly _playing = signal(false);
  private readonly _tracks = signal<readonly MusicTrackMeta[]>(this.snapshotTracks());

  readonly currentTrack = this._currentTrack.asReadonly();
  readonly playing = this._playing.asReadonly();
  readonly tracks = this._tracks.asReadonly();

  private ctx: AudioContext | null = null;
  private destination: GainNode | null = null;
  private current: ActiveTrack | null = null;
  private loadGeneration = 0;
  private masterTrackVolume = 1;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private crossfadeTimer: ReturnType<typeof setTimeout> | null = null;
  private crossfadeResolve: (() => void) | null = null;

  attachSink(ctx: AudioContext, destination: GainNode): void {
    this.ctx = ctx;
    this.destination = destination;
    if (this.current && !this.current.sourceNode) {
      this.connectElementToGraph(this.current);
    }
  }

  getTracks(): readonly MusicTrackMeta[] {
    return this._tracks();
  }

  getTrack(id: MusicTrackId): MusicTrackMeta | undefined {
    const track = this.registry.get(id);
    return track ? { ...track } : undefined;
  }

  getAvailableTrackIds(): ReadonlySet<MusicTrackId> {
    const available = new Set<MusicTrackId>();
    for (const [id, meta] of this.registry.entries()) {
      if (meta.enabled && !this.failedTracks.has(id)) {
        available.add(id);
      }
    }
    return available;
  }

  isTrackAvailable(id: MusicTrackId): boolean {
    const track = this.registry.get(id);
    return Boolean(track?.enabled && !this.failedTracks.has(id));
  }

  setTrackEnabled(id: MusicTrackId, enabled: boolean): void {
    const track = this.registry.get(id);
    if (!track) return;
    track.enabled = enabled;
    if (enabled) {
      this.failedTracks.delete(id);
    }
    this._tracks.set(this.snapshotTracks());
  }

  hasFailed(id: MusicTrackId): boolean {
    return this.failedTracks.has(id);
  }

  preload(id: MusicTrackId): void {
    if (!this.isBrowser || typeof Audio === 'undefined') return;
    const track = this.registry.get(id);
    if (!track || !track.enabled || this.failedTracks.has(id)) return;
    if (this.preloadedElements.has(id) || this.current?.id === id) return;

    try {
      const el = new Audio();
      const events = new AbortController();
      el.preload = 'metadata';
      el.src = track.src;
      el.addEventListener(
        'loadedmetadata',
        () => {
          this.recordDuration(id, el.duration);
        },
        { once: true, signal: events.signal },
      );
      el.addEventListener(
        'error',
        () => {
          events.abort();
          this.failedTracks.add(id);
          this.preloadedElements.delete(id);
          this.disposeAudioElement(el);
          this._tracks.set(this.snapshotTracks());
        },
        { once: true, signal: events.signal },
      );
      el.load();
      this.preloadedElements.set(id, { element: el, events });
    } catch {
      this.failedTracks.add(id);
    }
  }

  async play(
    id: MusicTrackId,
    options: MusicPlayOptions = {},
  ): Promise<boolean> {
    if (!this.isBrowser || typeof Audio === 'undefined') return false;
    const track = this.registry.get(id);
    if (!track || !track.enabled || this.failedTracks.has(id)) {
      return false;
    }

    this.clearFadeTimer();
    this.clearCrossfadeTimer();

    if (this.current?.id === id) {
      const active = this.current;
      const targetVol = Math.min(1, Math.max(0, options.volume ?? active.volume));
      active.volume = targetVol;
      active.element.loop = options.loop ?? track.loop;

      if (!active.element.paused) {
        this.rampTrackGain(
          active,
          Math.max(MIN_GAIN, targetVol * this.masterTrackVolume),
          options.fadeInMs ?? 150,
        );
        return true;
      }

      const generation = this.loadGeneration;
      try {
        if (options.fadeInMs && options.fadeInMs > 0) {
          this.fadeIn(options.fadeInMs);
        } else {
          this.rampTrackGain(
            active,
            Math.max(MIN_GAIN, targetVol * this.masterTrackVolume),
            25,
          );
        }
        await active.element.play();
        if (generation !== this.loadGeneration || this.current !== active) {
          return false;
        }
        this._playing.set(true);
        return true;
      } catch {
        return false;
      }
    }

    const generation = ++this.loadGeneration;
    this.teardownCurrent();

    const startMutedForFade = Boolean(options.fadeInMs && options.fadeInMs > 0);
    const active = this.createActiveTrack(id, track, options, startMutedForFade);
    if (!active) return false;

    this.current = active;
    this._currentTrack.set(id);

    try {
      if (startMutedForFade && options.fadeInMs) {
        this.fadeIn(options.fadeInMs);
      }
      await active.element.play();
      if (generation !== this.loadGeneration || this.current !== active) {
        if (this.current === active) {
          this.teardownCurrent();
        }
        return false;
      }
      this._playing.set(true);
      return true;
    } catch {
      if (this.current === active) {
        this._playing.set(false);
      }
      return false;
    }
  }

  pause(): void {
    this.loadGeneration++;
    this.clearFadeTimer();
    this.clearCrossfadeTimer();
    if (!this.current) return;
    try {
      this.current.element.pause();
    } catch {
      // Ignore pause errors
    }
    this._playing.set(false);
  }

  stop(fadeOutMs = 0): void {
    this.loadGeneration++;
    this.clearFadeTimer();
    this.clearCrossfadeTimer();
    if (!this.current) {
      this._playing.set(false);
      this._currentTrack.set(null);
      return;
    }

    if (fadeOutMs > 0) {
      const target = this.current;
      this.rampTrackGain(target, MIN_GAIN, fadeOutMs);
      this.fadeTimer = setTimeout(() => {
        this.fadeTimer = null;
        if (this.current === target) {
          this.teardownCurrent();
        }
      }, fadeOutMs + 20);
      return;
    }

    this.teardownCurrent();
  }

  fadeIn(durationMs: number): void {
    if (!this.current) return;
    const targetGain = Math.max(
      MIN_GAIN,
      this.current.volume * this.masterTrackVolume,
    );
    if (this.current.trackGain && this.ctx) {
      const now = this.ctx.currentTime;
      const end = now + Math.max(0.01, durationMs / 1000);
      this.current.trackGain.gain.cancelScheduledValues(now);
      this.current.trackGain.gain.setValueAtTime(MIN_GAIN, now);
      this.current.trackGain.gain.linearRampToValueAtTime(targetGain, end);
    } else {
      this.current.element.volume = Math.min(1, Math.max(0, targetGain));
    }
  }

  fadeOut(durationMs: number): void {
    if (!this.current) return;
    this.rampTrackGain(this.current, MIN_GAIN, durationMs);
  }

  async crossfade(
    nextId: MusicTrackId,
    durationMs = 500,
    options: MusicPlayOptions = {},
  ): Promise<boolean> {
    if (!this.isTrackAvailable(nextId)) {
      return false;
    }
    if (this.current?.id === nextId && this._playing()) {
      return this.play(nextId, {
        ...options,
        fadeInMs: options.fadeInMs ?? durationMs,
      });
    }

    this.clearCrossfadeTimer();
    const generation = ++this.loadGeneration;
    if (this.current && this.current.id !== nextId) {
      const fadeHalf = Math.max(80, Math.floor(durationMs / 2));
      this.fadeOut(fadeHalf);
      await new Promise<void>((resolve) => {
        this.crossfadeResolve = resolve;
        this.crossfadeTimer = setTimeout(() => {
          this.crossfadeTimer = null;
          this.crossfadeResolve = null;
          resolve();
        }, fadeHalf);
      });
      if (generation !== this.loadGeneration) {
        return false;
      }
    }
    return this.play(nextId, {
      ...options,
      fadeInMs: options.fadeInMs ?? Math.max(80, Math.floor(durationMs / 2)),
    });
  }

  setLoop(loop: boolean): void {
    if (this.current) {
      this.current.element.loop = loop;
    }
  }

  setVolume(volume: number): void {
    const clamped = Math.min(1, Math.max(0, volume));
    this.masterTrackVolume = clamped;
    if (this.current) {
      this.rampTrackGain(
        this.current,
        Math.max(MIN_GAIN, this.current.volume * clamped),
        25,
      );
    }
  }

  ngOnDestroy(): void {
    this.stop(0);
    for (const preloaded of this.preloadedElements.values()) {
      preloaded.events.abort();
      this.disposeAudioElement(preloaded.element);
    }
    this.preloadedElements.clear();
  }

  private createActiveTrack(
    id: MusicTrackId,
    meta: MusicTrackMeta,
    options: MusicPlayOptions,
    startMutedForFade = false,
  ): ActiveTrack | null {
    try {
      const cached = this.preloadedElements.get(id);
      this.preloadedElements.delete(id);
      cached?.events.abort();

      const element = cached?.element ?? new Audio(meta.src);
      element.loop = options.loop ?? meta.loop;
      element.preload = 'auto';
      element.currentTime = 0;

      const volume = Math.min(1, Math.max(0, options.volume ?? 1));
      const events = new AbortController();
      const active: ActiveTrack = {
        id,
        element,
        sourceNode: null,
        trackGain: null,
        volume,
        events,
      };

      if (Number.isFinite(element.duration) && element.duration > 0) {
        this.recordDuration(id, element.duration);
      } else {
        element.addEventListener(
          'loadedmetadata',
          () => {
            this.recordDuration(id, element.duration);
          },
          { once: true, signal: events.signal },
        );
      }

      element.addEventListener(
        'error',
        () => {
          this.failedTracks.add(id);
          this._tracks.set(this.snapshotTracks());
          if (this.current === active) {
            this.teardownCurrent();
          }
        },
        { once: true, signal: events.signal },
      );

      element.addEventListener(
        'ended',
        () => {
          if (this.current === active && !element.loop) {
            this._playing.set(false);
          }
        },
        { signal: events.signal },
      );

      this.connectElementToGraph(active, startMutedForFade);
      return active;
    } catch {
      this.failedTracks.add(id);
      return null;
    }
  }

  private recordDuration(id: MusicTrackId, duration: number): void {
    if (!Number.isFinite(duration) || duration <= 0) return;
    const track = this.registry.get(id);
    if (!track) return;
    track.durationSec = Math.round(duration * 10) / 10;
    this._tracks.set(this.snapshotTracks());
  }

  private snapshotTracks(): MusicTrackMeta[] {
    return Array.from(this.registry.values()).map((track) => ({ ...track }));
  }

  private connectElementToGraph(
    active: ActiveTrack,
    startMutedForFade = false,
  ): void {
    const initialGain = startMutedForFade
      ? MIN_GAIN
      : Math.max(MIN_GAIN, active.volume * this.masterTrackVolume);

    if (!this.ctx || !this.destination) {
      active.element.volume = startMutedForFade
        ? 0
        : active.volume * this.masterTrackVolume;
      return;
    }

    try {
      const sourceNode = this.ctx.createMediaElementSource(active.element);
      const trackGain = this.ctx.createGain();
      trackGain.gain.setValueAtTime(initialGain, this.ctx.currentTime);
      sourceNode.connect(trackGain);
      trackGain.connect(this.destination);

      active.sourceNode = sourceNode;
      active.trackGain = trackGain;
      active.element.volume = 1;
    } catch {
      active.element.volume = startMutedForFade
        ? 0
        : active.volume * this.masterTrackVolume;
    }
  }

  private rampTrackGain(
    active: ActiveTrack,
    target: number,
    durationMs: number,
  ): void {
    if (active.trackGain && this.ctx) {
      const now = this.ctx.currentTime;
      const end = now + Math.max(0.01, durationMs / 1000);
      active.trackGain.gain.cancelScheduledValues(now);
      active.trackGain.gain.setValueAtTime(
        Math.max(MIN_GAIN, active.trackGain.gain.value),
        now,
      );
      active.trackGain.gain.linearRampToValueAtTime(
        Math.max(MIN_GAIN, target),
        end,
      );
    } else {
      active.element.volume = Math.min(1, Math.max(0, target));
    }
  }

  private teardownCurrent(): void {
    const target = this.current;
    this.current = null;
    this._playing.set(false);
    this._currentTrack.set(null);
    if (!target) return;

    // Abort listeners before clearing src so element.load() does not trigger an error event
    target.events.abort();
    this.disposeAudioElement(target.element);

    try {
      target.sourceNode?.disconnect();
      target.trackGain?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  private disposeAudioElement(element: HTMLAudioElement): void {
    try {
      element.pause();
      element.removeAttribute?.('src');
      element.load();
    } catch {
      // Ignore cleanup errors
    }
  }

  private clearFadeTimer(): void {
    if (this.fadeTimer !== null) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private clearCrossfadeTimer(): void {
    if (this.crossfadeTimer !== null) {
      clearTimeout(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
    if (this.crossfadeResolve) {
      const resolve = this.crossfadeResolve;
      this.crossfadeResolve = null;
      resolve();
    }
  }
}
