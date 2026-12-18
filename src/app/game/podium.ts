import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { Player } from '../../../shared/types/player';
import { AudioService } from '../core/audio/audio.service';
import { GameAudioService } from '../core/audio/game-audio.service';
import { RoomService } from '../core/services/room.service';
import { Glass } from '../ui/glass';
import { canMove } from '../ui/motion';
import { PixelBuddy } from '../ui/pixel-buddy';

export interface PodiumStandGroup {
  rank: 1 | 2 | 3;
  players: Player[];
  score: number;
}

/**
 * Groups all ranked participants in podium positions (rank 1..3) without arbitrary truncation,
 * preserving competitive ties (e.g., 1, 1, 3 or 1, 2, 2, 4 or all 30 tied at 1).
 */
export function groupPodiumWinners(rankedPlayers: readonly Player[]): PodiumStandGroup[] {
  const groups = new Map<1 | 2 | 3, Player[]>();
  for (const player of rankedPlayers) {
    if (player.rank !== 1 && player.rank !== 2 && player.rank !== 3) {
      continue;
    }
    const existing = groups.get(player.rank);
    if (existing) {
      existing.push(player);
    } else {
      groups.set(player.rank, [player]);
    }
  }

  return ([1, 2, 3] as const)
    .filter((rank) => groups.has(rank))
    .map((rank) => {
      const players = groups.get(rank)!;
      return {
        rank,
        players,
        score: players[0].score,
      };
    });
}

const TIE_ROTATE_INTERVAL_MS = 2800;

@Component({
  selector: 'app-podium',
  imports: [Glass, PixelBuddy],
  templateUrl: './podium.html',
  styleUrl: './podium.css',
})
export class Podium {
  readonly requestClose = output<void>();

  protected readonly game = inject(RoomService);
  private readonly audio = inject(AudioService);
  private readonly gameAudio = inject(GameAudioService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private scene?: ReturnType<typeof import('./podium-scene').mountPodium>;
  protected readonly ready = signal(false);

  protected readonly ranking = computed(() =>
    [...this.game.players()]
      .filter((p) => p.rank !== null)
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || a.nickname.localeCompare(b.nickname)),
  );
  protected readonly standGroups = computed(() => groupPodiumWinners(this.ranking()));
  protected readonly others = computed(() => this.ranking().filter((p) => (p.rank ?? 99) > 3));
  protected readonly activeIndices = signal<Record<number, number>>({});
  protected readonly offline = computed(() => this.game.connectionStatus() !== 'CONNECTED');
  protected readonly hasEligiblePlayers = computed(() =>
    this.game.players().some((p) => p.connected),
  );

  constructor() {
    const destroy = inject(DestroyRef);
    let rotateTimer: ReturnType<typeof setInterval> | null = null;

    destroy.onDestroy(() => {
      if (rotateTimer) clearInterval(rotateTimer);
      this.scene?.dispose();
      this.gameAudio.cancelPodium();
    });

    effect(() => {
      const groups = this.standGroups();
      const indices = this.activeIndices();
      for (const group of groups) {
        const idx = (indices[group.rank] ?? 0) % group.players.length;
        this.scene?.setFeatured(group.rank, group.players[idx]);
      }
    });

    afterNextRender(async () => {
      this.gameAudio.playPodiumSequence(
        this.standGroups().length,
        this.game.currentPlayer()?.rank ?? null,
      );

      if (canMove() && this.standGroups().some((g) => g.players.length > 1)) {
        rotateTimer = setInterval(() => {
          this.activeIndices.update((prev) => {
            const next = { ...prev };
            for (const g of this.standGroups()) {
              if (g.players.length > 1) {
                next[g.rank] = ((prev[g.rank] ?? 0) + 1) % g.players.length;
              }
            }
            return next;
          });
        }, TIE_ROTATE_INTERVAL_MS);
      }

      if (!window.WebGL2RenderingContext) return;
      try {
        const { mountPodium } = await import('./podium-scene');
        if (destroy.destroyed) return;
        const inputs = this.standGroups().map((g) => ({
          rank: g.rank,
          featured: this.featuredPlayer(g),
        }));
        this.scene = mountPodium(this.canvas().nativeElement, inputs);
        this.ready.set(!!this.scene);
      } catch {
        this.ready.set(false);
      }
    });
  }

  protected featuredPlayer(group: PodiumStandGroup): Player {
    const idx = (this.activeIndices()[group.rank] ?? 0) % group.players.length;
    return group.players[idx];
  }

  protected stepTie(group: PodiumStandGroup, delta: number): void {
    this.audio.playEffect('UI_CLICK');
    this.activeIndices.update((prev) => {
      const len = group.players.length;
      const cur = prev[group.rank] ?? 0;
      return { ...prev, [group.rank]: (((cur + delta) % len) + len) % len };
    });
  }

  protected replay() {
    this.audio.playEffect('CONFETTI');
    this.scene?.celebrate();
  }

  protected playAgain(): void {
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
    this.game.playAgain();
  }

  protected returnToLobby(): void {
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
    this.game.returnToLobby();
  }

  protected requestCloseRoom(): void {
    this.audio.playEffect('UI_CLICK');
    this.requestClose.emit();
  }
}
