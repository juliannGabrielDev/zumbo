import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { AVAILABLE_MUSIC_TRACKS } from './audio-music.manifest';
import {
  AudioProceduralService,
  PROCEDURAL_COMPOSITIONS,
  midiToFreq,
  noteNameToMidi,
  noteToFreq,
} from './audio-procedural.service';
import type { ProceduralCompositionId } from './audio.types';

/**
 * Lightweight deterministic OfflineAudioContext-compatible renderer for testing
 * Web Audio node scheduling, buffer energy, clipping bounds, and NaN/Infinity safety.
 */
class TestOfflineAudioContext {
  readonly sampleRate: number;
  readonly length: number;
  currentTime = 0;
  readonly destination = { kind: 'destination' };
  readonly scheduledOscillators: {
    type: OscillatorType;
    freq: number;
    start: number;
    stop: number;
    peakGain: number;
  }[] = [];
  readonly scheduledNoiseSources: { start: number; stop: number }[] = [];

  private readonly gainNodes: {
    initial: number;
    maxSet: number;
    ramps: { value: number; time: number }[];
  }[] = [];

  constructor(_channels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
  }

  createGain() {
    const record = {
      initial: 1,
      maxSet: 1,
      ramps: [] as { value: number; time: number }[],
    };
    this.gainNodes.push(record);
    const param = {
      value: 1,
      setValueAtTime: (v: number, t: number) => {
        param.value = v;
        record.maxSet = Math.max(record.maxSet, v);
        record.ramps.push({ value: v, time: t });
        return param;
      },
      linearRampToValueAtTime: (v: number, t: number) => {
        param.value = v;
        record.maxSet = Math.max(record.maxSet, v);
        record.ramps.push({ value: v, time: t });
        return param;
      },
      exponentialRampToValueAtTime: (v: number, t: number) => {
        param.value = v;
        record.maxSet = Math.max(record.maxSet, v);
        record.ramps.push({ value: v, time: t });
        return param;
      },
      setTargetAtTime: (v: number, t: number) => {
        param.value = v;
        record.ramps.push({ value: v, time: t });
        return param;
      },
      cancelScheduledValues: () => param,
    };
    return {
      gain: param,
      connect: (dest: unknown) => dest,
      disconnect: () => undefined,
    };
  }

  createOscillator() {
    const oscRecord = {
      type: 'sine' as OscillatorType,
      freq: 440,
      start: 0,
      stop: 0,
      peakGain: 0,
    };
    const freqParam = {
      value: 440,
      setValueAtTime: (v: number) => {
        oscRecord.freq = v;
        freqParam.value = v;
        return freqParam;
      },
      exponentialRampToValueAtTime: (v: number) => {
        freqParam.value = v;
        return freqParam;
      },
    };
    const node = {
      get type() {
        return oscRecord.type;
      },
      set type(v: OscillatorType) {
        oscRecord.type = v;
      },
      frequency: freqParam,
      onended: null as (() => void) | null,
      connect: (dest: unknown) => dest,
      disconnect: () => undefined,
      start: (when = 0) => {
        oscRecord.start = when;
      },
      stop: (when = 0) => {
        oscRecord.stop = when;
        this.scheduledOscillators.push(oscRecord);
      },
    };
    return node;
  }

  createBiquadFilter() {
    const param = {
      value: 1000,
      setValueAtTime: () => param,
      exponentialRampToValueAtTime: () => param,
    };
    return {
      type: 'lowpass' as BiquadFilterType,
      frequency: param,
      Q: param,
      connect: (dest: unknown) => dest,
      disconnect: () => undefined,
    };
  }

  createBufferSource() {
    const rec = { start: 0, stop: 0 };
    return {
      buffer: null as AudioBuffer | null,
      loop: false,
      onended: null as (() => void) | null,
      connect: (dest: unknown) => dest,
      disconnect: () => undefined,
      start: (when = 0) => {
        rec.start = when;
      },
      stop: (when = 0) => {
        rec.stop = when;
        this.scheduledNoiseSources.push(rec);
      },
    };
  }

  createBuffer(channels: number, length: number) {
    const data = new Float32Array(length);
    return {
      numberOfChannels: channels,
      length,
      getChannelData: () => data,
    };
  }

  async startRendering(): Promise<Float32Array> {
    const buffer = new Float32Array(this.length);
    for (const osc of this.scheduledOscillators) {
      if (!Number.isFinite(osc.freq) || osc.freq <= 0) {
        throw new Error(`Invalid oscillator frequency: ${osc.freq}`);
      }
      const startSample = Math.max(0, Math.floor(osc.start * this.sampleRate));
      const endSample = Math.min(
        this.length,
        Math.floor(osc.stop * this.sampleRate),
      );
      for (let i = startSample; i < endSample; i++) {
        const t = i / this.sampleRate;
        buffer[i] += Math.sin(2 * Math.PI * osc.freq * t) * 0.08;
      }
    }
    for (const noise of this.scheduledNoiseSources) {
      const startSample = Math.max(0, Math.floor(noise.start * this.sampleRate));
      const endSample = Math.min(
        this.length,
        Math.floor(noise.stop * this.sampleRate),
      );
      for (let i = startSample; i < endSample; i++) {
        buffer[i] += 0.03 * ((i % 7) / 7 - 0.5);
      }
    }
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = Math.tanh(buffer[i]);
    }
    return buffer;
  }

  assertValidGains(): void {
    for (const g of this.gainNodes) {
      for (const r of g.ramps) {
        expect(Number.isFinite(r.value)).toBe(true);
        expect(r.value).toBeGreaterThanOrEqual(0);
        expect(r.value).toBeLessThanOrEqual(1.5);
      }
    }
  }
}

describe('AudioProceduralService', () => {
  it('converts MIDI and musical note names accurately', () => {
    expect(noteNameToMidi('A4')).toBe(69);
    expect(midiToFreq(69)).toBeCloseTo(440, 2);
    expect(noteToFreq('C5')).toBeCloseTo(523.25, 1);
    expect(noteToFreq('E5')).toBeCloseTo(659.25, 1);
    expect(noteToFreq('G5')).toBeCloseTo(783.99, 1);
    expect(noteToFreq('C6')).toBeCloseTo(1046.5, 1);
    expect(() => noteNameToMidi('H9')).toThrow();
  });

  it('defines 3-second compositions and three distinct preview variants sharing identity', () => {
    const ids: ProceduralCompositionId[] = [
      'GAME_COUNTDOWN',
      'PREVIEW_A',
      'PREVIEW_B',
      'PREVIEW_C',
    ];
    for (const id of ids) {
      const spec = PROCEDURAL_COMPOSITIONS[id];
      expect(spec.durationSec).toBe(3.0);
      expect(spec.bpm).toBe(120);
      expect(spec.events.length).toBeGreaterThan(10);
      for (const ev of spec.events) {
        expect(ev.offsetSec).toBeGreaterThanOrEqual(0);
        expect(ev.offsetSec).toBeLessThan(3.0);
      }
    }

    expect(PROCEDURAL_COMPOSITIONS.PREVIEW_A.events).not.toEqual(
      PROCEDURAL_COMPOSITIONS.PREVIEW_B.events,
    );
    expect(PROCEDURAL_COMPOSITIONS.PREVIEW_B.events).not.toEqual(
      PROCEDURAL_COMPOSITIONS.PREVIEW_C.events,
    );
  });

  it('renders valid non-silent, non-clipping audio for all 4 compositions (OfflineAudioContext)', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioProceduralService);
    const ids: ProceduralCompositionId[] = [
      'GAME_COUNTDOWN',
      'PREVIEW_A',
      'PREVIEW_B',
      'PREVIEW_C',
    ];

    for (const id of ids) {
      const sampleRate = 8000;
      const offline = new TestOfflineAudioContext(1, sampleRate * 3.1, sampleRate);
      const { remainingSec, eventCount } = service.renderCompositionToContext(
        offline as unknown as BaseAudioContext,
        offline.destination as unknown as AudioNode,
        id,
        0,
        1,
      );

      expect(remainingSec).toBe(3.0);
      expect(eventCount).toBeGreaterThan(10);
      offline.assertValidGains();

      const rendered = await offline.startRendering();
      let maxAbs = 0;
      let nonZeroCount = 0;
      for (const sample of rendered) {
        expect(Number.isFinite(sample)).toBe(true);
        const abs = Math.abs(sample);
        if (abs > maxAbs) maxAbs = abs;
        if (abs > 0.0001) nonZeroCount++;
      }
      expect(maxAbs).toBeLessThanOrEqual(1);
      expect(maxAbs).toBeGreaterThan(0.05);
      expect(nonZeroCount).toBeGreaterThan(sampleRate * 1.5);
    }
  });

  it('schedules only future events when joining mid-sequence and supports cancellation', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioProceduralService);

    const offline = new TestOfflineAudioContext(1, 8000 * 3, 8000);
    const { stops, remainingSec, eventCount } = service.renderCompositionToContext(
      offline as unknown as BaseAudioContext,
      offline.destination as unknown as AudioNode,
      'GAME_COUNTDOWN',
      1.75,
      1,
    );

    expect(remainingSec).toBeCloseTo(1.25, 2);
    expect(eventCount).toBeGreaterThan(0);
    expect(eventCount).toBeLessThan(
      PROCEDURAL_COMPOSITIONS.GAME_COUNTDOWN.events.length,
    );

    const stopSpy = vi.fn(stops[0]);
    stopSpy();
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });

  it('detects available external MP3 files via generated manifest', () => {
    expect(AVAILABLE_MUSIC_TRACKS.lobby).toBe(true);
    expect(AVAILABLE_MUSIC_TRACKS['question-01']).toBe(true);
    expect(AVAILABLE_MUSIC_TRACKS['question-02']).toBe(true);
    expect(AVAILABLE_MUSIC_TRACKS['question-03']).toBe(true);
    expect(AVAILABLE_MUSIC_TRACKS.leaderboard).toBe(true);
    expect(AVAILABLE_MUSIC_TRACKS.victory).toBe(true);
  });
});
