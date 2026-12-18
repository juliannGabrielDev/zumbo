import { accessories, characters, type Accessory, type Avatar, type Character } from '../../shared/types/avatar';
import { verifyRoomIntegrity } from './assertions';
import { createRng, type LoadTestConfig, type ScenarioId } from './config';
import { AutomatedHost } from './host';
import { MetricsCollector } from './metrics';
import { AutomatedPlayer } from './player';

const CHARACTERS = Object.keys(characters) as Character[];
const ACCESSORIES = Object.keys(accessories) as Accessory[];
const OPTIONS = ['a', 'b', 'c', 'd'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function randomAvatar(rng: () => number, current?: Avatar): Avatar {
  let next: Avatar;
  do {
    next = {
      character: CHARACTERS[Math.floor(rng() * CHARACTERS.length)],
      accessory: ACCESSORIES[Math.floor(rng() * ACCESSORIES.length)],
    };
  } while (current && next.character === current.character && next.accessory === current.accessory);
  return next;
}

async function runSingleRoomGame(
  config: LoadTestConfig,
  metrics: MetricsCollector,
  opts: {
    playerCount: number;
    quiz?: 'load-10';
    avatarChangesPerPlayer?: number;
    simultaneousJoin?: boolean;
    answerWindowMs?: number;
    skipRate?: number;
    rng: () => number;
    onAfterJoin?: (host: AutomatedHost, players: AutomatedPlayer[]) => Promise<void>;
  },
): Promise<{ host: AutomatedHost; players: AutomatedPlayer[] }> {
  const host = new AutomatedHost(config.baseUrl, config.wsBaseUrl, config.origin, metrics);
  await host.createRoom(opts.quiz);
  await host.connectAndAuth();

  const players: AutomatedPlayer[] = [];
  if (opts.simultaneousJoin) {
    const joinPromises = Array.from({ length: opts.playerCount }, async (_, i) => {
      const p = new AutomatedPlayer(config.wsBaseUrl, config.origin, host.pin, metrics);
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await p.join(`P${i + 1}`);
          return p;
        } catch {
          await sleep(150 + Math.floor(opts.rng() * 200));
        }
      }
      throw new Error(`Player P${i + 1} failed to join after 5 attempts`);
    });
    players.push(...(await Promise.all(joinPromises)));
  } else {
    for (let i = 0; i < opts.playerCount; i++) {
      const p = new AutomatedPlayer(config.wsBaseUrl, config.origin, host.pin, metrics);
      await p.join(`P${i + 1}`);
      players.push(p);
    }
  }

  if (opts.avatarChangesPerPlayer && opts.avatarChangesPerPlayer > 0) {
    for (let c = 0; c < opts.avatarChangesPerPlayer; c++) {
      await Promise.all(players.map((p) => p.updateAvatar(randomAvatar(opts.rng))));
    }
  }

  if (opts.onAfterJoin) {
    await opts.onAfterJoin(host, players);
  }

  const gameStartedPromise = host.waitForEvent('GAME_STARTED', 15_000);
  host.startGame();
  const gameStarted = await gameStartedPromise;
  const totalQuestions = gameStarted.totalQuestions;
  await host.waitForEvent('GAME_COUNTDOWN_STARTED', 15_000);

  for (let qIdx = 0; qIdx < totalQuestions; qIdx++) {
    const started = await host.waitForEvent('QUESTION_STARTED', 20_000);
    const endedPromise = host.waitForEvent('QUESTION_ENDED', 25_000);
    const qId = started.question.id;
    const windowMs = opts.answerWindowMs ?? 1500;
    const skipRate = opts.skipRate ?? 0;

    await Promise.all(
      players.map(async (p) => {
        if (skipRate > 0 && opts.rng() < skipRate) return;
        const delay = Math.floor(opts.rng() * windowMs);
        if (delay > 0) await sleep(delay);
        const opt = OPTIONS[Math.floor(opts.rng() * OPTIONS.length)];
        await p.submitAnswer(qId, opt, true);
      }),
    );

    if (skipRate > 0) {
      host.endQuestion();
    }
    await endedPromise;
    host.nextQuestion();
  }

  await host.waitForEvent('GAME_FINISHED', 20_000);
  if (host.roomState) {
    verifyRoomIntegrity(host.roomState, metrics);
  }

  const debug = await host.fetchDebugMetrics();
  if (debug) {
    metrics.serverResources.kvReads += debug.kvReads;
    metrics.serverResources.kvWrites += debug.kvWrites;
    metrics.serverResources.kvDeletes += debug.kvDeletes;
    metrics.serverResources.alarmsExecuted += debug.alarmsExecuted;
    metrics.serverResources.maxOpenSockets = Math.max(
      metrics.serverResources.maxOpenSockets,
      debug.openSockets,
    );
  }

  return { host, players };
}

function closeAll(host: AutomatedHost, players: AutomatedPlayer[]): void {
  host.closeRoom();
  for (const p of players) p.disconnect();
  host.disconnect();
}

export async function runScenario(
  id: ScenarioId,
  config: LoadTestConfig,
  metrics: MetricsCollector,
): Promise<void> {
  const rng = createRng(config.seed + id.charCodeAt(0));

  switch (id) {
    case 'warmup': {
      const { host, players } = await runSingleRoomGame(config, metrics, {
        playerCount: 5,
        rng,
      });
      closeAll(host, players);
      break;
    }

    case 'A': {
      const { host, players } = await runSingleRoomGame(config, metrics, {
        playerCount: 20,
        quiz: 'load-10',
        avatarChangesPerPlayer: 3,
        answerWindowMs: 2500,
        skipRate: 0.1,
        rng,
      });
      closeAll(host, players);
      break;
    }

    case 'B1': {
      const { host, players } = await runSingleRoomGame(config, metrics, {
        playerCount: 30,
        quiz: 'load-10',
        simultaneousJoin: false,
        rng,
        onAfterJoin: async (h) => {
          const extra = new AutomatedPlayer(config.wsBaseUrl, config.origin, h.pin, metrics);
          try {
            await extra.join('P31_Extra', 5_000);
            metrics.errors.push('31st player was unexpectedly accepted');
          } catch {
            metrics.notes.push('31st player rejected as expected (ROOM_FULL)');
          } finally {
            extra.disconnect();
          }
        },
      });
      closeAll(host, players);
      break;
    }

    case 'B2': {
      const { host, players } = await runSingleRoomGame(config, metrics, {
        playerCount: 30,
        quiz: 'load-10',
        simultaneousJoin: true,
        rng,
      });
      closeAll(host, players);
      break;
    }

    case 'C': {
      const rooms = await Promise.all([
        runSingleRoomGame(config, metrics, { playerCount: 20, rng }),
        (async () => {
          await sleep(1000);
          return runSingleRoomGame(config, metrics, { playerCount: 20, rng });
        })(),
        (async () => {
          await sleep(2000);
          return runSingleRoomGame(config, metrics, { playerCount: 20, rng });
        })(),
      ]);
      for (const r of rooms) closeAll(r.host, r.players);
      break;
    }

    case 'D': {
      const rooms = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          runSingleRoomGame(config, metrics, {
            playerCount: 25,
            rng: createRng(config.seed + 100 + i),
          }),
        ),
      );
      for (const r of rooms) closeAll(r.host, r.players);
      break;
    }

    case 'E': {
      const rooms = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          runSingleRoomGame(config, metrics, {
            playerCount: 30,
            rng: createRng(config.seed + 200 + i),
          }),
        ),
      );
      for (const r of rooms) closeAll(r.host, r.players);
      break;
    }

    case 'F': {
      const host = new AutomatedHost(config.baseUrl, config.wsBaseUrl, config.origin, metrics);
      await host.createRoom();
      await host.connectAndAuth();
      const players: AutomatedPlayer[] = [];
      for (let i = 0; i < 30; i++) {
        const p = new AutomatedPlayer(config.wsBaseUrl, config.origin, host.pin, metrics);
        await p.join(`P${i + 1}`);
        players.push(p);
      }
      // F1: 1s individual disconnect
      players[0].disconnect();
      await sleep(1000);
      await players[0].reconnect();
      // F2: 5s individual disconnect
      players[1].disconnect();
      await sleep(5000);
      await players[1].reconnect();
      // F3: 5 simultaneous
      for (let i = 0; i < 5; i++) players[i].disconnect();
      await sleep(300);
      await Promise.all(players.slice(0, 5).map((p) => p.reconnect()));
      // F4: 15 simultaneous
      for (let i = 0; i < 15; i++) players[i].disconnect();
      await sleep(300);
      await Promise.all(players.slice(0, 15).map((p) => p.reconnect()));
      // F5: 30 simultaneous (in 2 batches of 15 due to MAX_UNAUTHENTICATED_SOCKETS_PER_ROOM=15, or with retry)
      for (const p of players) p.disconnect();
      await sleep(300);
      await Promise.all(
        players.map(async (p) => {
          for (let attempt = 0; attempt < 5; attempt++) {
            try {
              await p.reconnect();
              return;
            } catch {
              await sleep(150);
            }
          }
          throw new Error(`F5 reconnect failed for ${p.nickname}`);
        }),
      );
      closeAll(host, players);
      break;
    }

    case 'G': {
      const host = new AutomatedHost(config.baseUrl, config.wsBaseUrl, config.origin, metrics);
      await host.createRoom();
      await host.connectAndAuth();
      const players: AutomatedPlayer[] = [];
      for (let i = 0; i < 30; i++) {
        const p = new AutomatedPlayer(config.wsBaseUrl, config.origin, host.pin, metrics);
        await p.join(`P${i + 1}`);
        players.push(p);
      }
      const windows = [1000, 500, 250, 100, 50];
      host.startGame();
      await host.waitForEvent('GAME_COUNTDOWN_STARTED', 15_000);
      for (let qIdx = 0; qIdx < 5; qIdx++) {
        const started = await host.waitForEvent('QUESTION_STARTED', 20_000);
        const w = windows[qIdx];
        await Promise.all(
          players.map(async (p) => {
            await sleep(Math.floor(rng() * w));
            await p.submitAnswer(started.question.id, 'a', true);
          }),
        );
        await host.waitForEvent('QUESTION_ENDED', 20_000);
        host.nextQuestion();
      }
      await host.waitForEvent('GAME_FINISHED', 20_000);
      closeAll(host, players);
      break;
    }

    case 'H': {
      const host = new AutomatedHost(config.baseUrl, config.wsBaseUrl, config.origin, metrics);
      await host.createRoom();
      await host.connectAndAuth();
      const players: AutomatedPlayer[] = [];
      for (let i = 0; i < 20; i++) {
        const p = new AutomatedPlayer(config.wsBaseUrl, config.origin, host.pin, metrics);
        await p.join(`P${i + 1}`);
        players.push(p);
      }
      for (let match = 0; match < 10; match++) {
        if (match === 0) host.startGame();
        else host.playAgain();
        await host.waitForEvent('GAME_COUNTDOWN_STARTED', 15_000);
        for (let qIdx = 0; qIdx < 5; qIdx++) {
          const started = await host.waitForEvent('QUESTION_STARTED', 20_000);
          await Promise.all(players.map((p) => p.submitAnswer(started.question.id, 'b', true)));
          await host.waitForEvent('QUESTION_ENDED', 20_000);
          host.nextQuestion();
        }
        await host.waitForEvent('GAME_FINISHED', 20_000);
      }
      closeAll(host, players);
      break;
    }

    case 'I': {
      const host = new AutomatedHost(config.baseUrl, config.wsBaseUrl, config.origin, metrics);
      await host.createRoom();
      await host.connectAndAuth();
      const players: AutomatedPlayer[] = [];
      for (let i = 0; i < 30; i++) {
        const p = new AutomatedPlayer(config.wsBaseUrl, config.origin, host.pin, metrics);
        await p.join(`P${i + 1}`);
        players.push(p);
      }
      for (let c = 0; c < 10; c++) {
        await Promise.all(players.map((p) => p.updateAvatar(randomAvatar(rng, p.avatar))));
        await sleep(50);
      }
      const debug = await host.fetchDebugMetrics();
      if (debug) {
        metrics.serverResources.kvReads += debug.kvReads;
        metrics.serverResources.kvWrites += debug.kvWrites;
      }
      closeAll(host, players);
      break;
    }

    case 'J': {
      const host = new AutomatedHost(config.baseUrl, config.wsBaseUrl, config.origin, metrics);
      await host.createRoom();
      await host.connectAndAuth();
      const players: AutomatedPlayer[] = [];
      for (let i = 0; i < 20; i++) {
        const p = new AutomatedPlayer(config.wsBaseUrl, config.origin, host.pin, metrics);
        await p.join(`P${i + 1}`);
        players.push(p);
      }
      const endAt = Date.now() + config.stabilityDurationMs;
      let match = 0;
      while (Date.now() < endAt) {
        if (match === 0) host.startGame();
        else host.playAgain();
        await host.waitForEvent('GAME_COUNTDOWN_STARTED', 15_000);
        for (let qIdx = 0; qIdx < 5; qIdx++) {
          const started = await host.waitForEvent('QUESTION_STARTED', 20_000);
          await Promise.all(players.map((p) => p.submitAnswer(started.question.id, 'b', true)));
          await host.waitForEvent('QUESTION_ENDED', 20_000);
          host.nextQuestion();
        }
        await host.waitForEvent('GAME_FINISHED', 20_000);
        match++;
        await sleep(2000);
      }
      closeAll(host, players);
      break;
    }
  }
}
