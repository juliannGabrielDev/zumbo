import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameTimerService } from './game-timer.service';

describe('GameTimerService', () => {
  let service: GameTimerService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
    TestBed.configureTestingModule({});
    service = TestBed.inject(GameTimerService);
  });

  afterEach(() => {
    service.ngOnDestroy();
    vi.useRealTimers();
  });

  it('tracks countdown 3, 2, 1, urgency threshold, and expiration', async () => {
    const now = Date.now();
    service.startPhase(now, now + 3000, now);
    expect(service.countdownNumber()).toBe(3);
    expect(service.isUrgent()).toBe(true);
    expect(service.isExpired()).toBe(false);

    await vi.advanceTimersByTimeAsync(1100);
    expect(service.countdownNumber()).toBe(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(service.countdownNumber()).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(service.isExpired()).toBe(true);
    expect(service.remainingSeconds()).toBe(0);
  });

  it('calculates urgency only in the last 5 seconds of a 20s question', async () => {
    const now = Date.now();
    service.startPhase(now, now + 20_000, now);
    expect(service.isUrgent()).toBe(false);
    expect(service.remainingSeconds()).toBe(20);

    await vi.advanceTimersByTimeAsync(15_100);
    expect(service.isUrgent()).toBe(true);
    expect(service.remainingSeconds()).toBe(5);
  });

  it('recalculates remaining time when returning from a hidden tab', () => {
    let fakePerf = 1000;
    const perfSpy = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => fakePerf);

    const now = Date.now();
    service.startPhase(now, now + 10_000, now);
    expect(service.remainingSeconds()).toBe(10);

    // Advance monotonic clock without running interval ticks, then fire visibilitychange
    fakePerf += 4000;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(service.remainingMs()).toBe(6000);
    perfSpy.mockRestore();
  });

  it('cleans up intervals and listeners on stop and ngOnDestroy', async () => {
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const now = Date.now();
    service.startPhase(now, now + 10_000, now);
    service.stop();
    expect(service.active()).toBe(false);
    expect(service.remainingMs()).toBe(0);

    service.ngOnDestroy();
    expect(removeSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function)
    );
    removeSpy.mockRestore();
  });
});
