import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  SENTINEL_GRID_VERSION,
  loadSentinelGridV010Kernel,
} from '../src/neural/sentinel-grid-v0.1.0-kernel.mjs';
import { aoeEvidenceReviewAdapter } from '../src/adapters/aoe-evidence-review/index.js';
import { referenceGameAdapter } from '../src/adapters/reference-game/index.js';
import { referenceRescueAdapter } from '../src/adapters/reference-rescue/index.js';
import { discoverAdapterPackages } from '../src/sdk/package-discovery.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

test('Sentinel Grid v0.1.0 INT8 kernel achieves 100/100 Node 22 parity with PyTorch UGT v11', () => {
  const kernel = loadSentinelGridV010Kernel();
  assert.equal(kernel.version, '0.1.0');
  assert.equal(SENTINEL_GRID_VERSION, '0.1.0');
  assert.equal(kernel.engineId, 'sentinel-grid-neural-v0.1.0');

  const parityPath = path.join(repoRoot, 'notebooks/universal-graph-transformer-v11/parity_100_cases.json');
  const cases = JSON.parse(readFileSync(parityPath, 'utf8'));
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
  console.log(`Sentinel Grid v0.1.0 Node 22 Parity: ${exactMatches}/${cases.length} | maxScoreDiff=${maxScoreDiff.toFixed(4)} | p50=${p50.toFixed(2)}ms`);

  assert.equal(exactMatches, cases.length);
  assert.ok(maxScoreDiff < 0.50, `Expected maxScoreDiff < 0.50, got ${maxScoreDiff}`);
});

test('All built-in and production Sentinel Grid adapters are versioned at 0.1.0', async () => {
  for (const adapter of [aoeEvidenceReviewAdapter, referenceGameAdapter, referenceRescueAdapter]) {
    assert.equal(adapter.manifest().adapterVersion, '0.1.0', adapter.manifest().adapterId);
  }
  const prodRoot = path.resolve(__dirname, '../production-adapters');
  const descriptors = await discoverAdapterPackages({ roots: [prodRoot] });
  assert.equal(descriptors.length, 8);
  for (const d of descriptors) {
    const expected = d.packageName.startsWith('@sentinel-grid-adapters/') ? '0.1.0' : '1.0.0';
    assert.equal(d.packageVersion, expected, `${d.packageName} packageVersion`);
    assert.equal(d.adapterVersion, expected, `${d.adapterId} adapterVersion`);
  }
});
