import { Service, inject, DestroyRef, signal } from '@angular/core';
@Service()
export class Sounds {
  readonly sound = signal(true);
  private audio?: AudioContext;
  constructor() {
    inject(DestroyRef).onDestroy(() => void this.audio?.close());
  }
  chime() {
    if (!this.sound() || typeof AudioContext === 'undefined') return;
    const ctx = (this.audio ??= new AudioContext());
    void ctx.resume();
    const tone = ctx.createOscillator(),
      gain = ctx.createGain(),
      now = ctx.currentTime;
    tone.type = 'square';
    tone.frequency.setValueAtTime(523, now).setValueAtTime(784, now + 0.075);
    gain.gain.setValueAtTime(0.035, now).exponentialRampToValueAtTime(0.001, now + 0.23);
    tone.connect(gain).connect(ctx.destination);
    tone.start();
    tone.stop(now + 0.24);
  }
}
