import { plan } from '../production-adapters/warehouse-robotics/planner.js';
import { largerWave } from './warehouse-wave.mjs';
import { readJson } from './production-context.mjs';
const results = [];
for (const scenario of ['amazon', 'usps', 'ups', 'fedex', 'wave32']) {
  const file = scenario === 'wave32' ? 'ups' : scenario;
  const { payload } = await readJson(
    new URL('../snapshots/warehouse-robotics/' + file + '.json', import.meta.url),
  );
  const obs = scenario === 'wave32' ? largerWave(payload) : payload;
  const { deferred, travel, baseline, score, upperBound, gap, optimal, visited } = plan(obs);
  results.push({
    scenario,
    jobs: obs.jobs.length,
    completed: obs.jobs.length - deferred.length,
    travel,
    baseline,
    score,
    upperBound,
    gap,
    optimal,
    visited,
  });
}
console.table(results);
