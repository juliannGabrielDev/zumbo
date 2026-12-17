import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AUDIO_SETTINGS_STORAGE_KEY,
  DEFAULT_AUDIO_SETTINGS,
} from './audio.constants';
import {
  AudioSettingsService,
  validateAudioSettings,
} from './audio-settings.service';

describe('AudioSettingsService', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('initializes with default values', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioSettingsService);

    expect(service.settings()).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(service.effectiveMasterGain()).toBe(0.8);
    expect(service.effectiveMusicGain()).toBe(0.45);
    expect(service.effectiveEffectsGain()).toBe(0.75);
  });

  it('persists preferences to localStorage under versioned key', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioSettingsService);

    service.setMasterVolume(0.6);
    service.setMusicVolume(0.3);
    service.setEffectsVolume(0.9);
    TestBed.flushEffects();

    const stored = JSON.parse(
      localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY) ?? '{}',
    );
    expect(stored.masterVolume).toBe(0.6);
    expect(stored.musicVolume).toBe(0.3);
    expect(stored.effectsVolume).toBe(0.9);
  });

  it('recovers gracefully from corrupted or invalid localStorage values', () => {
    localStorage.setItem(AUDIO_SETTINGS_STORAGE_KEY, '{not-valid-json');
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioSettingsService);

    expect(service.settings()).toEqual(DEFAULT_AUDIO_SETTINGS);

    expect(
      validateAudioSettings({
        masterVolume: 99,
        musicVolume: -5,
        effectsVolume: 'loud',
        muted: 'yes',
        musicEnabled: null,
        effectsEnabled: false,
      }),
    ).toEqual({
      masterVolume: 1,
      musicVolume: 0,
      effectsVolume: DEFAULT_AUDIO_SETTINGS.effectsVolume,
      muted: DEFAULT_AUDIO_SETTINGS.muted,
      musicEnabled: DEFAULT_AUDIO_SETTINGS.musicEnabled,
      effectsEnabled: false,
    });
  });

  it('preserves configured volumes when muting and unmuting', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioSettingsService);

    service.setMasterVolume(0.65);
    service.setMusicVolume(0.4);
    service.setEffectsVolume(0.85);
    service.setMuted(true);

    expect(service.effectiveMasterGain()).toBe(0);
    expect(service.effectiveMusicGain()).toBe(0);
    expect(service.effectiveEffectsGain()).toBe(0);
    expect(service.masterVolume()).toBe(0.65);
    expect(service.musicVolume()).toBe(0.4);
    expect(service.effectsVolume()).toBe(0.85);

    service.setMuted(false);
    expect(service.effectiveMasterGain()).toBe(0.65);
    expect(service.effectiveMusicGain()).toBe(0.4);
    expect(service.effectiveEffectsGain()).toBe(0.85);
  });

  it('controls music and effects channels independently', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(AudioSettingsService);

    service.setMusicEnabled(false);
    expect(service.effectiveMusicGain()).toBe(0);
    expect(service.effectiveEffectsGain()).toBe(0.75);

    service.setMusicEnabled(true);
    service.setEffectsEnabled(false);
    expect(service.effectiveMusicGain()).toBe(0.45);
    expect(service.effectiveEffectsGain()).toBe(0);
  });

  it('is SSR-safe on the server platform', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: PLATFORM_ID, useValue: 'server' }],
    });
    const service = TestBed.inject(AudioSettingsService);
    service.setMasterVolume(0.5);
    expect(service.masterVolume()).toBe(0.5);
  });
});
