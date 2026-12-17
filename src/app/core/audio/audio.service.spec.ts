import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from './audio.service';

class MockAudioParam {
  value = 1;
  setValueAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  linearRampToValueAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  exponentialRampToValueAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  setTargetAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  cancelScheduledValues = vi.fn(() => this);
}

class MockGainNode {
  gain = new MockAudioParam();
  connect = vi.fn((dest: unknown) => dest);
  disconnect = vi.fn();
}

class MockOscillatorNode {
  type: OscillatorType = 'sine';
  frequency = new MockAudioParam();
  onended: (() => void) | null = null;
  connect = vi.fn((dest: unknown) => dest);
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class MockBiquadFilterNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new MockAudioParam();
  Q = new MockAudioParam();
  connect = vi.fn((dest: unknown) => dest);
  disconnect = vi.fn();
}

class MockBufferSourceNode {
  buffer: AudioBuffer | null = null;
  loop = false;
  onended: (() => void) | null = null;
  connect = vi.fn((dest: unknown) => dest);
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class MockAudioContext {
  state: AudioContextState = 'suspended';
  currentTime = 0;
  sampleRate = 44100;
  destination = {};
  gains: MockGainNode[] = [];
  oscillators: MockOscillatorNode[] = [];
  private listeners = new Map<string, Set<() => void>>();

  createGain = vi.fn(() => {
    const node = new MockGainNode();
    this.gains.push(node);
    return node;
  });
  createOscillator = vi.fn(() => {
    const osc = new MockOscillatorNode();
    this.oscillators.push(osc);
    return osc;
  });
  createBiquadFilter = vi.fn(() => new MockBiquadFilterNode());
  createBufferSource = vi.fn(() => new MockBufferSourceNode());
  createBuffer = vi.fn((channels: number, length: number) => ({
    numberOfChannels: channels,
    length,
    getChannelData: () => new Float32Array(length),
  }));
  resume = vi.fn(async () => {
    this.state = 'running';
    this.listeners.get('statechange')?.forEach((fn) => fn());
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  addEventListener = vi.fn((event: string, fn: () => void) => {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  });
  removeEventListener = vi.fn((event: string, fn: () => void) => {
    this.listeners.get(event)?.delete(fn);
  });
}

describe('AudioService', () => {
  const originalAudioContext = globalThis.AudioContext;
  let mockCtxInstance: MockAudioContext;

  beforeEach(() => {
    localStorage.clear();
    mockCtxInstance = new MockAudioContext();
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = vi.fn(
      function () {
        return mockCtxInstance;
      },
    );
  });

  afterEach(() => {
    (globalThis as unknown as { AudioContext: unknown }).AudioContext =
      originalAudioContext;
    localStorage.clear();
  });

  it('creates a single shared AudioContext with Master, Music, and Effects gain nodes', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);

    const unlocked = await service.unlock();
    expect(unlocked).toBe(true);
    expect(service.engineState()).toBe('running');
    expect(service.unlocked()).toBe(true);

    // MasterGain, MusicGain, EffectsGain
    expect(mockCtxInstance.gains.length).toBe(3);
    const [master, music, effects] = mockCtxInstance.gains;
    expect(music.connect).toHaveBeenCalledWith(master);
    expect(effects.connect).toHaveBeenCalledWith(master);
    expect(master.connect).toHaveBeenCalledWith(mockCtxInstance.destination);
  });

  it('updates independent channel gains when settings change', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);
    await service.unlock();

    const [master, music, effects] = mockCtxInstance.gains;
    service.settings.setMasterVolume(0.5);
    service.settings.setMusicVolume(0.2);
    service.settings.setEffectsEnabled(false);
    TestBed.flushEffects();

    expect(master.gain.setTargetAtTime).toHaveBeenCalledWith(
      0.5,
      expect.any(Number),
      expect.any(Number),
    );
    expect(music.gain.setTargetAtTime).toHaveBeenCalledWith(
      0.2,
      expect.any(Number),
      expect.any(Number),
    );
    expect(effects.gain.setTargetAtTime).toHaveBeenCalledWith(
      0,
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('prevents duplicate playback for identical dedupeKey and allows after clear', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);
    await service.unlock();

    expect(service.playEffect('UI_CLICK', { dedupeKey: 'room1:q0:click' })).toBe(true);
    expect(service.playEffect('UI_CLICK', { dedupeKey: 'room1:q0:click' })).toBe(false);

    service.clearDedupePrefix('room1:');
    // Wait past 45ms cooldown or use a different effect
    expect(service.playEffect('UI_BACK', { dedupeKey: 'room1:q0:click' })).toBe(true);
  });

  it('enforces concurrency limits and stops voices by scope', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);
    await service.unlock();

    const effectsList = [
      'UI_CLICK',
      'UI_BACK',
      'UI_ERROR',
      'PLAYER_JOIN',
      'PLAYER_LEAVE',
      'AVATAR_CHANGE',
      'AVATAR_SAVE',
      'ANSWER_SELECT',
      'QUESTION_TRANSITION',
      'SCORE_COUNT',
    ] as const;

    for (const id of effectsList) {
      service.playEffect(id);
    }

    expect(service.getActiveVoiceCount()).toBeLessThanOrEqual(8);

    service.playEffect('PODIUM_FIRST');
    expect(service.getActiveVoiceCount()).toBeGreaterThan(0);

    service.stopScope('podium');
    service.stopAll();
    expect(service.getActiveVoiceCount()).toBe(0);
  });

  it('handles missing Web Audio API gracefully', async () => {
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = undefined;
    (window as unknown as { webkitAudioContext: unknown }).webkitAudioContext =
      undefined;

    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);

    expect(service.engineState()).toBe('unsupported');
    expect(await service.unlock()).toBe(false);
    expect(service.playEffect('UI_CLICK')).toBe(false);
  });

  it('is SSR-safe and never creates AudioContext on the server', async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: PLATFORM_ID, useValue: 'server' }],
    });
    const service = TestBed.inject(AudioService);

    expect(await service.unlock()).toBe(false);
    expect(service.playEffect('UI_CLICK')).toBe(false);
    expect(globalThis.AudioContext).not.toHaveBeenCalled();
  });

  it('handles disabled or missing music resources without errors', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);

    service.music.setTrackEnabled('lobby', false);
    service.music.setTrackEnabled('victory', false);

    expect(service.music.isTrackAvailable('lobby')).toBe(false);
    expect(await service.music.play('lobby')).toBe(false);
    expect(await service.music.crossfade('victory')).toBe(false);
    service.music.stop();
    expect(service.music.playing()).toBe(false);
  });

  it('plays procedural compositions on MusicGain and stops them immediately when muted', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);
    await service.unlock();

    expect(service.playProcedural('GAME_COUNTDOWN')).toBe(true);
    expect(service.procedural.playing()).toBe(true);
    expect(service.procedural.activeComposition()).toBe('GAME_COUNTDOWN');

    // Muting stops procedural playback immediately
    service.settings.setMuted(true);
    TestBed.flushEffects();
    expect(service.procedural.playing()).toBe(false);
    expect(service.procedural.activeComposition()).toBeNull();
  });

  it('applies ducking for high-priority effects and not for low-priority SCORE_COUNT', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioService);
    await service.unlock();

    service.playProcedural('PREVIEW_A');
    const [, musicGain] = mockCtxInstance.gains;
    musicGain.gain.setTargetAtTime.mockClear();

    // Low priority SCORE_COUNT should NOT duck music
    service.playEffect('SCORE_COUNT');
    expect(musicGain.gain.setTargetAtTime).not.toHaveBeenCalled();

    // High priority NEW_LEADER SHOULD duck music
    service.playEffect('NEW_LEADER');
    expect(musicGain.gain.setTargetAtTime).toHaveBeenCalled();
  });

  it('does not tear down an in-flight music track when play() is called again for the same track', async () => {
    let resolvePlay!: () => void;
    const playSpy = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePlay = resolve;
        }),
    );
    const originalAudio = globalThis.Audio;
    (globalThis as unknown as { Audio: unknown }).Audio = vi.fn(function () {
      return {
        src: '',
        loop: false,
        preload: 'auto',
        currentTime: 0,
        duration: 60,
        volume: 1,
        paused: false,
        play: playSpy,
        pause: vi.fn(),
        load: vi.fn(),
        removeAttribute: vi.fn(),
        addEventListener: vi.fn(),
      };
    });

    try {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(AudioService);
      service.music.setTrackEnabled('lobby', true);

      const p1 = service.music.play('lobby', { fadeInMs: 1200, volume: 0.75 });
      // Calling play('lobby') again while p1 is still awaiting should not invalidate p1
      const p2 = service.music.play('lobby', { fadeInMs: 1200, volume: 0.75 });

      resolvePlay();
      expect(await p1).toBe(true);
      expect(await p2).toBe(true);
      expect(service.music.currentTrack()).toBe('lobby');
      expect(service.music.playing()).toBe(true);
    } finally {
      (globalThis as unknown as { Audio: unknown }).Audio = originalAudio;
    }
  });
});
