import { Directive, ElementRef, inject } from '@angular/core';

@Directive({
  selector: '[zGlass]',
  host: { class: 'glass', '(pointermove)': 'shine($event)', '(pointerleave)': 'reset()' },
})
export class Glass {
  private readonly surface = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected shine(event: PointerEvent) {
    const rect = this.surface.getBoundingClientRect();
    this.surface.style.setProperty('--shine-y', event.clientY - rect.top + 'px');
    this.surface.style.setProperty('--shine-x', event.clientX - rect.left + 'px');
  }
  protected reset() {
    this.surface.style.removeProperty('--shine-x');
    this.surface.style.removeProperty('--shine-y');
  }
}
