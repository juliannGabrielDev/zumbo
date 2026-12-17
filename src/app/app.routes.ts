import { isDevMode } from '@angular/core';
import { Routes } from '@angular/router';
import { leaveRoomGuard } from './core/guards/leave-room.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./landing/landing').then((module) => module.Landing),
  },
  {
    path: 'sala/:pin',
    canDeactivate: [leaveRoomGuard],
    loadComponent: () =>
      import('./room/room-page').then((module) => module.RoomPage),
  },
  {
    path: 'dev/audio',
    canMatch: [() => isDevMode()],
    loadComponent: () =>
      import('./dev/dev-audio-page').then((module) => module.DevAudioPage),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
