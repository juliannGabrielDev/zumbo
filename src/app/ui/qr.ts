import { Component, computed, input } from '@angular/core';
import qrCode from 'qrcode-generator';

@Component({
  selector: 'z-qr',
  template: ` <svg
    [attr.viewBox]="code().bounds"
    role="img"
    aria-label="Código QR para entrar a la sala"
    shape-rendering="crispEdges"
  >
    <path [attr.d]="code().path" fill="#111019" />
  </svg>`,
  styles: 'svg{display:block;width:100%;background:white;border-radius:10%}',
})
export class Qr {
  readonly url = input.required<string>();
  protected readonly code = computed(() => {
    const qr = qrCode(0, 'M');
    qr.addData(this.url());
    qr.make();
    const n = qr.getModuleCount();
    let path = '';
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += 'M' + x + ' ' + y + 'h1v1h-1z';
    return { path, bounds: '-4 -4 ' + (n + 8) + ' ' + (n + 8) };
  });
}
