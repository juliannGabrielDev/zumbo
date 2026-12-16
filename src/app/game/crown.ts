import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { canMove } from '../ui/motion';

@Component({
  selector: 'z-crown',
  host: { 'aria-hidden': 'true' },
  template: `<canvas #canvas (webglcontextlost)="ready.set(false)"></canvas>
    @if (!ready()) {
      👑
    }`,
  styles: `
    :host {
      position: relative;
      display: grid;
      place-items: center;
      width: 1.45em;
      height: 1.4em;
    }
    canvas {
      position: absolute;
      width: 100%;
      height: 100%;
      filter: drop-shadow(0 3px 2px #84440038);
    }
  `,
})
export class Crown {
  readonly live = input.required<boolean>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly ready = signal(false);
  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(async () => {
      try {
        const { mountCrown } = await import('./crown-scene');
        if (destroy.destroyed) return;
        const dispose = mountCrown(this.canvas().nativeElement, this.live() && canMove());
        if (dispose) {
          destroy.onDestroy(dispose);
          this.ready.set(true);
        }
      } catch (error) {
        console.warn('Zumbo: corona en 2D', error);
      }
    });
  }
}
