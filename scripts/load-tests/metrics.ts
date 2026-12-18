export interface LatencyStats {
  count: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export function computeLatencyStats(samples: number[]): LatencyStats {
  if (samples.length === 0) {
    return { count: 0, minMs: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const pct = (p: number) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  };
  return {
    count: sorted.length,
    minMs: Number(sorted[0].toFixed(2)),
    avgMs: Number((sum / sorted.length).toFixed(2)),
    p50Ms: pct(50),
    p95Ms: pct(95),
    p99Ms: pct(99),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

export class MetricsCollector {
  readonly startedAt = performance.now();
  readonly latencies = {
    connect: [] as number[],
    roomCreate: [] as number[],
    playerJoin: [] as number[],
    avatarUpdate: [] as number[],
    submitAnswer: [] as number[],
    resync: [] as number[],
    questionTransition: [] as number[],
    resultsDistribution: [] as number[],
    reconnectRecovery: [] as number[],
  };

  connections = {
    attempted: 0,
    succeeded: 0,
    rejected: 0,
    unexpectedDisconnects: 0,
    reconnectSucceeded: 0,
  };

  integrity = {
    answersSentInTime: 0,
    answersAccepted: 0,
    answersRejectedExpected: 0,
    answersLost: 0,
    answersDuplicate: 0,
    incorrectScores: 0,
    rankingInconsistencies: 0,
    unexpectedSkips: 0,
    crossRoomEvents: 0,
    desyncedRevisions: 0,
  };

  traffic = {
    wsMessagesIn: 0,
    wsMessagesOut: 0,
    wsBytesIn: 0,
    wsBytesOut: 0,
    roomStateFullCount: 0,
    incrementalEventsCount: 0,
    requestRoomStateCount: 0,
    httpRequests: 0,
  };

  serverResources = {
    kvReads: 0,
    kvWrites: 0,
    kvDeletes: 0,
    alarmsExecuted: 0,
    maxOpenSockets: 0,
    cpuSamples: [] as number[],
    rssMbSamples: [] as number[],
  };

  notes: string[] = [];
  errors: string[] = [];

  recordLatency(bucket: keyof MetricsCollector['latencies'], ms: number): void {
    this.latencies[bucket].push(ms);
  }

  summarize() {
    const durationMs = Number((performance.now() - this.startedAt).toFixed(2));
    const rss = this.serverResources.rssMbSamples;
    const cpu = this.serverResources.cpuSamples;
    return {
      durationMs,
      connections: { ...this.connections },
      latencies: {
        connect: computeLatencyStats(this.latencies.connect),
        roomCreate: computeLatencyStats(this.latencies.roomCreate),
        playerJoin: computeLatencyStats(this.latencies.playerJoin),
        avatarUpdate: computeLatencyStats(this.latencies.avatarUpdate),
        submitAnswer: computeLatencyStats(this.latencies.submitAnswer),
        resync: computeLatencyStats(this.latencies.resync),
        questionTransition: computeLatencyStats(this.latencies.questionTransition),
        resultsDistribution: computeLatencyStats(this.latencies.resultsDistribution),
        reconnectRecovery: computeLatencyStats(this.latencies.reconnectRecovery),
      },
      integrity: { ...this.integrity },
      traffic: { ...this.traffic },
      serverResources: {
        kvReads: this.serverResources.kvReads,
        kvWrites: this.serverResources.kvWrites,
        kvDeletes: this.serverResources.kvDeletes,
        alarmsExecuted: this.serverResources.alarmsExecuted,
        maxOpenSockets: this.serverResources.maxOpenSockets,
        rssInitialMb: rss[0] ?? 0,
        rssMaxMb: rss.length ? Math.max(...rss) : 0,
        rssFinalMb: rss[rss.length - 1] ?? 0,
        cpuAvgPct: cpu.length ? Number((cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(2)) : 0,
      },
      notes: this.notes,
      errors: this.errors,
    };
  }
}
