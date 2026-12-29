import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  SENTINEL_GRID_VERSION,
  loadSentinelGridV011Kernel,
} from '../src/neural/sentinel-grid-v0.1.1-kernel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

test('Sentinel Grid v0.1.1 INT8 kernel achieves 100/100 Node 22 parity with PyTorch v0.1.1', () => {
  const kernel = loadSentinelGridV011Kernel();
  assert.equal(kernel.version, '0.1.1');
  assert.equal(SENTINEL_GRID_VERSION, '0.1.1');
  assert.equal(kernel.engineId, 'sentinel-grid-neural-v0.1.1');

  const parityPath = path.join(repoRoot, 'releases/sentinel-grid-v0.1.1/parity_100_cases.json');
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
    for (let i = 0; i < c.action_mask.length; i++) {
      if (c.action_mask[i]) {
        maxScoreDiff = Math.max(maxScoreDiff, Math.abs(out.scores[i] - c.expected_scores[i]));
      }
    }
  }
  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)];
  console.log(`Sentinel Grid v0.1.1 Node 22 Parity: ${exactMatches}/${cases.length} | maxScoreDiff=${maxScoreDiff.toFixed(4)} | p50=${p50.toFixed(2)}ms`);

  assert.equal(exactMatches, cases.length);
  assert.ok(maxScoreDiff < 0.50, `Expected maxScoreDiff < 0.50, got ${maxScoreDiff}`);
});
