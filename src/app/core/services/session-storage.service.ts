import { isPlatformBrowser } from '@angular/common';
import { PLATFORM_ID, Service, inject } from '@angular/core';

export type StoredSession =
  | {
      pin: string;
      role: 'HOST';
      hostToken: string;
      savedAt: number;
    }
  | {
      pin: string;
      role: 'PLAYER';
      playerId: string;
      sessionToken: string;
      savedAt: number;
    };

const STORAGE_KEY = 'zumbo.session';
const PIN_PATTERN = /^\d{6}$/;

/**
 * Manages per-tab session persistence in `sessionStorage`.
 *
 * Security note: `sessionStorage` is isolated per browser tab and origin,
 * but remains readable to any script executing in the same origin (XSS).
 * Mitigate by keeping strict CSP/sanitization and never logging or exposing
 * stored tokens in URLs or public state.
 */
@Service()
export class SessionStorageService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  save(session: StoredSession): void {
    const storage = this.getStorage();
    if (!storage) return;

    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Ignore storage quota or private-mode access errors
    }
  }

  load(): StoredSession | null {
    const storage = this.getStorage();
    if (!storage) return null;

    let raw: string | null = null;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }

    if (!raw) return null;

    try {
      const parsed: unknown = JSON.parse(raw);
      if (this.isValidSession(parsed)) {
        return parsed;
      }
    } catch {
      // Corrupted JSON falls through to clear()
    }

    this.clear();
    return null;
  }

  clear(): void {
    const storage = this.getStorage();
    if (!storage) return;

    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }

  private getStorage(): Storage | null {
    if (!this.isBrowser) return null;
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  }

  private isValidSession(value: unknown): value is StoredSession {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Record<string, unknown>;

    if (
      typeof candidate['pin'] !== 'string' ||
      !PIN_PATTERN.test(candidate['pin']) ||
      typeof candidate['savedAt'] !== 'number'
    ) {
      return false;
    }

    if (candidate['role'] === 'HOST') {
      return (
        typeof candidate['hostToken'] === 'string' &&
        candidate['hostToken'].length > 0
      );
    }

    if (candidate['role'] === 'PLAYER') {
      return (
        typeof candidate['playerId'] === 'string' &&
        candidate['playerId'].length > 0 &&
        typeof candidate['sessionToken'] === 'string' &&
        candidate['sessionToken'].length > 0
      );
    }

    return false;
  }
}
