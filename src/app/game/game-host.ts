import { Component, computed, inject, linkedSignal } from '@angular/core';
import { RoomService } from '../core/services/room.service';
import { Glass } from '../ui/glass';
import { Leaderboard } from './leaderboard';
import { VoteChart } from './vote-chart';
import { liveRound } from './round-motion';
import type { LeaderboardEntry } from '../../../shared/types/quiz';

interface Board {
  index: number;
  current: LeaderboardEntry[];
  previous: LeaderboardEntry[];
}

@Component({
  selector: 'app-game-host',
  imports: [Glass, Leaderboard, VoteChart],
  styleUrl: './game-host.css',
  template: ` @if (game.gamePhase() === 'QUESTION_ACTIVE') {
      <button zGlass class="primary-action" (click)="game.endQuestion()" [disabled]="offline()">
        Finalizar pregunta
      </button>
    } @else if (game.gamePhase() === 'QUESTION_RESULTS' && game.questionResult(); as result) {
      @if (game.currentQuestion(); as question) {
        <section class="report" aria-label="Resultados" animate.leave="depart">
          <z-vote-chart [result]="result" [options]="question.options" [live]="live()" />
          @if (result.leaderboard.length) {
            <z-leaderboard
              [entries]="result.leaderboard"
              [previous]="board()?.previous ?? []"
              [live]="live()"
            />
          }
          <footer>
            <span>{{ reasons[result.reason] }}</span>
            <button
              zGlass
              class="primary-action"
              (click)="game.nextQuestion()"
              [disabled]="offline()"
            >
              {{ game.isLastQuestion() ? 'Finalizar partida' : 'Siguiente pregunta' }}
              <span aria-hidden="true">→</span>
            </button>
          </footer>
        </section>
      }
    }`,
})
export class GameHost {
  protected readonly game = inject(RoomService);
  protected readonly live = liveRound();
  protected readonly offline = computed(() => this.game.connectionStatus() !== 'CONNECTED');
  protected readonly reasons = {
    ALL_ANSWERED: 'Todos respondieron',
    HOST_ENDED: 'Pregunta cerrada por el anfitrión',
    TIME_EXPIRED: 'Se acabó el tiempo',
  };
  protected readonly board = linkedSignal<ReturnType<RoomService['questionResult']>, Board | null>({
    source: this.game.questionResult,
    computation: (result, previous) => {
      const last = previous?.value;
      if (!result) return last ?? null;
      const index = this.game.questionIndex();
      return {
        index,
        current: result.leaderboard,
        previous: last?.index === index - 1 ? last.current : [],
      };
    },
  });
}
