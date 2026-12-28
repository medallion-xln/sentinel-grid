import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadUgtV9PhysicsKernel } from '../src/neural/ugt-v9-physics-kernel.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const weightsPath = path.join(repoRoot, 'notebooks/physics-geometry-telemetry-v9/universal_gt_v9_int8.json');
const parityPath = path.join(repoRoot, 'notebooks/physics-geometry-telemetry-v9/parity_100_cases.json');

test('UGT v9 Physics-Informed INT8 kernel achieves 100/100 Node 22 parity across original 7 + 5 physics worlds', () => {
  const kernel = loadUgtV9PhysicsKernel(weightsPath);
  assert.equal(kernel.architecture, 'UniversalGraphTransformerV9_Physics');
  assert.equal(kernel.config.node_dim, 20);
  assert.equal(kernel.config.edge_dim, 8);
  assert.equal(kernel.weightsSha256, 'e28c4593df30a0b2bdea506050f3cd374eb034ba163abccee0d38ab0ecdf95a8');

  const cases = JSON.parse(readFileSync(parityPath, 'utf8'));
  assert.equal(cases.length, 100);

  let exactMatches = 0;
  let maxScoreDiff = 0;
  const latencies = [];

  for (const c of cases) {
    const out = kernel.infer({
      nodeFeats: c.node_feats,
      edgeFeats: c.edge_feats,
      padMask: c.pad_mask,
      actionMask: c.action_mask,
    });
    latencies.push(out.latencyMs);
    if (out.selectedAction === c.expected_action) exactMatches += 1;
    for (let i = 0; i < c.expected_scores.length; i++) {
      if (c.action_mask[i]) {
        maxScoreDiff = Math.max(maxScoreDiff, Math.abs(out.scores[i] - c.expected_scores[i]));
      }
    }
    assert.ok(Number.isFinite(out.epistemicMean));
    assert.ok(Number.isFinite(out.epistemicStd) && out.epistemicStd >= 0);
  }

  latencies.sort((a, b) => a - b);
  const p50 = latencies[50];
  console.log(`UGT v9 Node 22 Parity: ${exactMatches}/100 | maxScoreDiff=${maxScoreDiff.toFixed(4)} | p50=${p50.toFixed(2)}ms`);

  assert.equal(exactMatches, 100, `Expected 100/100 exact action parity, got ${exactMatches}/100`);
  assert.ok(maxScoreDiff < 0.25, `Expected maxScoreDiff < 0.25, got ${maxScoreDiff}`);
});

test('UGT v9 kernel auto-pads legacy 14-dim / 4-dim graphs cleanly with zero NaN', () => {
  const kernel = loadUgtV9PhysicsKernel(weightsPath);
  const M = 6;
  const nodeFeats = Array.from({ length: M }, (_, i) => [
    i < 3 ? 1 : 0, i >= 3 ? 1 : 0, 0.5, 0.4, 0.1, 0.2, 0, 0, 1, 0.8, 1, 0.2, i >= 3 ? i - 3 : 0, 0,
  ]);
  const edgeFeats = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0]));
  for (let a = 0; a < 3; a++) {
    edgeFeats[3 + a][a][1] = 1;
    edgeFeats[a][3 + a][1] = 1;
  }
  const out = kernel.infer({
    nodeFeats,
    edgeFeats,
    padMask: new Array(M).fill(true),
    actionMask: [false, false, false, true, true, true],
  });
  assert.ok(out.selectedAction >= 3 && out.selectedAction < 6);
  assert.ok(Number.isFinite(out.scores[out.selectedAction]));
});

test('UGT v10 Deep-Thinking (n_think=2, 8-hop recurrent) INT8 kernel achieves 100/100 Node 22 parity', () => {
  const v10Weights = path.join(repoRoot, 'notebooks/universal-graph-transformer-v10/universal_gt_v10_int8.json');
  const v10Parity = path.join(repoRoot, 'notebooks/universal-graph-transformer-v10/parity_100_cases.json');
  const kernel = loadUgtV9PhysicsKernel(v10Weights);
  assert.equal(kernel.architecture, 'UniversalGraphTransformerV10_DeepThinking');
  assert.equal(kernel.config.n_think, 2);
  assert.equal(kernel.weightsSha256, 'eb838610bfd8411be1781c1ac441052135295600272fa5a72d57883ec87483d3');

  const cases = JSON.parse(readFileSync(v10Parity, 'utf8'));
  assert.equal(cases.length, 100);
  let exactMatches = 0;
  let maxScoreDiff = 0;
  const latencies = [];
  for (const c of cases) {
    const out = kernel.infer({
      nodeFeats: c.node_feats,
      edgeFeats: c.edge_feats,
      padMask: c.pad_mask,
      actionMask: c.action_mask,
    });
    latencies.push(out.latencyMs);
    if (out.selectedAction === c.expected_action) exactMatches += 1;
    for (let i = 0; i < c.expected_scores.length; i++) {
      if (c.action_mask[i]) {
        maxScoreDiff = Math.max(maxScoreDiff, Math.abs(out.scores[i] - c.expected_scores[i]));
      }
    }
  }
  latencies.sort((a, b) => a - b);
  console.log(`UGT v10 Node 22 Parity: ${exactMatches}/100 | maxScoreDiff=${maxScoreDiff.toFixed(4)} | p50=${latencies[50].toFixed(2)}ms`);
  assert.equal(exactMatches, 100, `Expected 100/100 exact parity for UGT v10, got ${exactMatches}/100`);
  assert.ok(maxScoreDiff < 0.50, `Expected maxScoreDiff < 0.50, got ${maxScoreDiff}`);
});
