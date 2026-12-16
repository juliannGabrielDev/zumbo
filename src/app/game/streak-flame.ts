import {
  Component,
  afterNextRender,
  DestroyRef,
  ElementRef,
  inject,
  viewChild,
  signal,
} from '@angular/core';
@Component({
  selector: 'z-streak-flame',
  host: { 'aria-hidden': 'true' },
  template: `<canvas #canvas (webglcontextlost)="visible.set(false)"></canvas>
    @if (!visible()) {
      <span>🔥</span>
    }`,
  styles: `
    :host {
      position: relative;
      display: grid;
      place-items: center;
      width: 2.2em;
      height: 2.65em;
    }
    canvas {
      position: absolute;
      width: 100%;
      height: 100%;
      filter: drop-shadow(0 4px 6px #ff5c1944);
    }
    span {
      font-size: 1.5em;
    }
  `,
})
export class StreakFlame {
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly visible = signal(false);
  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(async () => {
      if (!window.WebGL2RenderingContext) return;
      try {
        const { mountFlame } = await import('./flame-scene');
        if (destroy.destroyed) return;
        const dispose = mountFlame(this.canvas().nativeElement);
        if (dispose) {
          this.visible.set(true);
          destroy.onDestroy(dispose);
        }
      } catch (error) {
        console.warn('Zumbo: llama en 2D', error);
      }
    });
  }
}
