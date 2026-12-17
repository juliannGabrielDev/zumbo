import { Topbar } from '../ui/topbar';
import { AudioService } from '../core/audio/audio.service';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { gsap } from 'gsap';
import { RoomService } from '../core/services/room.service';
import { Glass } from '../ui/glass';
import { Arcade } from './arcade';

@Component({
  selector: 'app-landing',
  imports: [Glass, Arcade, Topbar],
  templateUrl: './landing.html',
  styleUrl: './landing.css',
})
export class Landing {
  protected readonly rooms = inject(RoomService);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly entryDialog = viewChild<ElementRef<HTMLDialogElement>>('entry');
  private readonly pinInput = viewChild<ElementRef<HTMLInputElement>>('pin');
  protected readonly audio = inject(AudioService);
  protected readonly joining = signal(false);

  constructor() {
    const root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);

    afterNextRender(() => {
      const invitedPin = this.route?.snapshot.queryParamMap.get('pin')?.trim();
      const entry = this.entryDialog()?.nativeElement;
      const pinEl = this.pinInput()?.nativeElement;
      if (invitedPin && /^\d{6}$/.test(invitedPin) && entry && pinEl && !entry.open) {
        pinEl.value = invitedPin;
        this.joining.set(true);
        entry.showModal();
      }
      if (!window.matchMedia) return;
      const motion = gsap.matchMedia();
      motion.add('(prefers-reduced-motion: no-preference)', () => {
        const select = gsap.utils.selector(root);
        gsap
          .timeline({ defaults: { clearProps: 'transform,opacity' } })
          .from(
            select('app-arcade svg'),
            { scale: 0, rotation: -35, stagger: 0.1, duration: 0.65, ease: 'elastic.out(1,.52)' },
            0.32,
          )
          .from(
            select('app-arcade i'),
            { scale: 0, rotation: 90, stagger: 0.045, duration: 0.4, ease: 'back.out(2)' },
            0.48,
          )
          .from(
            select('.copy, .action'),
            { y: 24, opacity: 0, stagger: 0.08, duration: 0.52, ease: 'power3.out' },
            0.14,
          );
      });
      destroy.onDestroy(() => motion.revert());
    });
  }
  protected open(dialog: HTMLDialogElement, join = false) {
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
    this.rooms.clearError();
    this.joining.set(join);
    dialog.showModal();
    if (window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      gsap.fromTo(
        dialog,
        { scale: 0.88, y: 20, opacity: 0 },
        {
          scale: 1,
          y: 0,
          opacity: 1,
          duration: 0.4,
          ease: 'back.out(1.5)',
          overwrite: true,
          clearProps: 'transform,opacity',
        },
      );
    }
  }
  protected create() {
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
    void this.rooms.createRoom();
  }
  protected join(pin: string, name: string) {
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
    void this.rooms.joinRoom(pin, name);
  }
}
