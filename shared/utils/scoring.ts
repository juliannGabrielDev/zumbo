import {
  BASE_POINTS,
  HOST_LEADERBOARD_LIMIT,
  MAX_STREAK_BONUS,
  SPEED_WEIGHT,
  STREAK_BONUS_STEP,
} from '../constants/scoring';
import type { Player } from '../types/player';
import type { ComebackBadge, LeaderboardEntry } from '../types/quiz';

/**
 * Calculates speed-weighted points for a correct answer using server timestamps.
 */
export function calculateAnswerPoints(
  basePoints: number,
  responseTimeMs: number,
  questionDurationMs: number
): number {
  if (basePoints <= 0 || questionDurationMs <= 0) {
    return 0;
  }
  const clampedTime = Math.max(0, Math.min(questionDurationMs, responseTimeMs));
  return Math.round(
    basePoints * (1 - SPEED_WEIGHT * (clampedTime / questionDurationMs))
  );
}

/**
 * Calculates the streak bonus for the new consecutive-correct count.
 * Streak 1: +0, Streak 2: +50, Streak 3: +100, Streak 4: +150, Streak 5+: +200.
 */
export function calculateStreakBonus(streak: number): number {
  if (streak <= 1) {
    return 0;
  }
  return Math.min(MAX_STREAK_BONUS, (streak - 1) * STREAK_BONUS_STEP);
}

/**
 * Compares two players according to competitive ranking rules:
 * 1. Higher accumulated score
 * 2. More correct answers
 * 3. Lower accumulated response time on correct answers
 */
export function comparePlayersForRanking(a: Player, b: Player): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.correctAnswers !== a.correctAnswers) {
    return b.correctAnswers - a.correctAnswers;
  }
  if (a.totalCorrectTimeMs !== b.totalCorrectTimeMs) {
    return a.totalCorrectTimeMs - b.totalCorrectTimeMs;
  }
  return 0;
}

/**
 * Returns the highest-priority comeback badge earned in the current question.
 * Never awards badges on the first question or without a prior rank.
 */
export function resolveComebackBadge(
  currentRank: number,
  previousRank: number | null,
  questionIndex: number
): ComebackBadge | null {
  if (questionIndex <= 0 || previousRank === null) {
    return null;
  }
  const rankDelta = previousRank - currentRank;
  if (currentRank === 1 && previousRank > 1) {
    return 'NEW_LEADER';
  }
  if (rankDelta >= 10) {
    return 'COMEBACK_10';
  }
  if (rankDelta >= 5) {
    return 'COMEBACK_5';
  }
  if (rankDelta >= 3) {
    return 'COMEBACK_3';
  }
  return null;
}

/**
 * Computes competitive rankings (1, 2, 2, 4, 5), updates rank fields on players,
 * and returns the sorted full leaderboard and top-5 slice (including boundary ties).
 */
export function computeLeaderboard(
  players: Player[],
  questionIndex: number
): {
  sortedPlayers: Player[];
  topEntries: LeaderboardEntry[];
} {
  const sorted = [...players].sort((a, b) => {
    const cmp = comparePlayersForRanking(a, b);
    return cmp !== 0 ? cmp : a.nickname.localeCompare(b.nickname);
  });

  let currentRank = 1;
  for (let i = 0; i < sorted.length; i++) {
    const player = sorted[i];
    if (i > 0 && comparePlayersForRanking(sorted[i - 1], player) !== 0) {
      currentRank = i + 1;
    }

    const prev = questionIndex === 0 ? null : player.rank;
    player.previousRank = prev;
    player.rank = currentRank;
    player.rankDelta = prev === null ? 0 : prev - currentRank;
  }

  const topEntries: LeaderboardEntry[] = sorted
    .filter((player) => (player.rank ?? Number.MAX_SAFE_INTEGER) <= HOST_LEADERBOARD_LIMIT)
    .map((player) => ({
      playerId: player.id,
      nickname: player.nickname,
      rank: player.rank ?? 1,
      previousRank: player.previousRank,
      rankDelta: player.rankDelta,
      score: player.score,
      lastQuestionPoints: player.lastQuestionPoints,
      streak: player.streak,
    }));

  return { sortedPlayers: sorted, topEntries };
}

/**
 * Creates default competitive stats for a newly joined or reset player.
 */
export function createDefaultPlayerStats(): Omit<
  Player,
  'id' | 'nickname' | 'connected'
> {
  return {
    score: 0,
    lastQuestionPoints: 0,
    lastAnswerPoints: 0,
    lastStreakBonus: 0,
    streak: 0,
    bestStreak: 0,
    correctAnswers: 0,
    incorrectAnswers: 0,
    unansweredCount: 0,
    totalCorrectTimeMs: 0,
    rank: null,
    previousRank: null,
    rankDelta: 0,
  };
}

export function getDefaultBasePoints(): number {
  return BASE_POINTS;
}
