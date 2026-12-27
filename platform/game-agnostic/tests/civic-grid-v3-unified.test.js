import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCivicV3UnifiedPolicy } from '../../../integration/civic-grid/v3-unified-policy.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const parityPath = path.join(repoRoot, 'notebooks/civic-grid-v3-unified/parity_100_cases.json');

test('Civic Grid V3 Unified Node 22 port achieves 100/100 Python<->Node parity and strict R0', () => {
  const policy = loadCivicV3UnifiedPolicy();
  assert.deepEqual(policy.authority, { tier: 'R0', canDispatch: false, canMutateLiveWorld: false });

  const cases = JSON.parse(readFileSync(parityPath, 'utf8'));
  assert.equal(cases.length, 100);

  let exactMatches = 0;
  let maxScoreDiff = 0;
  const lats = [];

  for (const c of cases) {
    const t0 = performance.now();
    const { chosen, scores } = policy.selectCrews({
      features: c.features,
      budget: c.budget,
      cond: c.cond,
      crewsPerDay: c.crews_per_day,
    });
    lats.push(performance.now() - t0);

    if (JSON.stringify(chosen) === JSON.stringify(c.expected_chosen)) exactMatches += 1;
    for (let i = 0; i < scores.length; i++) {
      maxScoreDiff = Math.max(maxScoreDiff, Math.abs(scores[i] - c.expected_scores[i]));
    }
  }

  lats.sort((a, b) => a - b);
  console.log(JSON.stringify({
    parityMatches: `${exactMatches}/100`,
    maxScoreDiff: Number(maxScoreDiff.toExponential(3)),
    p50LatencyMs: Number(lats[50].toFixed(4)),
    p95LatencyMs: Number(lats[95].toFixed(4)),
    weightsSha256: policy.weightsSha256.slice(0, 16),
  }));

  assert.equal(exactMatches, 100);
  assert.ok(maxScoreDiff < 1e-4);
});
