import { type Avatar, defaultAvatar } from '../../../shared/types/avatar';
import { NgTemplateOutlet } from '@angular/common';
import {
  afterRenderEffect,
  Component,
  computed,
  inject,
  viewChild,
  ElementRef,
} from '@angular/core';
import { GameTimerService } from '../core/services/game-timer.service';
import { RoomService } from '../core/services/room.service';
import { AudioService } from '../core/audio/audio.service';
import { Glass } from '../ui/glass';
import { GameCountdown } from './game-countdown';
import { liveRound } from './round-motion';
import { RoundArt } from './round-art';

@Component({
  selector: 'app-game-preview',
  imports: [NgTemplateOutlet, Glass, GameCountdown, RoundArt],
  templateUrl: './game-preview.html',
  styleUrls: ['./game-preview.css', './answers.css', './round-reveal.css'],
})
export class GamePreview {
  protected readonly live = liveRound();
  protected readonly game = inject(RoomService);
  protected readonly timer = inject(GameTimerService);
  private readonly audio = inject(AudioService);
  protected readonly avatar = computed<Avatar>(
    () => {
      const player = this.game.currentPlayer();
      if (!player) return { character: 'zumbo', accessory: 'none' };
      return player.avatar ?? defaultAvatar(player.nickname);
    },
    { equal: (a, b) => a.character === b.character && a.accessory === b.accessory },
  );
  protected readonly reading = computed(() => this.game.gamePhase() === 'QUESTION_PREVIEW');
  protected readonly answered = computed(() => {
    const result = this.game.questionResult();
    return result ? result.correctCount + result.incorrectCount : this.game.answeredCount();
  });
  protected readonly active = computed(() => this.game.gamePhase() === 'QUESTION_ACTIVE');
  protected readonly urgent = computed(
    () => this.active() && (this.timer.isUrgent() || this.timer.isExpired()),
  );
  protected readonly locked = computed(
    () =>
      this.game.answerSubmitting() ||
      this.game.answerAccepted() ||
      this.timer.isExpired() ||
      this.game.connectionStatus() !== 'CONNECTED',
  );
  protected readonly reveal = computed(() =>
    this.game.gamePhase() === 'QUESTION_RESULTS' ? this.game.playerResult() : null,
  );
  protected readonly answer = computed(
    () =>
      this.game
        .currentQuestion()
        ?.options.find((option) => option.id === this.game.questionResult()?.correctOptionId)?.text,
  );
  protected readonly mood = computed(() => {
    if (this.urgent()) return 'urgent';
    if (this.game.gamePhase() === 'QUESTION_RESULTS')
      return this.game.playerResult()?.isCorrect === false ? 'miss' : 'win';
    return this.game.gamePhase() ?? 'idle';
  });
  private readonly prompt = viewChild<ElementRef<HTMLElement>>('prompt');
  constructor() {
    afterRenderEffect(() => {
      const phase = this.game.gamePhase();
      const title = this.prompt()?.nativeElement;
      if (!title || phase !== 'QUESTION_PREVIEW') return;
      const doc = title.ownerDocument;
      if (doc.activeElement === doc.body) title.focus({ preventScroll: true });
    });
  }
  protected choose(id: string, option: string) {
    if (this.locked()) return;
    void this.audio.unlock();
    this.audio.playEffect('ANSWER_SELECT');
    this.game.submitAnswer(id, option);
  }
}
