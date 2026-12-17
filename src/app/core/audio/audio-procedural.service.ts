import { isPlatformBrowser } from '@angular/common';
import {
  OnDestroy,
  PLATFORM_ID,
  Service,
  inject,
  signal,
} from '@angular/core';
import type {
  AdsrEnvelope,
  ProceduralCompositionId,
  ProceduralCompositionSpec,
  ProceduralEvent,
  ProceduralInstrument,
  ProceduralPlayOptions,
} from './audio.types';

const NOTE_SEMITONES: Readonly<Record<string, number>> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

const MIN_GAIN = 0.0001;

export const ZUMBO_MOTIF = ['C5', 'E5', 'G5', 'A5'] as const;

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function noteNameToMidi(note: string): number {
  const match = /^([A-G](?:#|b)?)(-?\d+)$/.exec(note.trim());
  if (!match) {
    throw new Error(`Invalid musical note: "${note}"`);
  }
  const pitchClass = NOTE_SEMITONES[match[1]];
  const octave = Number(match[2]);
  if (pitchClass === undefined || !Number.isInteger(octave)) {
    throw new Error(`Invalid musical note: "${note}"`);
  }
  return (octave + 1) * 12 + pitchClass;
}

export function noteToFreq(note: string): number {
  return midiToFreq(noteNameToMidi(note));
}

export const PROCEDURAL_COMPOSITIONS: Readonly<
  Record<ProceduralCompositionId, ProceduralCompositionSpec>
> = {
  GAME_COUNTDOWN: {
    id: 'GAME_COUNTDOWN',
    label: 'Cuenta regresiva (3-2-1-¡YA!)',
    bpm: 120,
    key: 'Do mayor (C)',
    durationSec: 3.0,
    motif: ZUMBO_MOTIF,
    description:
      'Secuencia arcade electro-funk de 3 segundos con bajo pulsante, percusión progresiva, arpegio ascendente y acorde de lanzamiento.',
    events: [
      // Beat 0.00s — Número 3 (C5 + bajo + kick + destello motivo)
      { offsetSec: 0.0, durationSec: 0.22, instrument: 'kick', gain: 0.34, label: '3' },
      { offsetSec: 0.0, durationSec: 0.2, instrument: 'bass', notes: ['C3'], gain: 0.24 },
      { offsetSec: 0.0, durationSec: 0.34, instrument: 'lead', notes: ['C5'], gain: 0.22 },
      { offsetSec: 0.25, durationSec: 0.05, instrument: 'hihat', gain: 0.09 },
      { offsetSec: 0.25, durationSec: 0.18, instrument: 'bass', notes: ['C3'], gain: 0.2 },
      { offsetSec: 0.375, durationSec: 0.12, instrument: 'pluck', notes: ['E5'], gain: 0.14 },
      { offsetSec: 0.5, durationSec: 0.12, instrument: 'rim', gain: 0.14 },
      { offsetSec: 0.5, durationSec: 0.18, instrument: 'bass', notes: ['G2'], gain: 0.2 },
      { offsetSec: 0.5, durationSec: 0.11, instrument: 'marimba', notes: ['C5'], gain: 0.13 },
      { offsetSec: 0.625, durationSec: 0.11, instrument: 'marimba', notes: ['E5'], gain: 0.13 },
      { offsetSec: 0.75, durationSec: 0.05, instrument: 'hihat', gain: 0.1 },
      { offsetSec: 0.75, durationSec: 0.18, instrument: 'bass', notes: ['C3'], gain: 0.21 },
      { offsetSec: 0.75, durationSec: 0.11, instrument: 'marimba', notes: ['G5'], gain: 0.14 },
      { offsetSec: 0.875, durationSec: 0.11, instrument: 'marimba', notes: ['A5'], gain: 0.14 },

      // Beat 1.00s — Número 2 (E5 + capa armónica + arpegio ascendente)
      { offsetSec: 1.0, durationSec: 0.22, instrument: 'kick', gain: 0.36, label: '2' },
      { offsetSec: 1.0, durationSec: 0.2, instrument: 'bass', notes: ['F3'], gain: 0.24 },
      { offsetSec: 1.0, durationSec: 0.34, instrument: 'lead', notes: ['E5'], gain: 0.23 },
      { offsetSec: 1.0, durationSec: 0.32, instrument: 'pad', notes: ['C4', 'G4'], gain: 0.12 },
      { offsetSec: 1.25, durationSec: 0.06, instrument: 'hihat', gain: 0.11 },
      { offsetSec: 1.25, durationSec: 0.18, instrument: 'bass', notes: ['F3'], gain: 0.21 },
      { offsetSec: 1.25, durationSec: 0.14, instrument: 'pluck', notes: ['E5'], gain: 0.15 },
      { offsetSec: 1.4, durationSec: 0.14, instrument: 'pluck', notes: ['G5'], gain: 0.16 },
      { offsetSec: 1.5, durationSec: 0.16, instrument: 'snare', gain: 0.18 },
      { offsetSec: 1.5, durationSec: 0.2, instrument: 'bass', notes: ['G3'], gain: 0.23 },
      { offsetSec: 1.56, durationSec: 0.14, instrument: 'pluck', notes: ['A5'], gain: 0.17 },
      { offsetSec: 1.75, durationSec: 0.05, instrument: 'hihat', gain: 0.12 },
      { offsetSec: 1.75, durationSec: 0.18, instrument: 'bass', notes: ['G3'], gain: 0.22 },
      { offsetSec: 1.75, durationSec: 0.16, instrument: 'pluck', notes: ['C6'], gain: 0.18 },

      // Beat 2.00s — Número 1 (G5 + redoble + barrido de anticipación)
      { offsetSec: 2.0, durationSec: 0.22, instrument: 'kick', gain: 0.38, label: '1' },
      { offsetSec: 2.0, durationSec: 0.2, instrument: 'bass', notes: ['G3'], gain: 0.26 },
      { offsetSec: 2.0, durationSec: 0.36, instrument: 'lead', notes: ['G5'], gain: 0.25 },
      { offsetSec: 2.0, durationSec: 0.68, instrument: 'pad', notes: ['G4', 'B4', 'D5'], gain: 0.14 },
      { offsetSec: 2.0, durationSec: 0.72, instrument: 'sweep', startFreq: 340, endFreq: 2100, gain: 0.13 },
      { offsetSec: 2.125, durationSec: 0.05, instrument: 'hihat', gain: 0.11 },
      { offsetSec: 2.25, durationSec: 0.14, instrument: 'snare', gain: 0.18 },
      { offsetSec: 2.25, durationSec: 0.18, instrument: 'bass', notes: ['G3'], gain: 0.24 },
      { offsetSec: 2.375, durationSec: 0.12, instrument: 'snare', gain: 0.16 },
      { offsetSec: 2.5, durationSec: 0.14, instrument: 'snare', gain: 0.2 },
      { offsetSec: 2.5, durationSec: 0.18, instrument: 'bass', notes: ['A3'], gain: 0.24 },
      { offsetSec: 2.5, durationSec: 0.14, instrument: 'lead', notes: ['A5'], gain: 0.2 },
      { offsetSec: 2.625, durationSec: 0.11, instrument: 'snare', gain: 0.22 },
      { offsetSec: 2.625, durationSec: 0.11, instrument: 'lead', notes: ['B5'], gain: 0.21 },

      // Beat 2.75s–3.00s — Lanzamiento (C6 + acorde brillante)
      { offsetSec: 2.75, durationSec: 0.23, instrument: 'kick', gain: 0.4, label: '¡YA!' },
      { offsetSec: 2.75, durationSec: 0.22, instrument: 'bass', notes: ['C3'], gain: 0.26 },
      { offsetSec: 2.75, durationSec: 0.24, instrument: 'lead', notes: ['C6'], gain: 0.25 },
      { offsetSec: 2.75, durationSec: 0.24, instrument: 'pad', notes: ['C5', 'E5', 'G5', 'C6'], gain: 0.2 },
      { offsetSec: 2.75, durationSec: 0.14, instrument: 'hihat', gain: 0.14 },
    ],
  },

  PREVIEW_A: {
    id: 'PREVIEW_A',
    label: 'Preview A (Marimba brillante)',
    bpm: 120,
    key: 'Do mayor (Cmaj7)',
    durationSec: 3.0,
    motif: ZUMBO_MOTIF,
    description:
      'Barrido de descubrimiento + motivo Zumbo en marimba electrónica + arpegio ascendente Cmaj7.',
    events: [
      // 0.00–0.50s Descubrimiento
      { offsetSec: 0.0, durationSec: 0.45, instrument: 'sweep', startFreq: 280, endFreq: 1450, gain: 0.1 },
      { offsetSec: 0.0, durationSec: 0.48, instrument: 'pad', notes: ['C4', 'E4', 'G4'], gain: 0.13 },
      { offsetSec: 0.0, durationSec: 0.22, instrument: 'bass', notes: ['C3'], gain: 0.18 },
      { offsetSec: 0.25, durationSec: 0.05, instrument: 'hihat', gain: 0.07 },

      // 0.50–1.50s Motivo de 4 notas (marimba)
      { offsetSec: 0.5, durationSec: 0.24, instrument: 'marimba', notes: ['C5'], gain: 0.22 },
      { offsetSec: 0.5, durationSec: 0.22, instrument: 'bass', notes: ['C3'], gain: 0.18 },
      { offsetSec: 0.75, durationSec: 0.24, instrument: 'marimba', notes: ['E5'], gain: 0.22 },
      { offsetSec: 0.75, durationSec: 0.1, instrument: 'rim', gain: 0.1 },
      { offsetSec: 1.0, durationSec: 0.24, instrument: 'marimba', notes: ['G5'], gain: 0.23 },
      { offsetSec: 1.0, durationSec: 0.22, instrument: 'bass', notes: ['G2'], gain: 0.18 },
      { offsetSec: 1.25, durationSec: 0.24, instrument: 'marimba', notes: ['A5'], gain: 0.24 },
      { offsetSec: 1.25, durationSec: 0.05, instrument: 'hihat', gain: 0.08 },

      // 1.50–2.50s Arpegio ascendente juguetón
      { offsetSec: 1.5, durationSec: 0.22, instrument: 'pluck', notes: ['E5'], gain: 0.19 },
      { offsetSec: 1.5, durationSec: 0.22, instrument: 'bass', notes: ['F3'], gain: 0.18 },
      { offsetSec: 1.75, durationSec: 0.22, instrument: 'pluck', notes: ['G5'], gain: 0.2 },
      { offsetSec: 1.75, durationSec: 0.05, instrument: 'hihat', gain: 0.08 },
      { offsetSec: 2.0, durationSec: 0.22, instrument: 'pluck', notes: ['B5'], gain: 0.2 },
      { offsetSec: 2.0, durationSec: 0.22, instrument: 'bass', notes: ['G3'], gain: 0.19 },
      { offsetSec: 2.25, durationSec: 0.24, instrument: 'pluck', notes: ['C6'], gain: 0.21 },
      { offsetSec: 2.25, durationSec: 0.1, instrument: 'rim', gain: 0.11 },

      // 2.50–3.00s Resolución
      { offsetSec: 2.5, durationSec: 0.2, instrument: 'marimba', notes: ['G5'], gain: 0.2 },
      { offsetSec: 2.65, durationSec: 0.34, instrument: 'marimba', notes: ['C6'], gain: 0.22 },
      { offsetSec: 2.65, durationSec: 0.34, instrument: 'pad', notes: ['C5', 'E5', 'G5'], gain: 0.14 },
    ],
  },

  PREVIEW_B: {
    id: 'PREVIEW_B',
    label: 'Preview B (Pluck sincopado)',
    bpm: 120,
    key: 'Do mayor / Fmaj9',
    durationSec: 3.0,
    motif: ['E5', 'C5', 'G5', 'A5'],
    description:
      'Variación en pluck digital con permutación melódica del motivo, bajo sincopado y arpegio Fmaj9.',
    events: [
      // 0.00–0.50s
      { offsetSec: 0.0, durationSec: 0.44, instrument: 'sweep', startFreq: 320, endFreq: 1650, gain: 0.1 },
      { offsetSec: 0.0, durationSec: 0.45, instrument: 'pluck', notes: ['F4', 'A4', 'C5'], gain: 0.16 },
      { offsetSec: 0.25, durationSec: 0.05, instrument: 'hihat', gain: 0.08 },

      // 0.50–1.50s Motivo variado
      { offsetSec: 0.5, durationSec: 0.2, instrument: 'pluck', notes: ['E5'], gain: 0.22 },
      { offsetSec: 0.5, durationSec: 0.2, instrument: 'bass', notes: ['F3'], gain: 0.19 },
      { offsetSec: 0.75, durationSec: 0.2, instrument: 'pluck', notes: ['C5'], gain: 0.2 },
      { offsetSec: 0.875, durationSec: 0.14, instrument: 'bass', notes: ['F3'], gain: 0.16 },
      { offsetSec: 1.0, durationSec: 0.22, instrument: 'pluck', notes: ['G5'], gain: 0.22 },
      { offsetSec: 1.0, durationSec: 0.1, instrument: 'rim', gain: 0.11 },
      { offsetSec: 1.25, durationSec: 0.24, instrument: 'pluck', notes: ['A5'], gain: 0.23 },
      { offsetSec: 1.25, durationSec: 0.2, instrument: 'bass', notes: ['G3'], gain: 0.19 },

      // 1.50–2.50s Arpegio Fmaj9 en marimba
      { offsetSec: 1.5, durationSec: 0.22, instrument: 'marimba', notes: ['F5'], gain: 0.19 },
      { offsetSec: 1.75, durationSec: 0.22, instrument: 'marimba', notes: ['A5'], gain: 0.2 },
      { offsetSec: 1.75, durationSec: 0.05, instrument: 'hihat', gain: 0.08 },
      { offsetSec: 2.0, durationSec: 0.22, instrument: 'marimba', notes: ['C6'], gain: 0.21 },
      { offsetSec: 2.0, durationSec: 0.22, instrument: 'bass', notes: ['G3'], gain: 0.19 },
      { offsetSec: 2.25, durationSec: 0.24, instrument: 'marimba', notes: ['E6'], gain: 0.21 },

      // 2.50–3.00s Resolución
      { offsetSec: 2.5, durationSec: 0.18, instrument: 'pluck', notes: ['D5'], gain: 0.19 },
      { offsetSec: 2.65, durationSec: 0.34, instrument: 'pluck', notes: ['G5', 'C6'], gain: 0.2 },
      { offsetSec: 2.65, durationSec: 0.1, instrument: 'rim', gain: 0.11 },
    ],
  },

  PREVIEW_C: {
    id: 'PREVIEW_C',
    label: 'Preview C (Doble capa funk)',
    bpm: 120,
    key: 'Do mayor / Am7',
    durationSec: 3.0,
    motif: ZUMBO_MOTIF,
    description:
      'Doble capa staccato (marimba + pluck), línea de bajo funk y acorde brillante de cierre.',
    events: [
      // 0.00–0.50s
      { offsetSec: 0.0, durationSec: 0.45, instrument: 'sweep', startFreq: 360, endFreq: 1850, gain: 0.11 },
      { offsetSec: 0.0, durationSec: 0.46, instrument: 'pad', notes: ['A4', 'C5', 'E5'], gain: 0.13 },
      { offsetSec: 0.0, durationSec: 0.22, instrument: 'bass', notes: ['A2'], gain: 0.19 },

      // 0.50–1.50s Motivo staccato doble capa
      { offsetSec: 0.5, durationSec: 0.16, instrument: 'marimba', notes: ['C5'], gain: 0.21 },
      { offsetSec: 0.5, durationSec: 0.14, instrument: 'pluck', notes: ['C6'], gain: 0.11 },
      { offsetSec: 0.75, durationSec: 0.16, instrument: 'marimba', notes: ['E5'], gain: 0.21 },
      { offsetSec: 0.75, durationSec: 0.16, instrument: 'bass', notes: ['G2'], gain: 0.18 },
      { offsetSec: 1.0, durationSec: 0.16, instrument: 'marimba', notes: ['G5'], gain: 0.22 },
      { offsetSec: 1.0, durationSec: 0.14, instrument: 'pluck', notes: ['G6'], gain: 0.11 },
      { offsetSec: 1.0, durationSec: 0.1, instrument: 'rim', gain: 0.11 },
      { offsetSec: 1.25, durationSec: 0.2, instrument: 'marimba', notes: ['A5'], gain: 0.23 },
      { offsetSec: 1.25, durationSec: 0.22, instrument: 'bass', notes: ['C3'], gain: 0.19 },

      // 1.50–2.50s Arpegio G6/C6
      { offsetSec: 1.5, durationSec: 0.2, instrument: 'pluck', notes: ['G5'], gain: 0.19 },
      { offsetSec: 1.75, durationSec: 0.2, instrument: 'pluck', notes: ['A5'], gain: 0.2 },
      { offsetSec: 1.75, durationSec: 0.05, instrument: 'hihat', gain: 0.09 },
      { offsetSec: 2.0, durationSec: 0.2, instrument: 'pluck', notes: ['C6'], gain: 0.21 },
      { offsetSec: 2.0, durationSec: 0.22, instrument: 'bass', notes: ['G3'], gain: 0.2 },
      { offsetSec: 2.25, durationSec: 0.22, instrument: 'pluck', notes: ['E6'], gain: 0.2 },
      { offsetSec: 2.25, durationSec: 0.1, instrument: 'rim', gain: 0.12 },

      // 2.50–3.00s Resolución
      { offsetSec: 2.5, durationSec: 0.18, instrument: 'lead', notes: ['G5'], gain: 0.16 },
      { offsetSec: 2.65, durationSec: 0.34, instrument: 'pad', notes: ['C5', 'E5', 'G5', 'C6'], gain: 0.17 },
      { offsetSec: 2.65, durationSec: 0.34, instrument: 'marimba', notes: ['C6'], gain: 0.2 },
    ],
  },
};

interface ActiveSequenceHandle {
  id: ProceduralCompositionId;
  stop: () => void;
}

/**
 * Sample-accurate Web Audio API procedural composition engine.
 * Schedules musical notes, chords, arpeggios, basslines, and percussion using AudioContext.currentTime.
 */
@Service()
export class AudioProceduralService implements OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly _activeComposition = signal<ProceduralCompositionId | null>(null);
  private readonly _playing = signal(false);

  readonly activeComposition = this._activeComposition.asReadonly();
  readonly playing = this._playing.asReadonly();

  private ctx: AudioContext | null = null;
  private destination: GainNode | null = null;
  private noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
  private activeHandle: ActiveSequenceHandle | null = null;
  private playGeneration = 0;
  private volumeScale = 1;
  private beatTimers = new Set<ReturnType<typeof setTimeout>>();

  attachSink(ctx: AudioContext, destination: GainNode): void {
    this.ctx = ctx;
    this.destination = destination;
  }

  getSpec(id: ProceduralCompositionId): ProceduralCompositionSpec {
    return PROCEDURAL_COMPOSITIONS[id];
  }

  getAllSpecs(): readonly ProceduralCompositionSpec[] {
    return Object.values(PROCEDURAL_COMPOSITIONS);
  }

  setVolume(volume: number): void {
    this.volumeScale = Math.min(1.5, Math.max(0, volume));
  }

  play(
    id: ProceduralCompositionId,
    options: ProceduralPlayOptions = {},
  ): boolean {
    if (!this.isBrowser || !this.ctx || !this.destination) return false;
    return this.startSequence(this.ctx, this.destination, id, options);
  }

  stop(): void {
    this.playGeneration++;
    this.clearBeatTimers();
    if (this.activeHandle) {
      this.activeHandle.stop();
      this.activeHandle = null;
    }
    this._playing.set(false);
    this._activeComposition.set(null);
  }

  /**
   * Renders a composition into any BaseAudioContext (including OfflineAudioContext for tests).
   * Returns an array of stop callbacks and total scheduled duration in seconds.
   */
  renderCompositionToContext(
    ctx: BaseAudioContext,
    destination: AudioNode,
    id: ProceduralCompositionId,
    startOffsetSec = 0,
    volume = 1,
  ): { stops: (() => void)[]; remainingSec: number; eventCount: number } {
    const spec = PROCEDURAL_COMPOSITIONS[id];
    const safeOffset = Math.min(
      spec.durationSec,
      Math.max(0, startOffsetSec),
    );
    const remainingSec = Math.max(0, spec.durationSec - safeOffset);
    const baseTime = ctx.currentTime + 0.01;
    const stops: (() => void)[] = [];
    let scheduledEvents = 0;

    if (remainingSec <= 0.02) {
      return { stops, remainingSec: 0, eventCount: 0 };
    }

    const seqGain = ctx.createGain();
    seqGain.gain.setValueAtTime(Math.max(MIN_GAIN, volume), baseTime);
    seqGain.connect(destination);
    stops.push(() => {
      try {
        seqGain.gain.setTargetAtTime(MIN_GAIN, ctx.currentTime, 0.01);
        seqGain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    });

    for (const ev of spec.events) {
      if (ev.offsetSec < safeOffset - 0.02) continue;
      const startAt = baseTime + Math.max(0, ev.offsetSec - safeOffset);
      const maxRemaining = spec.durationSec - Math.max(safeOffset, ev.offsetSec);
      const dur = Math.min(ev.durationSec, Math.max(0.03, maxRemaining));
      this.scheduleEvent(ctx, seqGain, ev, startAt, dur, stops);
      scheduledEvents++;
    }

    return { stops, remainingSec, eventCount: scheduledEvents };
  }

  ngOnDestroy(): void {
    this.stop();
  }

  private startSequence(
    ctx: AudioContext,
    destination: AudioNode,
    id: ProceduralCompositionId,
    options: ProceduralPlayOptions,
  ): boolean {
    this.stop();
    const generation = ++this.playGeneration;
    const startOffsetSec = Math.max(0, options.startOffsetSec ?? 0);
    const volume = (options.volume ?? 1) * this.volumeScale;

    const { stops, remainingSec, eventCount } =
      this.renderCompositionToContext(
        ctx,
        destination,
        id,
        startOffsetSec,
        volume,
      );

    if (remainingSec <= 0 || eventCount === 0) {
      return false;
    }

    this._activeComposition.set(id);
    this._playing.set(true);

    // Sample-accurate Web Audio completion keeper using a silent 1-frame buffer loop or exact end time
    const keeper = ctx.createBufferSource();
    const silentBuffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    keeper.buffer = silentBuffer;
    keeper.loop = true;
    const keeperGain = ctx.createGain();
    keeperGain.gain.setValueAtTime(0, ctx.currentTime);
    keeper.connect(keeperGain);
    keeperGain.connect(destination);

    const endAt = ctx.currentTime + 0.01 + remainingSec;
    keeper.onended = () => {
      try {
        keeper.disconnect();
        keeperGain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      if (generation !== this.playGeneration) return;
      if (options.loop) {
        this.startSequence(ctx, destination, id, {
          ...options,
          startOffsetSec: 0,
        });
      } else {
        this.activeHandle = null;
        this._playing.set(false);
        this._activeComposition.set(null);
        options.onEnded?.();
      }
    };

    keeper.start(ctx.currentTime + 0.01);
    keeper.stop(endAt);

    stops.push(() => {
      keeper.onended = null;
      try {
        keeper.stop();
        keeper.disconnect();
        keeperGain.disconnect();
      } catch {
        // Ignore stop errors
      }
    });

    if (options.onBeat && id === 'GAME_COUNTDOWN') {
      const beatOffsets = [0, 1, 2, 2.75];
      beatOffsets.forEach((sec, idx) => {
        if (sec >= startOffsetSec - 0.05) {
          const delayMs = Math.max(0, (sec - startOffsetSec) * 1000);
          const timer = setTimeout(() => {
            this.beatTimers.delete(timer);
            if (generation === this.playGeneration) {
              options.onBeat?.(idx);
            }
          }, delayMs);
          this.beatTimers.add(timer);
        }
      });
    }

    this.activeHandle = {
      id,
      stop: () => {
        for (const fn of stops) {
          try {
            fn();
          } catch {
            // Ignore cleanup errors
          }
        }
      },
    };

    return true;
  }

  private scheduleEvent(
    ctx: BaseAudioContext,
    dest: AudioNode,
    ev: ProceduralEvent,
    start: number,
    durationSec: number,
    stops: (() => void)[],
  ): void {
    switch (ev.instrument) {
      case 'kick':
        this.scheduleKick(ctx, dest, start, durationSec, ev.gain ?? 0.35, stops);
        break;
      case 'snare':
        this.scheduleSnare(ctx, dest, start, durationSec, ev.gain ?? 0.18, stops);
        break;
      case 'hihat':
        this.scheduleHiHat(ctx, dest, start, durationSec, ev.gain ?? 0.1, stops);
        break;
      case 'rim':
        this.scheduleRim(ctx, dest, start, durationSec, ev.gain ?? 0.12, stops);
        break;
      case 'sweep':
        this.scheduleSweep(
          ctx,
          dest,
          start,
          durationSec,
          ev.startFreq ?? 300,
          ev.endFreq ?? 1600,
          ev.gain ?? 0.12,
          stops,
        );
        break;
      default: {
        const notes = ev.notes ?? ['C5'];
        const perNoteGain =
          (ev.gain ?? 0.2) / Math.sqrt(Math.max(1, notes.length));
        for (const note of notes) {
          this.scheduleMelodicVoice(
            ctx,
            dest,
            ev.instrument,
            noteToFreq(note),
            start,
            durationSec,
            perNoteGain,
            stops,
          );
        }
      }
    }
  }

  private scheduleMelodicVoice(
    ctx: BaseAudioContext,
    dest: AudioNode,
    instrument: ProceduralInstrument,
    freq: number,
    start: number,
    durationSec: number,
    gainLevel: number,
    stops: (() => void)[],
  ): void {
    const end = start + durationSec;

    if (instrument === 'marimba') {
      this.createOscVoice(
        ctx,
        dest,
        {
          type: 'sine',
          freq,
          start,
          end,
          peakGain: gainLevel,
          adsr: {
            attackSec: 0.004,
            decaySec: Math.max(0.04, durationSec * 0.65),
            sustainLevel: 0.15,
            releaseSec: Math.max(0.03, durationSec * 0.25),
          },
        },
        stops,
      );
      this.createOscVoice(
        ctx,
        dest,
        {
          type: 'triangle',
          freq: freq * 2,
          start,
          end: start + Math.min(durationSec, 0.09),
          peakGain: gainLevel * 0.25,
          adsr: {
            attackSec: 0.003,
            decaySec: 0.05,
            sustainLevel: 0.05,
            releaseSec: 0.02,
          },
        },
        stops,
      );
      return;
    }

    if (instrument === 'pluck') {
      this.createOscVoice(
        ctx,
        dest,
        {
          type: 'triangle',
          freq,
          start,
          end,
          peakGain: gainLevel,
          filterStartFreq: 3400,
          filterEndFreq: 850,
          adsr: {
            attackSec: 0.005,
            decaySec: Math.max(0.05, durationSec * 0.7),
            sustainLevel: 0.12,
            releaseSec: 0.04,
          },
        },
        stops,
      );
      return;
    }

    if (instrument === 'bass') {
      this.createOscVoice(
        ctx,
        dest,
        {
          type: 'triangle',
          freq,
          start,
          end,
          peakGain: gainLevel,
          filterStartFreq: 680,
          filterEndFreq: 260,
          adsr: {
            attackSec: 0.008,
            decaySec: Math.max(0.05, durationSec * 0.55),
            sustainLevel: 0.45,
            releaseSec: 0.04,
          },
        },
        stops,
      );
      return;
    }

    if (instrument === 'pad') {
      this.createOscVoice(
        ctx,
        dest,
        {
          type: 'sine',
          freq,
          start,
          end,
          peakGain: gainLevel,
          adsr: {
            attackSec: Math.min(0.05, durationSec * 0.25),
            decaySec: Math.max(0.04, durationSec * 0.3),
            sustainLevel: 0.65,
            releaseSec: Math.min(0.12, durationSec * 0.35),
          },
        },
        stops,
      );
      return;
    }

    // 'lead' — modern chiptune triangle + soft filtered square
    this.createOscVoice(
      ctx,
      dest,
      {
        type: 'square',
        freq,
        start,
        end,
        peakGain: gainLevel * 0.45,
        filterStartFreq: 2600,
        filterEndFreq: 1600,
        adsr: {
          attackSec: 0.008,
          decaySec: Math.max(0.05, durationSec * 0.45),
          sustainLevel: 0.55,
          releaseSec: 0.05,
        },
      },
      stops,
    );
    this.createOscVoice(
      ctx,
      dest,
      {
        type: 'triangle',
        freq,
        start,
        end,
        peakGain: gainLevel * 0.7,
        adsr: {
          attackSec: 0.008,
          decaySec: Math.max(0.05, durationSec * 0.45),
          sustainLevel: 0.55,
          releaseSec: 0.05,
        },
      },
      stops,
    );
  }

  private createOscVoice(
    ctx: BaseAudioContext,
    dest: AudioNode,
    opts: {
      type: OscillatorType;
      freq: number;
      start: number;
      end: number;
      peakGain: number;
      adsr: AdsrEnvelope;
      filterStartFreq?: number;
      filterEndFreq?: number;
    },
    stops: (() => void)[],
  ): void {
    const osc = ctx.createOscillator();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(Math.max(20, opts.freq), opts.start);

    const gain = ctx.createGain();
    this.applyAdsr(gain.gain, opts.start, opts.end, opts.peakGain, opts.adsr);

    let tail: AudioNode = osc;
    let filter: BiquadFilterNode | null = null;
    if (opts.filterStartFreq !== undefined) {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(opts.filterStartFreq, opts.start);
      if (opts.filterEndFreq !== undefined) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(60, opts.filterEndFreq),
          opts.end,
        );
      }
      tail.connect(filter);
      tail = filter;
    }

    tail.connect(gain);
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

    osc.start(opts.start);
    osc.stop(opts.end + 0.01);

    stops.push(() => {
      try {
        osc.stop();
        osc.disconnect();
        filter?.disconnect();
        gain.disconnect();
      } catch {
        // Ignore stop errors
      }
    });
  }

  private applyAdsr(
    param: AudioParam,
    start: number,
    end: number,
    peakGain: number,
    adsr: AdsrEnvelope,
  ): void {
    const total = Math.max(0.02, end - start);
    const attack = Math.min(adsr.attackSec, total * 0.35);
    const release = Math.min(adsr.releaseSec, total * 0.4);
    const decay = Math.min(adsr.decaySec, Math.max(0.01, total - attack - release));
    const sustainTime = Math.max(start + attack + decay, end - release);
    const sustainGain = Math.max(MIN_GAIN, peakGain * adsr.sustainLevel);

    param.setValueAtTime(MIN_GAIN, start);
    param.linearRampToValueAtTime(Math.max(MIN_GAIN, peakGain), start + attack);
    param.exponentialRampToValueAtTime(sustainGain, start + attack + decay);
    param.setValueAtTime(sustainGain, sustainTime);
    param.exponentialRampToValueAtTime(MIN_GAIN, end);
  }

  private scheduleKick(
    ctx: BaseAudioContext,
    dest: AudioNode,
    start: number,
    durationSec: number,
    gainLevel: number,
    stops: (() => void)[],
  ): void {
    const end = start + Math.min(0.22, durationSec);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, start);
    osc.frequency.exponentialRampToValueAtTime(48, end);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(MIN_GAIN, gainLevel), start);
    gain.gain.exponentialRampToValueAtTime(MIN_GAIN, end);

    osc.connect(gain);
    gain.connect(dest);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
    osc.start(start);
    osc.stop(end + 0.01);

    stops.push(() => {
      try {
        osc.stop();
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore stop errors
      }
    });
  }

  private scheduleSnare(
    ctx: BaseAudioContext,
    dest: AudioNode,
    start: number,
    durationSec: number,
    gainLevel: number,
    stops: (() => void)[],
  ): void {
    const end = start + Math.min(0.15, durationSec);
    this.scheduleNoiseVoice(
      ctx,
      dest,
      start,
      end,
      'bandpass',
      1800,
      1200,
      1.4,
      gainLevel,
      stops,
    );
    this.createOscVoice(
      ctx,
      dest,
      {
        type: 'triangle',
        freq: 185,
        start,
        end: start + 0.08,
        peakGain: gainLevel * 0.65,
        adsr: {
          attackSec: 0.002,
          decaySec: 0.05,
          sustainLevel: 0.05,
          releaseSec: 0.02,
        },
      },
      stops,
    );
  }

  private scheduleHiHat(
    ctx: BaseAudioContext,
    dest: AudioNode,
    start: number,
    durationSec: number,
    gainLevel: number,
    stops: (() => void)[],
  ): void {
    const end = start + Math.min(0.06, durationSec);
    this.scheduleNoiseVoice(
      ctx,
      dest,
      start,
      end,
      'highpass',
      6500,
      6500,
      0.9,
      gainLevel,
      stops,
    );
  }

  private scheduleRim(
    ctx: BaseAudioContext,
    dest: AudioNode,
    start: number,
    durationSec: number,
    gainLevel: number,
    stops: (() => void)[],
  ): void {
    const end = start + Math.min(0.07, durationSec);
    this.createOscVoice(
      ctx,
      dest,
      {
        type: 'triangle',
        freq: 920,
        start,
        end,
        peakGain: gainLevel,
        adsr: {
          attackSec: 0.002,
          decaySec: 0.04,
          sustainLevel: 0.05,
          releaseSec: 0.02,
        },
      },
      stops,
    );
  }

  private scheduleSweep(
    ctx: BaseAudioContext,
    dest: AudioNode,
    start: number,
    durationSec: number,
    startFreq: number,
    endFreq: number,
    gainLevel: number,
    stops: (() => void)[],
  ): void {
    const end = start + durationSec;
    this.scheduleNoiseVoice(
      ctx,
      dest,
      start,
      end,
      'bandpass',
      startFreq,
      endFreq,
      2.2,
      gainLevel,
      stops,
    );
  }

  private scheduleNoiseVoice(
    ctx: BaseAudioContext,
    dest: AudioNode,
    start: number,
    end: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    q: number,
    gainLevel: number,
    stops: (() => void)[],
  ): void {
    const source = ctx.createBufferSource();
    source.buffer = this.getNoiseBuffer(ctx);
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, start);
    filter.frequency.setValueAtTime(Math.max(40, startFreq), start);
    if (endFreq !== startFreq) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, endFreq),
        end,
      );
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(MIN_GAIN, start);
    gain.gain.linearRampToValueAtTime(
      Math.max(MIN_GAIN, gainLevel),
      start + Math.min(0.015, (end - start) * 0.25),
    );
    gain.gain.exponentialRampToValueAtTime(MIN_GAIN, end);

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
      try {
        source.stop();
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore stop errors
      }
    });
  }

  private getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
    const cached = this.noiseCache.get(ctx);
    if (cached) return cached;

    const length = Math.max(1, Math.floor(ctx.sampleRate));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseCache.set(ctx, buffer);
    return buffer;
  }

  private clearBeatTimers(): void {
    for (const timer of this.beatTimers) {
      clearTimeout(timer);
    }
    this.beatTimers.clear();
  }
}
