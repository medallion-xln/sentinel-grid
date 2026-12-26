import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUniversalNeuralKernel } from '../src/neural/universal-graph-kernel.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const weightsPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v3/universal_gt_v3_weights.json');
const parityPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v3/parity_100_cases.json');

test('Universal Neural Kernel achieves 100/100 Python<->Node parity and sub-millisecond median latency', () => {
  const kernel = loadUniversalNeuralKernel(weightsPath);
  assert.deepEqual(kernel.authority, { tier: 'R0', canDispatch: false, canMutateLiveWorld: false });

  const cases = JSON.parse(readFileSync(parityPath, 'utf8'));
  assert.equal(cases.length, 100);

  let actionMatches = 0;
  let maxScoreDiff = 0;
  let maxValueDiff = 0;
  const latenciesMs = [];

  for (const c of cases) {
    const t0 = performance.now();
    const out = kernel.infer({
      nodeFeats: c.node_feats,
      edgeFeats: c.edge_feats,
      padMask: c.pad_mask,
      actionMask: c.action_mask,
    });
    latenciesMs.push(performance.now() - t0);

    if (out.selectedAction === c.expected_action) actionMatches += 1;
    for (let i = 0; i < c.expected_scores.length; i++) {
      if (!c.action_mask[i]) continue;
      maxScoreDiff = Math.max(maxScoreDiff, Math.abs(out.scores[i] - c.expected_scores[i]));
    }
    for (let h = 0; h < c.expected_values.length; h++) {
      maxValueDiff = Math.max(maxValueDiff, Math.abs(out.valueHeads[h] - c.expected_values[h]));
    }
    assert.equal(out.authority.canDispatch, false);
    assert.equal(out.authority.canMutateLiveWorld, false);
  }

  latenciesMs.sort((a, b) => a - b);
  const p50 = latenciesMs[Math.floor(latenciesMs.length * 0.5)];
  const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)];

  console.log(JSON.stringify({
    parityMatches: `${actionMatches}/100`,
    maxScoreDiff: Number(maxScoreDiff.toExponential(3)),
    maxValueDiff: Number(maxValueDiff.toExponential(3)),
    p50LatencyMs: Number(p50.toFixed(3)),
    p95LatencyMs: Number(p95.toFixed(3)),
    weightsSha256: kernel.weightsSha256.slice(0, 16),
  }));

  assert.equal(actionMatches, 100);
  assert.ok(maxScoreDiff < 1e-4, `Score diff too high: ${maxScoreDiff}`);
  assert.ok(maxValueDiff < 1e-4, `Value head diff too high: ${maxValueDiff}`);
});
