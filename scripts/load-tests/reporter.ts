import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ScenarioResult {
  scenario: string;
  runIndex: number;
  summary: ReturnType<import('./metrics').MetricsCollector['summarize']>;
}

export function writeResults(outputDir: string, results: ScenarioResult[]): void {
  mkdirSync(outputDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonPath = join(outputDir, `load-results-${timestamp}.json`);
  writeFileSync(jsonPath, JSON.stringify(results, null, 2), 'utf8');

  const csvHeader = [
    'scenario',
    'runIndex',
    'durationMs',
    'connAttempted',
    'connSucceeded',
    'connRejected',
    'unexpectedDisconnects',
    'answersAccepted',
    'answersLost',
    'wsMessagesIn',
    'wsMessagesOut',
    'wsBytesIn',
    'wsBytesOut',
    'roomStateFull',
    'incrementalEvents',
    'kvReads',
    'kvWrites',
    'alarmsExecuted',
    'answerP50Ms',
    'answerP95Ms',
    'answerP99Ms',
    'errorsCount',
  ].join(',');

  const csvRows = results.map((r) => {
    const s = r.summary;
    return [
      r.scenario,
      r.runIndex,
      s.durationMs,
      s.connections.attempted,
      s.connections.succeeded,
      s.connections.rejected,
      s.connections.unexpectedDisconnects,
      s.integrity.answersAccepted,
      s.integrity.answersLost,
      s.traffic.wsMessagesIn,
      s.traffic.wsMessagesOut,
      s.traffic.wsBytesIn,
      s.traffic.wsBytesOut,
      s.traffic.roomStateFullCount,
      s.traffic.incrementalEventsCount,
      s.serverResources.kvReads,
      s.serverResources.kvWrites,
      s.serverResources.alarmsExecuted,
      s.latencies.submitAnswer.p50Ms,
      s.latencies.submitAnswer.p95Ms,
      s.latencies.submitAnswer.p99Ms,
      s.errors.length,
    ].join(',');
  });

  const csvPath = join(outputDir, `load-results-${timestamp}.csv`);
  writeFileSync(csvPath, [csvHeader, ...csvRows].join('\n'), 'utf8');
  console.log(`\n[load-tests] Saved JSON: ${jsonPath}`);
  console.log(`[load-tests] Saved CSV:  ${csvPath}`);
}
