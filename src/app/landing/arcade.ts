import { NgOptimizedImage } from '@angular/common';
import {
  Component,
  output,
  afterNextRender,
  ElementRef,
  viewChild,
  inject,
  DestroyRef,
  signal,
} from '@angular/core';

@Component({
  selector: 'app-arcade',
  imports: [NgOptimizedImage],
  styleUrl: './arcade.css',
  template: `
    <button
      aria-label="Unirme a una sala con PIN"
      (click)="start.emit()"
      (pointermove)="move($event)"
      (pointerdown)="move($event, true)"
      (pointerleave)="scene?.tilt()"
    >
      <span [class.ready]="ready()"
        ><img
          ngSrc="console.webp"
          width="1774"
          height="887"
          alt=""
          priority
          draggable="false" /><canvas
          #canvas
          aria-hidden="true"
          (webglcontextlost)="ready.set(false)"
        ></canvas
      ></span>
    </button>
    <svg class="heart" aria-hidden="true" viewBox="0 0 13 13">
      <path
        fill="#25142b"
        d="M2 0h3v1h1v1h1V1h1V0h3v1h1v1h1v5h-1v1h-1v1h-1v1H9v1H8v1H7v1H6v-1H5v-1H4v-1H3V9H2V8H1V7H0V2h1V1h1z"
      />
      <path
        fill="#ae003b"
        d="M2 1h3v1h1v1h1V2h1V1h3v1h1v4h-1v1h-1v1H9v1H8v1H7v1H6v-1H5V9H4V8H3V7H2V6H1V2h1z"
      />
      <path fill="#ff344c" d="M2 1h3v1h1v1h1V2h1V1h3v4h-1v1H9v1H8v1H7v1H5V8H4V7H3V6H2V5H1V2h1z" />
      <path fill="white" d="M2 3h1V2h2v1H4v1H3v1H2z" />
    </svg>
    <svg class="bolt" aria-hidden="true" viewBox="0 0 12 16">
      <path
        fill="#271632"
        d="M5 0h7v2h-1v1h-1v1H9v1h3v2h-1v1h-1v1H9v1H8v1H7v1H6v1H5v1H4v1H3v1H1v-3h1v-2h1V9H0V7h1V6h1V4h1V3h1V2h1z"
      />
      <path
        fill="#ff9c00"
        d="M6 1h5v1h-1v1H9v1H8v1H7v1h4v1h-1v1H9v1H8v1H7v1H6v1H5v1H4v1H3v-3h1V9h1V8H1V7h1V6h1V4h1V3h1V2h1z"
      />
      <path
        fill="#ffef31"
        d="M6 1h4v1H9v1H8v1H7v1H6v1h4v1H9v1H8v1H7v1H6v1H5v1H4v-2h1V8h1V7H2V6h1V4h1V3h1V2h1z"
      />
    </svg>
    @for (i of sparks; track $index) {
      <i [style.left.%]="i[0]" [style.top.%]="i[1]" [style.width.%]="i[2]"></i>
    }
  `,
})
export class Arcade {
  readonly start = output();
  protected readonly sparks = [
    [7, 27, 2.3],
    [23, 16, 1.2],
    [24, 72, 2.8],
    [10, 81, 1],
    [76, 25, 2.4],
    [88, 17, 1],
    [93, 69, 2],
    [79, 82, 1.2],
  ];
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly ready = signal(false);
  protected scene?: ReturnType<typeof import('./console-scene').mountConsole>;
  constructor() {
    const destroy = inject(DestroyRef);
    destroy.onDestroy(() => this.scene?.dispose());
    afterNextRender(async () => {
      if (!window.WebGL2RenderingContext) return;
      try {
        const { mountConsole } = await import('./console-scene');
        if (destroy.destroyed) return;
        this.scene = mountConsole(this.canvas().nativeElement);
        this.ready.set(!!this.scene);
      } catch (error) {
        console.warn('Zumbo: se usará la consola estática.', error);
      }
    });
  }
  protected move(event: PointerEvent, press = false) {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5,
      y = (event.clientY - rect.top) / rect.height - 0.5;
    if (press) this.scene?.press(x, y);
    else if (event.pointerType === 'mouse') this.scene?.tilt(x, y);
  }
}
