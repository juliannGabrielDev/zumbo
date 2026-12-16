import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionStorageService } from './session-storage.service';

describe('SessionStorageService', () => {
  let service: SessionStorageService;

  beforeEach(() => {
    window.sessionStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(SessionStorageService);
  });

  afterEach(() => {
    window.sessionStorage.clear();
  });

  it('saves and loads a valid player session', () => {
    service.save({
      pin: '123456',
      role: 'PLAYER',
      playerId: 'p-1',
      sessionToken: 'tok-1',
      savedAt: 1000,
    });

    expect(service.load()).toEqual({
      pin: '123456',
      role: 'PLAYER',
      playerId: 'p-1',
      sessionToken: 'tok-1',
      savedAt: 1000,
    });
  });

  it('clears and returns null for corrupted JSON or invalid schema', () => {
    window.sessionStorage.setItem('zumbo.session', '{not-json');
    expect(service.load()).toBeNull();
    expect(window.sessionStorage.getItem('zumbo.session')).toBeNull();

    window.sessionStorage.setItem(
      'zumbo.session',
      JSON.stringify({ pin: 'bad', role: 'PLAYER' })
    );
    expect(service.load()).toBeNull();
    expect(window.sessionStorage.getItem('zumbo.session')).toBeNull();
  });

  it('handles unavailable sessionStorage gracefully', () => {
    const spy = vi
      .spyOn(window, 'sessionStorage', 'get')
      .mockImplementation(() => {
        throw new DOMException('Blocked', 'SecurityError');
      });

    expect(() =>
      service.save({
        pin: '123456',
        role: 'HOST',
        hostToken: 'host-1',
        savedAt: 1000,
      })
    ).not.toThrow();
    expect(service.load()).toBeNull();
    expect(() => service.clear()).not.toThrow();

    spy.mockRestore();
  });
});
