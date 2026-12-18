export type ScenarioId =
  | 'warmup'
  | 'A'
  | 'B1'
  | 'B2'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'J';

export interface LoadTestConfig {
  baseUrl: string;
  wsBaseUrl: string;
  origin: string;
  scenarios: ScenarioId[];
  seed: number;
  repeatMain: number;
  stabilityDurationMs: number;
  outputDir: string;
  wranglerPid?: number;
}

export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const PRESET_GROUPS: Record<string, ScenarioId[]> = {
  all: ['warmup', 'A', 'B1', 'B2', 'C', 'D', 'E', 'F', 'G', 'H', 'I'],
  nominal: ['warmup', 'A'],
  peak: ['warmup', 'B1', 'B2'],
  multi: ['warmup', 'C', 'D', 'E'],
  reconnect: ['warmup', 'F'],
  stability: ['J'],
};

export function parseConfig(argv: string[]): LoadTestConfig {
  const args = new Map<string, string>();
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const [k, v = 'true'] = arg.slice(2).split('=');
      args.set(k, v);
    }
  }

  const baseUrl = args.get('base-url') ?? 'http://127.0.0.1:8787';
  const wsBaseUrl = baseUrl.replace(/^http/, 'ws');
  const origin = args.get('origin') ?? baseUrl;
  const seed = Number(args.get('seed') ?? '20261217');
  const repeatMain = Number(args.get('repeat') ?? '1');
  const stabilityMin = Number(args.get('stability-min') ?? '30');
  const outputDir = args.get('output-dir') ?? 'docs/load-test-results';
  const wranglerPid = args.get('wrangler-pid') ? Number(args.get('wrangler-pid')) : undefined;

  const preset = args.get('preset');
  const scenarioArg = args.get('scenario');
  let scenarios: ScenarioId[] = ['warmup', 'A'];

  if (preset && PRESET_GROUPS[preset]) {
    scenarios = PRESET_GROUPS[preset];
  } else if (scenarioArg) {
    scenarios = scenarioArg.split(',').map((s) => s.trim() as ScenarioId);
  }

  return {
    baseUrl,
    wsBaseUrl,
    origin,
    scenarios,
    seed,
    repeatMain,
    stabilityDurationMs: stabilityMin * 60_000,
    outputDir,
    wranglerPid,
  };
}
