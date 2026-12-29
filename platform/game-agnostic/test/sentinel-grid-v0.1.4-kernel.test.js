import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  SENTINEL_GRID_VERSION,
  loadSentinelGridV014Kernel,
} from '../src/neural/sentinel-grid-v0.1.4-kernel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RELEASE_DIR = path.resolve(__dirname, '../../../releases/sentinel-grid-v0.1.4');

test('Sentinel Grid v0.1.4 (Imperfect-Info Cinema-Grid Transfer) achieves 100/100 Node 22 parity', () => {
  const manifest = JSON.parse(readFileSync(path.join(RELEASE_DIR, 'RELEASE_MANIFEST.json'), 'utf8'));
  const cases = JSON.parse(readFileSync(path.join(RELEASE_DIR, 'parity_100_cases.json'), 'utf8'));
  const kernel = loadSentinelGridV014Kernel();

  assert.equal(SENTINEL_GRID_VERSION, '0.1.4');
  assert.equal(kernel.version, '0.1.4');
  assert.equal(kernel.weightsSha256, manifest.weights.sha256);

  let exactMatches = 0;
  let maxScoreDiff = 0;
  const latencies = [];

  for (const c of cases) {
    const out = kernel.infer({
      nodeFeats: c.nf,
      edgeFeats: c.ef,
      padMask: c.pm,
      actionMask: c.am,
    });
    latencies.push(out.latencyMs);
    if (out.selectedAction === c.py_action) exactMatches += 1;
    for (let i = 0; i < c.am.length; i++) {
      if (c.am[i]) {
        const d = Math.abs(out.scores[i] - c.py_scores[i]);
        if (d > maxScoreDiff) maxScoreDiff = d;
      }
    }
  }

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)];
  console.log(
    `Sentinel Grid v0.1.4 Node 22 Parity: ${exactMatches}/${cases.length} | maxScoreDiff=${maxScoreDiff.toFixed(4)} | p50=${p50.toFixed(2)}ms`,
  );

  assert.equal(exactMatches, cases.length);
  assert.ok(maxScoreDiff < 1.0, `Expected maxScoreDiff < 1.0, got ${maxScoreDiff}`);
});
