import { LobbyMotion } from './lobby-motion';
import { AvatarEditor } from './avatar-editor';
import { Podium } from '../game/podium';
import { GamePreview } from '../game/game-preview';
import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  ElementRef,
  OnInit,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { gsap } from 'gsap';
import { RoomService } from '../core/services/room.service';
import { Glass } from '../ui/glass';
import { Topbar } from '../ui/topbar';
import { AudioService } from '../core/audio/audio.service';
import { GameAudioService } from '../core/audio/game-audio.service';
import { canMove } from '../ui/motion';
import { Invite } from './invite';
import { PixelBuddy } from '../ui/pixel-buddy';
import { GameHost } from '../game/game-host';
import { GamePlayer } from '../game/game-player';

const PIN_PATTERN = /^\d{6}$/;
const ROOM_ERROR_TOAST_DURATION_MS = 5_000;

@Component({
  imports: [
    LobbyMotion,
    AvatarEditor,
    Podium,
    GamePreview,
    GameHost,
    GamePlayer,
    Topbar,
    Invite,
    Glass,
    PixelBuddy,
  ],
  selector: 'app-room-page',
  templateUrl: './room-page.html',
  styleUrls: ['../app.css', '../lobby.css', './room-page.css'],
})
export class RoomPage implements OnInit {
  private readonly roomService = inject(RoomService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly audio = inject(AudioService);
  private readonly gameAudio = inject(GameAudioService);
  private readonly closeDialog = viewChild<ElementRef<HTMLDialogElement>>('closeDialog');
  protected readonly room = this.roomService.room;
  protected readonly players = this.roomService.players;
  protected readonly playerCount = this.roomService.playerCount;
  protected readonly isHost = this.roomService.isHost;
  protected readonly hostConnected = this.roomService.hostConnected;
  protected readonly roomExpiresAt = this.roomService.roomExpiresAt;
  protected readonly currentPlayerId = this.roomService.currentPlayerId;

  protected readonly error = this.roomService.error;
  protected readonly connectionStatus = this.roomService.connectionStatus;
  protected readonly sessionRestored = this.roomService.sessionRestored;

  private readonly now = signal(Date.now());

  protected readonly hostRemainingText = computed(() => {
    if (this.hostConnected()) return null;
    const expiresAt = this.roomExpiresAt();
    if (expiresAt === null) return null;

    const remainingSeconds = Math.max(0, Math.ceil((expiresAt - this.now()) / 1000));
    const minutes = Math.floor(remainingSeconds / 60);
    const seconds = remainingSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.isBrowser) return;
      const room = this.room();
      if (!room || room.hostConnected || room.expiresAt === null) return;

      this.now.set(Date.now());
      const timer = setInterval(() => {
        this.now.set(Date.now());
      }, 1000);

      onCleanup(() => clearInterval(timer));
    });
    effect((onCleanup) => {
      if (!this.isBrowser) return;
      if (!this.room() || !this.error()) return;

      const timer = setTimeout(() => {
        this.roomService.clearError();
      }, ROOM_ERROR_TOAST_DURATION_MS);

      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      if (this.room() && this.isHost()) return;
      const dialog = this.closeDialog()?.nativeElement;
      if (dialog?.open) {
        dialog.close();
      }
    });
  }

  ngOnInit(): void {
    if (!this.isBrowser) return;

    const pin = this.route.snapshot.paramMap.get('pin')?.trim() ?? '';
    if (!PIN_PATTERN.test(pin)) {
      void this.router.navigate(['/'], { replaceUrl: true });
      return;
    }

    // Direct visit to /sala/:pin without an active/restoring session -> prompt to join on /
    if (
      !this.room() &&
      this.connectionStatus() === 'DISCONNECTED' &&
      this.roomService.pin() !== pin
    ) {
      void this.router.navigate(['/'], {
        queryParams: { pin },
        replaceUrl: true,
      });
    }
  }

  protected startGame(): void {
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
    this.roomService.startGame();
  }

  protected kickPlayer(playerId: string): void {
    this.roomService.kickPlayer(playerId);
  }

  protected leaveRoom(): void {
    const dialog = this.closeDialog()?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    }
    this.audio.playEffect('UI_BACK');
    this.gameAudio.resetSession();
    this.roomService.leaveRoom();
  }

  protected requestCloseRoom(): void {
    const dialog = this.closeDialog()?.nativeElement;
    if (!dialog || dialog.open) return;

    this.audio.playEffect('UI_CLICK');
    dialog.showModal();
    if (canMove()) {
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

  protected cancelCloseRoom(): void {
    const dialog = this.closeDialog()?.nativeElement;
    if (dialog?.open) {
      dialog.close();
      this.audio.playEffect('UI_BACK');
    }
  }

  protected confirmCloseRoom(): void {
    const dialog = this.closeDialog()?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    }
    this.audio.playEffect('UI_BACK');
    this.gameAudio.resetSession();
    this.roomService.closeRoom();
  }

  protected retryReconnect(): void {
    this.roomService.retryReconnect();
  }

  protected clearError(): void {
    this.roomService.clearError();
  }
}
