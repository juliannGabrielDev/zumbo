import { afterRenderEffect, DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { RoomService } from '../core/services/room.service';
import { canMove, motion } from '../ui/motion';

interface Seat {
  x: number;
  y: number;
  avatar: string;
  width: number;
}

@Directive({ selector: '[zLobbyMotion]' })
export class LobbyMotion {
  constructor() {
    const root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const room = inject(RoomService);
    const running = new Map<Element, Animation>();
    let last: Map<string, Seat> | undefined;
    function play(el: Element | null, frames: Keyframe[], duration: number, easing = motion.enter) {
      if (!el || !el.animate) return;
      running.get(el)?.cancel();
      const animation = el.animate(frames, { duration, easing });
      running.set(el, animation);
      animation.onfinish = animation.oncancel = () => {
        if (running.get(el) === animation) running.delete(el);
      };
    }
    function stop() {
      running.forEach((a) => a.cancel());
      running.clear();
    }
    inject(DestroyRef).onDestroy(stop);
    afterRenderEffect(() => {
      const players = room.players();
      if (room.connectionStatus() !== 'CONNECTED') {
        stop();
        last = undefined;
        return;
      }
      const seats = new Map<string, Seat>();
      const byId = new Map(players.map((p) => [p.id, p]));
      const elements = root.querySelectorAll<HTMLElement>('[data-seat]');
      for (const el of elements) {
        const id = el.dataset['seat']!;
        const player = byId.get(id);
        if (!player) continue;
        seats.set(id, {
          width: el.offsetWidth,
          x: el.offsetLeft,
          y: el.offsetTop,
          avatar: player.avatar?.character + '-' + player.avatar?.accessory,
        });
      }
      const before = last;
      last = seats;
      if (!canMove()) return;
      const list = root.querySelector('.player-list');
      const bottom = (list?.scrollTop ?? 0) + (list?.clientHeight ?? 0);
      for (const el of elements) {
        const seat = seats.get(el.dataset['seat']!);
        if (!seat) continue;
        el.style.setProperty('--seat-x', seat.x + 'px');
        el.style.setProperty('--seat-y', seat.y + 'px');
        el.style.setProperty('--seat-width', seat.width + 'px');
      }
      if (!before) return;
      if (before.size !== seats.size)
        play(
          root.querySelector('.players-heading span'),
          [{ transform: 'scale(.87)' }, { transform: 'scale(1)' }],
          motion.slow,
          motion.bounce,
        );
      for (const el of elements) {
        const id = el.dataset['seat']!;
        const seat = seats.get(id);
        if (!seat || seat.y > bottom) continue;
        const old = before.get(id);
        const buddy = el.querySelector('z-pixel-buddy');
        if (!old) {
          play(
            buddy,
            [
              { transform: 'scale(.6) rotate(-14deg)' },
              { transform: 'scale(1.1) rotate(5deg)', offset: 0.5 },
              { transform: 'scale(1)' },
            ],
            motion.emphasis,
            motion.celebrate,
          );
          play(
            el.querySelector('.player-name'),
            [
              { opacity: 0, transform: 'translateX(-6px)' },
              { opacity: 1, transform: 'none' },
            ],
            motion.slow,
          );
          play(
            el.querySelector('.burst'),
            [
              { opacity: 0, transform: 'scale(.35)' },
              { opacity: 1, offset: 0.28 },
              { opacity: 0, transform: 'scale(1.35) rotate(18deg)' },
            ],
            motion.emphasis,
          );
          continue;
        }
        if (old.avatar !== seat.avatar)
          play(
            buddy,
            [{ transform: 'scale(.82) rotate(12deg)' }, { transform: 'none' }],
            motion.slow,
            motion.bounce,
          );
        if (old.x !== seat.x || old.y !== seat.y)
          play(
            el,
            [
              { transform: 'translate(' + (old.x - seat.x) + 'px,' + (old.y - seat.y) + 'px)' },
              { transform: 'none' },
            ],
            motion.slow,
            motion.move,
          );
      }
    });
  }
}
