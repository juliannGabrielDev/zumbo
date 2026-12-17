import type { MusicTrackId, ProceduralCompositionId } from './audio.types';

const QUESTION_TRACK_FALLBACKS: Record<
  'question-01' | 'question-02' | 'question-03',
  readonly ('question-01' | 'question-02' | 'question-03')[]
> = {
  'question-01': ['question-01', 'question-02', 'question-03'],
  'question-02': ['question-02', 'question-01', 'question-03'],
  'question-03': ['question-03', 'question-02', 'question-01'],
};

/**
 * Selects the external music track for a given 0-based question index.
 * - Single-question quizzes always prefer question-01.
 * - The final 20% of questions (minimum 1 final question) prefer question-03.
 * - Earlier questions alternate between question-01 and question-02.
 * - Falls back to other available question tracks if the preferred one is missing.
 */
export function selectQuestionMusicTrack(
  questionIndex: number,
  totalQuestions: number,
  availableTracks?: ReadonlySet<MusicTrackId> | readonly MusicTrackId[],
): MusicTrackId | null {
  const safeIndex = Math.max(0, Math.floor(questionIndex));
  const safeTotal = Math.max(1, Math.floor(totalQuestions));

  let preferred: 'question-01' | 'question-02' | 'question-03';
  if (safeTotal <= 1) {
    preferred = 'question-01';
  } else {
    const finalBucketCount = Math.max(1, Math.floor(safeTotal * 0.2));
    const finalStartIndex = safeTotal - finalBucketCount;
    if (safeIndex >= finalStartIndex) {
      preferred = 'question-03';
    } else {
      preferred = safeIndex % 2 === 0 ? 'question-01' : 'question-02';
    }
  }

  if (!availableTracks) {
    return preferred;
  }

  const availableSet =
    availableTracks instanceof Set ? availableTracks : new Set(availableTracks);

  for (const candidate of QUESTION_TRACK_FALLBACKS[preferred]) {
    if (availableSet.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Selects one of the three procedural preview variants based on question index.
 */
export function selectPreviewVariant(
  questionIndex: number,
): Extract<ProceduralCompositionId, 'PREVIEW_A' | 'PREVIEW_B' | 'PREVIEW_C'> {
  const variants: readonly (
    | 'PREVIEW_A'
    | 'PREVIEW_B'
    | 'PREVIEW_C'
  )[] = ['PREVIEW_A', 'PREVIEW_B', 'PREVIEW_C'];
  const idx = ((Math.floor(questionIndex) % 3) + 3) % 3;
  return variants[idx];
}
