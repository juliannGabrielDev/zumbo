import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioMusicService } from './audio-music.service';

interface ListenerRecord {
  type: string;
  listener: EventListenerOrEventListenerObject;
  signal?: AbortSignal;
}

class MockAudioElement {
  static instances: MockAudioElement[] = [];

  src = '';
  preload = '';
  loop = false;
  volume = 1;
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  loadCalls = 0;
  pauseCalls = 0;
  removeSrcCalls = 0;
  private listeners: ListenerRecord[] = [];
  private playHandler: (() => Promise<void>) | null = null;

  constructor(src?: string) {
    if (src) this.src = src;
    MockAudioElement.instances.push(this);
  }

  setPlayHandler(fn: () => Promise<void>): void {
    this.playHandler = fn;
  }

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions,
  ): void {
    const rec: ListenerRecord = {
      type,
      listener,
      signal: options?.signal,
    };
    this.listeners.push(rec);
    if (options?.signal) {
      options.signal.addEventListener(
        'abort',
        () => {
          this.listeners = this.listeners.filter((item) => item !== rec);
        },
        { once: true },
      );
    }
  }

  activeListenerCount(type?: string): number {
    return type
      ? this.listeners.filter((item) => item.type === type).length
      : this.listeners.length;
  }

  dispatch(type: string): void {
    for (const rec of [...this.listeners]) {
      if (rec.type !== type || rec.signal?.aborted) continue;
      if (typeof rec.listener === 'function') {
        rec.listener(new Event(type));
      } else {
        rec.listener.handleEvent(new Event(type));
      }
    }
  }

  load(): void {
    this.loadCalls++;
    // Simulate real browser emitting error if load() is called with empty src
    if (!this.src) {
      this.dispatch('error');
    }
  }

  removeAttribute(name: string): void {
    if (name === 'src') {
      this.removeSrcCalls++;
      this.src = '';
    }
  }

  pause(): void {
    this.pauseCalls++;
    this.paused = true;
  }

  async play(): Promise<void> {
    if (this.playHandler) {
      return this.playHandler();
    }
    this.paused = false;
  }
}

describe('AudioMusicService', () => {
  const originalAudio = globalThis.Audio;
  let service: AudioMusicService;

  beforeEach(() => {
    vi.useFakeTimers();
    MockAudioElement.instances = [];
    (globalThis as unknown as { Audio: typeof MockAudioElement }).Audio =
      MockAudioElement;
    TestBed.configureTestingModule({
      providers: [AudioMusicService],
    });
    service = TestBed.inject(AudioMusicService);
  });

  afterEach(() => {
    service.ngOnDestroy();
    globalThis.Audio = originalAudio;
    vi.useRealTimers();
  });

  it('preloads metadata once, records duration, and aborts listeners on ngOnDestroy without triggering error', () => {
    service.preload('lobby');
    service.preload('lobby');

    expect(MockAudioElement.instances.length).toBe(1);
    const el = MockAudioElement.instances[0];
    expect(el.activeListenerCount('loadedmetadata')).toBe(1);
    expect(el.activeListenerCount('error')).toBe(1);

    el.duration = 42.37;
    el.dispatch('loadedmetadata');
    expect(service.getTrack('lobby')?.durationSec).toBe(42.4);

    service.ngOnDestroy();
    expect(el.pauseCalls).toBe(1);
    expect(el.removeSrcCalls).toBe(1);
    expect(el.activeListenerCount()).toBe(0);
    expect(service.hasFailed('lobby')).toBe(false);
  });

  it('marks track as failed and cleans up listeners when preload emits error', () => {
    service.preload('question-01');
    const el = MockAudioElement.instances[0];

    el.dispatch('error');

    expect(service.hasFailed('question-01')).toBe(true);
    expect(service.isTrackAvailable('question-01')).toBe(false);
    expect(el.pauseCalls).toBe(1);
    expect(el.activeListenerCount()).toBe(0);
  });

  it('cancels stale async play resolution when stop() or a newer play() interrupts it', async () => {
    let resolveFirst!: () => void;
    const Original = MockAudioElement;
    class DeferredFirstAudio extends Original {
      constructor(src?: string) {
        super(src);
        if (MockAudioElement.instances.length === 1) {
          this.setPlayHandler(
            () =>
              new Promise<void>((resolve) => {
                resolveFirst = () => {
                  this.paused = false;
                  resolve();
                };
              }),
          );
        }
      }
    }
    (globalThis as unknown as { Audio: typeof DeferredFirstAudio }).Audio =
      DeferredFirstAudio;

    const firstPlay = service.play('lobby', { fadeInMs: 200 });
    service.stop(0);
    resolveFirst();

    expect(await firstPlay).toBe(false);
    expect(service.playing()).toBe(false);
    expect(service.currentTrack()).toBeNull();
  });

  it('cancels superseded crossfade timers and starts only the latest track', async () => {
    await service.play('lobby');
    expect(service.currentTrack()).toBe('lobby');
    expect(service.playing()).toBe(true);

    const firstCrossfade = service.crossfade('question-01', 600);
    const secondCrossfade = service.crossfade('leaderboard', 300);

    await vi.advanceTimersByTimeAsync(200);
    expect(await firstCrossfade).toBe(false);
    expect(await secondCrossfade).toBe(true);
    expect(service.currentTrack()).toBe('leaderboard');
    expect(service.playing()).toBe(true);
  });

  it('clears pending fade-out timer when play() starts before fade completes', async () => {
    await service.play('lobby');
    service.stop(400);
    await vi.advanceTimersByTimeAsync(150);

    const restarted = await service.play('question-02');
    expect(restarted).toBe(true);

    await vi.advanceTimersByTimeAsync(400);
    expect(service.currentTrack()).toBe('question-02');
    expect(service.playing()).toBe(true);
  });
});
