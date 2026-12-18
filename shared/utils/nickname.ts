import {
  NICKNAME_MAX_LENGTH,
  NICKNAME_MAX_RAW_LENGTH,
  NICKNAME_MIN_LENGTH,
} from '../constants/room';

// Reject ASCII control chars (C0/DEL/C1) and invisible bidi/format spoofing chars,
// while preserving ZWJ (\u200D) and variation selectors (\uFE0F) required by composite emojis.
const DISALLOWED_NICKNAME_CHARS_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;

export type NicknameValidationResult =
  | { ok: true; nickname: string }
  | { ok: false; reason: 'INVALID_TYPE' | 'CONTROL_CHARS' | 'LENGTH' };

/**
 * Normalizes and validates a player nickname across client and server.
 * Supports Spanish accents, Unicode letters, and composite emojis while blocking
 * control characters, bidi overrides, and excessive whitespace/length.
 */
export function validateAndNormalizeNickname(
  raw: unknown,
): NicknameValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'INVALID_TYPE' };
  }

  if (raw.length > NICKNAME_MAX_RAW_LENGTH) {
    return { ok: false, reason: 'LENGTH' };
  }

  if (DISALLOWED_NICKNAME_CHARS_RE.test(raw)) {
    return { ok: false, reason: 'CONTROL_CHARS' };
  }

  const normalized = raw.replace(/\s+/g, ' ').trim().normalize('NFC');
  if (
    normalized.length < NICKNAME_MIN_LENGTH ||
    normalized.length > NICKNAME_MAX_LENGTH
  ) {
    return { ok: false, reason: 'LENGTH' };
  }

  return { ok: true, nickname: normalized };
}
