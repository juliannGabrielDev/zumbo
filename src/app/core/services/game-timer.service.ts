import { isPlatformBrowser } from '@angular/common';
import {
  OnDestroy,
  PLATFORM_ID,
  Service,
  computed,
  inject,
  signal,
} from '@angular/core';
import { URGENCY_THRESHOLD_MS } from '../../../../shared/constants/game';

/**
 * Synchronizes server phase deadlines with a monotonic browser clock
 * and exposes reactive countdown signals without per-second network traffic.
 */
@Service()
export class GameTimerService implements OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly _active = signal(false);
  private readonly _remainingMs = signal(0);
  private readonly _totalDurationMs = signal(1);

  readonly active = this._active.asReadonly();
  readonly remainingMs = this._remainingMs.asReadonly();
  readonly remainingSeconds = computed(() =>
    Math.max(0, Math.ceil(this._remainingMs() / 1000))
  );
  readonly countdownNumber = computed(() =>
    Math.min(3, Math.max(1, this.remainingSeconds()))
  );
  readonly progress = computed(() => {
    const total = this._totalDurationMs();
    if (!this._active() || total <= 0) return 0;
    return Math.min(100, Math.max(0, (this._remainingMs() / total) * 100));
  });
  readonly isUrgent = computed(
    () =>
      this._active() &&
      this._remainingMs() > 0 &&
      this._remainingMs() <= URGENCY_THRESHOLD_MS
  );
  readonly isExpired = computed(
    () => this._active() && this._remainingMs() <= 0
  );

  private clockOffsetMs = 0;
  private monotonicDeadline = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor() {
    if (this.isBrowser && typeof document !== 'undefined') {
      this.visibilityListener = () => {
        if (document.visibilityState === 'visible') {
          this.recalculate();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  /**
   * Updates the estimated server-vs-client clock offset using RTT/2.
   */
  recordTimeSync(clientSentWallMs: number, serverTimeMs: number): void {
    const nowWall = Date.now();
    const rtt = Math.max(0, nowWall - clientSentWallMs);
    const estimatedServerNow = serverTimeMs + rtt / 2;
    this.clockOffsetMs = estimatedServerNow - nowWall;
    this.recalculate();
  }

  /**
   * Starts tracking a server-authored phase using its absolute end timestamp.
   */
  startPhase(
    phaseStartedAt: number,
    phaseEndsAt: number,
    serverTime: number
  ): void {
    const estimatedServerNow =
      serverTime > 0 ? serverTime : Date.now() + this.clockOffsetMs;
    const total = Math.max(1, phaseEndsAt - phaseStartedAt);
    const initialRemaining = Math.max(0, phaseEndsAt - estimatedServerNow);

    this.monotonicDeadline = this.monotonicNow() + initialRemaining;
    this._totalDurationMs.set(total);
    this._active.set(true);
    this._remainingMs.set(initialRemaining);

    this.clearTickTimer();
    if (this.isBrowser && initialRemaining > 0) {
      this.tickTimer = setInterval(() => {
        this.recalculate();
      }, 50);
    }
  }

  recalculate(): void {
    if (!this._active()) return;
    const remaining = Math.max(0, this.monotonicDeadline - this.monotonicNow());
    this._remainingMs.set(remaining);
    if (remaining <= 0) {
      this.clearTickTimer();
    }
  }

  stop(): void {
    this.clearTickTimer();
    this._active.set(false);
    this._remainingMs.set(0);
    this._totalDurationMs.set(1);
    this.monotonicDeadline = 0;
  }

  ngOnDestroy(): void {
    this.stop();
    if (
      this.isBrowser &&
      typeof document !== 'undefined' &&
      this.visibilityListener
    ) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }

  private monotonicNow(): number {
    if (
      typeof performance !== 'undefined' &&
      typeof performance.now === 'function'
    ) {
      return performance.now();
    }
    return Date.now();
  }

  private clearTickTimer(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }
}
