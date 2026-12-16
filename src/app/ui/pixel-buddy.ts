import { Component, input, computed } from '@angular/core';
import { type Avatar, defaultAvatar } from '../../../shared/types/avatar';
import { avatarParts } from './avatar-parts';
@Component({
  selector: 'z-pixel-buddy',
  template: ` <svg viewBox="-7.5 -7.9 15 13.5" aria-hidden="true">
    @for (part of parts(); track $index) {
      <rect
        [attr.x]="part.x - part.w / 2"
        [attr.y]="-part.y - part.h / 2"
        [attr.width]="part.w"
        [attr.height]="part.h"
        rx=".27"
        [attr.fill]="part.color"
      />
    }
  </svg>`,
  styles: `
    :host,
    svg {
      display: block;
    }
    svg {
      width: 100%;
      overflow: visible;
      filter: drop-shadow(0 1px 0 #211132) drop-shadow(0 -1px 0 #211132)
        drop-shadow(1px 0 0 #211132) drop-shadow(-1px 0 0 #211132);
    }
  `,
})
export class PixelBuddy {
  readonly name = input('Zumbo');
  readonly avatar = input<Avatar>();
  protected readonly parts = computed(() =>
    avatarParts(this.avatar() ?? defaultAvatar(this.name())),
  );
}
