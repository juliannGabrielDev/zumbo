import { Service } from '@angular/core';
import { AUDIO_LIMITS, SOUND_EFFECTS_CATALOG } from './audio.constants';
import type {
  AudioPriority,
  AudioScope,
  PlaySoundOptions,
  SoundEffectId,
} from './audio.types';

interface ActiveVoice {
  id: number;
  effectId: SoundEffectId;
  priority: AudioPriority;
  scope: AudioScope;
  startedAt: number;
  stop: () => void;
}

interface ToneOptions {
  freq: number;
  endFreq?: number;
  startOffsetSec?: number;
  durationSec: number;
  type?: OscillatorType;
  gain?: number;
  attackSec?: number;
  filterFreq?: number;
  filterType?: BiquadFilterType;
}

interface NoiseOptions {
  startOffsetSec?: number;
  durationSec: number;
  gain?: number;
  filterType?: BiquadFilterType;
  startFreq?: number;
  endFreq?: number;
  q?: number;
}

const PRIORITY_RANK: Record<AudioPriority, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

const MIN_EXP_GAIN = 0.0001;

/**
 * Programmatic Web Audio API synthesizer for Zumbo's 23 retro-modern arcade effects.
 * Manages voice concurrency, per-effect cooldowns, node cleanup, and scope cancellation.
 */
@Service()
export class AudioEffectsService {
  private nextVoiceId = 1;
  private readonly activeVoices = new Map<number, ActiveVoice>();
  private readonly lastPlayedAt = new Map<SoundEffectId, number>();
  private noiseBufferCache = new WeakMap<AudioContext, AudioBuffer>();

  /**
   * Synthesizes and plays an effect into the provided destination GainNode.
   * Returns true if playback was scheduled, false if skipped by cooldown or concurrency limits.
   */
  play(
    ctx: AudioContext,
    destination: AudioNode,
    effectId: SoundEffectId,
    options: PlaySoundOptions = {},
  ): boolean {
    const meta = SOUND_EFFECTS_CATALOG[effectId];
    if (!meta) return false;

    const nowMs = Date.now();
    const lastMs = this.lastPlayedAt.get(effectId) ?? 0;
    if (nowMs - lastMs < meta.cooldownMs) {
      return false;
    }

    const priority = options.priority ?? meta.priority;
    const scope = options.scope ?? meta.scope;

    this.pruneExpiredVoices();
    if (!this.ensureVoiceSlot(priority)) {
      return false;
    }

    this.lastPlayedAt.set(effectId, nowMs);

    const voiceId = this.nextVoiceId++;
    const stopCallbacks: (() => void)[] = [];
    const gainScale = Math.min(1.5, Math.max(0.05, options.gainScale ?? 1));

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(gainScale, ctx.currentTime);
    voiceGain.connect(destination);

    const cleanupVoice = () => {
      this.activeVoices.delete(voiceId);
      for (const stop of stopCallbacks) {
        try {
          stop();
        } catch {
          // Ignore already-stopped nodes
        }
      }
      try {
        voiceGain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };

    this.activeVoices.set(voiceId, {
      id: voiceId,
      effectId,
      priority,
      scope,
      startedAt: nowMs,
      stop: cleanupVoice,
    });

    try {
      const totalSec = this.synthesize(
        ctx,
        voiceGain,
        effectId,
        options,
        stopCallbacks,
      );
      const cleanupTimer = setTimeout(
        cleanupVoice,
        Math.ceil(totalSec * 1000) + 60,
      );
      stopCallbacks.push(() => clearTimeout(cleanupTimer));
      return true;
    } catch {
      cleanupVoice();
      return false;
    }
  }

  stopScope(scope: AudioScope): void {
    for (const voice of Array.from(this.activeVoices.values())) {
      if (voice.scope === scope) {
        voice.stop();
      }
    }
  }

  stopAll(): void {
    for (const voice of Array.from(this.activeVoices.values())) {
      voice.stop();
    }
    this.activeVoices.clear();
  }

  getActiveVoiceCount(): number {
    this.pruneExpiredVoices();
    return this.activeVoices.size;
  }

  private ensureVoiceSlot(incomingPriority: AudioPriority): boolean {
    if (this.activeVoices.size < AUDIO_LIMITS.maxConcurrentEffects) {
      return true;
    }

    let lowest: ActiveVoice | null = null;
    for (const voice of this.activeVoices.values()) {
      if (
        !lowest ||
        PRIORITY_RANK[voice.priority] < PRIORITY_RANK[lowest.priority] ||
        (voice.priority === lowest.priority &&
          voice.startedAt < lowest.startedAt)
      ) {
        lowest = voice;
      }
    }

    if (
      lowest &&
      PRIORITY_RANK[incomingPriority] > PRIORITY_RANK[lowest.priority]
    ) {
      lowest.stop();
      return true;
    }

    return incomingPriority === 'high';
  }

  private pruneExpiredVoices(): void {
    const now = Date.now();
    for (const voice of Array.from(this.activeVoices.values())) {
      const maxDuration = SOUND_EFFECTS_CATALOG[voice.effectId].durationMs + 250;
      if (now - voice.startedAt > maxDuration) {
        voice.stop();
      }
    }
  }

  private synthesize(
    ctx: AudioContext,
    dest: AudioNode,
    effectId: SoundEffectId,
    options: PlaySoundOptions,
    stops: (() => void)[],
  ): number {
    switch (effectId) {
      case 'UI_CLICK':
        this.playTone(
          ctx,
          dest,
          {
            freq: 650,
            endFreq: 850,
            durationSec: 0.08,
            type: 'triangle',
            gain: 0.22,
            attackSec: 0.005,
          },
          stops,
        );
        return 0.08;

      case 'UI_BACK':
        this.playArpeggio(
          ctx,
          dest,
          [784, 587.33],
          0.055,
          0.065,
          { type: 'triangle', gain: 0.18 },
          stops,
        );
        return 0.12;

      case 'UI_ERROR':
        this.playArpeggio(
          ctx,
          dest,
          [220, 164.81],
          0.11,
          0.13,
          { type: 'triangle', gain: 0.24, filterFreq: 650 },
          stops,
        );
        return 0.25;

      case 'PLAYER_JOIN':
        this.playArpeggio(
          ctx,
          dest,
          [523.25, 659.25, 783.99, 1046.5],
          0.085,
          0.16,
          { type: 'triangle', gain: 0.2, filterFreq: 3200 },
          stops,
        );
        return 0.45;

      case 'PLAYER_LEAVE':
        this.playArpeggio(
          ctx,
          dest,
          [659.25, 493.88],
          0.11,
          0.18,
          { type: 'sine', gain: 0.2 },
          stops,
        );
        return 0.3;

      case 'AVATAR_CHANGE': {
        const jitter = 0.94 + Math.random() * 0.14;
        this.playTone(
          ctx,
          dest,
          {
            freq: 420 * jitter,
            endFreq: 690 * jitter,
            durationSec: 0.16,
            type: 'triangle',
            gain: 0.2,
          },
          stops,
        );
        this.playTone(
          ctx,
          dest,
          {
            freq: 690 * jitter,
            endFreq: 560 * jitter,
            startOffsetSec: 0.08,
            durationSec: 0.12,
            type: 'sine',
            gain: 0.14,
          },
          stops,
        );
        return 0.2;
      }

      case 'AVATAR_SAVE':
        this.playArpeggio(
          ctx,
          dest,
          [523.25, 659.25, 783.99],
          0.06,
          0.2,
          { type: 'triangle', gain: 0.18 },
          stops,
        );
        this.playChord(
          ctx,
          dest,
          [523.25, 659.25, 1046.5],
          0.14,
          0.26,
          { type: 'sine', gain: 0.22 },
          stops,
        );
        return 0.4;

      case 'ANSWER_SELECT':
        this.playTone(
          ctx,
          dest,
          {
            freq: 460,
            endFreq: 620,
            durationSec: 0.09,
            type: 'triangle',
            gain: 0.22,
          },
          stops,
        );
        this.playTone(
          ctx,
          dest,
          {
            freq: 620,
            startOffsetSec: 0.05,
            durationSec: 0.1,
            type: 'sine',
            gain: 0.16,
          },
          stops,
        );
        return 0.15;

      case 'ANSWER_CORRECT':
        this.playArpeggio(
          ctx,
          dest,
          [523.25, 659.25, 783.99, 1046.5],
          0.09,
          0.26,
          { type: 'triangle', gain: 0.24, filterFreq: 3800 },
          stops,
        );
        this.playArpeggio(
          ctx,
          dest,
          [523.25, 659.25, 783.99, 1046.5],
          0.09,
          0.2,
          { type: 'square', gain: 0.06, filterFreq: 2200 },
          stops,
        );
        return 0.6;

      case 'ANSWER_WRONG':
        this.playArpeggio(
          ctx,
          dest,
          [349.23, 311.13, 261.63],
          0.12,
          0.2,
          { type: 'triangle', gain: 0.24, filterFreq: 1100 },
          stops,
        );
        return 0.45;

      case 'TIMER_TICK': {
        const step = Math.min(5, Math.max(1, options.countdownStep ?? 5));
        const pitchBoost = (5 - step) * 55;
        this.playTone(
          ctx,
          dest,
          {
            freq: 520 + pitchBoost,
            endFreq: 420 + pitchBoost,
            durationSec: 0.09,
            type: 'triangle',
            gain: 0.22,
            attackSec: 0.004,
          },
          stops,
        );
        this.playNoise(
          ctx,
          dest,
          {
            durationSec: 0.04,
            gain: 0.08,
            filterType: 'bandpass',
            startFreq: 1800 + pitchBoost * 2,
            q: 2.5,
          },
          stops,
        );
        return 0.1;
      }

      case 'TIME_UP':
        this.playTone(
          ctx,
          dest,
          {
            freq: 580,
            endFreq: 150,
            durationSec: 0.48,
            type: 'sawtooth',
            gain: 0.18,
            filterFreq: 1200,
          },
          stops,
        );
        this.playTone(
          ctx,
          dest,
          {
            freq: 140,
            endFreq: 65,
            startOffsetSec: 0.36,
            durationSec: 0.24,
            type: 'sine',
            gain: 0.26,
          },
          stops,
        );
        this.playNoise(
          ctx,
          dest,
          {
            startOffsetSec: 0.36,
            durationSec: 0.2,
            gain: 0.12,
            filterType: 'lowpass',
            startFreq: 750,
          },
          stops,
        );
        return 0.6;

      case 'STREAK': {
        const level = Math.min(
          AUDIO_LIMITS.maxStreakLevel,
          Math.max(1, options.streak ?? 2),
        );
        const semitoneFactor = Math.pow(2, (level - 1) / 12);
        const notes = [523.25, 659.25, 783.99, 1046.5].map(
          (f) => f * semitoneFactor,
        );
        this.playArpeggio(
          ctx,
          dest,
          notes,
          0.075,
          0.22,
          {
            type: 'triangle',
            gain: 0.22 + level * 0.015,
            filterFreq: 3600,
          },
          stops,
        );
        return 0.5;
      }

      case 'QUESTION_TRANSITION':
        this.playNoise(
          ctx,
          dest,
          {
            durationSec: 0.34,
            gain: 0.16,
            filterType: 'bandpass',
            startFreq: 320,
            endFreq: 2100,
            q: 1.8,
          },
          stops,
        );
        this.playTone(
          ctx,
          dest,
          {
            freq: 280,
            endFreq: 620,
            durationSec: 0.28,
            type: 'sine',
            gain: 0.12,
          },
          stops,
        );
        return 0.35;

      case 'SCORE_COUNT':
        this.playTone(
          ctx,
          dest,
          {
            freq: 920,
            endFreq: 1180,
            durationSec: 0.055,
            type: 'sine',
            gain: 0.13,
            attackSec: 0.004,
          },
          stops,
        );
        return 0.06;

      case 'RANK_UP':
        this.playArpeggio(
          ctx,
          dest,
          [587.33, 739.99, 880],
          0.09,
          0.2,
          { type: 'triangle', gain: 0.22 },
          stops,
        );
        return 0.4;

      case 'RANK_DOWN':
        this.playArpeggio(
          ctx,
          dest,
          [440, 349.23],
          0.11,
          0.18,
          { type: 'sine', gain: 0.16 },
          stops,
        );
        return 0.3;

      case 'NEW_LEADER':
        this.playArpeggio(
          ctx,
          dest,
          [392, 493.88, 587.33, 783.99],
          0.085,
          0.2,
          { type: 'triangle', gain: 0.22 },
          stops,
        );
        this.playChord(
          ctx,
          dest,
          [783.99, 987.77, 1174.66],
          0.34,
          0.45,
          { type: 'triangle', gain: 0.24 },
          stops,
        );
        return 0.8;

      case 'PODIUM_THIRD':
        this.playArpeggio(
          ctx,
          dest,
          [523.25, 659.25, 783.99, 783.99, 1046.5],
          0.18,
          0.32,
          { type: 'triangle', gain: 0.24 },
          stops,
        );
        this.playChord(
          ctx,
          dest,
          [523.25, 659.25, 783.99],
          0.85,
          0.62,
          { type: 'sine', gain: 0.2 },
          stops,
        );
        return 1.5;

      case 'PODIUM_SECOND':
        this.playArpeggio(
          ctx,
          dest,
          [587.33, 739.99, 880, 987.77, 1174.66],
          0.17,
          0.32,
          { type: 'triangle', gain: 0.25 },
          stops,
        );
        this.playChord(
          ctx,
          dest,
          [587.33, 739.99, 1174.66],
          0.85,
          0.62,
          { type: 'triangle', gain: 0.22 },
          stops,
        );
        return 1.5;

      case 'PODIUM_SUSPENSE': {
        const hitOffsets = [0, 0.32, 0.62, 0.88, 1.12, 1.32, 1.5, 1.66, 1.8];
        hitOffsets.forEach((offset, idx) => {
          this.playTone(
            ctx,
            dest,
            {
              freq: 150 + idx * 24,
              endFreq: 95 + idx * 14,
              startOffsetSec: offset,
              durationSec: 0.14,
              type: 'triangle',
              gain: 0.16 + idx * 0.015,
            },
            stops,
          );
          this.playNoise(
            ctx,
            dest,
            {
              startOffsetSec: offset,
              durationSec: 0.07,
              gain: 0.08 + idx * 0.01,
              filterType: 'bandpass',
              startFreq: 900 + idx * 180,
              q: 2,
            },
            stops,
          );
        });
        this.playTone(
          ctx,
          dest,
          {
            freq: 260,
            endFreq: 520,
            startOffsetSec: 0.4,
            durationSec: 1.55,
            type: 'sine',
            gain: 0.12,
          },
          stops,
        );
        return 2.0;
      }

      case 'PODIUM_FIRST':
        this.playArpeggio(
          ctx,
          dest,
          [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98],
          0.1,
          0.26,
          { type: 'triangle', gain: 0.24, filterFreq: 4200 },
          stops,
        );
        this.playChord(
          ctx,
          dest,
          [523.25, 659.25, 783.99, 1046.5],
          0.62,
          0.65,
          { type: 'triangle', gain: 0.24 },
          stops,
        );
        this.playChord(
          ctx,
          dest,
          [587.33, 783.99, 987.77, 1318.51],
          1.25,
          0.72,
          { type: 'sine', gain: 0.24 },
          stops,
        );
        return 2.0;

      case 'CONFETTI':
        this.playNoise(
          ctx,
          dest,
          {
            durationSec: 0.28,
            gain: 0.2,
            filterType: 'bandpass',
            startFreq: 1600,
            endFreq: 600,
            q: 1.1,
          },
          stops,
        );
        [0.06, 0.14, 0.22, 0.31, 0.41].forEach((offset, i) => {
          this.playTone(
            ctx,
            dest,
            {
              freq: 1320 + i * 260,
              endFreq: 1760 + i * 220,
              startOffsetSec: offset,
              durationSec: 0.14,
              type: 'sine',
              gain: 0.13,
            },
            stops,
          );
        });
        return 0.65;
    }
  }

  private playTone(
    ctx: AudioContext,
    dest: AudioNode,
    opts: ToneOptions,
    stops: (() => void)[],
  ): void {
    const start = ctx.currentTime + (opts.startOffsetSec ?? 0);
    const end = start + Math.max(0.02, opts.durationSec);
    const attack = Math.min(opts.attackSec ?? 0.008, opts.durationSec * 0.35);
    const peakGain = Math.max(MIN_EXP_GAIN, opts.gain ?? 0.2);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts.type ?? 'triangle';
    osc.frequency.setValueAtTime(Math.max(20, opts.freq), start);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, opts.endFreq),
        end,
      );
    }

    gain.gain.setValueAtTime(MIN_EXP_GAIN, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + attack);
    gain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, end);

    let lastNode: AudioNode = osc;
    let filter: BiquadFilterNode | null = null;
    if (opts.filterFreq !== undefined) {
      filter = ctx.createBiquadFilter();
      filter.type = opts.filterType ?? 'lowpass';
      filter.frequency.setValueAtTime(opts.filterFreq, start);
      lastNode.connect(filter);
      lastNode = filter;
    }

    lastNode.connect(gain);
    gain.connect(dest);

    osc.onended = () => {
      try {
        osc.disconnect();
        filter?.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };

    osc.start(start);
    osc.stop(end + 0.01);

    stops.push(() => {
      osc.stop();
      osc.disconnect();
      filter?.disconnect();
      gain.disconnect();
    });
  }

  private playArpeggio(
    ctx: AudioContext,
    dest: AudioNode,
    notes: readonly number[],
    stepSec: number,
    noteDurationSec: number,
    opts: Omit<ToneOptions, 'freq' | 'durationSec' | 'startOffsetSec'>,
    stops: (() => void)[],
  ): void {
    notes.forEach((freq, index) => {
      this.playTone(
        ctx,
        dest,
        {
          ...opts,
          freq,
          startOffsetSec: index * stepSec,
          durationSec: noteDurationSec,
        },
        stops,
      );
    });
  }

  private playChord(
    ctx: AudioContext,
    dest: AudioNode,
    freqs: readonly number[],
    startOffsetSec: number,
    durationSec: number,
    opts: Omit<ToneOptions, 'freq' | 'durationSec' | 'startOffsetSec'>,
    stops: (() => void)[],
  ): void {
    const perVoiceGain = (opts.gain ?? 0.22) / Math.sqrt(Math.max(1, freqs.length));
    freqs.forEach((freq) => {
      this.playTone(
        ctx,
        dest,
        {
          ...opts,
          freq,
          gain: perVoiceGain,
          startOffsetSec,
          durationSec,
        },
        stops,
      );
    });
  }

  private playNoise(
    ctx: AudioContext,
    dest: AudioNode,
    opts: NoiseOptions,
    stops: (() => void)[],
  ): void {
    const buffer = this.getNoiseBuffer(ctx);
    const start = ctx.currentTime + (opts.startOffsetSec ?? 0);
    const end = start + Math.max(0.02, opts.durationSec);
    const peakGain = Math.max(MIN_EXP_GAIN, opts.gain ?? 0.15);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType ?? 'bandpass';
    filter.Q.setValueAtTime(opts.q ?? 1.5, start);
    filter.frequency.setValueAtTime(opts.startFreq ?? 1000, start);
    if (opts.endFreq !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, opts.endFreq),
        end,
      );
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(MIN_EXP_GAIN, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, end);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    source.onended = () => {
      try {
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };

    source.start(start);
    source.stop(end + 0.01);

    stops.push(() => {
      source.stop();
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    });
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const cached = this.noiseBufferCache.get(ctx);
    if (cached) return cached;

    const length = Math.max(1, Math.floor(ctx.sampleRate));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBufferCache.set(ctx, buffer);
    return buffer;
  }
}
