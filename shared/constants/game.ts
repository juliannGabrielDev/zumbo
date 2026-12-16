export const GAME_COUNTDOWN_MS = 3000;
export const QUESTION_PREVIEW_MS = 3000;
export const DEFAULT_QUESTION_DURATION_MS = 20000;
export const MIN_QUESTION_DURATION_MS = 5000;
export const MAX_QUESTION_DURATION_MS = 120000;
export const URGENCY_THRESHOLD_MS = 5000;

/**
 * Converts a question's time limit in seconds to milliseconds,
 * clamped between MIN_QUESTION_DURATION_MS and MAX_QUESTION_DURATION_MS.
 */
export function resolveQuestionDurationMs(timeLimitSeconds?: number): number {
  if (
    typeof timeLimitSeconds !== 'number' ||
    !Number.isFinite(timeLimitSeconds)
  ) {
    return DEFAULT_QUESTION_DURATION_MS;
  }
  const ms = Math.round(timeLimitSeconds * 1000);
  return Math.min(
    MAX_QUESTION_DURATION_MS,
    Math.max(MIN_QUESTION_DURATION_MS, ms)
  );
}
