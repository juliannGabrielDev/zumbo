import { isPlatformBrowser } from '@angular/common';
import {
  PLATFORM_ID,
  Service,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  AUDIO_SETTINGS_STORAGE_KEY,
  DEFAULT_AUDIO_SETTINGS,
} from './audio.constants';
import type { AudioSettings } from './audio.types';

function clampVolume(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

function coerceBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function validateAudioSettings(raw: unknown): AudioSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_AUDIO_SETTINGS };
  }
  const candidate = raw as Record<string, unknown>;
  return {
    masterVolume: clampVolume(
      candidate['masterVolume'],
      DEFAULT_AUDIO_SETTINGS.masterVolume,
    ),
    musicVolume: clampVolume(
      candidate['musicVolume'],
      DEFAULT_AUDIO_SETTINGS.musicVolume,
    ),
    effectsVolume: clampVolume(
      candidate['effectsVolume'],
      DEFAULT_AUDIO_SETTINGS.effectsVolume,
    ),
    muted: coerceBoolean(candidate['muted'], DEFAULT_AUDIO_SETTINGS.muted),
    musicEnabled: coerceBoolean(
      candidate['musicEnabled'],
      DEFAULT_AUDIO_SETTINGS.musicEnabled,
    ),
    effectsEnabled: coerceBoolean(
      candidate['effectsEnabled'],
      DEFAULT_AUDIO_SETTINGS.effectsEnabled,
    ),
  };
}

/**
 * Reactive audio preferences backed by Angular Signals and versioned localStorage.
 */
@Service()
export class AudioSettingsService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly _masterVolume = signal(DEFAULT_AUDIO_SETTINGS.masterVolume);
  private readonly _musicVolume = signal(DEFAULT_AUDIO_SETTINGS.musicVolume);
  private readonly _effectsVolume = signal(DEFAULT_AUDIO_SETTINGS.effectsVolume);
  private readonly _muted = signal(DEFAULT_AUDIO_SETTINGS.muted);
  private readonly _musicEnabled = signal(DEFAULT_AUDIO_SETTINGS.musicEnabled);
  private readonly _effectsEnabled = signal(
    DEFAULT_AUDIO_SETTINGS.effectsEnabled,
  );

  readonly masterVolume = this._masterVolume.asReadonly();
  readonly musicVolume = this._musicVolume.asReadonly();
  readonly effectsVolume = this._effectsVolume.asReadonly();
  readonly muted = this._muted.asReadonly();
  readonly musicEnabled = this._musicEnabled.asReadonly();
  readonly effectsEnabled = this._effectsEnabled.asReadonly();

  readonly settings = computed<AudioSettings>(() => ({
    masterVolume: this._masterVolume(),
    musicVolume: this._musicVolume(),
    effectsVolume: this._effectsVolume(),
    muted: this._muted(),
    musicEnabled: this._musicEnabled(),
    effectsEnabled: this._effectsEnabled(),
  }));

  readonly effectiveMasterGain = computed(() =>
    this._muted() ? 0 : this._masterVolume(),
  );

  readonly effectiveMusicGain = computed(() =>
    this._muted() || !this._musicEnabled() ? 0 : this._musicVolume(),
  );

  readonly effectiveEffectsGain = computed(() =>
    this._muted() || !this._effectsEnabled() ? 0 : this._effectsVolume(),
  );

  readonly isAudible = computed(
    () =>
      !this._muted() &&
      this._masterVolume() > 0 &&
      ((this._musicEnabled() && this._musicVolume() > 0) ||
        (this._effectsEnabled() && this._effectsVolume() > 0)),
  );

  constructor() {
    if (this.isBrowser) {
      this.loadFromStorage();
      effect(() => {
        this.saveToStorage(this.settings());
      });
    }
  }

  setMasterVolume(volume: number): void {
    this._masterVolume.set(clampVolume(volume, this._masterVolume()));
  }

  setMusicVolume(volume: number): void {
    this._musicVolume.set(clampVolume(volume, this._musicVolume()));
  }

  setEffectsVolume(volume: number): void {
    this._effectsVolume.set(clampVolume(volume, this._effectsVolume()));
  }

  setMuted(muted: boolean): void {
    this._muted.set(Boolean(muted));
  }

  toggleMuted(): void {
    this._muted.update((current) => !current);
  }

  setMusicEnabled(enabled: boolean): void {
    this._musicEnabled.set(Boolean(enabled));
  }

  toggleMusicEnabled(): void {
    this._musicEnabled.update((current) => !current);
  }

  setEffectsEnabled(enabled: boolean): void {
    this._effectsEnabled.set(Boolean(enabled));
  }

  toggleEffectsEnabled(): void {
    this._effectsEnabled.update((current) => !current);
  }

  resetToDefaults(): void {
    this.applySettings(DEFAULT_AUDIO_SETTINGS);
  }

  private applySettings(next: AudioSettings): void {
    this._masterVolume.set(next.masterVolume);
    this._musicVolume.set(next.musicVolume);
    this._effectsVolume.set(next.effectsVolume);
    this._muted.set(next.muted);
    this._musicEnabled.set(next.musicEnabled);
    this._effectsEnabled.set(next.effectsEnabled);
  }

  private loadFromStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      const validated = validateAudioSettings(parsed);
      this.applySettings(validated);
    } catch {
      this.applySettings({ ...DEFAULT_AUDIO_SETTINGS });
    }
  }

  private saveToStorage(settings: AudioSettings): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(
        AUDIO_SETTINGS_STORAGE_KEY,
        JSON.stringify(settings),
      );
    } catch {
      // Ignore storage quota or private-browsing errors
    }
  }
}
