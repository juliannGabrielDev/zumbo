import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '../../../shared/types/room';
import { routes } from '../app.routes';
import { RoomService, type ConnectionStatus } from '../core/services/room.service';
import { RoomPage } from './room-page';

function createRoom(overrides: Partial<RoomState> = {}): RoomState {
  return {
    pin: '123456',
    status: 'WAITING',
    players: [
      {
        id: 'p-1',
        nickname: 'Ana',
        score: 0,
        connected: true,
        lastQuestionPoints: 0,
        lastAnswerPoints: 0,
        lastStreakBonus: 0,
        streak: 0,
        bestStreak: 0,
        correctAnswers: 0,
        incorrectAnswers: 0,
        unansweredCount: 0,
        totalCorrectTimeMs: 0,
        rank: null,
        previousRank: null,
        rankDelta: 0,
      },
    ],
    maxPlayers: 30,
    hostConnected: true,
    createdAt: Date.now(),
    expiresAt: null,
    ...overrides,
  };
}

describe('RoomPage', () => {
  const room = signal<RoomState | null>(createRoom());
  const players = signal(room()?.players ?? []);
  const playerCount = signal(1);
  const isHost = signal(true);
  const hostConnected = signal(true);
  const roomExpiresAt = signal<number | null>(null);
  const currentPlayerId = signal<string | null>(null);
  const error = signal<string | null>(null);
  const connectionStatus = signal<ConnectionStatus>('CONNECTED');
  const sessionRestored = signal(false);
  const pin = signal<string | null>('123456');

  const mockRoomService = {
    room: room.asReadonly(),
    players: players.asReadonly(),
    playerCount: playerCount.asReadonly(),
    isHost: isHost.asReadonly(),
    hostConnected: hostConnected.asReadonly(),
    roomExpiresAt: roomExpiresAt.asReadonly(),
    currentPlayerId: currentPlayerId.asReadonly(),
    error: error.asReadonly(),
    connectionStatus: connectionStatus.asReadonly(),
    sessionRestored: sessionRestored.asReadonly(),
    pin: pin.asReadonly(),
    startGame: vi.fn(),
    kickPlayer: vi.fn(),
    leaveRoom: vi.fn(),
    closeRoom: vi.fn(),
    retryReconnect: vi.fn(),
    clearError: vi.fn(() => error.set(null)),
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    room.set(createRoom());
    players.set(room()!.players);
    playerCount.set(1);
    isHost.set(true);
    hostConnected.set(true);
    roomExpiresAt.set(null);
    currentPlayerId.set(null);
    error.set(null);
    connectionStatus.set('CONNECTED');
    sessionRestored.set(false);
    pin.set('123456');
    vi.clearAllMocks();

    // Ensure HTMLDialogElement showModal/close work reliably under jsdom
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    }

    await TestBed.configureTestingModule({
      imports: [RoomPage],
      providers: [
        provideRouter(routes),
        { provide: RoomService, useValue: mockRoomService },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: new Map([['pin', '123456']]) } },
        },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows liquid glass toast for session restored and variants inside .toast-stack', () => {
    const fixture = TestBed.createComponent(RoomPage);
    sessionRestored.set(true);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const restoredToast = root.querySelector('.toast-stack .toast.glass.toast-restored');
    expect(restoredToast?.textContent).toContain('Sesión recuperada.');

    sessionRestored.set(false);
    connectionStatus.set('RECONNECTING');
    fixture.detectChanges();
    expect(root.querySelector('.toast-stack .toast.glass.toast-warning')?.textContent).toContain(
      'Reconectando…',
    );

    connectionStatus.set('FAILED');
    fixture.detectChanges();
    const failedToast = root.querySelector('.toast-stack .toast.glass.toast-danger');
    expect(failedToast?.textContent).toContain('Conexión perdida.');
    const retryBtn = failedToast?.querySelector<HTMLButtonElement>('.toast-action');
    retryBtn?.click();
    expect(mockRoomService.retryReconnect).toHaveBeenCalledTimes(1);

    connectionStatus.set('CONNECTED');
    hostConnected.set(false);
    roomExpiresAt.set(Date.now() + 90_000);
    room.set(createRoom({ hostConnected: false, expiresAt: roomExpiresAt() }));
    fixture.detectChanges();
    expect(root.querySelector('.toast-stack .toast.glass.toast-warning')?.textContent).toContain(
      'El anfitrión se desconectó.',
    );
  });

  it('auto-dismisses room error toast after 5s and allows manual dismissal', async () => {
    const fixture = TestBed.createComponent(RoomPage);
    error.set('Necesitas al menos un jugador.');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const errorToast = root.querySelector('.toast-stack .toast.glass.toast-danger');
    expect(errorToast?.textContent).toContain('Necesitas al menos un jugador.');

    const dismissBtn = errorToast?.querySelector<HTMLButtonElement>('.toast-dismiss');
    dismissBtn?.click();
    expect(mockRoomService.clearError).toHaveBeenCalledTimes(1);

    error.set('Error temporal');
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mockRoomService.clearError).toHaveBeenCalledTimes(2);
  });

  it('opens close-room liquid glass modal on "Cerrar sala" and handles cancel and confirm', () => {
    const fixture = TestBed.createComponent(RoomPage);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const dialog = root.querySelector<HTMLDialogElement>('dialog.close-modal.glass')!;
    expect(dialog).toBeTruthy();
    expect(dialog.open).toBe(false);

    const showModalSpy = vi.spyOn(dialog, 'showModal').mockImplementation(() => {
      dialog.setAttribute('open', '');
    });
    const closeSpy = vi.spyOn(dialog, 'close').mockImplementation(() => {
      dialog.removeAttribute('open');
    });

    const closeRoomTrigger = root.querySelector<HTMLButtonElement>('.leave-button.close')!;
    closeRoomTrigger.click();
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);

    const cancelBtn = dialog.querySelector<HTMLButtonElement>('.close-modal-cancel')!;
    cancelBtn.click();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(mockRoomService.closeRoom).not.toHaveBeenCalled();

    closeRoomTrigger.click();
    expect(dialog.open).toBe(true);

    const confirmBtn = dialog.querySelector<HTMLButtonElement>('.close-modal-confirm')!;
    confirmBtn.click();
    expect(closeSpy).toHaveBeenCalledTimes(2);
    expect(mockRoomService.closeRoom).toHaveBeenCalledTimes(1);
  });
});
