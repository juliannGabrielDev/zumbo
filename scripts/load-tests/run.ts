import { parseConfig, type ScenarioId } from './config';
import { MetricsCollector } from './metrics';
import { writeResults, type ScenarioResult } from './reporter';
import { runScenario } from './scenarios';

async function main() {
  const config = parseConfig(process.argv.slice(2));
  const results: ScenarioResult[] = [];
  const mainScenarios = new Set<ScenarioId>(['A', 'B1', 'B2', 'E']);

  for (const scenario of config.scenarios) {
    const repeats = mainScenarios.has(scenario) ? config.repeatMain : 1;
    for (let r = 1; r <= repeats; r++) {
      console.log(`\n=== Running Scenario ${scenario} (run ${r}/${repeats}) ===`);
      const metrics = new MetricsCollector();
      try {
        await runScenario(scenario, config, metrics);
      } catch (err) {
        metrics.errors.push(err instanceof Error ? err.message : String(err));
        console.error(`[Scenario ${scenario} run ${r}] Error:`, err);
      }
      const summary = metrics.summarize();
      results.push({ scenario, runIndex: r, summary });
      console.log(
        `[Scenario ${scenario} run ${r}] duration=${summary.durationMs}ms, ` +
          `answers=${summary.integrity.answersAccepted}/${summary.integrity.answersSentInTime} (lost=${summary.integrity.answersLost}), ` +
          `answerP95=${summary.latencies.submitAnswer.p95Ms}ms, P99=${summary.latencies.submitAnswer.p99Ms}ms, ` +
          `errors=${summary.errors.length}`,
      );
    }
  }

  writeResults(config.outputDir, results);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
