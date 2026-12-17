import { Service, computed, inject } from '@angular/core';
import { AudioService } from '../core/audio/audio.service';

@Service()
export class Sounds {
  private readonly audio = inject(AudioService);
  readonly sound = computed(() => !this.audio.settings.muted());

  chime(): void {
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
  }
}
