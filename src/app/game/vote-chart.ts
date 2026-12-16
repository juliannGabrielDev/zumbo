import { Component, computed, input, signal, afterRenderEffect } from '@angular/core';
import { gsap } from 'gsap';
import type { AnswerOption, QuestionResult } from '../../../shared/types/quiz';
import { canMove, motion } from '../ui/motion';

@Component({
  selector: 'z-vote-chart',
  styleUrl: './vote-chart.css',
  template: ` @if (total()) {
      <h3>
        Respuestas <span>{{ percent() }}% de aciertos</span>
      </h3>
      @for (option of votes(); track option.id) {
        <div class="vote" [class.correct]="option.correct">
          <b>{{ option.id }}</b>
          <div class="detail">
            <div class="label">
              <span
                >{{ option.text }}
                @if (option.correct) {
                  <strong aria-label="Correcta" role="img">✓</strong>
                }
              </span>
              <span
                ><span aria-hidden="true">{{ round(option.count * progress()) }}</span>
                <span class="sr-only">{{ option.count }} votos</span></span
              >
            </div>
            <div class="track" aria-hidden="true">
              <div
                [style.width.%]="option.share"
                [style.transform]="'scaleX(' + progress() + ')'"
              ></div>
            </div>
          </div>
        </div>
      }
      <div class="summary">
        <span
          ><b>{{ result().correctCount }}</b> correctas</span
        >
        <span
          ><b>{{ result().incorrectCount }}</b> incorrectas</span
        >
        <span
          ><b>{{ result().unansweredCount }}</b> sin responder</span
        >
      </div>
    } @else {
      <div class="empty">
        <div aria-hidden="true">✦ <i>…</i> ✦</div>
        <h3>¡Se les <em>escapó</em> esta!</h3>
        <p>Nadie respondió a esta pregunta.</p>
      </div>
    }`,
})
export class VoteChart {
  readonly options = input.required<AnswerOption[]>();
  readonly result = input.required<QuestionResult>();
  readonly live = input.required<boolean>();
  protected readonly total = computed(
    () => this.result().correctCount + this.result().incorrectCount,
  );
  protected readonly percent = computed(() =>
    Math.round((100 * this.result().correctCount) / Math.max(1, this.total())),
  );
  protected readonly round = Math.round;
  protected readonly progress = signal(1);
  protected readonly votes = computed(() =>
    this.options().map((option) => {
      const count = this.result().distribution.find((d) => d.optionId === option.id)?.count ?? 0;
      return {
        ...option,
        count,
        correct: option.id === this.result().correctOptionId,
        share: (100 * count) / Math.max(1, this.total()),
      };
    }),
  );
  constructor() {
    afterRenderEffect((cleanup) => {
      this.progress.set(1);
      if (!this.live() || !canMove() || !this.total()) return;
      const state = { value: 0 };
      this.progress.set(0);
      const tween = gsap.to(state, {
        value: 1,
        duration: motion.emphasis / 1000,
        ease: 'power3.out',
        onUpdate: () => this.progress.set(state.value),
      });
      cleanup(() => tween.kill());
    });
  }
}
