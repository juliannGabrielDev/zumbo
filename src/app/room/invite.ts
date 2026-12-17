import { Component, computed, inject, input, signal, DOCUMENT, DestroyRef } from '@angular/core';
import { Qr } from '../ui/qr';
import { Glass } from '../ui/glass';
import { AudioService } from '../core/audio/audio.service';
@Component({
  selector: 'app-invite',
  imports: [Qr, Glass],
  styleUrl: './invite.css',
  template: ` <div class="ticket">
    <h2>Escanea para unirte</h2>
    <z-qr [url]="url()" />
    <button
      zGlass
      class="pin-value"
      (click)="copy(pin())"
      [attr.aria-label]="'Copiar PIN ' + pin()"
    >
      {{ pin()
      }}<svg aria-hidden="true" viewBox="0 0 24 24">
        <rect x="8" y="8" width="13" height="13" rx="3" />
        <path d="M15 5q0-2-3-2H6Q3 3 3 6v6q0 3 2 3" />
      </svg>
    </button>
    <button zGlass class="share" (click)="copy(url())">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path
          d="M9 15l6-6m-4-2 3-3a4.95 4.95 0 0 1 7 7l-3 3m-5 3-3 3a4.95 4.95 0 0 1-7-7l3-3"
        /></svg
      >Copiar enlace
    </button>
    <span role="status">{{ notice() || (local ? 'Enlace local · Solo en este equipo' : '') }}</span>
    @if (manual()) {
      <input
        readonly
        aria-label="Copia este valor"
        [value]="manual()"
        (focus)="field.select()"
        #field
      />
    }
  </div>`,
})
export class Invite {
  readonly pin = input.required<string>();
  private readonly location = inject(DOCUMENT).location;
  private readonly audio = inject(AudioService);
  protected readonly url = computed(
    () => new URL('/sala/' + this.pin(), this.location.origin).href,
  );
  protected readonly local = ['localhost', '127.0.0.1', '[::1]'].includes(this.location.hostname);
  protected readonly notice = signal('');
  protected readonly manual = signal('');
  private timer?: ReturnType<typeof setTimeout>;
  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }
  protected async copy(value: string) {
    this.audio.playEffect('UI_CLICK');
    clearTimeout(this.timer);
    try {
      await navigator.clipboard.writeText(value);
      this.manual.set('');
      this.notice.set(value === this.pin() ? '¡PIN copiado!' : '¡Enlace copiado!');
      this.timer = setTimeout(() => this.notice.set(''), 2200);
    } catch {
      this.manual.set(value);
      this.notice.set('Selecciona y copia el texto');
    }
  }
}
