import { NgOptimizedImage } from '@angular/common';
import {
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { AudioService } from '../core/audio/audio.service';
import { Glass } from './glass';

@Component({
  selector: 'z-topbar',
  imports: [Glass, RouterLink, NgOptimizedImage],
  templateUrl: './topbar.html',
  styleUrl: './topbar.css',
  host: {
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
    '(document:keydown.escape)': 'onEscape($event)',
  },
})
export class Topbar {
  protected readonly audio = inject(AudioService);
  protected readonly settings = this.audio.settings;
  protected readonly open = signal(false);

  private readonly container = viewChild<ElementRef<HTMLElement>>('audioWrap');
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('soundTrigger');

  protected readonly audioLevel = computed<'muted' | 'low' | 'high'>(() => {
    if (!this.settings.isAudible()) return 'muted';
    return this.settings.masterVolume() < 0.45 ? 'low' : 'high';
  });

  protected readonly masterPercent = computed(() =>
    Math.round(this.settings.masterVolume() * 100),
  );
  protected readonly musicPercent = computed(() =>
    Math.round(this.settings.musicVolume() * 100),
  );
  protected readonly effectsPercent = computed(() =>
    Math.round(this.settings.effectsVolume() * 100),
  );

  protected togglePanel(): void {
    void this.audio.unlock();
    this.open.update((value) => !value);
    this.audio.playEffect('UI_CLICK');
  }

  protected toggleMute(): void {
    void this.audio.unlock();
    this.settings.toggleMuted();
    if (!this.settings.muted()) {
      this.audio.playEffect('UI_CLICK');
    }
  }

  protected toggleMusic(): void {
    void this.audio.unlock();
    this.settings.toggleMusicEnabled();
    this.audio.playEffect('UI_CLICK');
  }

  protected toggleEffects(): void {
    void this.audio.unlock();
    this.settings.toggleEffectsEnabled();
    if (this.settings.effectsEnabled()) {
      this.audio.playEffect('UI_CLICK');
    }
  }

  protected onMasterInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.settings.setMasterVolume(value / 100);
  }

  protected onMusicInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.settings.setMusicVolume(value / 100);
  }

  protected onEffectsInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.settings.setEffectsVolume(value / 100);
  }

  protected testSound(): void {
    void this.audio.unlock();
    this.audio.testSound();
  }

  protected onDocumentPointerDown(event: PointerEvent): void {
    if (!this.open()) return;
    const hostEl = this.container()?.nativeElement;
    if (hostEl && event.target instanceof Node && !hostEl.contains(event.target)) {
      this.open.set(false);
    }
  }

  protected onEscape(event: Event): void {
    if (!this.open()) return;
    event.stopPropagation();
    this.open.set(false);
    this.trigger()?.nativeElement.focus();
  }
}
