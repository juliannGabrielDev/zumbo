import { computed, effect, inject, signal } from '@angular/core';
import { RoomService } from '../core/services/room.service';

// A restored result also receives QUESTION_STARTED, but never the reading phase.
export function liveRound() {
  const game = inject(RoomService);
  const seen = signal<number | null>(null);
  effect(() => {
    if (game.connectionStatus() !== 'CONNECTED' || game.gamePhase() === 'GAME_COUNTDOWN')
      seen.set(null);
    else if (game.gamePhase() === 'QUESTION_PREVIEW') seen.set(game.questionIndex());
  });
  return computed(() => game.connectionStatus() === 'CONNECTED' && seen() === game.questionIndex());
}
