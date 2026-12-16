import { Component, inject } from '@angular/core';
import { GameTimerService } from '../core/services/game-timer.service';

@Component({
  selector: 'app-game-countdown',
  styleUrl: './game-countdown.css',
  template: `
    <section class="game-card countdown-box" aria-live="polite" aria-labelledby="countdown-label">
      <p id="countdown-label" class="game-counter">Prepárate, la partida comienza en</p>
      <div class="countdown-number">{{ timer.countdownNumber() }}</div>
    </section>
  `,
})
export class GameCountdown {
  protected readonly timer = inject(GameTimerService);
}
