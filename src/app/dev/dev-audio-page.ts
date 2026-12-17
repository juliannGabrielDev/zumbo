import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  PHASE_MUSIC_MIX,
  SOUND_CATEGORIES,
  SOUND_EFFECTS_CATALOG,
  URGENCY_MUSIC_MULTIPLIERS,
} from '../core/audio/audio.constants';
import { selectQuestionMusicTrack } from '../core/audio/audio-music-selection';
import { AudioService } from '../core/audio/audio.service';
import type {
  MusicTrackId,
  ProceduralCompositionId,
  SoundEffectId,
  SoundEffectMeta,
} from '../core/audio/audio.types';
import { Glass } from '../ui/glass';
import { Topbar } from '../ui/topbar';

interface CategoryGroup {
  id: string;
  label: string;
  effects: SoundEffectMeta[];
}

const COUNTDOWN_LABELS = ['3', '2', '1', '¡YA!'] as const;

@Component({
  selector: 'app-dev-audio-page',
  imports: [Topbar, Glass],
  templateUrl: './dev-audio-page.html',
  styleUrls: ['../app.css', './dev-audio-page.css'],
})
export class DevAudioPage implements OnDestroy {
  protected readonly Math = Math;
  protected readonly audio = inject(AudioService);
  protected readonly settings = this.audio.settings;

  protected readonly streakLevel = signal(3);
  protected readonly countdownStep = signal(5);
  protected readonly activeSimulation = signal<string | null>(null);
  protected readonly lastPlayed = signal<string | null>(null);

  // Procedural lab controls
  protected readonly proceduralLoop = signal(false);
  protected readonly proceduralVolume = signal(1);
  protected readonly countdownVisual = signal<string | null>(null);
  protected readonly inspectedComposition = signal<ProceduralCompositionId>('GAME_COUNTDOWN');

  // External music lab controls
  protected readonly musicLoop = signal(true);
  protected readonly matchSimPhase = signal<string | null>(null);

  protected readonly categories: readonly CategoryGroup[] = SOUND_CATEGORIES.map(
    (category) => ({
      id: category.id,
      label: category.label,
      effects: Object.values(SOUND_EFFECTS_CATALOG).filter(
        (effect) => effect.category === category.id,
      ),
    }),
  );

  protected readonly proceduralCompositions = computed(() =>
    this.audio.procedural.getAllSpecs(),
  );

  protected readonly inspectedSpec = computed(() =>
    this.audio.procedural.getSpec(this.inspectedComposition()),
  );

  protected readonly inspectedNotesSummary = computed(() => {
    const spec = this.inspectedSpec();
    const noteEvents = spec.events
      .filter((ev) => ev.notes?.length)
      .map((ev) => `${ev.offsetSec.toFixed(2)}s [${ev.instrument}]: ${ev.notes!.join('+')}`);
    return noteEvents;
  });

  protected readonly musicTracks = computed(() =>
    this.audio.music.tracks(),
  );

  private readonly simulationTimers = new Set<ReturnType<typeof setTimeout>>();

  ngOnDestroy(): void {
    this.clearSimulationTimers();
    this.audio.stopAll();
  }

  protected play(effectId: SoundEffectId): void {
    void this.audio.unlock();
    const played = this.audio.playEffect(effectId, {
      streak: this.streakLevel(),
      countdownStep: this.countdownStep(),
    });
    this.lastPlayed.set(
      played
        ? `${effectId} reproducido`
        : `${effectId} omitido (cooldown/silencio)`,
    );
  }

  // --- Procedural section ---

  protected playProcedural(id: ProceduralCompositionId): void {
    void this.audio.unlock();
    this.inspectedComposition.set(id);
    this.countdownVisual.set(null);

    const played = this.audio.playProcedural(id, {
      loop: this.proceduralLoop(),
      volume: this.proceduralVolume(),
      onBeat:
        id === 'GAME_COUNTDOWN'
          ? (idx) => this.countdownVisual.set(COUNTDOWN_LABELS[idx] ?? null)
          : undefined,
      onEnded: () => {
        if (id === 'GAME_COUNTDOWN') {
          this.countdownVisual.set(null);
        }
      },
    });
    this.lastPlayed.set(
      played ? `Procedural: ${id}` : `Procedural ${id} omitido (música desactivada/silenciada)`,
    );
  }

  protected stopProcedural(): void {
    this.clearSimulationTimers();
    this.countdownVisual.set(null);
    this.activeSimulation.set(null);
    this.audio.stopProcedural();
    this.lastPlayed.set('Composición procedural detenida');
  }

  protected toggleProceduralLoop(): void {
    this.proceduralLoop.update((v) => !v);
  }

  protected onProceduralVolumeChange(event: Event): void {
    const vol = Number((event.target as HTMLInputElement).value) / 100;
    this.proceduralVolume.set(vol);
    this.audio.procedural.setVolume(vol);
  }

  protected simulateAllProcedural(): void {
    void this.audio.unlock();
    this.clearSimulationTimers();
    this.activeSimulation.set('Secuencia procedural completa (12s)');

    const steps: { delay: number; id: ProceduralCompositionId }[] = [
      { delay: 0, id: 'GAME_COUNTDOWN' },
      { delay: 3100, id: 'PREVIEW_A' },
      { delay: 6200, id: 'PREVIEW_B' },
      { delay: 9300, id: 'PREVIEW_C' },
    ];

    for (const step of steps) {
      const timer = setTimeout(() => {
        this.inspectedComposition.set(step.id);
        this.audio.playProcedural(step.id, {
          loop: false,
          volume: this.proceduralVolume(),
          onBeat:
            step.id === 'GAME_COUNTDOWN'
              ? (idx) => this.countdownVisual.set(COUNTDOWN_LABELS[idx] ?? null)
              : undefined,
        });
        this.lastPlayed.set(`Secuencia procedural: ${step.id}`);
      }, step.delay);
      this.simulationTimers.add(timer);
    }

    const done = setTimeout(() => {
      this.countdownVisual.set(null);
      this.activeSimulation.set(null);
    }, 12400);
    this.simulationTimers.add(done);
  }

  // --- External Music section ---

  protected async playMusicTrack(id: MusicTrackId): Promise<void> {
    await this.audio.unlock();
    const ok = await this.audio.music.play(id, {
      loop: this.musicLoop(),
      fadeInMs: 300,
      volume: 0.8,
    });
    this.lastPlayed.set(
      ok ? `Reproduciendo ${id}.mp3` : `No disponible ${id}.mp3`,
    );
  }

  protected pauseMusic(): void {
    this.audio.music.pause();
    this.lastPlayed.set('Música en pausa');
  }

  protected stopMusic(): void {
    this.audio.music.stop(250);
    this.lastPlayed.set('Música detenida');
  }

  protected preloadTrack(id: MusicTrackId): void {
    this.audio.music.preload(id);
    this.lastPlayed.set(`Metadatos solicitados: ${id}.mp3`);
  }

  protected toggleMusicLoop(): void {
    this.musicLoop.update((next) => {
      this.audio.music.setLoop(next);
      return next;
    });
  }

  protected async crossfadeTo(id: MusicTrackId): Promise<void> {
    await this.audio.unlock();
    const ok = await this.audio.music.crossfade(id, 800, {
      loop: this.musicLoop(),
      volume: 0.8,
    });
    this.lastPlayed.set(
      ok ? `Crossfade -> ${id}.mp3` : `Crossfade omitido (${id}.mp3 no disponible)`,
    );
  }

  protected testDucking(): void {
    void this.audio.unlock();
    this.audio.triggerDucking(900);
    this.audio.playEffect('NEW_LEADER');
    this.lastPlayed.set('Prueba de ducking sobre música');
  }

  protected simulateFullMusicalMatch(): void {
    void this.audio.unlock();
    this.clearSimulationTimers();
    this.audio.stopAll();
    this.activeSimulation.set('Partida musical completa');

    const schedule = (ms: number, fn: () => void) => {
      const timer = setTimeout(fn, ms);
      this.simulationTimers.add(timer);
    };

    // 0s: Lobby
    this.matchSimPhase.set('LOBBY (lobby.mp3 · 75%)');
    void this.audio.music.play('lobby', {
      loop: true,
      volume: PHASE_MUSIC_MIX.lobby.volume,
      fadeInMs: 600,
    });

    // 3.0s: GAME_COUNTDOWN (3s)
    schedule(3000, () => {
      this.matchSimPhase.set('GAME_COUNTDOWN (procedural 3s)');
      this.audio.music.stop(400);
      this.audio.playProcedural('GAME_COUNTDOWN', {
        onBeat: (idx) => this.countdownVisual.set(COUNTDOWN_LABELS[idx] ?? null),
      });
    });

    // 6.2s: QUESTION_PREVIEW A (3s)
    schedule(6200, () => {
      this.countdownVisual.set(null);
      this.matchSimPhase.set('QUESTION_PREVIEW #1 (PREVIEW_A)');
      this.audio.playProcedural('PREVIEW_A');
    });

    // 9.4s: QUESTION_ACTIVE #1 + last-5s tension simulation
    schedule(9400, () => {
      this.matchSimPhase.set('QUESTION_ACTIVE #1 (question-01.mp3 · 80%)');
      const track = selectQuestionMusicTrack(
        0,
        3,
        this.audio.music.getAvailableTrackIds(),
      );
      if (track) {
        void this.audio.music.play(track, {
          loop: true,
          volume: PHASE_MUSIC_MIX.question.volume,
          fadeInMs: 200,
        });
      }
    });

    // 12.5s..16.5s: 5-second urgency tension + ticks
    [5, 4, 3, 2, 1].forEach((sec, idx) => {
      schedule(12500 + idx * 900, () => {
        this.matchSimPhase.set(`TENSIÓN DINÁMICA (${sec}s)`);
        this.audio.setMusicTensionMultiplier(URGENCY_MUSIC_MULTIPLIERS[sec] ?? 0.5);
        this.audio.playEffect('TIMER_TICK', {
          countdownStep: sec,
          gainScale: sec === 1 ? 1.25 : 0.85 + (5 - sec) * 0.08,
        });
      });
    });

    // 17.2s: TIME_UP + QUESTION_RESULTS (leaderboard.mp3 + NEW_LEADER ducking)
    schedule(17200, () => {
      this.audio.resetMusicTension();
      this.audio.music.stop(0);
      this.audio.playEffect('TIME_UP');
      this.matchSimPhase.set('QUESTION_RESULTS (TIME_UP -> leaderboard.mp3)');
    });
    schedule(17800, () => {
      void this.audio.music.play('leaderboard', {
        loop: true,
        volume: PHASE_MUSIC_MIX.leaderboard.volume,
        fadeInMs: 450,
      });
    });
    schedule(19400, () => {
      this.audio.playEffect('NEW_LEADER');
    });

    // 21.5s: PREVIEW_C (Final question preview) -> question-03.mp3 -> PODIUM + victory.mp3
    schedule(21500, () => {
      this.matchSimPhase.set('QUESTION_PREVIEW #3 (PREVIEW_C)');
      this.audio.music.stop(300);
      this.audio.playProcedural('PREVIEW_C');
    });
    schedule(24700, () => {
      this.matchSimPhase.set('PREGUNTA FINAL (question-03.mp3)');
      const finalTrack = selectQuestionMusicTrack(
        2,
        3,
        this.audio.music.getAvailableTrackIds(),
      );
      if (finalTrack) {
        void this.audio.music.play(finalTrack, {
          loop: true,
          volume: PHASE_MUSIC_MIX.question.volume,
          fadeInMs: 200,
        });
      }
    });
    schedule(28000, () => {
      this.matchSimPhase.set('PODIUM -> victory.mp3 (55%)');
      this.audio.music.stop(300);
      this.audio.playEffect('PODIUM_THIRD');
      schedule(260, () => this.audio.playEffect('PODIUM_SECOND'));
      schedule(540, () => {
        this.audio.playEffect('PODIUM_FIRST');
        this.audio.playEffect('CONFETTI');
      });
      schedule(2200, () => {
        void this.audio.music.play('victory', {
          loop: true,
          volume: PHASE_MUSIC_MIX.victory.volume,
          fadeInMs: 650,
        });
      });
    });
    schedule(33500, () => {
      this.matchSimPhase.set(null);
      this.activeSimulation.set(null);
    });
  }

  // --- Effects simulations ---

  protected simulateLastFiveSeconds(): void {
    void this.audio.unlock();
    this.clearSimulationTimers();
    this.activeSimulation.set('Últimos 5 segundos');

    [5, 4, 3, 2, 1].forEach((step, idx) => {
      const timer = setTimeout(() => {
        this.countdownStep.set(step);
        this.audio.setMusicTensionMultiplier(URGENCY_MUSIC_MULTIPLIERS[step] ?? 0.5);
        this.audio.playEffect('TIMER_TICK', {
          countdownStep: step,
          gainScale: step === 1 ? 1.25 : 0.8 + (5 - step) * 0.1,
        });
        this.lastPlayed.set(`TIMER_TICK (${step}s)`);
      }, idx * 1000);
      this.simulationTimers.add(timer);
    });

    const endTimer = setTimeout(() => {
      this.audio.resetMusicTension();
      this.audio.playEffect('TIME_UP');
      this.lastPlayed.set('TIME_UP');
      this.activeSimulation.set(null);
    }, 5000);
    this.simulationTimers.add(endTimer);
  }

  protected simulateLobbyBurst(): void {
    void this.audio.unlock();
    this.clearSimulationTimers();
    this.activeSimulation.set('Entradas simultáneas (10 jugadores)');

    for (let i = 0; i < 10; i++) {
      const timer = setTimeout(() => {
        this.audio.playEffect('PLAYER_JOIN');
      }, i * 35);
      this.simulationTimers.add(timer);
    }

    const doneTimer = setTimeout(() => {
      this.activeSimulation.set(null);
      this.lastPlayed.set('Ráfaga de 10 entradas (limitada por cooldown)');
    }, 500);
    this.simulationTimers.add(doneTimer);
  }

  protected simulatePodiumSequence(): void {
    void this.audio.unlock();
    this.clearSimulationTimers();
    this.activeSimulation.set('Secuencia de podio');

    const schedule = [
      { delay: 0, id: 'PODIUM_SUSPENSE' as SoundEffectId },
      { delay: 1800, id: 'PODIUM_THIRD' as SoundEffectId },
      { delay: 3300, id: 'PODIUM_SECOND' as SoundEffectId },
      { delay: 4800, id: 'PODIUM_FIRST' as SoundEffectId },
      { delay: 5100, id: 'CONFETTI' as SoundEffectId },
    ];

    for (const item of schedule) {
      const timer = setTimeout(() => {
        this.audio.playEffect(item.id);
        this.lastPlayed.set(item.id);
      }, item.delay);
      this.simulationTimers.add(timer);
    }

    const doneTimer = setTimeout(() => {
      this.activeSimulation.set(null);
    }, 6800);
    this.simulationTimers.add(doneTimer);
  }

  protected stopAll(): void {
    this.clearSimulationTimers();
    this.activeSimulation.set(null);
    this.matchSimPhase.set(null);
    this.countdownVisual.set(null);
    this.audio.stopAll();
    this.lastPlayed.set('Todo detenido');
  }

  protected formatDuration(sec: number | null): string {
    if (sec === null || !Number.isFinite(sec)) return 'Sin cargar';
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  protected onMasterChange(event: Event): void {
    this.settings.setMasterVolume(
      Number((event.target as HTMLInputElement).value) / 100,
    );
  }

  protected onMusicChange(event: Event): void {
    this.settings.setMusicVolume(
      Number((event.target as HTMLInputElement).value) / 100,
    );
  }

  protected onEffectsChange(event: Event): void {
    this.settings.setEffectsVolume(
      Number((event.target as HTMLInputElement).value) / 100,
    );
  }

  protected onStreakChange(event: Event): void {
    this.streakLevel.set(Number((event.target as HTMLInputElement).value));
  }

  protected onCountdownStepChange(event: Event): void {
    this.countdownStep.set(Number((event.target as HTMLInputElement).value));
  }

  private clearSimulationTimers(): void {
    for (const timer of this.simulationTimers) {
      clearTimeout(timer);
    }
    this.simulationTimers.clear();
  }
}
