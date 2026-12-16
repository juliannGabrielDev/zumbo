import { describe, expect, it } from 'vitest';
import type { Player } from '../types/player';
import {
  calculateAnswerPoints,
  calculateStreakBonus,
  computeLeaderboard,
  createDefaultPlayerStats,
  resolveComebackBadge,
} from './scoring';

function makePlayer(
  id: string,
  nickname: string,
  overrides: Partial<Player> = {}
): Player {
  return {
    id,
    nickname,
    connected: true,
    ...createDefaultPlayerStats(),
    ...overrides,
  };
}

describe('Scoring & Ranking Helpers', () => {
  it('calculates speed-weighted points accurately for 20s and custom durations', () => {
    expect(calculateAnswerPoints(1000, 0, 20_000)).toBe(1000);
    expect(calculateAnswerPoints(1000, 5000, 20_000)).toBe(875);
    expect(calculateAnswerPoints(1000, 10_000, 20_000)).toBe(750);
    expect(calculateAnswerPoints(1000, 15_000, 20_000)).toBe(625);
    expect(calculateAnswerPoints(1000, 19_999, 20_000)).toBe(500);
    // Custom 10s duration
    expect(calculateAnswerPoints(1000, 5000, 10_000)).toBe(750);
    // Clamps out-of-bounds response times
    expect(calculateAnswerPoints(1000, -50, 20_000)).toBe(1000);
    expect(calculateAnswerPoints(1000, 25_000, 20_000)).toBe(500);
  });

  it('computes streak bonuses and caps at MAX_STREAK_BONUS (200)', () => {
    expect(calculateStreakBonus(0)).toBe(0);
    expect(calculateStreakBonus(1)).toBe(0);
    expect(calculateStreakBonus(2)).toBe(50);
    expect(calculateStreakBonus(3)).toBe(100);
    expect(calculateStreakBonus(4)).toBe(150);
    expect(calculateStreakBonus(5)).toBe(200);
    expect(calculateStreakBonus(9)).toBe(200);
  });

  it('ranks players competitively (1, 2, 2, 4, 5) using all tie-breakers and boundary ties', () => {
    const p1 = makePlayer('1', 'Ana', {
      score: 2000,
      correctAnswers: 2,
      totalCorrectTimeMs: 4000,
    });
    const p2 = makePlayer('2', 'Beto', {
      score: 1500,
      correctAnswers: 2,
      totalCorrectTimeMs: 6000,
    });
    const p3 = makePlayer('3', 'Carla', {
      score: 1500,
      correctAnswers: 2,
      totalCorrectTimeMs: 6000,
    });
    const p4 = makePlayer('4', 'Dani', {
      score: 1500,
      correctAnswers: 1,
      totalCorrectTimeMs: 1000,
    });
    const p5 = makePlayer('5', 'Elena', {
      score: 900,
      correctAnswers: 1,
      totalCorrectTimeMs: 2000,
    });
    const p6 = makePlayer('6', 'Fabi', {
      score: 900,
      correctAnswers: 1,
      totalCorrectTimeMs: 2000,
    });

    const { sortedPlayers, topEntries } = computeLeaderboard(
      [p6, p4, p2, p1, p5, p3],
      0
    );

    expect(sortedPlayers.map((p) => [p.id, p.rank])).toEqual([
      ['1', 1],
      ['2', 2],
      ['3', 2],
      ['4', 4],
      ['5', 5],
      ['6', 5],
    ]);
    // Boundary tie at rank 5 includes both Elena and Fabi
    expect(topEntries.map((e) => e.playerId)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ]);
  });

  it('resolves comeback badges with lead priority and skips question 0', () => {
    expect(resolveComebackBadge(1, 5, 0)).toBeNull();
    expect(resolveComebackBadge(1, null, 1)).toBeNull();
    expect(resolveComebackBadge(1, 4, 1)).toBe('NEW_LEADER');
    expect(resolveComebackBadge(2, 12, 2)).toBe('COMEBACK_10');
    expect(resolveComebackBadge(3, 8, 2)).toBe('COMEBACK_5');
    expect(resolveComebackBadge(4, 7, 2)).toBe('COMEBACK_3');
    expect(resolveComebackBadge(4, 5, 2)).toBeNull();
  });
});
