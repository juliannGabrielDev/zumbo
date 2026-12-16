import type { Avatar } from '../../../shared/types/avatar';
import {
  Component,
  ElementRef,
  afterNextRender,
  inject,
  DestroyRef,
  effect,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { PixelBuddy } from '../ui/pixel-buddy';

@Component({
  selector: 'z-round-art',
  imports: [PixelBuddy],
  template: ` <canvas #canvas (webglcontextlost)="ready.set(false)"></canvas>
    @if (!ready()) {
      <z-pixel-buddy [avatar]="avatar()" /><span>✦</span>
    }`,
  host: { 'aria-hidden': 'true' },
  styles: `
    :host,
    canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }
    canvas {
      filter: drop-shadow(0 8px 3px #30104d26);
    }
    z-pixel-buddy,
    span {
      position: absolute;
      top: 50%;
      translate: 0 -50%;
      width: 10%;
      left: 5%;
      rotate: -10deg;
    }
    span {
      left: auto;
      right: 5%;
      font-size: 6vw;
      color: #fff;
    }
    @media (max-width: 760px) {
      :host {
        height: 76px;
        width: 180px;
        left: 50%;
        translate: -50% 0;
      }
      z-pixel-buddy,
      span {
        width: 30%;
        font-size: 42px;
      }
    }
  `,
})
export class RoundArt {
  readonly avatar = input.required<Avatar>();
  readonly animate = input(true);
  readonly mood = input.required<string>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly ready = signal(false);
  constructor() {
    const destroy = inject(DestroyRef);
    let scene: ReturnType<typeof import('./round-scene').createRoundScene>;
    effect(() => {
      const mood = this.mood();
      const avatar = this.avatar();
      scene?.update(mood, avatar, this.animate());
    });
    destroy.onDestroy(() => scene?.dispose());
    afterNextRender(async () => {
      if (!window.WebGL2RenderingContext) return;
      try {
        const { createRoundScene } = await import('./round-scene');
        if (destroy.destroyed) return;
        scene = createRoundScene(this.canvas().nativeElement);
        scene?.update(this.mood(), this.avatar(), this.animate());
        this.ready.set(!!scene);
      } catch (error) {
        console.warn('Zumbo: gráficos de ronda en 2D', error);
      }
    });
  }
}
