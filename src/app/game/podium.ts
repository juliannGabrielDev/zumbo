import {
  Component,
  afterNextRender,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RoomService } from '../core/services/room.service';
import { Glass } from '../ui/glass';
import { PixelBuddy } from '../ui/pixel-buddy';
import { AudioService } from '../core/audio/audio.service';
import { GameAudioService } from '../core/audio/game-audio.service';

@Component({
  selector: 'app-podium',
  imports: [Glass, PixelBuddy],
  templateUrl: './podium.html',
  styleUrl: './podium.css',
})
export class Podium {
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
  protected readonly winners = computed(() => this.ranking().slice(0, 3));
  protected readonly others = computed(() => this.ranking().slice(3));
  constructor() {
    const destroy = inject(DestroyRef);
    destroy.onDestroy(() => {
      this.scene?.dispose();
      this.gameAudio.cancelPodium();
    });
    afterNextRender(async () => {
      this.gameAudio.playPodiumSequence(
        this.winners().length,
        this.game.currentPlayer()?.rank ?? null,
      );
      if (!window.WebGL2RenderingContext) return;
      try {
        const { mountPodium } = await import('./podium-scene');
        if (destroy.destroyed) return;
        this.scene = mountPodium(this.canvas().nativeElement, this.winners());
        this.ready.set(!!this.scene);
      } catch {
        this.ready.set(false);
      }
    });
  }
  protected replay() {
    this.audio.playEffect('CONFETTI');
    this.scene?.celebrate();
  }
}
