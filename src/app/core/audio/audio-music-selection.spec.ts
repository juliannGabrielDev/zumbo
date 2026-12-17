import { describe, expect, it } from 'vitest';
import {
  selectPreviewVariant,
  selectQuestionMusicTrack,
} from './audio-music-selection';

describe('audio-music-selection', () => {
  it('selects question-01 for single-question quizzes', () => {
    expect(selectQuestionMusicTrack(0, 1)).toBe('question-01');
  });

  it('alternates question-01/02 and reserves question-03 for the final 20% (5-question example)', () => {
    const seq = [0, 1, 2, 3, 4].map((idx) => selectQuestionMusicTrack(idx, 5));
    expect(seq).toEqual([
      'question-01',
      'question-02',
      'question-01',
      'question-02',
      'question-03',
    ]);
  });

  it('reserves question-03 for the last 20% in longer quizzes (10 questions)', () => {
    const seq = Array.from({ length: 10 }, (_, idx) =>
      selectQuestionMusicTrack(idx, 10),
    );
    expect(seq.slice(0, 8)).toEqual([
      'question-01',
      'question-02',
      'question-01',
      'question-02',
      'question-01',
      'question-02',
      'question-01',
      'question-02',
    ]);
    expect(seq.slice(8)).toEqual(['question-03', 'question-03']);
  });

  it('falls back to available question tracks when preferred track is missing', () => {
    expect(
      selectQuestionMusicTrack(4, 5, ['question-01', 'question-02']),
    ).toBe('question-02');
    expect(selectQuestionMusicTrack(1, 5, ['question-01'])).toBe(
      'question-01',
    );
    expect(selectQuestionMusicTrack(0, 5, ['lobby'])).toBeNull();
  });

  it('cycles preview variants deterministically by question index', () => {
    expect(selectPreviewVariant(0)).toBe('PREVIEW_A');
    expect(selectPreviewVariant(1)).toBe('PREVIEW_B');
    expect(selectPreviewVariant(2)).toBe('PREVIEW_C');
    expect(selectPreviewVariant(3)).toBe('PREVIEW_A');
  });
});
