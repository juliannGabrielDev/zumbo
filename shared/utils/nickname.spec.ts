import { describe, expect, it } from 'vitest';
import { validateAndNormalizeNickname } from './nickname';

describe('validateAndNormalizeNickname', () => {
  it('preserves Spanish accents, Unicode letters, and composite emojis', () => {
    expect(validateAndNormalizeNickname('  Sofía   Pérez  ')).toEqual({
      ok: true,
      nickname: 'Sofía Pérez',
    });
    expect(validateAndNormalizeNickname('👨‍👩‍👧‍👦 Zumbo')).toEqual({
      ok: true,
      nickname: '👨‍👩‍👧‍👦 Zumbo',
    });
    expect(validateAndNormalizeNickname('Ángel 🚀')).toEqual({
      ok: true,
      nickname: 'Ángel 🚀',
    });
  });

  it('rejects control characters, bidi overrides, and invalid lengths', () => {
    expect(validateAndNormalizeNickname('A\u0000B')).toEqual({
      ok: false,
      reason: 'CONTROL_CHARS',
    });
    expect(validateAndNormalizeNickname('Ana\u202eEvil')).toEqual({
      ok: false,
      reason: 'CONTROL_CHARS',
    });
    expect(validateAndNormalizeNickname('   a   ')).toEqual({
      ok: false,
      reason: 'LENGTH',
    });
    expect(validateAndNormalizeNickname('a'.repeat(21))).toEqual({
      ok: false,
      reason: 'LENGTH',
    });
    expect(validateAndNormalizeNickname(123)).toEqual({
      ok: false,
      reason: 'INVALID_TYPE',
    });
  });
});
