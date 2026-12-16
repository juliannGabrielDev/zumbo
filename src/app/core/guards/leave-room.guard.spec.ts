import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { RoomService } from '../services/room.service';
import { leaveRoomGuard } from './leave-room.guard';

describe('leaveRoomGuard', () => {
  it('allows immediate navigation when no room is active', () => {
    const mockRoomService = {
      room: signal(null),
      leaveRoom: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RoomService, useValue: mockRoomService },
      ],
    });

    const result = TestBed.runInInjectionContext(() =>
      leaveRoomGuard(
        {} as unknown as never,
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
        {} as RouterStateSnapshot
      )
    );

    expect(result).toBe(true);
    expect(mockRoomService.leaveRoom).not.toHaveBeenCalled();
  });

  it('prompts confirmation when a room is active and leaves only if confirmed', () => {
    const mockRoomService = {
      room: signal({ pin: '123456' }),
      leaveRoom: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RoomService, useValue: mockRoomService },
      ],
    });

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    const blocked = TestBed.runInInjectionContext(() =>
      leaveRoomGuard(
        {} as unknown as never,
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
        {} as RouterStateSnapshot
      )
    );
    expect(blocked).toBe(false);
    expect(mockRoomService.leaveRoom).not.toHaveBeenCalled();

    confirmSpy.mockReturnValueOnce(true);
    const allowed = TestBed.runInInjectionContext(() =>
      leaveRoomGuard(
        {} as unknown as never,
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
        {} as RouterStateSnapshot
      )
    );
    expect(allowed).toBe(true);
    expect(mockRoomService.leaveRoom).toHaveBeenCalledTimes(1);

    confirmSpy.mockRestore();
  });
});
