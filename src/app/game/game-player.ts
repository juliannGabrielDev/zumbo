import { Component, computed, effect, inject, signal } from '@angular/core';
import { gsap } from 'gsap';
import { RoomService } from '../core/services/room.service';
import { liveRound } from './round-motion';
import { StreakFlame } from './streak-flame';

@Component({
  selector: 'app-game-player',
  imports: [StreakFlame],
  styleUrl: './game-player.css',
  template: `
    @if (result(); as pr) {
      <section
        class="report"
        [class.live]="live()"
        animate.leave="depart"
        aria-label="Tu resultado"
      >
        <div class="score" role="status" [attr.aria-label]="pr.totalScore + ' puntos en total'">
          <strong aria-hidden="true">{{ displayScore() }}</strong><em aria-hidden="true">pts</em>
        </div>
        <p>
          <b>Posición {{ pr.rank }}</b>
          @if (ahead(); as name) {
            <span>
              detrás de <bdi>{{ name }}</bdi></span
            >
          }
        </p>
        @if (pr.streak > 0) {
          <div class="streak">
            @if (live()) {
              <z-streak-flame />
            } @else {
              <span aria-hidden="true">🔥</span>
            }
            <span
              >Racha de <b>{{ pr.streak }}</b></span
            >
          </div>
        }
      </section>
    }
  `,
})
export class GamePlayer {
  protected readonly live = liveRound();
  private readonly game = inject(RoomService);
  protected readonly result = computed(() =>
    this.game.gamePhase() === 'QUESTION_RESULTS' ? this.game.playerResult() : null,
  );
  protected readonly displayScore = signal(0);
  protected readonly ahead = computed(() => {
    const result = this.result();
    if (!result || result.rank === 1 || result.nextRankLabel === null) return null;
    return (
      result.aheadNickname ??
      this.game.questionResult()?.leaderboard.find((entry) => entry.rank === result.nextRankLabel)
        ?.nickname
    );
  });
  constructor() {
    effect((cleanup) => {
      const result = this.result();
      if (!result) return;
      const { totalScore, totalQuestionPoints } = result;
      if (
        !this.live() ||
        !totalQuestionPoints ||
        typeof window === 'undefined' ||
        !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
      ) {
        this.displayScore.set(totalScore);
        return;
      }
      const counter = { points: totalScore - totalQuestionPoints };
      this.displayScore.set(counter.points);
      const animation = gsap.to(counter, {
        points: totalScore,
        duration: 1.15,
        ease: 'power2.out',
        onUpdate: () => this.displayScore.set(Math.round(counter.points)),
      });
      cleanup(() => animation.kill());
    });
  }
}
