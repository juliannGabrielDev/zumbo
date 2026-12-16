import { isPlatformBrowser } from '@angular/common';
import { PLATFORM_ID, inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { RoomService } from '../services/room.service';

/**
 * Prevents accidental exit from an active room via the browser Back button
 * without leaving the Zumbo application, prompting confirmation first.
 */
export const leaveRoomGuard: CanDeactivateFn<unknown> = () => {
  const isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  const roomService = inject(RoomService);

  if (!isBrowser || !roomService.room()) {
    return true;
  }

  const confirmed = window.confirm(
    '¿Quieres salir de la sala actual? Perderás tu conexión con la partida.'
  );

  if (confirmed) {
    roomService.leaveRoom();
    return true;
  }

  return false;
};
