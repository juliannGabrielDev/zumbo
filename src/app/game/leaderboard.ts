import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  viewChildren,
} from '@angular/core';
import { gsap } from 'gsap';
import type { LeaderboardEntry } from '../../../shared/types/quiz';
import { resolveComebackBadge } from '../../../shared/utils/scoring';
import { AudioService } from '../core/audio/audio.service';
import { RoomService } from '../core/services/room.service';
import { PixelBuddy } from '../ui/pixel-buddy';
import { canMove, motion } from '../ui/motion';
import { StreakFlame } from './streak-flame';
import { Crown } from './crown';

export function planRows(entries: LeaderboardEntry[], previous: LeaderboardEntry[], index: number) {
  const before = new Map(previous.map((item, slot) => [item.playerId, { item, slot }]));
  const current = new Set(entries.map((item) => item.playerId));
  return [...entries, ...previous.filter((item) => !current.has(item.playerId))].map(
    (entry, slot) => {
      const old = before.get(entry.playerId);
      const leaving = !current.has(entry.playerId);
      const badge = leaving ? null : resolveComebackBadge(entry.rank, entry.previousRank, index);
      return {
        entry,
        leaving,
        slot: leaving && old ? old.slot : slot,
        old,
        initial: old?.item.score ?? entry.score - entry.lastQuestionPoints,
        entering: !!previous.length && !old,
        badge: badge === 'NEW_LEADER' ? 'Nuevo líder' : badge ? 'Remontada' : '',
        crown: !!previous.length && badge === 'NEW_LEADER',
      };
    },
  );
}

@Component({
  selector: 'z-leaderboard',
  imports: [PixelBuddy, StreakFlame, Crown],
  templateUrl: './leaderboard.html',
  styleUrl: './leaderboard.css',
})
export class Leaderboard {
  readonly entries = input.required<LeaderboardEntry[]>();
  readonly previous = input.required<LeaderboardEntry[]>();
  readonly live = input.required<boolean>();
  private readonly game = inject(RoomService);
  private readonly audio = inject(AudioService);
  private readonly elements = viewChildren<ElementRef<HTMLElement>>('row');
  protected readonly players = computed(() => new Map(this.game.players().map((p) => [p.id, p])));
  protected readonly rows = computed(() =>
    planRows(this.entries(), this.previous(), this.game.questionIndex()),
  );
  protected readonly progress = signal(1);
  protected readonly finalOrder = signal(true);
  protected readonly settled = signal(true);
  protected readonly round = Math.round;
  constructor() {
    afterRenderEffect((cleanup) => {
      const rows = this.rows();
      const elements = this.elements().map((ref) => ref.nativeElement);
      if (!this.live() || !canMove()) {
        this.progress.set(1);
        this.finalOrder.set(true);
        this.settled.set(true);
        return;
      }
      const reorder = !!this.previous().length;
      this.finalOrder.set(!reorder);
      this.settled.set(false);
      this.progress.set(0);
      const counter = { value: 0 };
      const duration = motion.emphasis / 1000;
      const timeline = gsap.timeline();
      timeline
        .to(
          counter,
          {
            value: 1,
            duration,
            ease: 'power2.out',
            onUpdate: () => {
              this.progress.set(counter.value);
              if (this.game.isHost()) {
                this.audio.playEffect('SCORE_COUNT');
              }
            },
          },
          0.3,
        )
        .call(() => this.finalOrder.set(true), [], 0.9)
        .call(() => this.settled.set(true), [], 1.5);
      rows.forEach(({ old, slot, entering, leaving, crown }, i) => {
        const el = elements[i];
        if (leaving) {
          timeline.to(el, { opacity: 0, x: -30, duration: 0.25, ease: 'power2.in' }, 0.7);
          return;
        }
        // Uniform grid tracks allow the inverse transform to stay valid on resize.
        if (entering)
          timeline.from(el, { opacity: 0, x: 42, duration: 0.45, ease: 'power3.out' }, 0.95);
        else if (old && old.slot !== slot)
          timeline.from(
            el,
            { yPercent: 100 * (old.slot - slot), duration, ease: 'power2.inOut' },
            0.9,
          );
        else if (!reorder) timeline.from(el, { opacity: 0, y: 12, duration: 0.28 }, 0);
        const delta = el.querySelector('.delta');
        if (delta)
          timeline.from(delta, { scale: 0.6, opacity: 0, duration: 0.3, ease: 'back.out(2)' }, 1.5);
        if (crown) {
          timeline
            .fromTo(
              el.querySelector('.flash'),
              { opacity: 0, scaleX: 0.4 },
              { opacity: 1, scaleX: 1, duration: 0.2, yoyo: true, repeat: 1 },
              1.8,
            )
            .to(
              el.querySelector('z-pixel-buddy'),
              { y: -13, rotation: -10, duration: 0.2, repeat: 1, yoyo: true, ease: 'power2.out' },
              1.8,
            );
        }
      });
      cleanup(() => timeline.revert());
    });
  }
}
