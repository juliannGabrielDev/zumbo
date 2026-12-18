import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Player } from '../../../shared/types/player';
import { computeLeaderboard, createDefaultPlayerStats } from '../../../shared/utils/scoring';
import { GameAudioService } from '../core/audio/game-audio.service';
import { RoomService, type ConnectionStatus } from '../core/services/room.service';
import { Podium, groupPodiumWinners } from './podium';

function makePlayer(id: string, nickname: string, score: number): Player {
  return {
    id,
    nickname,
    connected: true,
    ...createDefaultPlayerStats(),
    score,
    correctAnswers: score > 0 ? 1 : 0,
    totalCorrectTimeMs: score > 0 ? 1000 : 0,
  };
}

describe('Podium ties & host end-of-game actions (AUD-011)', () => {
  const players = signal<Player[]>([]);
  const isHost = signal(true);
  const currentPlayer = signal<Player | null>(null);
  const connectionStatus = signal<ConnectionStatus>('CONNECTED');

  const playAgainSpy = vi.fn();
  const returnToLobbySpy = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();
    players.set([]);
    isHost.set(true);
    currentPlayer.set(null);
    connectionStatus.set('CONNECTED');

    await TestBed.configureTestingModule({
      imports: [Podium],
      providers: [
        {
          provide: RoomService,
          useValue: {
            players: players.asReadonly(),
            isHost: isHost.asReadonly(),
            currentPlayer: currentPlayer.asReadonly(),
            connectionStatus: connectionStatus.asReadonly(),
            playAgain: playAgainSpy,
            returnToLobby: returnToLobbySpy,
          },
        },
        {
          provide: GameAudioService,
          useValue: {
            playPodiumSequence: vi.fn(),
            cancelPodium: vi.fn(),
          },
        },
      ],
    }).compileComponents();
  });

  it('groups two, three, five, and thirty tied first places without truncation', () => {
    for (const count of [2, 3, 5, 30]) {
      const list = Array.from({ length: count }, (_, i) =>
        makePlayer(`p-${i}`, `Jugador ${String(i + 1).padStart(2, '0')}`, 1000),
      );
      const { sortedPlayers } = computeLeaderboard(list, 0);
      const groups = groupPodiumWinners(sortedPlayers);
      expect(groups.length).toBe(1);
      expect(groups[0].rank).toBe(1);
      expect(groups[0].players.length).toBe(count);
    }
  });

  it('preserves competitive ranking 1, 1, 3 and ties in 2nd and 3rd place', () => {
    const tie1 = computeLeaderboard(
      [makePlayer('1', 'Ana', 1000), makePlayer('2', 'Beto', 1000), makePlayer('3', 'Carla', 500)],
      0,
    ).sortedPlayers;
    const g1 = groupPodiumWinners(tie1);
    expect(g1.map((g) => [g.rank, g.players.length])).toEqual([
      [1, 2],
      [3, 1],
    ]);

    const tie2 = computeLeaderboard(
      [
        makePlayer('1', 'Ana', 1200),
        makePlayer('2', 'Beto', 900),
        makePlayer('3', 'Carla', 900),
        makePlayer('4', 'Dani', 400),
      ],
      0,
    ).sortedPlayers;
    const g2 = groupPodiumWinners(tie2);
    expect(g2.map((g) => [g.rank, g.players.length])).toEqual([
      [1, 1],
      [2, 2],
    ]);

    const tie3 = computeLeaderboard(
      [
        makePlayer('1', 'Ana', 1200),
        makePlayer('2', 'Beto', 900),
        makePlayer('3', 'Carla', 500),
        makePlayer('4', 'Dani', 500),
        makePlayer('5', 'Elena', 500),
      ],
      0,
    ).sortedPlayers;
    const g3 = groupPodiumWinners(tie3);
    expect(g3.map((g) => [g.rank, g.players.length])).toEqual([
      [1, 1],
      [2, 1],
      [3, 3],
    ]);
  });

  it('renders all zero-score tied players and exposes host actions (playAgain, returnToLobby, closeRoom)', () => {
    const list = [
      makePlayer('1', 'Ana', 0),
      makePlayer('2', 'Beto', 0),
      makePlayer('3', 'Carla', 0),
      makePlayer('4', 'Dani', 0),
    ];
    const { sortedPlayers } = computeLeaderboard(list, 0);
    players.set(sortedPlayers);

    const fixture = TestBed.createComponent(Podium);
    const closeSpy = vi.fn();
    fixture.componentInstance.requestClose.subscribe(closeSpy);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const text = root.textContent ?? '';
    expect(text).toContain('Ana');
    expect(text).toContain('Beto');
    expect(text).toContain('Carla');
    expect(text).toContain('Dani');
    expect(text).toContain('Empate · 4');

    const hostButtons = root.querySelectorAll<HTMLButtonElement>('.host-actions button');
    expect(hostButtons.length).toBe(3);
    hostButtons[0].click();
    expect(playAgainSpy).toHaveBeenCalledTimes(1);
    hostButtons[1].click();
    expect(returnToLobbySpy).toHaveBeenCalledTimes(1);
    hostButtons[2].click();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('hides host rematch/lobby/close controls for players', () => {
    isHost.set(false);
    const list = computeLeaderboard([makePlayer('1', 'Ana', 900)], 0).sortedPlayers;
    players.set(list);
    currentPlayer.set(list[0]);

    const fixture = TestBed.createComponent(Podium);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.host-actions')).toBeNull();
  });
});
