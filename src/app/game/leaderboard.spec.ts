import type { LeaderboardEntry } from '../../../shared/types/quiz';
import { planRows } from './leaderboard';

function player(
  playerId: string,
  rank: number,
  previousRank: number | null = null,
): LeaderboardEntry {
  return {
    playerId,
    nickname: playerId,
    rank,
    previousRank,
    rankDelta: (previousRank ?? rank) - rank,
    score: 1500,
    lastQuestionPoints: 750,
    streak: 1,
  };
}
describe('Host leaderboard motion', () => {
  it('starts without fictitious movement or a new leader', () => {
    const [row] = planRows([player('Ana', 1)], [], 0);
    expect(row).toMatchObject({ entering: false, crown: false, badge: '', initial: 750 });
  });
  it('retains the prior score and slot by playerId across a change of leader', () => {
    const old = [player('A', 1), { ...player('B', 2), score: 990 }];
    const [winner, second] = planRows([player('B', 1, 2), player('A', 2, 1)], old, 1);
    expect(winner).toMatchObject({ old: { slot: 1 }, slot: 0, crown: true, initial: 990 });
    expect(second).toMatchObject({ old: { slot: 0 }, slot: 1, crown: false });
  });
  it('keeps all ties for first and fifth, including entrants and departures', () => {
    const old = ['A', 'B', 'C', 'D', 'E'].map((name, i) => player(name, i + 1));
    const rows = planRows(
      [
        player('A', 1, 1),
        player('B', 1, 2),
        player('C', 3, 3),
        player('D', 4, 4),
        player('F', 5, 8),
        player('G', 5, 6),
      ],
      old,
      2,
    );
    expect(rows.filter((r) => r.crown).map((r) => r.entry.playerId)).toEqual(['B']);
    expect(rows.filter((r) => r.entering).map((r) => r.entry.playerId)).toEqual(['F', 'G']);
    expect(rows[4].badge).toBe('Remontada');
    expect(rows[6]).toMatchObject({ leaving: true, slot: 4, entry: { playerId: 'E' } });
  });
  it('preserves a 30-way tie without replaying movement on restore', () => {
    const entries = Array.from({ length: 30 }, (_, i) => player(String(i), 1, 2));
    const rows = planRows(entries, [], 3);
    expect(rows.map((r) => r.entry)).toEqual(entries);
    expect(rows.some((r) => r.crown || r.entering || r.leaving)).toBe(false);
  });
});
